"use strict";
var ui = require("@opencode/ui");
var helpers = require("../rpc-helpers.js");
var tasks = require("../shell/studio-task.js");
var teamCards = require("./team-cards.js");
var teamSeat = require("./team-seat.js");
var clippedText = teamCards.clippedText, capText = teamCards.capText;
var STACKED = { w: "full", grow: 0 };
/** @param {any} host @param {string} key @param {any} [args] @param {string} [fallback] @returns {string} */
function safeT(host, key, args, fallback) {
  var raw = ""; try { if (host && typeof host.t === "function") raw = String(args === undefined ? host.t(key) : host.t(key, args)); } catch (ignored) { raw = ""; }
  if ((!raw || raw === key) && fallback !== undefined) return String(fallback);
  return raw || String(fallback !== undefined ? fallback : key);
}
/** @param {any} target @returns {any} */
function plainData(target) {
  /** @type {any} */ var out = {};
  if (target && typeof target === "object") Object.keys(target).forEach(function (/** @type {string} */ key) { var v = target[key]; if (v === null || ["string", "number", "boolean"].indexOf(typeof v) >= 0) out[key] = v; });
  return out;
}
/** @param {string} key @returns {any} */
function parseKey(key) {
  var text = String(key || "").replace(/^[^:]+:(?=(?:asset|worker|tab):)/, ""), match = /^(asset|worker|tab):(.*)$/.exec(text);
  if (!match) return null;
  if (match[1] === "asset") return { key: text, kind: "asset", path: match[2] };
  return match[1] === "worker" ? { key: text, kind: "worker", workerId: match[2] } : { key: text, kind: "tab", extId: match[2] };
}
/** @param {any} target @returns {any} */
function normalizeTarget(target) {
  if (typeof target === "string") return parseKey(target) || { key: "asset:" + target, kind: "asset", path: target };
  if (!target || typeof target !== "object") return null;
  var explicit = target.instance ? parseKey(String(target.instance)) : null; if (explicit) return explicit;
  var path = String(target.path || target.file || target.relativePath || ""), kind = String(target.kind || "").toLowerCase();
  var workerId = String(target.workerId || target.workerID || (kind === "worker" ? target.id || target.sessionId || "" : ""));
  var extId = String(target.extId || (kind === "tab" ? target.tabId || target.id || target.key || "" : ""));
  if (!kind) kind = path ? "asset" : workerId ? "worker" : extId ? "tab" : "";
  if (kind === "asset" && path) return { key: "asset:" + path, kind: kind, path: path };
  if (kind === "worker" && workerId) return { key: "worker:" + workerId, kind: kind, workerId: workerId };
  if (kind === "tab" && extId) return { key: "tab:" + extId, kind: kind, extId: extId };
  return null;
}
/** @param {any} info @param {any} source @param {any} state @returns {any} */
function entryFor(info, source, state) {
  var entry = plainData(source);
  entry.instance = info.key; entry.kind = info.kind; entry.sessionId = String(entry.sessionId || state.sessionId || "");
  if (info.kind === "asset") { entry.path = info.path; entry.title = String(entry.title || entry.label || helpers.baseName(info.path)); }
  else if (info.kind === "worker") { entry.workerId = info.workerId; entry.label = String(entry.label || entry.title || info.workerId); entry.title = String(entry.title || entry.label); }
  else { entry.extId = info.extId; entry.title = String(entry.title || entry.label || info.extId); }
  return entry;
}
/** @param {any} host @returns {any} */
function layoutService(host) {
  try { var viaSvc = host && typeof host.svc === "function" ? host.svc("Layout") : null; if (viaSvc) return viaSvc; } catch (ignored) { /* fallback */ }
  try { var viaCtx = host && host.ctx && typeof host.ctx.GetService === "function" ? host.ctx.GetService("Layout") : null; if (viaCtx) return viaCtx; } catch (ignored) { /* fallback */ }
  return host && host.layout && typeof host.layout.OpenPanel === "function" ? host.layout : null;
}
/**
 * @param {any} host @param {any} target @returns {string}
 */
