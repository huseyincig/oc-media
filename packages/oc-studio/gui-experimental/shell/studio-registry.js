"use strict";
// Studio extension registry and clean oc-studio.studio.v1 contract facade.
// Seven ordered slots are owned here; external callbacks are always isolated.
var redact = require("./studio-registry-redact.js");
var workspacePath = require("./workspace-path.js");
var CONTRACT_V1 = "oc-studio.studio.v1";
var CONTRACT_FALLBACK = "oc-studio.studio";
var clonePlain = redact.clonePlain;
var redactSnapshot = redact.redactSnapshot;
/** @type {Record<string, number>} */
var RESERVED_IDS = { preview: 1, compare: 1, assets: 1, team: 1, image: 1, video: 1, audio: 1, web: 1, master: 1, text: 1, hyperframes: 1, makemyclip: 1 };
/** @param {any} host @param {string} message @param {any} error */
function logToHost(host, message, error) {
  try {
    if (host && typeof host.logError === "function") { host.logError(message, error); return; }
    if (host && typeof host.svc === "function") {
      var consoleSvc = host.svc("Console");
      if (consoleSvc && typeof consoleSvc.Error === "function") consoleSvc.Error(String(message || "OC-Studio error"), error);
    }
  } catch (ignored) { /* logging must never break Studio */ }
}
/** @param {any} host @param {string} name @param {any[]} args @param {any} fallback @returns {any} */
function safeCall(host, name, args, fallback) {
  if (!host || typeof host[name] !== "function") return fallback;
  try { return host[name].apply(host, args); } catch (ignored) { return fallback; }
}
/** @param {any} host @param {string} name @param {any[]} args @param {any} fallback @returns {Promise<any>} */
function promiseCall(host, name, args, fallback) {
  if (!host || typeof host[name] !== "function") return Promise.resolve(fallback);
  try { return Promise.resolve(host[name].apply(host, args)); } catch (ignored) { return Promise.resolve(fallback); }
}
/** @param {any} host @param {any} id @returns {boolean} */
function isKnownSubagent(host, id) {
  var target = String(id || "");
  if (!target) return false;
  var state = host && host.state ? host.state : {};
  var details = Array.isArray(state.workerDetails) ? state.workerDetails : [];
  for (var index = 0; index < details.length; index += 1) {
    var row = details[index];
    if (row && typeof row === "object" && String(row.childSessionID || row.childSessionId || "") === target) return true;
  }
  return false;
}
/** @param {any} host @param {any} asset @param {any} options @param {boolean} [pinned] @returns {Promise<any>} */
function openAssetVia(host, asset, options, pinned) {
  var path = typeof asset === "string" ? asset : "";
  if (!path && asset && typeof asset === "object") path = String(asset.path || asset.file || asset.relativePath || "");
  path = path.trim();
  if (!path) return Promise.resolve({ ok: false, normalizedPath: "", error: "path is required" });
  var opts = options && typeof options === "object" ? options : (typeof options === "string" ? { mode: options } : {});
  var state = host && host.state ? host.state : {};
  var request = /** @type {any} */ ({
    sessionId: pinned ? String(state.sessionId || "") : String(opts.sessionId || state.sessionId || ""),
    path: path,
    mode: opts.mode ? String(opts.mode) : "studio"
  });
  if (pinned) {
    if (state.sessionDirectory) request.directory = String(state.sessionDirectory);
    if (state.sessionServer) request.serverId = String(state.sessionServer);
  } else {
    if (opts.directory || state.sessionDirectory) request.directory = String(opts.directory || state.sessionDirectory);
    if (opts.serverId) request.serverId = String(opts.serverId);
  }
  if (opts.compareWith) request.compareWith = String(opts.compareWith);
  if (opts.background) request.background = true;
  return promiseCall(host, "requestOpen", [request], { ok: false, normalizedPath: path });
}
/** @param {any} host @param {any} options @param {boolean} [pinned] @returns {Promise<any>} */
function refreshVia(host, options, pinned) {
  var state = host && host.state ? host.state : {};
  if (pinned) {
    return promiseCall(host, "refresh", [String(state.sessionId || ""),
      state.sessionDirectory ? String(state.sessionDirectory) : undefined,
      state.sessionServer ? String(state.sessionServer) : undefined], undefined);
  }
  var opts = options && typeof options === "object" ? options : (typeof options === "string" ? { sessionId: options } : {});
  var sid = String(opts.sessionId || state.sessionId || "");
  var directory = opts.directory !== undefined ? String(opts.directory || "") : (state.sessionDirectory ? String(state.sessionDirectory) : undefined);
  var serverId = opts.serverId !== undefined ? String(opts.serverId || "") : (state.sessionServer ? String(state.sessionServer) : undefined);
  return promiseCall(host, "refresh", [sid, directory, serverId], undefined);
}
/** @param {any} host @param {boolean} [internal] @returns {any} */
function createCuratedContext(host, internal) {
  var h = host || {};
  var pinned = !internal;
  function snapshot() { return pinned ? redactSnapshot(h.state) : clonePlain(h.state); }
  var ctx = /** @type {any} */ ({
    version: 1,
    getSnapshot: snapshot,
    /** @param {any} key @param {any} args @returns {any} */
    t: function (key, args) { return safeCall(h, "t", [key, args], typeof key === "string" ? key : ""); },
    /** @param {any} message @param {any} error */
    logError: function (message, error) { logToHost(h, message, error); },
    /** @param {any} options @returns {Promise<any>} */
    refresh: function (options) { return refreshVia(h, options, pinned); },
    /** @param {any} asset @param {any} options @returns {Promise<any>} */
    openAsset: function (asset, options) { return openAssetVia(h, asset, options, pinned); },
    /** @param {any} target @returns {any} */
    openInspect: function (target) {
      if (!pinned) return safeCall(h, "openInspect", [target], null);
      var safe = null;
      try { safe = workspacePath.confineInspectTarget(clonePlain(target), function (path) { return workspacePath.publicPathOf(h.state, path); }); } catch (ignored) { /* hostile target */ }
      return safe ? safeCall(h, "openInspect", [safe], null) : null;
    },
    closeInspect: function () { return safeCall(h, "closeInspect", [], undefined); },
    /** @param {any} path @returns {Promise<any>} */
    readTextPreview: function (path) {
      var safe = pinned ? workspacePath.publicPathOf(h.state, path) : path;
      if (pinned && !safe) return Promise.resolve({ path: String(path || ""), status: "error", ok: false, text: "", truncated: false, error: "Path is not available to extensions." });
      return promiseCall(h, "readTextPreview", [safe], null);
    },
    /** @param {any} id @returns {any} */
    openSubagentSession: function (id) {
      return pinned && !isKnownSubagent(h, id) ? null : safeCall(h, "openSubagentSession", [id], null);
    }
  });
  Object.defineProperty(ctx, "state", { enumerable: true, get: snapshot });
  if (internal) {
    ctx.host = h; ctx.editors = h.editors; ctx.changed = h.changed;
    ctx.fire = function () { return safeCall(h, "fire", [], undefined); };
    /** @param {any} request @returns {Promise<any>} */
    ctx.requestOpen = function (request) { return promiseCall(h, "requestOpen", [request], { ok: false }); };
    /** @param {string} name @returns {any} */
    ctx.svc = function (name) { return safeCall(h, "svc", [name], null); };
  }
  return ctx;
}
/** @param {any} def @returns {number} */
function orderOf(def) {
  if (def && typeof def.priority === "number" && Number.isFinite(def.priority)) return def.priority;
  if (def && typeof def.order === "number" && Number.isFinite(def.order)) return def.order;
  return 100;
}
/** @param {any[]} records @returns {any[]} */
function sortedRecords(records) {
  return records.slice().sort(function (a, b) {
    var diff = orderOf(a.def) - orderOf(b.def);
    return diff !== 0 ? diff : a.seq - b.seq;
  });
}
/** @param {any} slots @param {string} slotName @param {any} normalized @param {any} sequenceRef @param {() => void} notify @returns {any} */
function makeHandle(slots, slotName, normalized, sequenceRef, notify) {
  var list = slots[slotName];
  var existingIndex = -1;
  for (var index = 0; index < list.length; index += 1) {
    if (list[index].def.id === normalized.id) { existingIndex = index; break; }
  }
  var existing = existingIndex >= 0 ? list[existingIndex] : null;
  var record = { def: normalized, seq: existing ? existing.seq : (sequenceRef.value += 1) };
  if (existing) list[existingIndex] = record;
  else list.push(record);
  notify();
  var removed = false;
  function dispose() {
    if (removed) return;
    removed = true;
    var current = slots[slotName];
    var position = current.indexOf(record);
    if (position < 0) return;
    current.splice(position, 1);
    notify();
  }
  return { dispose: dispose, Withdraw: dispose };
}
/** @param {((...args: any[]) => void) | null | undefined} onChange @returns {any} */
function createStudioRegistry(onChange) {
  var listener = typeof onChange === "function" ? onChange : null;
  var sequenceRef = { value: 0 };
  var slots = /** @type {Record<string, any[]>} */ ({
    tabs: [], previewers: [], assetActions: [], inspectors: [], statusProviders: [],
    toolSurfaces: [], compareModes: []
  });
  /** @param {any} ctx @param {string} label @param {any} err */
  function logError(ctx, label, err) { logToHost(ctx, "OC-Studio: " + label + " callback failed", err); }
  function notify() { if (!listener) return; try { listener(); } catch (ignored) { /* listeners never break registration */ } }
  /** @param {any} def @param {string} method @returns {string} */
  function validId(def, method) {
    var id = def && typeof def === "object" && typeof def.id === "string" ? def.id.trim() : "";
    if (!id) throw new TypeError(method + ": id is required");
    return id;
  }
  /** @param {any} def @param {string} method @param {string[]} keys @returns {string} */
  function requireKey(def, method, keys) {
    for (var index = 0; index < keys.length; index += 1) {
      if (typeof def[keys[index]] === "function") return keys[index];
    }
    throw new TypeError(method + ": " + keys[0] + " must be a function");
  }
  /** @param {any} def @param {string} method @param {string[]} keys */
  function assertOptionalFunctions(def, method, keys) {
    keys.forEach(function (key) {
      if (def[key] !== undefined && def[key] !== null && typeof def[key] !== "function") {
        throw new TypeError(method + ": " + key + " must be a function");
      }
    });
  }
  /** @param {string} method @param {string} slotName @param {any} def @param {string[]} requiredKeys @param {string[]} optionalKeys @param {string} canonicalKey @returns {any} */
  function registerWith(method, slotName, def, requiredKeys, optionalKeys, canonicalKey) {
    if (!def || typeof def !== "object") throw new TypeError(method + ": definition object is required");
    var id = validId(def, method);
    var foundKey = requireKey(def, method, requiredKeys);
    assertOptionalFunctions(def, method, optionalKeys);
    var entry = /** @type {any} */ ({});
    Object.keys(def).forEach(function (key) { entry[key] = def[key]; });
    entry.id = id;
    if (canonicalKey && foundKey !== canonicalKey) entry[canonicalKey] = def[foundKey];
    return makeHandle(slots, slotName, entry, sequenceRef, notify);
  }
  /** @param {any} def @returns {any} */
  function registerTab(def) { return registerWith("registerTab", "tabs", def, ["render"], ["when", "badge", "onSelect"], "render"); }
  /** @param {any} def @returns {any} */
  function registerPreviewer(def) { return registerWith("registerPreviewer", "previewers", def, ["render", "renderPreview", "preview"], ["matches", "when"], "render"); }
  /** @param {any} def @returns {any} */
  function registerAssetAction(def) { return registerWith("registerAssetAction", "assetActions", def, ["run", "perform", "onSelect"], ["matches", "when"], "run"); }
  /** @param {any} def @returns {any} */
  function registerInspector(def) { return registerWith("registerInspector", "inspectors", def, ["render", "renderInspector"], ["matches", "when"], "render"); }
  /** @param {any} def @returns {any} */
  function registerStatusProvider(def) { return registerWith("registerStatusProvider", "statusProviders", def, ["provide", "get"], ["when"], "provide"); }
  /** @param {any} def @returns {any} */
  function registerToolSurface(def) {
    var method = "registerToolSurface";
    if (!def || typeof def !== "object") throw new TypeError(method + ": definition object is required");
    var id = validId(def, method);
    assertOptionalFunctions(def, method, ["launch", "stop", "readContext", "when"]);
    if (def.url !== undefined && def.url !== null && (typeof def.url !== "string" || !def.url.trim())) {
      throw new TypeError(method + ": url must be a non-empty string");
    }
    var hasUrl = typeof def.url === "string" && def.url.trim().length > 0;
    if (typeof def.launch !== "function" && !hasUrl) throw new TypeError(method + ": launch or url is required");
    var entry = /** @type {any} */ ({});
    Object.keys(def).forEach(function (key) { entry[key] = def[key]; });
    entry.id = id;
    if (hasUrl) entry.url = def.url.trim();
    return makeHandle(slots, "toolSurfaces", entry, sequenceRef, notify);
  }
  /** @param {any} def @returns {any} */
  function registerCompareMode(def) { return registerWith("registerCompareMode", "compareModes", def, ["render"], ["when"], "render"); }
  /** @param {any} ctx @returns {any[]} */
  function toolSurfacesFor(ctx) {
    var result = /** @type {any[]} */ ([]);
    sortedRecords(slots.toolSurfaces).forEach(function (record) {
      var def = record.def;
      if (typeof def.when === "function") {
        var allowed = false;
        try { allowed = Boolean(def.when(ctx)); } catch (err) { logError(ctx, "toolSurface.when", err); }
        if (!allowed) return;
      }
      result.push(def);
    });
    return result;
  }
  /** @param {any} ctx @returns {any[]} */
  function compareModesFor(ctx) {
    var result = /** @type {any[]} */ ([]);
    sortedRecords(slots.compareModes).forEach(function (record) {
      var def = record.def;
      if (typeof def.when === "function") {
        var allowed = false;
        try { allowed = Boolean(def.when(ctx)); } catch (err) { logError(ctx, "compareMode.when", err); }
        if (!allowed) return;
      }
      result.push(def);
    });
    return result;
  }
  /** @param {any} ctx @returns {any[]} */
  function tabsSorted(ctx) {
    var result = /** @type {any[]} */ ([]);
    sortedRecords(slots.tabs).forEach(function (record) {
      var def = record.def;
      if (typeof def.when === "function") {
        try { if (!def.when(ctx)) return; } catch (err) { logError(ctx, "tab.when", err); return; }
      }
      result.push(def);
    });
    return result;
  }
  /** @param {any} ctx @param {string} label @param {any} def @param {any} target @returns {boolean} */
  function matchesTarget(ctx, label, def, target) {
    var fn = typeof def.matches === "function" ? def.matches : (typeof def.when === "function" ? def.when : null);
    if (!fn) return true;
    try { return Boolean(fn(target, ctx)); } catch (err) { logError(ctx, label, err); return false; }
  }
  /** @param {any} asset @param {any} ctx @returns {any} */
  function previewerFor(asset, ctx) {
    var records = sortedRecords(slots.previewers);
    for (var index = 0; index < records.length; index += 1) {
      if (matchesTarget(ctx, "previewer.matches", records[index].def, asset)) return records[index].def;
    }
    return null;
  }
  /** @param {string} slotName @param {string} label @param {any} target @param {any} ctx @returns {any[]} */
  function filteredTargets(slotName, label, target, ctx) {
    var result = /** @type {any[]} */ ([]);
    sortedRecords(slots[slotName]).forEach(function (record) {
      if (matchesTarget(ctx, label, record.def, target)) result.push(record.def);
    });
    return result;
  }
  /** @param {any} asset @param {any} ctx @returns {any[]} */
  function actionsFor(asset, ctx) { return filteredTargets("assetActions", "assetAction.when", asset, ctx); }
  /** @param {any} target @param {any} ctx @returns {any[]} */
  function inspectorsFor(target, ctx) { return filteredTargets("inspectors", "inspector.when", target, ctx); }
  /** @param {any} item @param {string} providerId @param {number} index @returns {any} */
  function normalizeStatusItem(item, providerId, index) {
    if (item === null || item === undefined || item === false) return null;
    if (typeof item === "string") return { id: providerId + (index > 0 ? "-" + index : ""), text: item };
    if (typeof item !== "object") return null;
    var text = item.text !== undefined && item.text !== null ? item.text
      : (item.label !== undefined && item.label !== null ? item.label : "");
    if (text === "") return null;
    var out = /** @type {any} */ ({});
    Object.keys(item).forEach(function (key) {
      if (typeof item[key] !== "function") out[key] = item[key];
    });
    if (!out.id) out.id = providerId + (index > 0 ? "-" + index : "");
    out.text = String(text);
    return out;
  }
  /** @param {any} ctx @returns {any[]} */
  function statusStrip(ctx) {
    var items = /** @type {any[]} */ ([]);
    sortedRecords(slots.statusProviders).forEach(function (record) {
      var def = record.def;
      if (typeof def.when === "function") {
        var allowed = false;
        try { allowed = Boolean(def.when(ctx)); } catch (err) { logError(ctx, "statusProvider.when", err); }
        if (!allowed) return;
      }
      var provided = null;
      try { provided = def.provide(ctx); } catch (err) {
        logError(ctx, "statusProvider.provide", err);
        return;
      }
      if (provided === null || provided === undefined) return;
      (Array.isArray(provided) ? provided : [provided]).forEach(function (item, index) {
        var normalized = normalizeStatusItem(item, def.id, index);
        if (normalized) items.push(normalized);
      });
    });
    return items;
  }
  var api = /** @type {any} */ ({
    registerTab: registerTab,
    registerPreviewer: registerPreviewer,
    registerAssetAction: registerAssetAction,
    registerInspector: registerInspector,
    registerStatusProvider: registerStatusProvider,
    registerToolSurface: registerToolSurface,
    registerCompareMode: registerCompareMode,
    tabsSorted: tabsSorted,
    previewerFor: previewerFor,
    actionsFor: actionsFor,
    inspectorsFor: inspectorsFor,
    statusStrip: statusStrip,
    toolSurfacesFor: toolSurfacesFor,
    compareModesFor: compareModesFor
  });
  ["tabs", "previewers", "assetActions", "inspectors", "statusProviders", "toolSurfaces", "compareModes"].forEach(function (name) {
    Object.defineProperty(api, name, {
      enumerable: true,
      get: function () { return slots[name].map(function (record) { return record.def; }); }
    });
  });
  return api;
}
/** @param {string} kind @param {any} def @param {any} ctx @returns {any} */
function wrapDefinition(kind, def, ctx) {
  if (!def || typeof def !== "object") return def;
  var copy = /** @type {any} */ ({});
  Object.keys(def).forEach(function (key) {
    if (typeof def[key] !== "function") copy[key] = def[key];
  });
  /** @param {any} fn @returns {any} */
  function wrapTarget(fn) {
    return function (/** @type {any} */ target) { return fn.call(null, target, ctx); };
  }
  /** @param {any} fn @returns {any} */
  function wrapCtx(fn) {
    return function () { return fn.call(null, ctx); };
  }
  if (kind === "tab") {
    if (typeof def.render === "function") {
      /** @param {any} view @param {any} _host @param {any} sessionId @param {any} layout @returns {any} */
      copy.render = function (view, _host, sessionId, layout) {
        if (arguments.length >= 4) return def.render.call(null, view, ctx, sessionId, layout);
        if (arguments.length >= 3) return def.render.call(null, view, ctx, sessionId);
        return def.render.call(null, view, ctx);
      };
    }
    ["when", "badge", "onSelect", "label", "title"].forEach(function (key) {
      if (typeof def[key] === "function") copy[key] = wrapCtx(def[key]);
    });
  } else if (kind === "toolSurface") {
    ["when", "launch", "stop", "readContext"].forEach(function (key) {
      if (typeof def[key] === "function") copy[key] = wrapCtx(def[key]);
    });
  } else if (kind === "compareMode") {
    if (typeof def.render === "function") {
      /** @param {any} view @param {any} _ctx @param {any} props @returns {any} */
      copy.render = function (view, _ctx, props) { return def.render.call(null, view, ctx, props); };
    }
    ["when", "label"].forEach(function (key) {
      if (typeof def[key] === "function") copy[key] = wrapCtx(def[key]);
    });
  } else {
    var targetKeys = kind === "statusProvider"
      ? ["provide", "get", "when"]
      : (kind === "previewer" ? ["render", "renderPreview", "preview", "matches", "when"]
        : (kind === "assetAction" ? ["run", "perform", "onSelect", "matches", "when"]
          : ["render", "renderInspector", "matches", "when"]));
    targetKeys.forEach(function (key) {
      if (typeof def[key] === "function") copy[key] = kind === "statusProvider" ? wrapCtx(def[key]) : wrapTarget(def[key]);
    });
  }
  return copy;
}
/** @param {any} host @param {any} registry @returns {any} */
function createPublicContract(host, registry) {
  var ctx = createCuratedContext(host, false);
  /** @param {string} method @param {string} kind @returns {any} */
  function register(method, kind) {
    /** @type {(first: any, second?: any) => any} */
    var fn = function (first, second) {
      var def = second !== undefined ? second : first;
      var rawId = def && typeof def === "object" && typeof def.id === "string" ? def.id.trim() : "";
      if (rawId && Object.prototype.hasOwnProperty.call(RESERVED_IDS, rawId.toLowerCase())) {
        throw new Error("Reserved built-in Studio id: " + rawId);
      }
      return registry[method](wrapDefinition(kind, def, ctx));
    };
    return fn;
  }
  return {
    version: 1,
    registerTab: register("registerTab", "tab"),
    registerPreviewer: register("registerPreviewer", "previewer"),
    registerAssetAction: register("registerAssetAction", "assetAction"),
    registerInspector: register("registerInspector", "inspector"),
    registerStatusProvider: register("registerStatusProvider", "statusProvider"),
    registerToolSurface: register("registerToolSurface", "toolSurface"),
    registerCompareMode: register("registerCompareMode", "compareMode"),
    /** @param {any} asset @param {any} options @returns {Promise<any>} */
    openAsset: function (asset, options) { return ctx.openAsset(asset, options); },
    /** @param {any} target @returns {any} */
    openInspect: function (target) { return ctx.openInspect(target); },
    closeInspect: function () { return ctx.closeInspect(); },
    getSnapshot: function () { return ctx.getSnapshot(); },
    /** @param {any} options @returns {Promise<any>} */
    refresh: function (options) { return ctx.refresh(options); }
  };
}
/** @param {any} ctx @param {any} host @param {any} registry @returns {{ contractId: string, contribution: any, withdraw: () => void }} */
function provideStudioContract(ctx, host, registry) {
  var handle = /** @type {any} */ ({
    contractId: "",
    contribution: null,
    withdraw: function () {
      if (!handle.contribution) return;
      var contribution = handle.contribution;
      handle.contribution = null;
      if (contribution && typeof contribution.Withdraw === "function") {
        try { contribution.Withdraw(); } catch (ignored) { /* already withdrawn */ }
      }
    }
  });
  if (!ctx || typeof ctx.GetService !== "function") return handle;
  var contracts = null;
  try { contracts = ctx.GetService("Contracts"); } catch (ignored) { contracts = null; }
  if (!contracts || typeof contracts.Provide !== "function") return handle;
  var api = createPublicContract(host, registry);
  var ids = [CONTRACT_V1, CONTRACT_FALLBACK];
  for (var index = 0; index < ids.length; index += 1) {
    try {
      var contribution = contracts.Provide(ids[index], api);
      if (!contribution) continue;
      handle.contractId = ids[index];
      handle.contribution = contribution;
      return handle;
    } catch (ignored) { /* try the next legal contract id */ }
  }
  return handle;
}
module.exports = {
  CONTRACT_V1: CONTRACT_V1,
  CONTRACT_FALLBACK: CONTRACT_FALLBACK,
  clonePlain: clonePlain,
  createCuratedContext: createCuratedContext,
  createStudioRegistry: createStudioRegistry,
  createPublicContract: createPublicContract,
  provideStudioContract: provideStudioContract
};
