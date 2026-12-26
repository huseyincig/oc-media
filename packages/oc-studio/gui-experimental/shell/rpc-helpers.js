"use strict";

// Shell RPC client: wraps the self-contained base helpers with the additive
// Phase 2 tool-surface methods and state defaults used by Studio shell modules.

var base = require("../rpc-helpers.js");
var RPC_ID = base.RPC_ID;
var baseCreateInitialState = base.createInitialState;

function createInitialState() {
  return Object.assign(baseCreateInitialState(), {
    toolSurfaces: [],
    activeToolSurface: "",
    toolEmbeds: {},
    toolSurfaceBusy: {},
    toolEmbedMeta: {},
    workerHistory: [],
    stale: false
  });
}

/** @param {any} input @returns {any} */
function sourceOf(input) {
  if (typeof input === "string") return { sessionID: input };
  return input && typeof input === "object" ? input : {};
}

/** @param {any} input @param {any} flags @returns {any} */
function surfacePayload(input, flags) {
  var src = sourceOf(input);
  var out = /** @type {any} */ ({});
  var sessionID = src.sessionID !== undefined ? src.sessionID : (src.sessionId !== undefined ? src.sessionId : "");
  out.sessionID = sessionID === undefined || sessionID === null ? "" : String(sessionID);
  if (flags.toolId) {
    var toolId = src.toolId !== undefined ? src.toolId : (src.toolID !== undefined ? src.toolID : src.id);
    out.toolId = toolId === undefined || toolId === null ? "" : String(toolId);
  }
  if (flags.project && src.project !== undefined && src.project !== null && String(src.project).trim() !== "") {
    out.project = String(src.project);
  }
  if (flags.path && src.path !== undefined && src.path !== null && String(src.path).trim() !== "") {
    out.path = String(src.path);
  }
  return out;
}

/**
 * @param {any} server
 * @param {(sessionID?: string) => { directory?: string; server?: string } | undefined} [getOptions]
 * @param {(key: string) => string} [translate]
 * @returns {any}
 */
function createRpc(server, getOptions, translate) {
  /** @param {string} method @param {any} input @param {any} options @returns {Promise<any>} */
  function invoke(method, input, options) {
    if (options) return Promise.resolve(server.RpcAsync(RPC_ID, method, input, options));
    return Promise.resolve(server.RpcAsync(RPC_ID, method, input));
  }
  /** @param {string} method @param {any} input @param {string} [sessionID] @returns {Promise<any>} */
  function call(method, input, sessionID) {
    var options = typeof getOptions === "function" ? getOptions(sessionID) : undefined;
    var reqOptions = options && (options.directory || options.server) ? options : undefined;
    var first;
    try { first = invoke(method, input, reqOptions); } catch (err) { first = Promise.reject(err); }
    /** @returns {any} */
    function retryOptionsFor() { return reqOptions && reqOptions.server ? { server: reqOptions.server } : undefined; }
    return first.then(function (/** @type {any} */ response) {
      if (reqOptions && reqOptions.directory && response && response.ok === false && base.responseIsRpcUnavailable(response)) {
        return invoke(method, input, retryOptionsFor());
      }
      return response;
    }, function (/** @type {any} */ err) {
      var message = String(err && err.message ? err.message : err || "");
      if (reqOptions && reqOptions.directory && /rpc[._\s-]?unavailable/i.test(message)) {
        return invoke(method, input, retryOptionsFor());
      }
      throw err;
    }).then(function (/** @type {any} */ response) { return base.unwrapResponse(response, translate); });
  }
  return {
    /** @param {string} sessionID @param {string} [projectSlug] @returns {Promise<any>} */
    getState: function (sessionID, projectSlug) {
      /** @type {any} */
      var input = { sessionID: sessionID };
      if (projectSlug && projectSlug !== "all") input.projectSlug = projectSlug;
      return call("getState", input, sessionID);
    },
    /** @param {string} sessionID @param {string} mode @returns {Promise<any>} */
    setEffort: function (sessionID, mode) { return call("setEffort", { sessionID: sessionID, mode: mode }, sessionID); },
    /** @param {any} input @returns {Promise<any>} */
    listAssets: function (input) { var payload = input || {}; return call("listAssets", payload, payload.sessionID); },
    /** @param {any} input @returns {Promise<any>} */
    requestPreview: function (input) { var payload = input || {}; return call("requestPreview", payload, payload.sessionID); },
    /** @param {any} input @returns {Promise<any>} */
    listToolSurfaces: function (input) {
      var payload = surfacePayload(input, { project: true });
      if (!payload.sessionID) return Promise.resolve({ surfaces: [] });
      return call("listToolSurfaces", payload, payload.sessionID);
    },
    /** @param {any} input @returns {Promise<any>} */
    launchToolSurface: function (input) {
      var payload = surfacePayload(input, { toolId: true, project: true, path: true });
      if (!payload.sessionID) return Promise.resolve({ ok: false, error: "No active session." });
      return call("launchToolSurface", payload, payload.sessionID);
    },
    /** @param {any} input @returns {Promise<any>} */
    stopToolSurface: function (input) {
      var payload = surfacePayload(input, { toolId: true, project: true });
      if (!payload.sessionID) return Promise.resolve({ ok: false, stopped: false, error: "No active session." });
      return call("stopToolSurface", payload, payload.sessionID);
    },
    /** @param {any} input @returns {Promise<any>} */
    readToolContext: function (input) {
      var payload = surfacePayload(input, { toolId: true, project: true });
      if (!payload.sessionID) return Promise.resolve({ ok: false, error: "No active session." });
      return call("readToolContext", payload, payload.sessionID);
    }
  };
}

// Keep bare-VM consumers loading the root compatibility entry in sync when
// this shell wrapper is loaded in the same require cache.
try {
  if (base && typeof base === "object") {
    base.createInitialState = createInitialState;
    base.createRpc = createRpc;
  }
} catch (ignored) { /* frozen base object */ }

module.exports = Object.assign({}, base, {
  createInitialState: createInitialState,
  createRpc: createRpc
});
