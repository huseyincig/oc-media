"use strict";
// Shared Studio snapshot redaction + tool-surface collection, selection context and host action orchestration.
var stateHelpers = require("./studio-state.js"), rpcHelpers = require("./rpc-helpers.js");
function embedSurface() { return require("./embed-surface.js"); }
/** @param {any} value @param {Map<any, any>} [seen] @returns {any} */
function clonePlain(value, seen) {
  if (value === null || typeof value !== "object") return value;
  var map = seen || new Map(); if (map.has(value)) return map.get(value);
  if (Array.isArray(value)) {
    var list = /** @type {any[]} */ ([]); map.set(value, list);
    value.forEach(function (item) { list.push(clonePlain(item, map)); }); return list;
  }
  var out = /** @type {any} */ ({}); map.set(value, out);
  Object.keys(value).forEach(function (key) { if (typeof value[key] !== "function") out[key] = clonePlain(value[key], map); });
  return out;
}
/** @param {any} value @param {Set<any>} seen @returns {void} */
function stripAbsolutePaths(value, seen) {
  if (!value || typeof value !== "object" || seen.has(value)) return;
  seen.add(value);
  if (Array.isArray(value)) { value.forEach(function (item) { stripAbsolutePaths(item, seen); }); return; }
  if (Object.prototype.hasOwnProperty.call(value, "absolutePath")) delete value.absolutePath;
  Object.keys(value).forEach(function (key) { stripAbsolutePaths(value[key], seen); });
}
/** @param {any} state @returns {any} */
function redactSnapshot(state) {
  var out = clonePlain(state);
  if (!out || typeof out !== "object") return out;
  delete out.textPreviews; delete out.configPaths; delete out.workspaceRoot; delete out.sessionDirectory; delete out.sharedLibraryDir;
  ["workerDetails", "workerHistory"].forEach(function (key) {
    if (!Array.isArray(out[key])) return;
    out[key] = out[key].map(function (/** @type {any} */ worker) { if (worker && typeof worker === "object") { delete worker.taskSummary; delete worker.task; } return worker; });
  });
  if (Array.isArray(out.assets)) out.assets.forEach(function (/** @type {any} */ asset) { stripAbsolutePaths(asset, new Set()); });
  if (Array.isArray(out.toolSurfaces)) out.toolSurfaces.forEach(function (/** @type {any} */ surface) { if (surface && typeof surface === "object") { delete surface.projectDir; delete surface.url; } });
  return out;
}
/** @param {any} host @param {string} key @param {string} fallback @param {any} [args] @returns {string} */
function safeT(host, key, fallback, args) {
  var value = "";
  try { if (host && typeof host.t === "function") value = String(args === undefined ? host.t(key) : host.t(key, args)); } catch (ignored) { value = ""; }
  if (value && value !== key) return value;
  value = String(fallback !== undefined ? fallback : key);
  if (!args || typeof args !== "object") return value;
  return value.replace(/\{\{(\w+)\}\}/g, function (/** @type {string} */ match, /** @type {string} */ name) { return Object.prototype.hasOwnProperty.call(args, name) ? String(args[name]) : match; });
}
/** @param {any} host @returns {any} */
function stateOf(host) {
  if (!host || typeof host !== "object") return {};
  if (!host.state || typeof host.state !== "object") host.state = {}; return host.state;
}
/** @param {any} host @param {string} name @returns {any} */
function svcOf(host, name) { try { return host && typeof host.svc === "function" ? host.svc(name) : null; } catch (ignored) { return null; } }
/** @param {any} err @param {any} host @returns {string} */
function errText(err, host) {
  var translate = function (/** @type {string} */ key) { return safeT(host, key, key); };
  try { return rpcHelpers.errorText(err, translate); } catch (ignored) { return String(err || "Unknown error"); }
}
/** @param {any} host @param {string} level @param {string} title @param {string} body */
function showToast(host, level, title, body) {
  try {
    if (level === "error" && host && typeof host.toastError === "function") return host.toastError(title, body);
    if (level !== "error" && host && typeof host.toastInfo === "function") return host.toastInfo(title, body);
    var toast = svcOf(host, "Toast"); if (!toast) return;
    if (level === "error" && typeof toast.Error === "function") toast.Error(title, body);
    else if (level !== "error" && typeof toast.Info === "function") toast.Info(title, body);
  } catch (ignored) { /* toast best-effort */ }
}
/** @param {any} host @param {string} id @returns {string} */
function defaultSurfaceTitle(host, id) {
  var key = String(id || "").toLowerCase().replace(/_/g, "-");
  if (key === "hyperframes" || key === "hyperframes-studio") return safeT(host, "tools.surface.hyperframes", "HyperFrames Studio");
  if (key === "makemyclip" || key === "makemyclip-timeline" || key === "makemyclip-editor") return safeT(host, "tools.surface.makemyclip", "MakeMyClip Timeline");
  return "";
}
/** @param {any} host @returns {any[]} */
function registryDefs(host) {
  try {
    if (host && host.registry && typeof host.registry.toolSurfacesFor === "function") { var list = host.registry.toolSurfacesFor(host); return Array.isArray(list) ? list : []; }
  } catch (ignored) { /* registry optional */ }
  return [];
}
/** @param {any} host @param {string} toolId @returns {any} */
function findRegistryDef(host, toolId) {
  var defs = registryDefs(host), target = String(toolId || "");
  for (var i = 0; i < defs.length; i += 1) if (defs[i] && String(defs[i].id || "") === target) return defs[i];
  return null;
}
/** @param {any} def @returns {string[] | undefined} */
function stringCaps(def) {
  if (!def || !Array.isArray(def.capabilities)) return undefined;
  return def.capabilities.filter(function (/** @type {any} */ cap) { return typeof cap === "string" && cap.trim(); });
}
/** @param {any} host @returns {any[]} */
function collectToolSurfaces(host) {
  var state = stateOf(host);
  var rows = stateHelpers.normalizeToolSurfaces(state.toolSurfaces);
  var map = /** @type {Record<string, any>} */ ({});
  var result = /** @type {any[]} */ ([]);
  rows.forEach(function (/** @type {any} */ surface) { map[surface.id] = surface; result.push(surface); });
  registryDefs(host).forEach(function (/** @type {any} */ def) {
    var id = def && def.id ? String(def.id).trim() : "";
    if (!id) return;
    var existing = map[id], caps = stringCaps(def);
    if (existing) {
      if (!existing.title || existing.title === existing.id) existing.title = defaultSurfaceTitle(host, id) || existing.title;
      if (!existing.url && !serverManagedTool(host, id) && typeof def.url === "string" && def.url.trim()) existing.url = def.url.trim();
      if ((!Array.isArray(existing.capabilities) || !existing.capabilities.length) && caps) existing.capabilities = caps;
      return;
    }
    var title = typeof def.title === "string" && def.title.trim() ? def.title.trim() : (defaultSurfaceTitle(host, id) || id);
    var surface = /** @type {any} */ ({ id: id, title: title, status: "available" });
    if (typeof def.url === "string" && def.url.trim()) surface.url = def.url.trim();
    if (caps) surface.capabilities = caps;
    if (typeof def.detail === "string" && def.detail.trim()) surface.detail = def.detail.trim();
    map[id] = surface; result.push(surface);
  });
  result.forEach(function (/** @type {any} */ surface) {
    if (!surface.title || surface.title === surface.id) surface.title = defaultSurfaceTitle(host, surface.id) || surface.title;
  });
  return result;
}
/** @param {any} host @param {string} toolId @returns {any} */
function findToolSurface(host, toolId) {
  var id = String(toolId || "").trim(), list = id ? collectToolSurfaces(host) : [];
  for (var i = 0; i < list.length; i += 1) if (list[i].id === id) return list[i];
  return null;
}
/** @param {any} surface @param {string} capability @returns {boolean} */
function hasCapability(surface, capability) {
  var caps = surface && Array.isArray(surface.capabilities) ? surface.capabilities : [];
  var target = String(capability || "").toLowerCase();
  for (var i = 0; i < caps.length; i += 1) if (String(caps[i] || "").trim().toLowerCase() === target) return true;
  return false;
}
/** @param {any} host @param {any} raw @returns {any} */
function upsertToolSurface(host, raw) {
  var normalized = stateHelpers.normalizeToolSurface(raw);
  if (!normalized) return null;
  var state = stateOf(host);
  var list = stateHelpers.normalizeToolSurfaces(state.toolSurfaces);
  var replaced = false;
  list = list.map(function (/** @type {any} */ item) {
    if (item.id !== normalized.id) return item;
    replaced = true; return normalized;
  });
  if (!replaced) list.push(normalized);
  state.toolSurfaces = list;
  return normalized;
}
/** @param {any} host @param {string} toolId @param {any} [options] @returns {any} */
function toolBaseInput(host, toolId, options) {
  var state = stateOf(host);
  var opts = options && typeof options === "object" ? options : {};
  var input = /** @type {any} */ ({ sessionID: String(state.sessionId || ""), toolId: String(toolId || "").trim() });
  var project = opts.project !== undefined ? opts.project : state.activeProject;
  if (project !== undefined && project !== null) {
    var name = String(project).trim();
    if (name && name !== "all" && name !== "__brand__") input.project = name;
  }
  return input;
}
/** @param {any} value @returns {string} */
function summarizeValue(value) {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value.trim().slice(0, 180);
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value)) return value.length + " item(s)";
  if (typeof value !== "object") return String(value).slice(0, 180);
  var keys = ["label", "name", "title", "text", "selector", "layer", "id", "path", "file", "project", "composition"];
  var parts = /** @type {string[]} */ ([]);
  for (var i = 0; i < keys.length && parts.length < 4; i += 1) {
    var entry = value[keys[i]];
    if (typeof entry === "string" || typeof entry === "number" || typeof entry === "boolean") parts.push(keys[i] + "=" + String(entry).slice(0, 40));
  }
  if (parts.length) return parts.join(", ");
  try { return JSON.stringify(value).slice(0, 180); } catch (ignored) { return "object"; }
}
/** @param {any} result @returns {string} */
function summarizeToolContext(result) {
  if (!result || typeof result !== "object") return "";
  var summary = String(result.summary || "").replace(/\s+/g, " ").trim().slice(0, 280);
  if (summary) return summary;
  var parts = /** @type {string[]} */ ([]);
  if (result.selection !== undefined) parts.push("Selection: " + summarizeValue(result.selection));
  if (result.context !== undefined) parts.push("Context: " + summarizeValue(result.context));
  return parts.join(" | ").slice(0, 280);
}
/** @param {any} host @param {string} surfaceId @param {any} result @returns {boolean} */
function applyToolContext(host, surfaceId, result) {
  var id = String(surfaceId || "").trim(), surface = findToolSurface(host, id);
  var title = surface ? String(surface.title || surface.id) : id;
  var ok = Boolean(result && result.ok !== false);
  var summary = ok ? summarizeToolContext(result) : "";
  if (!summary) {
    var error = result && result.error ? String(result.error)
      : safeT(host, "tools.noSelection", "No selection was reported by {{tool}}.", { tool: title });
    showToast(host, "error", safeT(host, "tools.contextFailed", "Could not read tool selection"), error);
    return false;
  }
  var composer = svcOf(host, "Composer");
  if (composer && typeof composer.InsertPill === "function") {
    var active = true;
    if (typeof composer.Active === "function") { try { active = Boolean(composer.Active()); } catch (ignored) { active = false; } }
    if (active) try { composer.InsertPill("tool-context-" + id, summary); return true; } catch (ignored) { /* toast fallback */ }
  }
  showToast(host, "info", safeT(host, "tools.selectionTitle", "Tool selection"), title ? title + ": " + summary : summary);
  return false;
}