function openInspectInstance(host, target) {
  if (!host || !target) return ""; var state = host.state || (host.state = {});
  if (!state.inspectTabs || typeof state.inspectTabs !== "object") state.inspectTabs = {};
  var info = normalizeTarget(target); if (!info) return "";
  if (info.kind === "asset" && info.path) {
    info.path = helpers.relativizeWorkspacePath(info.path, [state.workspaceRoot, state.sessionDirectory]);
    info.key = "asset:" + info.path;
  }
  var entry = entryFor(info, typeof target === "object" ? target : {}, state); state.inspectTabs[info.key] = entry;
  if (info.kind === "asset" && info.path && helpers.isPlayableVideoPath(info.path) && typeof host.ensureVideo === "function") {
    try { host.ensureVideo(info.path); } catch (ignored) { /* video unavailable */ }
  }
  try { var layout = layoutService(host); if (layout && typeof layout.OpenPanel === "function") layout.OpenPanel("inspect", { instance: info.key, sessionId: String(entry.sessionId || state.sessionId || "") }); } catch (ignored) { /* panel service unavailable */ }
  if (typeof host.fire === "function") { try { host.fire(); } catch (ignored) { /* disposed host */ } }
  return info.key;
}
/** @param {any} state @param {string} path @returns {any} */
function findAsset(state, path) {
  var assets = state && Array.isArray(state.assets) ? state.assets : [];
  var target = helpers.relativizeWorkspacePath(path, [state && state.workspaceRoot, state && state.sessionDirectory]);
  for (var i = 0; i < assets.length; i += 1) {
    var asset = assets[i];
    var candidate = typeof asset === "string" ? asset : String((asset && (asset.path || asset.file)) || "");
    if (helpers.relativizeWorkspacePath(candidate, [state && state.workspaceRoot, state && state.sessionDirectory]) === target) return typeof asset === "string" ? { path: target } : asset;
  }
  return null;
}
/** @param {any} state @param {string} id @returns {any} */
function findWorker(state, id) {
  var details = state && Array.isArray(state.workerDetails) ? state.workerDetails : [];
  var list = details.length ? details : (state && Array.isArray(state.activeWorkers) ? state.activeWorkers : []);
  for (var i = 0; i < list.length; i += 1) {
    var worker = list[i];
    if (typeof worker === "string" ? worker === id : Boolean(worker && typeof worker === "object" && String(worker.id || worker.workerId || worker.label || "") === id)) return typeof worker === "string" ? { id: worker, label: worker, status: "active" } : worker;
  }
  return null;
}

