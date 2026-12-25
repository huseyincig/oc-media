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
/** @param {any} err @returns {boolean} */
function projectOptionRejected(err) {
  var message = String((err && (err.message || err.error)) || err || "").toLowerCase();
  if (!message) return false;
  if (message.indexOf("project") >= 0 && /(unknown|unexpected|additional|unrecognized|not allowed|not supported|unsupported|invalid|validation|extra|schema)/.test(message)) return true;
  return /(unknown|unexpected|additional|unrecognized|extra)\s+(property|field|key)|validation|schema|invalid input|invalid request|unsupported/.test(message);
}
/** Older servers valid only the five concrete kinds and reject `kind: "other"`. @param {any} err @returns {boolean} */
function kindOptionRejected(err) {
  var message = String((err && (err.message || err.error)) || err || "").toLowerCase();
  if (!message) return false;
  if (message.indexOf("kind") >= 0 && /(unknown|unexpected|additional|unrecognized|not allowed|not supported|unsupported|invalid|not valid|not a valid|validation|extra|schema|enum|allowed|one of|must be|expected)/.test(message)) return true;
  if (/\bother\b/.test(message) && /(unknown|unexpected|unrecognized|unsupported|not supported|invalid|not valid|not allowed)/.test(message)) return true;
  return /(unknown|unexpected|unrecognized|unsupported|invalid)/.test(message) && /(enum|option|value|filter)/.test(message);
}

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
  var assetsProject = "";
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
        if (state.refreshedAt > 0) {
          // Keep the last valid snapshot visible and mark it stale promptly.
          state.stale = true;
          throw err;
        }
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
          state.stale = false;
          await refreshAssets(sid);
        } catch (err) {
          if (!disposed && !signalAborted() && state.sessionId === sid) {
            state.error = errorText(err, t);
            state.stale = true;
          }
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
   * Call listAssets with optional project; older servers rejecting the
   * additive `project` field fall back to one un-scoped retry.
   * @param {any} input
   * @param {string} project
   * @returns {Promise<{ data: any; fallback: boolean }>}
   */
  async function listAssetsScoped(input, project) {
    try {
      return { data: await rpc.listAssets(input), fallback: false };
    } catch (err) {
      if (!project || !projectOptionRejected(err) || kindOptionRejected(err)) throw err;
      /** @type {any} */
      var fallbackInput = {};
      Object.keys(input || {}).forEach(function (/** @type {string} */ key) {
        if (key !== "project") fallbackInput[key] = input[key];
      });
      return { data: await rpc.listAssets(fallbackInput), fallback: true };
    }
  }

  /**
   * @param {any[]} rows
   * @param {string} project
   * @param {any} roots
   * @returns {any[]}
   */
  function filterAssetsByProject(rows, project, roots) {
    if (!project || !Array.isArray(rows)) return rows || [];
    return rows.filter(function (/** @type {any} */ asset) {
      var path = helpers.relativizeWorkspacePath(helpers.assetPathOf(asset), roots);
      return helpers.pathInProjectScope(project, path);
    });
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
        var project = assetsProject;
        state.assetsLoading = true;
        fire();
        try {
          /** @type {any[]} */
          var responses = [];
          var usedFallback = false;
          var otherQuery = state.assetKind === "other";
          if (otherQuery) {
            // Newer servers filter "other" in one call; older ones reject the kind.
            /** @type {any} */
            var otherInput = { sessionID: sid, kind: "other", limit: 100 };
            if (project) otherInput.project = project;
            try {
              var otherResult = await listAssetsScoped(otherInput, project);
              if (otherResult.fallback) usedFallback = true;
              responses = [otherResult.data];
            } catch (err) {
              if (!kindOptionRejected(err)) throw err;
              var fallbackResults = await Promise.all(OTHER_ASSET_KINDS.map(function (/** @type {string} */ kind) {
                /** @type {any} */
                var legacyInput = { sessionID: sid, kind: kind, limit: 100 };
                if (project) legacyInput.project = project;
                return listAssetsScoped(legacyInput, project);
              }));
              responses = fallbackResults.map(function (/** @type {any} */ entry) {
                if (entry && entry.fallback) usedFallback = true;
                return entry ? entry.data : null;
              });
            }
          } else {
            /** @type {any} */
            var input = { sessionID: sid, limit: 100 };
            if (SERVER_ASSET_KINDS[state.assetKind]) input.kind = state.assetKind;
            if (project) input.project = project;
            var result = await listAssetsScoped(input, project);
            if (result.fallback) usedFallback = true;
            responses = [result.data];
          }
          if (disposed || state.sessionId !== sid || seq !== assetsRequested) continue;
          var root = "";
          responses.forEach(function (/** @type {any} */ data) {
            if (data && typeof data === "object" && !root && data.workspaceRoot) root = String(data.workspaceRoot);
          });
          if (root) state.workspaceRoot = root;
          var roots = [state.workspaceRoot, state.sessionDirectory];
          /** @type {any[]} */
          var merged = [];
          responses.forEach(function (/** @type {any} */ data) {
            if (!data || typeof data !== "object" || !Array.isArray(data.assets)) return;
            var rows = data.assets;
            if (usedFallback) rows = filterAssetsByProject(rows, project, roots);
            merged = merged.concat(rows);
          });
          if (otherQuery) merged = merged.slice(0, 100);
          state.assets = stateHelpers.normalizeAssetRows(merged, roots);
          // Assets-only refresh must not clear state.stale; only full getState success does.
        } catch (err) {
          if (!disposed && !signalAborted() && state.sessionId === sid && seq === assetsRequested) {
            state.error = errorText(err, t);
            state.stale = true;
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
   * @param {{ project?: string }} [options]
   * @returns {Promise<void>}
   */
  function refreshAssets(sessionId, options) {
    if (disposed || signalAborted()) return Promise.resolve();
    ensureSession(sessionId);
    if (!state.sessionId) return Promise.resolve();
    var project = "";
    if (options && typeof options === "object" && Object.prototype.hasOwnProperty.call(options, "project")) {
      project = options.project === undefined || options.project === null ? "" : String(options.project).trim();
      if (project === "all") project = "";
    } else {
      var active = state.activeProject ? String(state.activeProject).trim() : "all";
      project = active && active !== "all" ? active : "";
    }
    assetsProject = project;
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