var BROWSER_OPEN_TIMEOUT_MS = 3500;
/** @param {any} promise @param {number} ms @returns {Promise<any>} */
function raceTimeout(promise, ms) {
  /** @type {any} */ var timer = null;
  var timeout = new Promise(function (resolve) { timer = setTimeout(function () { resolve(null); }, ms); });
  return Promise.race([Promise.resolve(promise), timeout]).then(
    function (value) { clearTimeout(timer); return value; },
    function () { clearTimeout(timer); return null; }
  );
}
/** @param {any} host @param {string} title @param {string} message @returns {string} */
function reportSurfaceError(host, title, message) {
  var text = String(message || "").trim() || safeT(host, "tools.launchFailed", "Could not launch {{tool}}", { tool: title });
  if (host && typeof host === "object") host.__lastToolSurfaceError = text;
  showToast(host, "error", safeT(host, "tools.browserFailed", "Could not open {{tool}} in a browser tab", { tool: title }), text);
  return text;
}
/** @param {any} host @param {any} surface @returns {Promise<boolean>} */
async function openToolInBrowserTab(host, surface) {
  var url = surface && String(surface.url || surface.embedUrl || "").trim();
  if (!host || !surface || !embedSurface().isAllowedToolUrl(url || "")) return false;
  var browser = svcOf(host, "Browser"), engine = null;
  if (browser && typeof browser.Engine === "function") { try { engine = browser.Engine(); } catch (ignored) { engine = null; } }
  var engineFailed = Boolean(engine && String(engine.state || "") === "failed");
  if (!engineFailed && browser && typeof browser.OpenAsync === "function" && (typeof browser.Available !== "function" || browser.Available())) {
    if (typeof browser.Prepare === "function") { try { browser.Prepare(); } catch (ignored) { /* prewarm best-effort */ } }
    var sid = "";
    try { var s = svcOf(host, "Sessions"), r = s && typeof s.Routed === "function" ? s.Routed() : null; sid = r && r.id ? String(r.id) : ""; } catch (ignored) { sid = ""; }
    sid = sid || String(stateOf(host).sessionId || "");
    try { var tab = await raceTimeout(browser.OpenAsync(sid ? { url: url, sessionId: sid } : { url: url }), BROWSER_OPEN_TIMEOUT_MS); if (tab) return true; } catch (ignored) { /* fallback */ }
  }
  var sys = svcOf(host, "System");
  if (sys && typeof sys.OpenExternal === "function") { try { sys.OpenExternal(url); return true; } catch (ignored) { /* unavailable */ } }
  return false;
}
/** @param {any} host @param {string} id @returns {boolean} */
function serverManagedTool(host, id) {
  if (id === "hyperframes" || id === "makemyclip") return true;
  var list = stateOf(host).toolSurfaces;
  return Array.isArray(list) && list.some(function (/** @type {any} */ s) { return s && String(s.id) === id; }) && !findRegistryDef(host, id);
}
/** @param {any} host @param {string} id @returns {void} */
function markSurfaceStopped(host, id) {
  var state = stateOf(host);
  state.toolSurfaces = stateHelpers.normalizeToolSurfaces(state.toolSurfaces).map(function (/** @type {any} */ s) {
    if (s.id !== id) return s; s.status = "stopped"; delete s.url; return s;
  });
}
/** @param {any} host @param {string} id @param {() => Promise<any>} work @param {any} [extra] @returns {Promise<any>} */
async function withBusy(host, id, work, extra) {
  var state = stateOf(host);
  state.toolSurfaceBusy = state.toolSurfaceBusy || {}; state.toolSurfaceBusy[id] = true;
  if (typeof host.fire === "function") host.fire();
  try { return await work(); }
  catch (err) { return Object.assign({ ok: false }, extra || {}, { error: errText(err, host) }); }
  finally {
    if (state.toolSurfaceBusy) delete state.toolSurfaceBusy[id];
    if (typeof host.fire === "function") host.fire();
  }
}
/** @param {any} host @param {string} toolId @param {any} [options] @returns {Promise<any>} */
async function launchToolSurface(host, toolId, options) {
  var id = String(toolId || "").trim(), state = stateOf(host), rpc = host && host.rpc, sid = String(state.sessionId || "");
  if (!id) return { ok: false, error: safeT(host, "tools.launchFailed", "Could not launch {{tool}}", { tool: id }) };
  if (!sid) return { ok: false, error: "No active session." };
  var def = findRegistryDef(host, id);
  if (def && typeof def.launch === "function" && !serverManagedTool(host, id)) {
    return withBusy(host, id, async function () {
      var raw = await def.launch(host);
      var out = raw && typeof raw === "object" ? Object.assign({}, raw) : { ok: true };
      if (out.ok === false) return out;
      var outcome = resolveLaunchOutcome(raw);
      if (outcome.url || outcome.surface) {
        var base = findToolSurface(host, id) || { id: id, title: defaultSurfaceTitle(host, id) || id };
        var next = outcome.surface || Object.assign({}, base, { url: outcome.url, status: "running" });
        out.surface = upsertToolSurface(host, next) || next;
      } return out;
    });
  }
  if (!rpc || typeof rpc.launchToolSurface !== "function") {
    return { ok: false, error: safeT(host, "tools.launchFailed", "Could not launch {{tool}}", { tool: id }) };
  }
  var input = toolBaseInput(host, id, options);
  if (options && typeof options === "object" && options.path !== undefined) {
    if (String(options.path || "").trim()) input.path = String(options.path);
  }
  return withBusy(host, id, async function () {
    var result = await rpc.launchToolSurface(input);
    if (String(state.sessionId || "") !== sid) return { ok: false, error: "Session changed." };
    if (!result || typeof result !== "object") return { ok: false, error: safeT(host, "tools.launchFailed", "Could not launch {{tool}}", { tool: id }) };
    var out = Object.assign({}, result);
    if (out.surface) {
      var merged = upsertToolSurface(host, out.surface);
      if (merged) out.surface = merged;
    }
    return out;
  });
}

