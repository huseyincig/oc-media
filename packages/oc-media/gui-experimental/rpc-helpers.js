"use strict";

// Shared OC-Media Studio primitives: the server RPC client
// (Server.RpcAsync), path classification, state factory and server row
// normalizers. The stateful host that wires these to ctx services lives in
// studio-host.js. Zero-build CommonJS: the Rune host loads these files
// directly, no bundler, no Node built-ins.

var RPC_ID = "oc-media";

/** @param {any} value @returns {boolean} */
function mentionsRpcUnavailable(value) {
  if (!value) return false;
  if (typeof value === "string") return /rpc[._\s-]?unavailable/i.test(value);
  if (typeof value !== "object") return false;
  return (
    mentionsRpcUnavailable(value.error) ||
    mentionsRpcUnavailable(value.message) ||
    mentionsRpcUnavailable(value.code)
  );
}

/** @param {any} response @returns {boolean} */
function responseIsRpcUnavailable(response) {
  if (!response || typeof response !== "object") return false;
  if (mentionsRpcUnavailable(response.error) || mentionsRpcUnavailable(response.text)) return true;
  var body = response.json;
  if (typeof body === "string") return mentionsRpcUnavailable(body);
  return Boolean(body && typeof body === "object" && mentionsRpcUnavailable(body));
}

/** @param {string} message @param {any} response @returns {Error} */
function serverError(message, response) {
  /** @type {any} */
  var err = new Error(message);
  var status = response && typeof response.status === "number" ? response.status : 0;
  err.status = status;
  err.rpcUnavailable = responseIsRpcUnavailable(response);
  err.transient =
    status === 0 ||
    status === 404 ||
    status === 408 ||
    status === 429 ||
    status >= 500 ||
    err.rpcUnavailable;
  return /** @type {Error} */ (err);
}

// The four effort modes the server orchestration understands.
/** @type {string[]} */
var EFFORT_MODES = ["auto", "low", "balanced", "deep"];

// Canonical agency role id -> flat I18n key in locales/{en,tr}.json.
/** @type {Record<string, string>} */
var ROLE_I18N_KEYS = {
  "creative-director": "role.creativeDirector",
  creativeDirector: "role.creativeDirector",
  "brand-strategist": "role.brandStrategist",
  brandStrategist: "role.brandStrategist",
  copywriter: "role.copywriter",
  "art-director": "role.artDirector",
  artDirector: "role.artDirector",
  "motion-designer": "role.motionDesigner",
  motionDesigner: "role.motionDesigner",
  "brand-guardian": "role.brandGuardian",
  brandGuardian: "role.brandGuardian"
};

/** @type {Record<string, number>} */
var IMAGE_EXTS = {
  png: 1, jpg: 1, jpeg: 1, gif: 1, webp: 1, svg: 1, avif: 1, bmp: 1, ico: 1,
  tif: 1, tiff: 1, heic: 1, heif: 1
};
/** @type {Record<string, number>} */
var VIDEO_EXTS = {
  mp4: 1, webm: 1, mov: 1, m4v: 1, mkv: 1, avi: 1, mpg: 1, mpeg: 1
};
/** @type {Record<string, number>} */
var AUDIO_EXTS = {
  mp3: 1, wav: 1, ogg: 1, m4a: 1, flac: 1, aac: 1, opus: 1
};
/** Web deliverables keep only real page documents; code/CSS are not `web`. */
/** @type {Record<string, number>} */
var WEB_EXTS = { html: 1, htm: 1 };
/** @type {Record<string, number>} */
var DOCUMENT_EXTS = {
  pdf: 1, txt: 1, md: 1, doc: 1, docx: 1, xls: 1, xlsx: 1, ppt: 1, pptx: 1,
  csv: 1, rtf: 1, odt: 1, epub: 1
};
/** @type {Record<string, number>} */
var DECLARED_ASSET_KINDS = {
  image: 1, video: 1, audio: 1, web: 1, document: 1
};
/** Top-level result keys of the oc-media RPC contract (never wrapper metadata). */
/** @type {Record<string, number>} */
var RPC_RESULT_KEYS = {
  effortMode: 1,
  resolvedDirectorVariant: 1,
  directorId: 1,
  configPaths: 1,
  roles: 1,
  activeWorkers: 1,
  recentPreviews: 1,
  appliedModel: 1,
  warning: 1,
  workspaceRoot: 1,
  assets: 1,
  ok: 1,
  normalizedPath: 1,
  compareWithPath: 1,
  error: 1
};

