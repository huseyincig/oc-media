"use strict";
// Shared OC-Studio primitives: server RPC client, path classification,
// state factory, error/envelope helpers and server row normalizers.
// Self-contained (no require) so bare-VM unit tests can load this module.

var RPC_ID = "oc-studio";
/** @type {string[]} */
var EFFORT_MODES = ["auto", "low", "balanced", "deep"];
/** @type {Record<string, string>} */
var ROLE_I18N_KEYS = {
  "creative-director": "role.creativeDirector", creativeDirector: "role.creativeDirector",
  "brand-strategist": "role.brandStrategist", brandStrategist: "role.brandStrategist",
  copywriter: "role.copywriter",
  "art-director": "role.artDirector", artDirector: "role.artDirector",
  "motion-designer": "role.motionDesigner", motionDesigner: "role.motionDesigner",
  "brand-guardian": "role.brandGuardian", brandGuardian: "role.brandGuardian",
  "creative-lab-seat": "role.creativeLabSeat"
};
/** @type {Record<string, number>} */
var IMAGE_EXTS = {
  png: 1, jpg: 1, jpeg: 1, gif: 1, webp: 1, svg: 1, avif: 1, bmp: 1, ico: 1,
  tif: 1, tiff: 1, heic: 1, heif: 1, xcf: 1, kra: 1, psd: 1, ai: 1
};
/** @type {Record<string, number>} */
var VIDEO_EXTS = {
  mp4: 1, webm: 1, mov: 1, m4v: 1, mkv: 1, avi: 1, mpg: 1, mpeg: 1,
  aep: 1, prproj: 1, fcpxml: 1
};
/** @type {Record<string, number>} */
var PLAYABLE_VIDEO_EXTS = { mp4: 1, webm: 1, mov: 1, m4v: 1, mkv: 1, ogv: 1 };
/** @type {Record<string, number>} */
var AUDIO_EXTS = { mp3: 1, wav: 1, ogg: 1, m4a: 1, flac: 1, aac: 1, opus: 1 };
/** @type {Record<string, number>} */
var WEB_EXTS = { html: 1, htm: 1 };
/** @type {Record<string, number>} */
var MASTER_EXTS = { xcf: 1, kra: 1, psd: 1, ai: 1 };
/** @type {Record<string, number>} */
var DOCUMENT_EXTS = {
  pdf: 1, txt: 1, md: 1, doc: 1, docx: 1, xls: 1, xlsx: 1, ppt: 1, pptx: 1,
  csv: 1, rtf: 1, odt: 1, epub: 1, srt: 1, ass: 1, vtt: 1, json: 1, xml: 1
};
/** Shared text-previewable extension list used by docs, media actions and inspect. @type {Record<string, number>} */
var TEXT_PREVIEW_EXTS = {
  md: 1, json: 1, xml: 1, fcpxml: 1, srt: 1, ass: 1, vtt: 1, txt: 1, csv: 1, yaml: 1, yml: 1
};
/** @type {Record<string, number>} */
var DECLARED_ASSET_KINDS = { image: 1, video: 1, audio: 1, web: 1, document: 1, master: 1 };
/** @type {Record<string, number>} */
var RPC_RESULT_KEYS = {
  effortMode: 1, resolvedDirectorVariant: 1, directorId: 1, configPaths: 1, roles: 1,
  activeWorkers: 1, workerDetails: 1, activity: 1, brandSummary: 1, toolHealth: 1,
  recentPreviews: 1, appliedModel: 1, warning: 1, workspaceRoot: 1, assets: 1,
  projects: 1, sharedLibraryDir: 1, activeProject: 1,
  ok: 1, normalizedPath: 1, compareWithPath: 1, error: 1
};