/** @param {any} host @param {string} toolId @returns {Promise<any>} */
async function stopToolSurface(host, toolId) {
  var id = String(toolId || "").trim(), state = stateOf(host), rpc = host && host.rpc;
  if (!id) return { ok: false, stopped: false, error: safeT(host, "tools.stopFailed", "Could not stop {{tool}}", { tool: id }) };
  var sid = String(state.sessionId || "");
  if (!sid) return { ok: false, stopped: false, error: "No active session." };
  var def = findRegistryDef(host, id);
  if (def && typeof def.stop === "function" && !serverManagedTool(host, id)) {
    return withBusy(host, id, async function () {
      var raw = await def.stop(host);
      var out = raw && typeof raw === "object" ? Object.assign({ ok: true, stopped: true }, raw) : { ok: true, stopped: true };
      if (out.ok) { embedSurface().closeToolEmbed(host, id); markSurfaceStopped(host, id); }
      return out;
    }, { stopped: false });
  }
  if (!rpc || typeof rpc.stopToolSurface !== "function") return { ok: false, stopped: false, error: safeT(host, "tools.stopFailed", "Could not stop {{tool}}", { tool: id }) };
  return withBusy(host, id, async function () {
    var result = await rpc.stopToolSurface(toolBaseInput(host, id));
    if (String(state.sessionId || "") !== sid) return { ok: false, stopped: false, error: "Session changed." };
    var out = result && typeof result === "object" ? Object.assign({}, result) : { ok: false, stopped: false };
    if (out.ok) { embedSurface().closeToolEmbed(host, id); markSurfaceStopped(host, id); }
    return out;
  }, { stopped: false });
}