/** @param {any} registry @param {any} host @param {string} extId @returns {any} */
function findTab(registry, host, extId) {
  if (!registry) return null;
  var tabs = [];
  try { if (typeof registry.tabsSorted === "function") tabs = registry.tabsSorted(host) || []; } catch (ignored) { tabs = []; }
  if (!Array.isArray(tabs) || !tabs.length) tabs = Array.isArray(registry.tabs) ? registry.tabs : [];
  for (var i = 0; i < tabs.length; i += 1) { var tab = tabs[i], tid = tab ? String(tab.id || "") : ""; if (tid === extId || tid === "tab:" + extId) return tab; }
  return null;
}
/** @param {any} host @param {string} path @returns {string} */
function classifyAsset(host, path) {
  try { if (host && typeof host.classifyPath === "function") return String(host.classifyPath(path)); } catch (ignored) { /* shared fallback */ }
  return helpers.classifyPath(path);
}
/** @param {string} kind @returns {string} */
function iconForKind(kind) { return kind === "video" ? "outline-video" : kind === "audio" ? "outline-audio" : kind === "web" ? "globe" : kind === "document" ? "file-document" : "photo"; }
/** @param {any} host @param {any} state @param {string} path @returns {void} */
function ensureVideoDeferred(host, state, path) {
  if (!host || typeof host.ensureVideo !== "function" || !path || !helpers.isPlayableVideoPath(path)) return;
  if (state.videoId && (!state.videoSrc || state.videoSrc === path)) return;
  var sid = String(state.sessionId || "");
  var scope = helpers.workspaceScopeKey(state);
  var key = sid + "|" + scope + "|" + path;
  var attempts = host.__inspectVideoEnsure && typeof host.__inspectVideoEnsure === "object" ? host.__inspectVideoEnsure : (host.__inspectVideoEnsure = {});
  if (attempts[key]) return;
  attempts[key] = true;
  tasks.defer(function () {
    var fresh = host.state || {};
    if (String(fresh.sessionId || "") !== sid || helpers.workspaceScopeKey(fresh) !== scope) return;
    if (fresh.videoId && (!fresh.videoSrc || fresh.videoSrc === path)) return;
    try {
      host.ensureVideo(path);
      if (fresh.videoId && (!fresh.videoSrc || fresh.videoSrc === path) && typeof host.fire === "function") host.fire();
    } catch (ignored) { /* allocation failed; a later render retries */ }
    finally { delete attempts[key]; }
  });
}
/** @param {any} host @param {any} registry @param {any} callbacks @returns {any} */
function buildInspectPanelSpec(host, registry, callbacks) {
  var cb = callbacks && typeof callbacks === "object" ? callbacks : {};
  /** @param {any} sessionId @param {string[]} [open] @returns {any[]} */
  function list(sessionId, open) {
    var state = host && host.state ? host.state : {};
    var tabs = state.inspectTabs && typeof state.inspectTabs === "object" ? state.inspectTabs : {};
    var keys = Array.isArray(open) ? open.map(String) : Object.keys(tabs);
    /** @type {any[]} */ var result = [];
    keys.forEach(function (/** @type {string} */ key) {
      var parsed = parseKey(key); if (!parsed) return;
      var stored = tabs[key] || tabs[parsed.key];
      var entry = stored && typeof stored === "object" ? stored : {}, title = "", icon = "photo";
      if (parsed.kind === "asset") {
        var path = String(entry.path || parsed.path || ""), asset = findAsset(state, path) || {};
        title = String(entry.title || entry.label || asset.label || helpers.baseName(path) || path);
        icon = typeof entry.icon === "string" && entry.icon ? entry.icon : iconForKind(String(entry.assetKind || asset.kind || classifyAsset(host, path)));
      } else if (parsed.kind === "worker") {
        var worker = findWorker(state, String(entry.workerId || parsed.workerId)) || {};
        title = String(entry.title || entry.label || worker.label || parsed.workerId);
        icon = typeof entry.icon === "string" && entry.icon ? entry.icon : "brain";
      } else {
        var extId = String(entry.extId || parsed.extId || ""), def = findTab(registry, host, extId);
        var defTitle = def && (typeof def.title === "string" ? def.title : typeof def.titleKey === "string" ? safeT(host, def.titleKey, undefined, extId) : "");
        title = String(entry.title || entry.label || defTitle || extId);
        icon = typeof entry.icon === "string" && entry.icon ? entry.icon : (def && typeof def.icon === "string" && def.icon ? def.icon : "extensions");
      }
      result.push({ instance: key, title: title, icon: icon });
    });
    return result;
  }
  /** @param {any} target @param {any} def @param {any} view @param {string} sessionId @returns {any} */
  function renderDef(target, def, view, sessionId) {
    var render = def && (typeof def.render === "function" ? def.render : typeof def.renderPreview === "function" ? def.renderPreview : def.renderInspector);
    if (typeof render !== "function") return null;
    try { var node = render.call(def, target, host, view, sessionId); return node === undefined ? null : node; } catch (ignored) { return null; }
  }
  /** @param {string} sessionId @param {string} path @param {any} view @returns {any} */
  function assetCard(sessionId, path, view) {
    var state = host && host.state ? host.state : {}, record = findAsset(state, path) || {};
    var target = plainData(record);
    target.path = path; target.kind = String(record.kind || classifyAsset(host, path)); target.label = String(record.label || helpers.baseName(path));
    ensureVideoDeferred(host, state, path);
    var preview = null;
    if (registry && typeof registry.previewerFor === "function") { try { preview = renderDef(target, registry.previewerFor(target, host), view, sessionId); } catch (ignored) { preview = null; } }
    if (!preview) preview = ui.col({ key: "inspect-asset-fallback", w: "full", minW: 0, clip: true, gap: 6 }, [clippedText("inspect-asset-path", path, { size: 12, mono: true, selectable: true, help: path }, STACKED),
      ui.text(safeT(host, "preview.unsupported", undefined, "This file type opens in the local app or browser."), { key: "inspect-asset-hint", size: 12 })]);
    /** @type {any[]} */ var children = [
      ui.row({ key: "inspect-asset-head", gap: 8, align: "center" }, [ui.icon(iconForKind(target.kind), { key: "inspect-asset-icon", size: 16 }),
        clippedText("inspect-asset-title", target.label, { size: 13, weight: "semibold", help: target.label })]), preview
    ];
    /** @type {any[]} */ var inspectors = [];
    if (registry && typeof registry.inspectorsFor === "function") { try { inspectors = registry.inspectorsFor(target, host) || []; } catch (ignored) { inspectors = []; } }
    if (Array.isArray(inspectors)) inspectors.forEach(function (/** @type {any} */ inspector, /** @type {number} */ index) {
      var node = renderDef(target, inspector, view, sessionId); if (node) children.push(ui.box({ key: "inspect-inspector-" + index, pad: 4 }, [node]));
    });
    children.push(ui.row({ key: "inspect-asset-actions", gap: 4, wrap: true }, [
      ui.button({ key: "inspect-open-studio", text: safeT(host, "inspect.openStudio", undefined, "Open in Main Studio"), icon: "photo", size: "small", variant: "primary",
        onPress: async function () { if (typeof host.requestOpen === "function") await host.requestOpen({ sessionId: sessionId, path: path, mode: "studio" }); } }),
      ui.button({ key: "inspect-compare-a", text: safeT(host, "assets.compareA", undefined, "Compare A"), icon: "split", size: "small", variant: "ghost",
        onPress: function () { state.compareA = path; if (host.editors && host.editors.compareA) host.editors.compareA.SetText(path); if (typeof host.fire === "function") host.fire(); } }),
      ui.button({ key: "inspect-compare-b", text: safeT(host, "assets.compareB", undefined, "Compare B"), icon: "split", size: "small", variant: "ghost",
        onPress: function () { state.compareB = path; if (host.editors && host.editors.compareB) host.editors.compareB.SetText(path); if (typeof host.fire === "function") host.fire(); } }),
      ui.button({ key: "inspect-reveal", text: safeT(host, "preview.reveal", undefined, "Reveal"), icon: "folder", size: "small", variant: "ghost",
        onPress: function () { if (typeof host.revealInExplorer === "function") host.revealInExplorer(path); else { try { host.svc("System").Reveal(path); } catch (ignored) { /* reveal unavailable */ } } } })
    ]));
    return ui.col({ key: "inspect-asset", w: "full", h: "full", grow: 1, minH: 0, minW: 0, fill: "bg-base" }, [
      ui.col({ key: "inspect-asset-scroll", w: "full", grow: 1, minH: 0, minW: 0, scrollY: true }, [
        ui.col({ key: "inspect-asset-body", w: "full", minW: 0, shrink: false, gap: 10, pad: 10 }, children)
      ])
    ]);
  }
  /** @param {any} worker @param {string} id @returns {any} */
  function workerCard(worker, id) {
    var item = worker && typeof worker === "object" ? worker : {}, state = host && host.state ? host.state : {};
    var label = String(item.label || id), role = String(item.roleId || item.role || ""), status = String(item.status || "active");
    var started = String(item.startedAt || item.updatedAt || ""), task = String(item.taskSummary || item.task || "");
    var child = String(item.childSessionID || item.childSessionId || "");
    var isSeat = teamSeat.isSeat(role);
    if (isSeat) label = teamSeat.seatMeta(host && host.t, item).label;
    /** @type {any[]} */ var children = [ui.row({ key: "inspect-worker-head", gap: 8, align: "center" }, [
      ui.icon("brain", { key: "inspect-worker-icon", size: 16 }),
      clippedText("inspect-worker-title", label, { size: 13, weight: "semibold", help: label }),
      role && !isSeat ? ui.badge({ key: "inspect-worker-role", text: capText(role, 24), label: role, variant: "accent" }) : null,
      ui.badge({ key: "inspect-worker-status", text: capText(status, 16), label: status, variant: "subtle" })
    ])];
    children.push.apply(children, teamSeat.seatNodes(ui, clippedText, host && host.t, item, "inspect-worker", { role: true, model: true }));
    if (task) children.push(clippedText("inspect-worker-task", task, { size: 12, help: task }, STACKED));
    if (started) children.push(clippedText("inspect-worker-started", safeT(host, "team.started", undefined, "Started") + ": " + started, { size: 11, mono: true }, STACKED));
    var related = (Array.isArray(state.activity) ? state.activity : []).filter(function (/** @type {any} */ row) {
      if (!row || typeof row !== "object") return false;
      var owner = String(row.workerId || row.worker || row.roleId || row.role || "");
      return Boolean(owner && (owner === id || (role && !isSeat && owner === role) || owner === label));
    }).slice(0, 6);
    /** @type {any[]} */ var rows = related.map(function (/** @type {any} */ row, /** @type {number} */ index) {
      var text = String(row.label || row.text || row.message || row.kind || ""), path = String(row.path || "");
      if (!path) return clippedText("inspect-worker-activity-" + index, text, { size: 12, help: text }, STACKED);
      var name = helpers.baseName(path), short = capText(text.split(path).join(name), 40);
      return ui.button({ key: "inspect-worker-activity-" + index, text: capText(short.indexOf(name) >= 0 ? short : short + " — " + capText(name, 32), 80), label: text + " — " + path, icon: "eye", size: "small", variant: "ghost",
        onPress: async function () { if (typeof host.requestOpen === "function") await host.requestOpen({ sessionId: String(state.sessionId || ""), path: path, mode: "studio" }); } });
    });
    children.push(ui.col({ key: "inspect-worker-activity", gap: 4 }, rows.length ? rows : [ui.text(safeT(host, "inspect.noActivity", undefined, "No related activity"), { key: "inspect-worker-activity-empty", size: 12 })]));
    if (child) children.push(ui.button({ key: "inspect-worker-subagent", text: safeT(host, "team.trajectory.openSubagent", undefined, "Open Subagent"), icon: "branch", size: "small", variant: "ghost",
      onPress: function () { if (typeof host.openSubagentSession === "function") { host.openSubagentSession(child); return; } try { var tabs = typeof host.svc === "function" ? host.svc("Tabs") : null; if (tabs && typeof tabs.Open === "function") tabs.Open({ sessionId: child, focus: true }); } catch (ignored) { /* Tabs unavailable */ } } }));
    return ui.col({ key: "inspect-worker", w: "full", h: "full", grow: 1, minH: 0, minW: 0, fill: "bg-base" }, [
      ui.col({ key: "inspect-worker-scroll", w: "full", grow: 1, minH: 0, minW: 0, scrollY: true }, [
        ui.col({ key: "inspect-worker-body", w: "full", minW: 0, shrink: false, gap: 8, pad: 10 }, children)
      ])
    ]);
  }
  /** @param {any} view @param {any} props @returns {any} */
  function render(view, props) {
    var state = host && host.state ? host.state : {};
    var key = String(props && props.instance ? props.instance : ""), parsed = parseKey(key);
    if (!parsed) return ui.text(safeT(host, "inspect.empty", undefined, "Open an asset, worker or tab to inspect it."), { key: "inspect-empty", size: 13 });
    var stored = state.inspectTabs && typeof state.inspectTabs === "object" ? (state.inspectTabs[key] || state.inspectTabs[parsed.key]) : null;
    var entry = stored && typeof stored === "object" ? stored : {};
    var sessionId = String(props && props.sessionId ? props.sessionId : (entry.sessionId || state.sessionId || ""));
    if (parsed.kind === "asset") return assetCard(sessionId, String(entry.path || parsed.path || ""), view);
    if (parsed.kind === "worker") {
      var id = String(entry.workerId || parsed.workerId || ""), merged = plainData(findWorker(state, id) || {});
      Object.keys(entry).forEach(function (/** @type {string} */ name) { if (merged[name] === undefined || merged[name] === "" || merged[name] === null) merged[name] = entry[name]; });
      return workerCard(merged, id);
    }
    var extId = String(entry.extId || parsed.extId || ""), tab = findTab(registry, host, extId);
    if (!tab || typeof tab.render !== "function") return ui.text(safeT(host, "inspect.tabMissing", undefined, "This inspection tab is not available.") + " " + extId, { key: "inspect-tab-missing", size: 12 });
    try {
      var width = props && typeof props.width === "number" ? props.width : 440;
      var layout = { width: width, height: props && typeof props.height === "number" ? props.height : 0, isWide: width >= 560, isCompact: width < 380, sessionId: sessionId };
      var node = tab.render(view, host, sessionId, layout);
      var viewportH = layout.height > 0 ? layout.height : "full";
      if (node !== null && node !== undefined) {
        return ui.col({ key: "inspect-tab-" + extId, w: "full", h: viewportH, grow: 1, minH: 0, minW: 0, fill: "bg-base" }, [
          ui.col({ key: "inspect-tab-" + extId + "-scroll", w: "full", grow: 1, minH: 0, minW: 0, scrollY: true }, [
            ui.col({ key: "inspect-tab-" + extId + "-body", w: "full", minW: 0, shrink: false, gap: 0 }, [node])
          ])
        ]);
      }
    } catch (ignored) { /* fall through */ }
    return ui.text(safeT(host, "inspect.tabError", undefined, "This inspection tab failed to render."), { key: "inspect-tab-error", size: 12 });
  }
  /** @param {any} props @returns {void} */
  function onFocus(props) {
    try {
      var state = host && host.state ? host.state : {};
      var sessionId = String(props && props.sessionId ? props.sessionId : (state.sessionId || ""));
      if (sessionId && typeof host.ensureSession === "function") {
        var directory = props && props.directory ? String(props.directory) : String(state.sessionDirectory || "");
        var serverId = props && props.serverId ? String(props.serverId) : String(state.sessionServer || "");
        host.ensureSession(sessionId, directory, serverId);
        if (typeof host.refresh === "function") { try { var pending = host.refresh(sessionId, directory, serverId); if (pending && typeof pending.catch === "function") pending.catch(function () { /* reported by host */ }); } catch (ignored) { /* best-effort */ } }
      }
      var parsed = parseKey(props && props.instance);
      if (parsed && parsed.kind === "asset") {
        var stored = state.inspectTabs && state.inspectTabs[parsed.key];
        var path = String(stored && typeof stored === "object" && stored.path ? stored.path : parsed.path || "");
        var isText = helpers.isTextPreviewPath(path);
        var textKey = helpers.workspaceCacheKey(state, path);
        if (path && isText && typeof host.readTextPreview === "function" && !(state.textPreviews && state.textPreviews[textKey])) {
          try { var loading = host.readTextPreview(path); if (loading && typeof loading.catch === "function") loading.catch(function () { /* recorded by host */ }); } catch (ignored) { /* best-effort */ }
        }
      }
      if (typeof cb.onFocus === "function") cb.onFocus(props);
    } catch (ignored) { /* lifecycle hooks never break the host */ }
  }
  /** @param {any} props @returns {void} */
  function onClose(props) {
    try {
      var state = host && host.state ? host.state : {};
      var key = String(props && props.instance ? props.instance : ""), parsed = key ? parseKey(key) : null;
      var stored = state.inspectTabs && typeof state.inspectTabs === "object" ? (state.inspectTabs[key] || (parsed && state.inspectTabs[parsed.key])) : null;
      var path = parsed && parsed.kind === "asset" ? String(stored && stored.path ? stored.path : parsed.path || "") : "";
      if (path && state.videoId !== null && state.videoId !== undefined && (!state.videoSrc || state.videoSrc === path)) {
        if (typeof host.releaseVideo === "function") { try { host.releaseVideo(); } catch (ignored) { /* already released */ } }
        else { try { var video = typeof host.svc === "function" ? host.svc("Video") : null; if (video && typeof video.Release === "function") video.Release(state.videoId); } catch (ignored) { /* already gone */ } }
        state.videoId = null; state.videoSrc = "";
      }
      if (key && state.inspectTabs && typeof state.inspectTabs === "object") {
        delete state.inspectTabs[key];
        if (parsed && parsed.key !== key) delete state.inspectTabs[parsed.key];
      }
      if (typeof host.fire === "function") host.fire();
      if (typeof cb.onClose === "function") cb.onClose(props);
    } catch (ignored) { /* lifecycle hooks never break the host */ }
  }
  return { id: "inspect", title: safeT(host, "inspect.title", undefined, "Studio Inspect"), icon: "photo", order: 41, width: 440, wide: true, list: list, render: render, onFocus: onFocus, onClose: onClose };
}
module.exports = { buildInspectPanelSpec: buildInspectPanelSpec, openInspectInstance: openInspectInstance };