/** @param {any} value @returns {boolean} */
function mentionsRpcUnavailable(value) {
  if (!value) return false;
  if (typeof value === "string") return /rpc[._\s-]?unavailable/i.test(value);
  if (typeof value !== "object") return false;
  return mentionsRpcUnavailable(value.error) || mentionsRpcUnavailable(value.message) || mentionsRpcUnavailable(value.code);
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
  var err = /** @type {any} */ (new Error(message));
  var status = response && typeof response.status === "number" ? response.status : 0;
  err.status = status;
  err.rpcUnavailable = responseIsRpcUnavailable(response);
  err.transient = status === 0 || status === 404 || status === 408 || status === 429 || status >= 500 || err.rpcUnavailable;
  return /** @type {Error} */ (err);
}
/** @param {any} value @param {(key: string) => string} [translate] @returns {string} */
function errorText(value, translate) {
  var fallback = translate ? translate("error.unknown") : "Unknown error";
  if (!value) return fallback;
  if (typeof value === "string") return value;
  if (value.message) return String(value.message);
  try { return String(value); } catch (ignored) { return fallback; }
}
/** Unwrap the HTTP RPC `{ output: ... }` envelope when present. @param {any} body @returns {any} */
function unwrapEnvelope(body) {
  var current = body;
  for (var depth = 0; depth < 4; depth += 1) {
    if (!current || typeof current !== "object" || Array.isArray(current)) break;
    if (!Object.prototype.hasOwnProperty.call(current, "output")) break;
    var inner = current.output;
    if (!inner || typeof inner !== "object") break;
    var hasResultKey = Object.keys(RPC_RESULT_KEYS).some(function (/** @type {string} */ key) {
      return Object.prototype.hasOwnProperty.call(current, key);
    });
    if (hasResultKey) break;
    current = inner;
  }
  return current;
}
/** @param {any} response @param {(key: string) => string} [translate] @returns {string} */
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
    throw serverError(translate ? translate("error.emptyResponse") : "Empty server response", null);
  }
  if (!response.ok) throw serverError(responseErrorText(response, translate), response);
  if (response.json !== undefined && response.json !== null) return /** @type {T} */ (unwrapEnvelope(response.json));
  if (typeof response.text === "string" && response.text) {
    try { return /** @type {T} */ (unwrapEnvelope(JSON.parse(response.text))); } catch (ignored) {
      return /** @type {T} */ (/** @type {any} */ (response.text));
    }
  }
  return /** @type {T} */ (/** @type {any} */ (response.json));
}
/** @param {any} err @returns {boolean} */
function isRetryableError(err) {
  if (!err) return false;
  if (err.rpcUnavailable || err.transient) return true;
  var status = typeof err.status === "number" ? err.status : -1;
  if (status === 0 || status === 404 || status === 408 || status === 429 || status >= 500) return true;
  var message = String(err.message || err).toLowerCase();
  if (message.indexOf("rpc.unavailable") >= 0 || message.indexOf("rpc unavailable") >= 0) return true;
  return /(empty server response|server request failed|failed to fetch|econnrefused|econnreset|network|offline|timed? ?out|not connected|starting)/.test(message);
}
/** @param {string} path @returns {string} */
function extensionOf(path) {
  if (!path) return "";
  var clean = String(path).split(/[?#]/)[0];
  var dot = clean.lastIndexOf(".");
  if (dot < 0 || dot === clean.length - 1) return "";
  return clean.slice(dot + 1).toLowerCase();
}
/** @param {string} path @returns {boolean} */
function isPlayableVideoPath(path) { return Boolean(PLAYABLE_VIDEO_EXTS[extensionOf(path)]); }
/** @param {string} path @returns {boolean} */
function isTextPreviewPath(path) { return Boolean(TEXT_PREVIEW_EXTS[extensionOf(path)]); }
/** Classify a path by extension. @param {string} path @returns {string} */
function classifyPath(path) {
  var ext = extensionOf(path);
  if (!ext) return "other";
  if (MASTER_EXTS[ext]) return "master";
  if (IMAGE_EXTS[ext]) return "image";
  if (VIDEO_EXTS[ext]) return "video";
  if (AUDIO_EXTS[ext]) return "audio";
  if (WEB_EXTS[ext]) return "web";
  if (DOCUMENT_EXTS[ext]) return "document";
  return "other";
}
/** @param {string} path @returns {boolean} */
function isMasterFile(path) { return Boolean(MASTER_EXTS[extensionOf(path)]); }
/** @param {string} path @returns {string} */
function baseName(path) {
  var parts = String(path || "").split(/[\\/]/);
  return parts.length ? parts[parts.length - 1] : String(path || "");
}
/** @param {string} path @returns {boolean} */
function isUrlLike(path) { return /^https?:\/\//i.test(String(path || "")); }
/** @param {string} [path] @returns {string} */
function normalizedWorkspacePath(path) {
  var value = String(path || "").trim().replace(/\\/g, "/");
  while (value.indexOf("./") === 0) value = value.slice(2);
  return value.replace(/\/+$/, "");
}
/** @param {any} state @returns {string} */
function workspaceScopeKey(state) {
  if (!state || typeof state !== "object") return "";
  var root = String(state.workspaceRoot || state.sessionDirectory || "").trim();
  return root ? normalizedWorkspacePath(root) : "";
}
/** @param {any} state @param {string} path @returns {string} */
function workspaceCacheKey(state, path) {
  var target = String(path || "");
  var scope = workspaceScopeKey(state);
  return scope ? scope + "::" + target : target;
}
/** @param {any} roots @returns {any[]} */
function rootListOf(roots) {
  if (Array.isArray(roots)) return roots;
  if (roots && typeof roots === "object") return [roots.workspaceRoot, roots.sessionDirectory];
  return [roots];
}
/**
 * Relativize a workspace path against workspaceRoot/sessionDirectory roots.
 * Normalizes slashes and matches Windows drive/UNC prefixes case-insensitively.
 * @param {string} path
 * @param {any} roots workspace root string, state object, or array of roots
 * @returns {string}
 */
function relativizeWorkspacePath(path, roots) {
  var raw = String(path || "").trim();
  if (!raw || isUrlLike(raw)) return raw;
  var normalized = normalizedWorkspacePath(raw);
  if (!normalized) return normalized;
  var list = rootListOf(roots);
  for (var index = 0; index < list.length; index += 1) {
    var rootRaw = String(list[index] || "").trim();
    if (!rootRaw || isUrlLike(rootRaw)) continue;
    var root = normalizedWorkspacePath(rootRaw);
    if (!root) {
      if (normalized.charAt(0) === "/" && rootRaw.replace(/\\/g, "/").replace(/\/+$/, "") === "") {
        return normalized.replace(/^\/+/, "");
      }
      continue;
    }
    var windows = /^[A-Za-z]:/.test(root) || /^[A-Za-z]:/.test(normalized) || root.indexOf("//") === 0 || normalized.indexOf("//") === 0;
    var left = windows ? normalized.toLowerCase() : normalized;
    var right = windows ? root.toLowerCase() : root;
    if (left.length > right.length && left.indexOf(right) === 0 && left.charAt(right.length) === "/") {
      return normalized.slice(root.length + 1);
    }
  }
  return normalized;
}
/**
 * Detect a workspace-relative top-level brand scope path (`brand/...` or `assets/...`).
 * @param {string} normalized
 * @returns {string}
 */
function topLevelProjectScope(normalized) {
  var path = String(normalized || "");
  return path.indexOf("brand/") === 0 || path.indexOf("assets/") === 0 ? "__brand__" : "";
}
/** Project slug encoded in a workspace-relative path (`projects/<id>/...`). @param {string} path @param {any} [roots] @returns {string} */
function projectOfPath(path, roots) {
  var target = roots !== undefined ? relativizeWorkspacePath(path, roots) : normalizedWorkspacePath(path);
  var match = /^projects\/([^/]+)(?:\/|$)/.exec(target);
  return match ? match[1] : "";
}
/** Project scope derived only from the workspace-relative path. @param {any} asset @param {any} [roots] @returns {string} */
function assetProjectOf(asset, roots) {
  var path = roots !== undefined ? relativizeWorkspacePath(assetPathOf(asset), roots) : normalizedWorkspacePath(assetPathOf(asset));
  var derived = projectOfPath(path);
  if (derived) return derived;
  return topLevelProjectScope(path);
}
/**
 * Whether a workspace-relative path belongs to a project scope. `"all"` matches
 * everything; `"__brand__"` matches top-level `brand/` and `assets/` only;
 * other scopes match `projects/<id>/...` paths. Callers relativize absolute
 * paths against `state.workspaceRoot` / `state.sessionDirectory` first.
 * @param {string} projectId
 * @param {string} path
 * @returns {boolean}
 */
function pathInProjectScope(projectId, path) {
  var scope = String(projectId || "all").trim() || "all";
  if (scope === "all") return true;
  var normalized = normalizedWorkspacePath(path);
  if (!normalized) return false;
  if (scope === "__brand__") return Boolean(topLevelProjectScope(normalized));
  return projectOfPath(normalized) === scope;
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
  if (asset && typeof asset === "object") declared = String(asset.kind || asset.type || "").toLowerCase();
  if (DECLARED_ASSET_KINDS[declared]) return declared;
  return classifyPath(path);
}
/** @param {any} asset @returns {string} */
function assetLabelOf(asset) {
  if (asset && typeof asset === "object" && asset.label) return String(asset.label);
  if (asset && typeof asset === "object" && asset.title) return String(asset.title);
  return baseName(assetPathOf(asset));
}
/**
 * @param {(name: string) => any} svc
 * @param {any} state
 * @param {string} [sessionID]
 * @returns {{ directory?: string; server?: string } | undefined}
 */
function resolveRpcOptions(svc, state, sessionID) {
  var explicitSid = String(sessionID || "").trim();
  var stateSid = String((state && state.sessionId) || "").trim();
  var sid = explicitSid || stateSid;
  var explicitOther = Boolean(explicitSid && explicitSid !== stateSid);
  var session = null;
  try {
    var sessions = svc("Sessions");
    if (sessions) {
      if (sid && typeof sessions.Get === "function") session = sessions.Get(sid);
      if (!session && typeof sessions.Routed === "function") {
        var routed = sessions.Routed();
        var routedId = routed && routed.id ? String(routed.id) : "";
        var routedParent = routed && (routed.parentId || routed.parentID) ? String(routed.parentId || routed.parentID) : "";
        if (routed && (!sid || routedId === sid || routedParent === sid)) session = routed;
      }
    }
  } catch (ignored) { /* cached session metadata */ }
  if (explicitOther && !session) return undefined;
  var directory = String((session && session.directory) || (!explicitOther && state && state.sessionDirectory) || "").trim();
  var server = String((session && session.serverId) || (!explicitOther && state && state.sessionServer) || "").trim();
  if (!server) {
    try {
      var servers = svc("Servers");
      if (servers && typeof servers.Current === "function") server = String(servers.Current() || "").trim();
    } catch (ignored) { /* default server */ }
  }
  /** @type {{ directory?: string; server?: string }} */
  var options = {};
  if (directory) options.directory = directory;
  if (server) options.server = server;
  return options.directory || options.server ? options : undefined;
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
      if (reqOptions && reqOptions.directory && response && response.ok === false && responseIsRpcUnavailable(response)) {
        return invoke(method, input, retryOptionsFor());
      }
      return response;
    }, function (/** @type {any} */ err) {
      var message = String(err && err.message ? err.message : err || "");
      if (reqOptions && reqOptions.directory && /rpc[._\s-]?unavailable/i.test(message)) {
        return invoke(method, input, retryOptionsFor());
      }
      throw err;
    }).then(function (/** @type {any} */ response) { return unwrapResponse(response, translate); });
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
    requestPreview: function (input) { var payload = input || {}; return call("requestPreview", payload, payload.sessionID); }
  };
}
/** @returns {any} */
function createInitialState() {
  return {
    sessionId: "", sessionDirectory: "", sessionServer: "", effortMode: "auto", appliedModel: "",
    directorId: "", resolvedDirectorVariant: "", configPaths: null, roles: [], customRoles: [],
    activeWorkers: [], workerDetails: [], activity: [], brandSummary: null, toolHealth: [],
    projects: [], activeProject: "all", sharedLibraryDir: "",
    recentPreviews: [], assets: [], assetsTotalCount: 0, assetsTotalScope: { kind: "all", project: "all" }, assetsProjectTotals: {}, assetsTruncated: false, workspaceRoot: "", assetKind: "all", assetFolder: "all",
    tab: "preview", previewPath: "", selectedAssetPath: "", selectedWorkerId: "",
    compareA: "", compareB: "", compareSplit: 0, compareRatio: 0.5, textPreviews: {},
    compareMode: "split", compareCurtainRatio: 0.5, compareCurtain: 0.5, compareZoom: "fit", compareSafeZone: "off",
    inspectTabs: {}, inspectTarget: null, inspectOpen: false, videoId: null, videoSrc: "",
    videoRate: 1, videoMuted: false, audioPlaying: false, audioPath: "", audioTimer: null,
    clipboardImage: null, embedId: null, embedUrl: "", toolEmbedMeta: {}, loading: false, assetsLoading: false,
    error: "", refreshedAt: 0
  };
}
/** @param {any} rows @returns {any[]} */
function normalizeWorkers(rows) {
  if (!Array.isArray(rows)) return [];
  return rows.map(function (/** @type {any} */ row) {
    if (typeof row === "string") return { id: row, label: row, status: "active" };
    var r = /** @type {any} */ (row || {});
    return {
      id: String(r.id || r.role || r.name || ""), label: String(r.label || r.name || r.role || r.id || ""),
      role: String(r.role || r.id || ""), status: String(r.status || r.state || "active")
    };
  }).filter(function (/** @type {any} */ w) { return w.id || w.label; });
}
/** @param {any} rows @param {(key: string) => string} translate @returns {any[]} */
function normalizeRoles(rows, translate) {
  if (!Array.isArray(rows)) return [];
  return rows.map(function (/** @type {any} */ row) {
    if (typeof row === "string") {
      var key = ROLE_I18N_KEYS[row];
      return { id: row, label: key ? translate(key) : row, custom: !key, disabled: false };
    }
    var r = /** @type {any} */ (row || {});
    var id = String(r.id || r.role || r.name || "");
    var known = ROLE_I18N_KEYS[id];
    return {
      id: id, label: known ? translate(known) : String(r.label || r.name || id),
      custom: !known, disabled: Boolean(r.disabled)
    };
  }).filter(function (/** @type {any} */ r) { return r.id || r.label; });
}
module.exports = {
  RPC_ID: RPC_ID, RPC_RESULT_KEYS: RPC_RESULT_KEYS, EFFORT_MODES: EFFORT_MODES, ROLE_I18N_KEYS: ROLE_I18N_KEYS,
  TEXT_PREVIEW_EXTS: TEXT_PREVIEW_EXTS, PLAYABLE_VIDEO_EXTS: PLAYABLE_VIDEO_EXTS,
  classifyPath: classifyPath, isMasterFile: isMasterFile, isUrlLike: isUrlLike, baseName: baseName,
  isPlayableVideoPath: isPlayableVideoPath, isTextPreviewPath: isTextPreviewPath,
  assetPathOf: assetPathOf, assetKindOf: assetKindOf, assetLabelOf: assetLabelOf,
  normalizedWorkspacePath: normalizedWorkspacePath, relativizeWorkspacePath: relativizeWorkspacePath,
  workspaceScopeKey: workspaceScopeKey, workspaceCacheKey: workspaceCacheKey,
  projectOfPath: projectOfPath, assetProjectOf: assetProjectOf, pathInProjectScope: pathInProjectScope,
  mentionsRpcUnavailable: mentionsRpcUnavailable, responseIsRpcUnavailable: responseIsRpcUnavailable,
  serverError: serverError, errorText: errorText, unwrapEnvelope: unwrapEnvelope,
  responseErrorText: responseErrorText, unwrapResponse: unwrapResponse, isRetryableError: isRetryableError,
  resolveRpcOptions: resolveRpcOptions, createRpc: createRpc, createInitialState: createInitialState,
  normalizeWorkers: normalizeWorkers, normalizeRoles: normalizeRoles
};