/** @param {any} host @param {string} toolId @returns {Promise<any>} */
async function readToolSurfaceContext(host, toolId) {
  var id = String(toolId || "").trim(), state = stateOf(host), rpc = host && host.rpc;
  if (!id) return { ok: false, error: safeT(host, "tools.contextFailed", "Could not read tool selection") };
  var sid = String(state.sessionId || "");
  if (!sid) return { ok: false, error: "No active session." };
  var def = findRegistryDef(host, id);
  if (def && typeof def.readContext === "function" && !serverManagedTool(host, id)) {
    return withBusy(host, id, async function () {
      var raw = await def.readContext(host);
      return raw && typeof raw === "object" ? raw : { ok: true, summary: String(raw || "") };
    });
  }
  if (!rpc || typeof rpc.readToolContext !== "function") return { ok: false, error: safeT(host, "tools.contextFailed", "Could not read tool selection") };
  return withBusy(host, id, async function () {
    var result = await rpc.readToolContext(toolBaseInput(host, id));
    if (String(state.sessionId || "") !== sid) return { ok: false, error: "Session changed." };
    return result && typeof result === "object" ? result : { ok: false, error: safeT(host, "tools.contextFailed", "Could not read tool selection") };
  });
}

/** @param {any} host @param {string} surfaceId @returns {Promise<any>} */
async function sendToolSelection(host, surfaceId) {
  var result = host && typeof host.readToolSurfaceContext === "function"
    ? await host.readToolSurfaceContext(surfaceId)
    : await readToolSurfaceContext(host, surfaceId);
  applyToolContext(host, surfaceId, result);
  return result;
}