/** Classify a path by extension. @param {string} path @returns {string} */
function classifyPath(path) {
  if (!path) return "other";
  var clean = String(path).split(/[?#]/)[0];
  var dot = clean.lastIndexOf(".");
  if (dot < 0 || dot === clean.length - 1) return "other";
  var ext = clean.slice(dot + 1).toLowerCase();
  if (IMAGE_EXTS[ext]) return "image";
  if (VIDEO_EXTS[ext]) return "video";
  if (AUDIO_EXTS[ext]) return "audio";
  if (WEB_EXTS[ext]) return "web";
  if (DOCUMENT_EXTS[ext]) return "document";
  return "other";
}

/** @param {any} value @param {(key: string) => string} [translate] @returns {string} */
function errorText(value, translate) {
  var fallback = translate ? translate("error.unknown") : "Unknown error";
  if (!value) return fallback;
  if (typeof value === "string") return value;
  if (value.message) return String(value.message);
  try {
    return String(value);
  } catch (ignored) {
    return fallback;
  }
}

/** @param {string} path @returns {string} */
function baseName(path) {
  var parts = String(path || "").split(/[\\/]/);
  return parts.length ? parts[parts.length - 1] : String(path || "");
}

/** @param {string} path @returns {boolean} */
function isUrlLike(path) {
  return /^https?:\/\//i.test(String(path || ""));
}

/** Path from a server asset row (string row or object row). @param {any} asset @returns {string} */
function assetPathOf(asset) {
  if (typeof asset === "string") return asset;
  if (!asset || typeof asset !== "object") return "";
  return String(asset.path || asset.file || asset.relativePath || asset.name || "");
}

/** @param {any} asset @returns {string} */
function assetKindOf(asset) {
  var path = assetPathOf(asset);
  var declared = "";
  if (asset && typeof asset === "object") {
    declared = String(asset.kind || asset.type || "").toLowerCase();
  }
  if (DECLARED_ASSET_KINDS[declared]) return declared;
  return classifyPath(path);
}

/** @param {any} asset @returns {string} */
function assetLabelOf(asset) {
  if (asset && typeof asset === "object" && asset.label) return String(asset.label);
  if (asset && typeof asset === "object" && asset.title) return String(asset.title);
  return baseName(assetPathOf(asset));
}

/** Unwrap the HTTP RPC `{ output: ... }` envelope when present. @param {any} body @returns {any} */
function unwrapEnvelope(body) {
  var current = body;
  for (var depth = 0; depth < 4; depth += 1) {
    if (!current || typeof current !== "object" || Array.isArray(current)) break;
    if (!Object.prototype.hasOwnProperty.call(current, "output")) break;
    var inner = current.output;
    if (!inner || typeof inner !== "object") break;
    var hasResultKey = Object.keys(RPC_RESULT_KEYS).some(function (key) {
      return Object.prototype.hasOwnProperty.call(current, key);
    });
    if (hasResultKey) break;
    current = inner;
  }
  return current;
}

/** Extract a structured error message. @param {any} response @param {(key: string) => string} [translate] @returns {string} */
function responseErrorText(response, translate) {
  var body = response && response.json;
  if (body && typeof body === "object") {
    if (body.message) return errorText(body.message, translate);
    if (body.error) return errorText(body.error, translate);
  }
  if (typeof body === "string" && body) return body;
  if (response && typeof response.error === "string" && response.error) return response.error;
  if (response && typeof response.text === "string" && response.text) return response.text;
  return translate ? translate("error.serverRequestFailed") : "Server request failed";
}

/** @template T @param {any} response @param {(key: string) => string} [translate] @returns {T} */
function unwrapResponse(response, translate) {
  if (!response || typeof response !== "object") {
    throw serverError(
      translate ? translate("error.emptyResponse") : "Empty server response",
      null
    );
  }
  if (!response.ok) {
    throw serverError(responseErrorText(response, translate), response);
  }
  if (response.json !== undefined && response.json !== null) {
    return /** @type {T} */ (unwrapEnvelope(response.json));
  }
  if (typeof response.text === "string" && response.text) {
    try {
      return /** @type {T} */ (unwrapEnvelope(JSON.parse(response.text)));
    } catch (ignored) {
      return /** @type {T} */ (/** @type {any} */ (response.text));
    }
  }
  return /** @type {T} */ (/** @type {any} */ (response.json));
}

/**
 * Resolve `{ directory, server }` options for `Server.RpcAsync` from the
 * active session so project-local plugins route to the session's workspace
 * instead of the server's default location.
 * @param {(name: string) => any} svc
 * @param {any} state
 * @param {string} [sessionID]
 * @returns {{ directory?: string; server?: string } | undefined}
 */
function resolveRpcOptions(svc, state, sessionID) {
  var sid = String(sessionID || (state && state.sessionId) || "").trim();
  var session = null;
  try {
    var sessions = svc("Sessions");
    if (sessions) {
      if (sid && typeof sessions.Get === "function") session = sessions.Get(sid);
      if (!session && typeof sessions.Routed === "function") {
        var routed = sessions.Routed();
        if (routed && (!sid || String(routed.id || "") === sid)) session = routed;
      }
    }
  } catch (ignored) { /* fall back to cached session metadata */ }

  var directory = String(
    (session && session.directory) || (state && state.sessionDirectory) || ""
  ).trim();
  var server = String(
    (session && session.serverId) || (state && state.sessionServer) || ""
  ).trim();
  if (!server) {
    try {
      var servers = svc("Servers");
      if (servers && typeof servers.Current === "function") {
        server = String(servers.Current() || "").trim();
      }
    } catch (ignored) { /* default server */ }
  }

  /** @type {{ directory?: string; server?: string }} */
  var options = {};
  if (directory) options.directory = directory;
  if (server) options.server = server;
  return options.directory || options.server ? options : undefined;
}

/**
 * Typed wrappers over the shared server RPC contract:
 *   getState({ sessionID })      setEffort({ sessionID, mode })
 *   listAssets({ sessionID?, kind?, limit? })
 *   requestPreview({ sessionID, path, mode, compareWith? })
 * @param {any} server ServerService from ctx.GetService("Server")
 * @param {(sessionID?: string) => { directory?: string; server?: string } | undefined} [getOptions]
 * @param {(key: string) => string} [translate]
 * @returns {any}
 */
function createRpc(server, getOptions, translate) {
  /**
   * @param {string} method
   * @param {any} input
   * @param {any} options
   * @returns {Promise<any>}
   */
  function invoke(method, input, options) {
    if (options) return Promise.resolve(server.RpcAsync(RPC_ID, method, input, options));
    return Promise.resolve(server.RpcAsync(RPC_ID, method, input));
  }

  /**
   * @param {string} method
   * @param {any} input
   * @param {string} [sessionID]
   * @returns {Promise<any>}
   */
  function call(method, input, sessionID) {
    var options = typeof getOptions === "function" ? getOptions(sessionID) : undefined;
    var reqOptions = options && (options.directory || options.server) ? options : undefined;
    var first;
    try {
      first = invoke(method, input, reqOptions);
    } catch (err) {
      first = Promise.reject(err);
    }
    /** @returns {any} */
    function retryOptionsFor() {
      return reqOptions && reqOptions.server ? { server: reqOptions.server } : undefined;
    }
    return first.then(function (response) {
      if (reqOptions && reqOptions.directory && response && response.ok === false && responseIsRpcUnavailable(response)) {
        // Globally registered server plugins bind to another directory; Server
        // already routes to the active session's server, so retry without it.
        return invoke(method, input, retryOptionsFor());
      }
      return response;
    }, function (err) {
      var message = String(err && err.message ? err.message : err || "");
      if (reqOptions && reqOptions.directory && /rpc[._\s-]?unavailable/i.test(message)) {
        return invoke(method, input, retryOptionsFor());
      }
      throw err;
    }).then(function (response) {
      return unwrapResponse(response, translate);
    });
  }
  return {
    /**
     * @param {string} sessionID
     * @returns {Promise<any>}
     */
    getState: function (sessionID) {
      return call("getState", { sessionID: sessionID }, sessionID);
    },
    /**
     * @param {string} sessionID
     * @param {string} mode
     * @returns {Promise<any>}
     */
    setEffort: function (sessionID, mode) {
      return call("setEffort", { sessionID: sessionID, mode: mode }, sessionID);
    },
    /**
     * @param {any} input
     * @returns {Promise<any>}
     */
    listAssets: function (input) {
      var payload = input || {};
      return call("listAssets", payload, payload.sessionID);
    },
    /**
     * @param {any} input
     * @returns {Promise<any>}
     */
    requestPreview: function (input) {
      var payload = input || {};
      return call("requestPreview", payload, payload.sessionID);
    }
  };
}

/**
 * Fresh per-window studio state. Plain data only, so it can round-trip
 * through ctx.BindHotState across hot reloads.
 * @returns {any}
 */
function createInitialState() {
  return {
    sessionId: "",
    sessionDirectory: "",
    sessionServer: "",
    effortMode: "auto",
    appliedModel: "",
    directorId: "",
    resolvedDirectorVariant: "",
    configPaths: null,
    roles: [],
    customRoles: [],
    activeWorkers: [],
    recentPreviews: [],
    assets: [],
    workspaceRoot: "",
    assetKind: "all",
    tab: "preview",
    previewPath: "",
    compareA: "",
    compareB: "",
    compareSplit: 0,
    videoId: null,
    videoSrc: "",
    videoRate: 1,
    videoMuted: false,
    audioPlaying: false,
    audioPath: "",
    clipboardImage: null,
    embedId: null,
    embedUrl: "",
    loading: false,
    assetsLoading: false,
    error: "",
    refreshedAt: 0
  };
}

/**
 * Normalize server worker rows (strings or loose objects) for the Team tab.
 * @param {any} rows
 * @returns {any[]}
 */
function normalizeWorkers(rows) {
  if (!Array.isArray(rows)) return [];
  return rows.map(function (row) {
    if (typeof row === "string") return { id: row, label: row, status: "active" };
    var r = /** @type {any} */ (row || {});
    return {
      id: String(r.id || r.role || r.name || ""),
      label: String(r.label || r.name || r.role || r.id || ""),
      role: String(r.role || r.id || ""),
      status: String(r.status || r.state || "active")
    };
  }).filter(function (w) { return w.id || w.label; });
}

/**
 * Normalize server role rows, resolving canonical ids to localized names.
 * @param {any} rows
 * @param {(key: string) => string} translate
 * @returns {any[]}
 */
function normalizeRoles(rows, translate) {
  if (!Array.isArray(rows)) return [];
  return rows.map(function (row) {
    if (typeof row === "string") {
      var key = ROLE_I18N_KEYS[row];
      return {
        id: row,
        label: key ? translate(key) : row,
        custom: !key,
        disabled: false
      };
    }
    var r = /** @type {any} */ (row || {});
    var id = String(r.id || r.role || r.name || "");
    var known = ROLE_I18N_KEYS[id];
    return {
      id: id,
      label: known ? translate(known) : String(r.label || r.name || id),
      custom: !known,
      disabled: Boolean(r.disabled)
    };
  }).filter(function (r) { return r.id || r.label; });
}

module.exports = {
  RPC_ID: RPC_ID,
  EFFORT_MODES: EFFORT_MODES,
  ROLE_I18N_KEYS: ROLE_I18N_KEYS,
  classifyPath: classifyPath,
  isUrlLike: isUrlLike,
  baseName: baseName,
  assetPathOf: assetPathOf,
  assetKindOf: assetKindOf,
  assetLabelOf: assetLabelOf,
  errorText: errorText,
  unwrapResponse: unwrapResponse,
  resolveRpcOptions: resolveRpcOptions,
  createRpc: createRpc,
  createInitialState: createInitialState,
  normalizeWorkers: normalizeWorkers,
  normalizeRoles: normalizeRoles
};
