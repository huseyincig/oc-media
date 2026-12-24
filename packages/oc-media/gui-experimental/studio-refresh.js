"use strict";

// Coalesced getState/listAssets refresh engine split out of studio-host.js.
// The controller owns refresh queues and in-flight generations while the host
// supplies state, RPC, session-scoped services and UI notifications.

var helpers = require("./rpc-helpers.js");
var stateHelpers = require("./studio-state.js");
var errorText = helpers.errorText;

/** @type {Record<string, number>} */
var SERVER_ASSET_KINDS = { image: 1, video: 1, audio: 1, web: 1, document: 1 };

/**
 * @param {any} deps { state, rpc, svc, t, fire, ensureSession }
 * @returns {any} { refresh, refreshAssets }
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

  /**
   * One coalesced refresh pass. Any call made while this loop is running
   * marks the dirty flag so the latest session/filter reloads next.
   * @returns {Promise<void>}
   */
  async function runRefresh() {
    try {
      while (refreshQueued) {
        refreshQueued = false;
        var sid = state.sessionId;
        state.loading = true;
        state.error = "";
        fire();
        try {
          var data = await rpc.getState(sid);
          if (state.sessionId !== sid) continue;
          if (data && typeof data === "object") {
            stateHelpers.applyServerState(state, data, svc("System").Now(), t);
          }
          await refreshAssets(sid);
        } catch (err) {
          if (state.sessionId === sid) state.error = errorText(err);
        } finally {
          if (state.sessionId === sid) {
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
      while (assetsQueued) {
        assetsQueued = false;
        var sid = state.sessionId;
        var seq = assetsRequested;
        state.assetsLoading = true;
        fire();
        try {
          /** @type {any} */
          var input = { sessionID: sid, limit: 100 };
          if (SERVER_ASSET_KINDS[state.assetKind]) input.kind = state.assetKind;
          var data = await rpc.listAssets(input);
          if (state.sessionId !== sid || seq !== assetsRequested) continue;
          if (data && typeof data === "object") {
            if (data.workspaceRoot) state.workspaceRoot = String(data.workspaceRoot);
            state.assets = stateHelpers.normalizeAssetRows(data.assets);
          }
        } catch (err) {
          if (state.sessionId === sid && seq === assetsRequested) {
            state.error = errorText(err);
          }
        } finally {
          if (state.sessionId === sid && seq === assetsRequested) {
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

  return { refresh: refresh, refreshAssets: refreshAssets };
}

module.exports = { createRefreshController: createRefreshController };