/** @param {any} host @param {string} toolId @returns {Promise<boolean>} */
async function popToolSurfaceToBrowser(host, toolId) {
  var id = String(toolId || "").trim();
  if (!id) { reportSurfaceError(host, id, safeT(host, "tools.unknown", "Unknown tool surface: {{tool}}", { tool: id })); return false; }
  if (host && typeof host === "object") host.__lastToolSurfaceError = "";
  var surface = findToolSurface(host, id), def = findRegistryDef(host, id);
  var title = def && typeof def.title === "string" && def.title.trim() ? def.title.trim() : ((surface && surface.title) || defaultSurfaceTitle(host, id) || id);
  if (!embedSurface().isAllowedToolUrl(String((surface && surface.url) || ""))) {
    if (def && typeof def.launch === "function") {
      try {
        var outcome = resolveLaunchOutcome(await def.launch(host));
        if (embedSurface().isAllowedToolUrl(outcome.url)) {
          var next = outcome.surface || Object.assign({}, surface || { id: id, title: defaultSurfaceTitle(host, id) || id }, { url: outcome.url, status: "running" });
          surface = upsertToolSurface(host, next) || next;
        }
      } catch (ignored) { /* fall back to server launch */ }
    }
    if (!surface) surface = { id: id, title: title, status: "available", url: def && typeof def.url === "string" ? def.url : "" };
    if (!embedSurface().isAllowedToolUrl(String(surface.url || "")) && host && host.rpc && typeof host.rpc.launchToolSurface === "function") {
      var launched = await launchToolSurface(host, id, {});
      if (launched && launched.ok && launched.surface) surface = launched.surface;
      else { reportSurfaceError(host, title, launched && launched.error ? String(launched.error) : ""); return false; }
    }
  }
  if (!surface || !embedSurface().isAllowedToolUrl(String(surface.url || ""))) { reportSurfaceError(host, title, ""); return false; }
  var opened = await openToolInBrowserTab(host, surface);
  if (!opened) reportSurfaceError(host, title, "");
  return opened;
}

