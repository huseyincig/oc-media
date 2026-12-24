"use strict";

// Coalesced getState/listAssets refresh engine split out of studio-host.js.
// The controller owns refresh queues, in-flight generations and bounded
// startup retries while the host supplies state, RPC and UI notifications.

var helpers = require("./rpc-helpers.js");
var rpcErrors = require("./rpc-errors.js");
var stateHelpers = require("./studio-state.js");
var tasks = require("./studio-task.js");
var errorText = helpers.errorText;

/** @type {Record<string, number>} */
var SERVER_ASSET_KINDS = { image: 1, video: 1, audio: 1, web: 1, document: 1 };
/** @type {string[]} */
var OTHER_ASSET_KINDS = ["document", "web"];
/** @type {number[]} */
var RETRY_DELAYS = [0.5, 1.5, 3];

/**
 * @param {any} deps { state, rpc, svc, t, fire, ensureSession }
 * @returns {any} { refresh, refreshAssets, reset, dispose }
 */
function createRefreshController(deps) {
  var state = deps.state;
  var rpc = deps.rpc;
  var svc = deps.svc;
  var t = deps.t;
  var fire = deps.fire;
  var ensureSession = deps.ensureSession;

  var refreshRunning = false;
  var refreshQueued = false;
  var refreshPromise = Promise.resolve();
  var assetsRunning = false;
  var assetsQueued = false;
  var assetsRequested = 0;
  var assetsPromise = Promise.resolve();
  var disposed = false;
  var generation = 0;
  /** @type {any} */
  var pendingWait = null;

  function cancelPendingWait() {
    if (!pendingWait) return;
    var waiter = pendingWait;
    pendingWait = null;
    try { waiter.cancel(); } catch (ignored) { /* already settled */ }
  }

  /** @returns {boolean} */
  function signalAborted() {
    var signal = tasks.taskSignal();
    return Boolean(signal && signal.aborted);
  }

  /** Abort in-flight retry waits when the routed session changes. */
  function reset() {
    generation += 1;
    cancelPendingWait();
  }

  /** Stop retry waits and further refresh work when the plugin disposes. */
  function dispose() {
    disposed = true;
    refreshQueued = false;
    assetsQueued = false;
    generation += 1;
    cancelPendingWait();
  }

  /**
   * @param {number} seconds
   * @param {string} sid
   * @param {number} gen
   * @returns {Promise<boolean>}
   */
  function waitRetry(seconds, sid, gen) {
    var waiter = tasks.startWait(seconds, [tasks.taskSignal()]);
    pendingWait = waiter;
    return waiter.promise.then(function (/** @type {boolean} */ ok) {
      if (pendingWait === waiter) pendingWait = null;
      if (!ok || disposed || signalAborted() || gen !== generation || state.sessionId !== sid) {
        return false;
      }
      return true;
    });
  }

  /**
   * Fetch getState with bounded backoff retries for rpc.unavailable and
   * transient startup failures, aborting on dispose or session switch.
   * @param {string} sid
   * @param {number} gen
   * @returns {Promise<any>}
   */
  async function fetchState(sid, gen) {
    var retries = 0;
    for (;;) {
      try {
        return await rpc.getState(sid);
      } catch (err) {
        if (disposed || signalAborted() || gen !== generation || state.sessionId !== sid) throw err;
        if (!rpcErrors.isRetryableError(err) || retries >= RETRY_DELAYS.length) throw err;
        var ok = await waitRetry(RETRY_DELAYS[retries], sid, gen);
        retries += 1;
        if (!ok) throw err;
      }
    }
  }

  /**
   * One coalesced refresh pass. Any call made while this loop is running
   * marks the dirty flag so the latest session/filter reloads next.
   * @returns {Promise<void>}
   */
  async function runRefresh() {
    try {
      while (!disposed && !signalAborted() && refreshQueued) {
        refreshQueued = false;
        var sid = state.sessionId;
        var gen = generation;
        state.loading = true;
        state.error = "";
        fire();
        try {
          var data = await fetchState(sid, gen);
          if (disposed || state.sessionId !== sid) continue;
          if (data && typeof data === "object") {
            stateHelpers.applyServerState(state, data, svc("System").Now(), t);
          }
          await refreshAssets(sid);
        } catch (err) {
          if (!disposed && !signalAborted() && state.sessionId === sid) state.error = errorText(err, t);
        } finally {
          if (!disposed && !signalAborted() && state.sessionId === sid) {
            state.loading = false;
            fire();
          }
        }
      }
    } finally {
      refreshRunning = false;
    }
  }

  /**
   * Load getState + assets for a session. Safe to call repeatedly; calls
   * made while a refresh is in flight coalesce into a follow-up pass.
   * @param {string} sessionId
   * @param {string} [directory]
   * @param {string} [serverId]
   * @returns {Promise<void>}
   */
  function refresh(sessionId, directory, serverId) {
    if (disposed || signalAborted()) return Promise.resolve();
    ensureSession(sessionId, directory, serverId);
    if (!state.sessionId) return Promise.resolve();
    refreshQueued = true;
    if (!refreshRunning) {
      refreshRunning = true;
      refreshPromise = runRefresh();
    }
    return refreshPromise;
  }

  /**
   * One coalesced assets pass, guarded by session and request generation so
   * an older response never overwrites a newer session or filter result.
   * @returns {Promise<void>}
   */
  async function runRefreshAssets() {
    try {
      while (!disposed && !signalAborted() && assetsQueued) {
        assetsQueued = false;
        var sid = state.sessionId;
        var seq = assetsRequested;
        state.assetsLoading = true;
        fire();
        try {
          /** @type {any[]} */
          var responses = [];
          if (state.assetKind === "other") {
            // The server filters by one kind only; "other" means web + document.
            responses = await Promise.all(OTHER_ASSET_KINDS.map(function (/** @type {string} */ kind) {
              return rpc.listAssets({ sessionID: sid, kind: kind, limit: 100 });
            }));
          } else {
            /** @type {any} */
            var input = { sessionID: sid, limit: 100 };
            if (SERVER_ASSET_KINDS[state.assetKind]) input.kind = state.assetKind;
            responses = [await rpc.listAssets(input)];
          }
          if (disposed || state.sessionId !== sid || seq !== assetsRequested) continue;
          var root = "";
          /** @type {any[]} */
          var merged = [];
          responses.forEach(function (/** @type {any} */ data) {
            if (!data || typeof data !== "object") return;
            if (!root && data.workspaceRoot) root = String(data.workspaceRoot);
            if (Array.isArray(data.assets)) merged = merged.concat(data.assets);
          });
          if (root) state.workspaceRoot = root;
          state.assets = stateHelpers.normalizeAssetRows(merged);
        } catch (err) {
          if (!disposed && !signalAborted() && state.sessionId === sid && seq === assetsRequested) {
            state.error = errorText(err, t);
          }
        } finally {
          if (!disposed && !signalAborted() && state.sessionId === sid && seq === assetsRequested) {
            state.assetsLoading = false;
            fire();
          }
        }
      }
    } finally {
      assetsRunning = false;
    }
  }

  /**
   * @param {string} sessionId
   * @returns {Promise<void>}
   */
  function refreshAssets(sessionId) {
    if (disposed || signalAborted()) return Promise.resolve();
    ensureSession(sessionId);
    if (!state.sessionId) return Promise.resolve();
    assetsQueued = true;
    assetsRequested += 1;
    if (!assetsRunning) {
      assetsRunning = true;
      assetsPromise = runRefreshAssets();
    }
    return assetsPromise;
  }

  return { refresh: refresh, refreshAssets: refreshAssets, reset: reset, dispose: dispose };
}

module.exports = { createRefreshController: createRefreshController };