/** @param {any} value @returns {{ url: string, surface?: any }} */
function resolveLaunchOutcome(value) {
  if (typeof value === "string") return { url: value.trim() };
  if (!value || typeof value !== "object") return { url: "" };
  if (value.surface && typeof value.surface === "object") return { url: String(value.surface.url || "").trim(), surface: value.surface };
  if (typeof value.url === "string") return { url: value.url.trim(), surface: typeof value.id === "string" ? value : undefined };
  return { url: "" };
}

/** @param {any} host @param {string} toolId @param {any} [options] @returns {Promise<any>} */
async function openToolSurface(host, toolId, options) {
  var id = String(toolId || "").trim(), state = stateOf(host), sid = String(state.sessionId || "");
  if (!id) return { ok: false, error: safeT(host, "tools.unknown", "Unknown tool surface: {{tool}}", { tool: id }) };
  if (!sid) return { ok: false, error: "No active session." };
  var opts = options && typeof options === "object" ? options : {};
  var surface = findToolSurface(host, id);
  var def = findRegistryDef(host, id);
  if (!surface && host && host.rpc && typeof host.rpc.listToolSurfaces === "function") {
    try {
      var listInput = /** @type {any} */ ({ sessionID: sid });
      var project = opts.project !== undefined ? opts.project : state.activeProject;
      if (project !== undefined && project !== null && String(project).trim() && String(project) !== "all" && String(project) !== "__brand__") {
        listInput.project = String(project);
      }
      var listed = await host.rpc.listToolSurfaces(listInput);
      if (listed && Array.isArray(listed.surfaces)) {
        state.toolSurfaces = stateHelpers.normalizeToolSurfaces(listed.surfaces);
        surface = findToolSurface(host, id);
      }
    } catch (ignored) { /* discovery best-effort */ }
  }
  if (!surface) return { ok: false, error: safeT(host, "tools.unknown", "Unknown tool surface: {{tool}}", { tool: id }) };
  var stateHas = Array.isArray(state.toolSurfaces) && state.toolSurfaces.some(function (/** @type {any} */ item) { return item && String(item.id) === id; });
  var url = String(surface.url || "").trim();
  if (!embedSurface().isAllowedToolUrl(url) && def && typeof def.launch === "function") {
    try {
      var launchOutcome = resolveLaunchOutcome(await def.launch(host));
      if (embedSurface().isAllowedToolUrl(launchOutcome.url)) {
        var nextSurface = launchOutcome.surface || Object.assign({}, surface, { url: launchOutcome.url, status: "running" });
        surface = upsertToolSurface(host, nextSurface) || nextSurface;
        url = String(surface.url || launchOutcome.url);
      }
    } catch (err) {
      return { ok: false, surface: surface, error: errText(err, host) };
    }
  }
  var needsLaunch = !embedSurface().isAllowedToolUrl(url) || (stateHas && surface.status && surface.status !== "running");
  if (needsLaunch && host && host.rpc && typeof host.rpc.launchToolSurface === "function" && stateHas) {
    var launched = await launchToolSurface(host, id, opts);
    if (!launched || launched.ok === false) {
      return { ok: false, surface: surface, error: (launched && launched.error) || safeT(host, "tools.launchFailed", "Could not launch {{tool}}", { tool: id }) };
    }
    if (launched.surface) surface = upsertToolSurface(host, launched.surface) || launched.surface;
    url = String(surface && surface.url || "").trim();
  }
  if (!embedSurface().isAllowedToolUrl(url)) {
    return { ok: false, surface: surface, error: safeT(host, "tools.invalidUrl", "This tool URL is not allowed. Only HTTPS or loopback http://localhost / http://127.0.0.1 URLs can open.") };
  }
  var embeds = svcOf(host, "Embeds");
  var available = Boolean(embeds && typeof embeds.Available === "function" && embeds.Available());
  if (!available) {
    state.activeToolSurface = id;
    if (typeof host.fire === "function") host.fire();
    return { ok: true, fallback: true, surface: surface };
  }
  var embedId = await embedSurface().openToolEmbed(host, surface);
  if (!embedId) {
    state.activeToolSurface = id;
    if (typeof host.fire === "function") host.fire();
    return {
      ok: false, fallback: true, surface: surface,
      error: safeT(host, "tools.embedsUnavailable", "Embedded preview is unavailable on this build. Open the editor in a Browser tab instead.")
    };
  }
  if (typeof host.fire === "function") host.fire();
  return { ok: true, embedId: embedId, surface: surface };
}
/** @param {any} host @param {string} [toolId] @returns {boolean} */
function closeToolSurface(host, toolId) {
  var state = stateOf(host);
  var id = String(toolId || state.activeToolSurface || "").trim();
  var closed = false;
  if (id) closed = embedSurface().closeToolEmbed(host, id);
  else { embedSurface().closeAllToolEmbeds(host); closed = true; }
  if (host && typeof host.fire === "function") host.fire();
  return closed;
}
module.exports = {
  clonePlain: clonePlain,
  stripAbsolutePaths: stripAbsolutePaths,
  redactSnapshot: redactSnapshot,
  safeT: safeT,
  showToast: showToast,
  collectToolSurfaces: collectToolSurfaces,
  findToolSurface: findToolSurface,
  hasCapability: hasCapability,
  applyToolContext: applyToolContext,
  openToolInBrowserTab: openToolInBrowserTab,
  sendToolSelection: sendToolSelection,
  launchToolSurface: launchToolSurface,
  stopToolSurface: stopToolSurface,
  readToolSurfaceContext: readToolSurfaceContext,
  popToolSurfaceToBrowser: popToolSurfaceToBrowser,
  openToolSurface: openToolSurface,
  closeToolSurface: closeToolSurface
};
