"use strict";
// Document, master-file and text previewers. Master sources (.xcf/.kra) never
// reach Images; their paired export is shown instead. Text previews read
// state.textPreviews and schedule one guarded deferred load per path when empty.
var ui = require("@opencode/ui");
var helpers = require("../rpc-helpers.js");
var mediaCache = require("../shell/media-cache.js");
var tasks = require("../shell/studio-task.js");
/** @type {Record<string, number>} */
var IMAGE_EXTS = { png: 1, webp: 1, jpg: 1, jpeg: 1, gif: 1, svg: 1, avif: 1, bmp: 1, tif: 1, tiff: 1, heic: 1, heif: 1, ico: 1 };
/** @type {Record<string, number>} */
var CODE_EXTS = { json: 1, xml: 1, fcpxml: 1, srt: 1, ass: 1, vtt: 1, csv: 1, yaml: 1, yml: 1 };
/** @type {WeakMap<object, Record<string, any>> | null} */
var deferredLoads = typeof WeakMap === "function" ? new WeakMap() : null;
/** @type {Record<string, any>} */
var deferredFallback = {};
/** @param {any} host @param {string} key @param {string} fallback @param {any} [args] @returns {string} */
function tr(host, key, fallback, args) {
  try { if (host && typeof host.t === "function") { var value = host.t(key, args); if (value !== undefined && value !== null && String(value) && String(value) !== key) return String(value); } } catch (ignored) { /* fallback */ }
  return fallback || String(key || "");
}
/** @param {any} host @param {string} name @returns {any} */
function svcOf(host, name) { try { return host && typeof host.svc === "function" ? host.svc(name) : null; } catch (ignored) { return null; } }
/** @param {any} host @returns {any} */
function stateOf(host) { return host && host.state ? host.state : {}; }
/** @param {any} host @returns {void} */
function fire(host) { try { if (host && typeof host.fire === "function") host.fire(); } catch (ignored) { /* disposed */ } }
/** @param {any} host @param {string} label @param {any} err @returns {void} */
function logError(host, label, err) { try { if (host && typeof host.logError === "function") host.logError("OC-Studio preview: " + label, err); } catch (ignored) { /* best-effort */ } }
/** @param {string} key @param {string} text @param {any} [extra] @param {() => any} [onPress] @returns {any} */
function btn(key, text, extra, onPress) {
  var p = extra || {};
  return ui.button({ key: key, text: text, icon: p.icon, size: p.size || "small", variant: p.variant || "ghost", disabled: p.disabled, pressed: p.pressed, label: p.label, onPress: onPress || p.onPress });
}
/** @param {string} path @returns {string} */
function extensionOf(path) { var clean = String(path || "").split(/[?#]/)[0]; var dot = clean.lastIndexOf("."); return dot < 0 || dot === clean.length - 1 ? "" : clean.slice(dot + 1).toLowerCase(); }
/** @param {any} value @returns {boolean} */
function looksHost(value) { return Boolean(value && typeof value === "object" && (value.state || typeof value.svc === "function" || typeof value.t === "function" || typeof value.progressiveImage === "function" || typeof value.imageFor === "function")); }
/** @param {any} value @returns {boolean} */
function looksAsset(value) { return typeof value === "string" || Boolean(value && typeof value === "object" && (typeof value.path === "string" || typeof value.kind === "string" || typeof value.file === "string")); }
/** @param {any} value @returns {any} */
function normalizeAsset(value) { if (value && typeof value === "object") return value; var path = String(value || ""); return { path: path, kind: helpers.classifyPath(path), label: helpers.baseName(path) }; }
/** @param {any} a @param {any} b @param {any} c @param {any} d @returns {any} */
function resolveArgs(a, b, c, d) {
  if (looksHost(a)) {
    if (typeof b === "string" && c && typeof c === "object" && looksAsset(c)) return { host: a, asset: normalizeAsset(c), view: d && typeof d === "object" ? d : null, sessionId: b };
    if (!looksAsset(b) && typeof c === "string" && looksAsset(d)) return { host: a, asset: normalizeAsset(d), view: b && typeof b === "object" ? b : null, sessionId: c };
    if (looksAsset(b)) return { host: a, asset: normalizeAsset(b), view: c && typeof c === "object" ? c : null, sessionId: typeof d === "string" ? d : (typeof c === "string" ? c : "") };
    return { host: a, asset: normalizeAsset(b || c), view: c && typeof c === "object" ? c : null, sessionId: typeof d === "string" ? d : "" };
  }
  if (looksHost(b) && !looksAsset(a)) {
    if (typeof c === "string" && looksAsset(d)) return { host: b, asset: normalizeAsset(d), view: a && typeof a === "object" ? a : null, sessionId: c };
    if (looksAsset(c)) return { host: b, asset: normalizeAsset(c), view: a && typeof a === "object" ? a : null, sessionId: typeof d === "string" ? d : "" };
  }
  return { host: b || {}, asset: normalizeAsset(a), view: c && typeof c === "object" ? c : null, sessionId: typeof d === "string" ? d : (typeof c === "string" ? c : "") };
}
/** @param {any} host @param {string} path @returns {any} */
function imageHandle(host, path) {
  var target = String(path || "");
  if (!target) return null;
  try { if (host && typeof host.progressiveImage === "function") { var progressive = host.progressiveImage(target); if (progressive !== null && progressive !== undefined) return progressive; } } catch (ignored) { /* fall through */ }
  try { if (host && typeof host.imageFor === "function") { var full = host.imageFor(target); if (full !== null && full !== undefined) return full; } } catch (ignored) { /* fall through */ }
  try { if (host && typeof host.svc === "function") return mediaCache.imageFor(host.svc, target, "full", helpers.workspaceScopeKey(stateOf(host))); } catch (ignored) { /* unavailable */ }
  return null;
}
/** @param {any} value @returns {string} */
function companionValue(value) { if (typeof value === "string") return value.trim(); if (value && typeof value === "object") return String(value.path || value.file || "").trim(); return ""; }
/** @param {any} asset @param {any} state @returns {string} */
function companionOf(asset, state) {
  var direct = companionValue(asset && asset.companionPreview);
  if (direct) return direct;
  var path = helpers.assetPathOf(asset);
  var list = state && Array.isArray(state.assets) ? state.assets : [];
  for (var index = 0; index < list.length; index += 1) {
    var entry = list[index];
    var entryPath = helpers.assetPathOf(entry);
    var paired = companionValue(entry && entry.companionPreview);
    if (entryPath === path && paired) return paired;
    if (paired === path && entryPath && IMAGE_EXTS[extensionOf(entryPath)]) return entryPath;
  }
  return "";
}
/** @param {any} host @param {string} path @returns {any} */
function openLocalButton(host, path) {
  return btn("master-open-local", tr(host, "preview.openLocal", "Open in Local App"), { icon: "monitor" }, function () {
    var opened = false;
    try {
      if (host && typeof host.openLocalApp === "function") opened = Boolean(host.openLocalApp(path));
      else { var system = svcOf(host, "System"); opened = Boolean(system && typeof system.OpenPath === "function" && system.OpenPath(path)); }
    } catch (ignored) { opened = false; }
    if (!opened && host && typeof host.toastError === "function") { try { host.toastError(tr(host, "toast.previewFailed", "Could not open the preview"), path); } catch (ignored) { /* toast */ } }
  });
}
/** @param {any} asset @param {any} hostArg @param {any} [view] @param {string} [sessionId] @returns {any} */
function renderMasterPreview(asset, hostArg, view, sessionId) {
  var args = resolveArgs(asset, hostArg, view, sessionId);
  var host = args.host;
  var state = stateOf(host);
  var path = helpers.assetPathOf(args.asset);
  var sid = args.sessionId || state.sessionId || "";
  var isSvgMaster = extensionOf(path) === "svg";
  var companion = companionOf(args.asset, state);
  /** @type {any[]} */
  var children = [
    ui.row({ key: "master-head", gap: 8, align: "center", wrap: true }, [
      ui.icon("photo", { key: "master-icon", size: 16 }),
      ui.text(tr(host, "preview.masterTitle", "Master file"), { key: "master-title", size: 14, weight: "semibold" }),
      ui.badge({ key: "master-badge", text: tr(host, "preview.master", "Master"), variant: "accent" })
    ]),
    ui.text(path, { key: "master-path", size: 12, mono: true, selectable: true, truncate: true })
  ];
  if (isSvgMaster) {
    var svgHandle = imageHandle(host, path);
    if (svgHandle) children.push(ui.image({ key: "master-svg-image", image: svgHandle, label: path, fit: "contain", preview: true, w: "full", h: 300, radius: 8 }));
    else children.push(ui.text(tr(host, "preview.masterNeedLocal", "Open this master in a local app to view it."), { key: "master-svg-missing", size: 12 }));
  } else {
    var companionIsImage = Boolean(companion) && !helpers.isMasterFile(companion) && Boolean(IMAGE_EXTS[extensionOf(companion)]);
    var companionHandle = companionIsImage ? imageHandle(host, companion) : null;
    if (companionHandle) {
      children.push(ui.text(tr(host, "preview.companionPreview", "Companion export") + ": " + companion, { key: "master-companion-path", size: 12, mono: true, selectable: true, truncate: true }));
      children.push(ui.image({ key: "master-companion-image", image: companionHandle, label: companion, fit: "contain", preview: true, w: "full", h: 300, radius: 8 }));
    } else if (companion) {
      children.push(ui.col({ key: "master-companion-info", gap: 4, pad: 8 }, [
        ui.text(tr(host, "preview.companionPreview", "Companion export"), { key: "master-companion-head", size: 13, weight: "semibold" }),
        ui.text(companion, { key: "master-companion-path", size: 12, mono: true, selectable: true, truncate: true }),
        ui.text(tr(host, "preview.masterCompanionHint", "Preview the companion export in Studio or open it in a local app."), { key: "master-companion-hint", size: 12 })
      ]));
    } else {
      children.push(ui.col({ key: "master-info-card", gap: 6, pad: 8 }, [
        ui.text(tr(host, "preview.masterInfoTitle", "Master source file"), { key: "master-info-title", size: 13, weight: "semibold" }),
        ui.text(tr(host, "preview.masterInfo", "Master files open in their local editor. Export a companion preview to view it here."), { key: "master-info-text", size: 12 })
      ]));
    }
  }
  /** @type {any[]} */
  var actions = [];
  if (companion) {
    actions.push(btn("master-open-companion", tr(host, "preview.openCompanion", "Open Companion Export"), { icon: "eye", variant: "primary" }, async function () {
      if (host && typeof host.requestOpen === "function") { try { await host.requestOpen({ sessionId: sid, path: companion, mode: "studio" }); } catch (err) { logError(host, "open companion", err); } return; }
      try { if (host && typeof host.openLocalApp === "function") host.openLocalApp(companion); } catch (ignored) { /* unavailable */ }
    }));
  }
  actions.push(openLocalButton(host, path));
  children.push(ui.row({ key: "master-actions", gap: 6, wrap: true }, actions));
  return ui.col({ key: "preview-master-col", gap: 8 }, children);
}
/** @param {any} host @returns {Record<string, any>} */
function deferredGuard(host) {
  var keyHost = host && host.state && typeof host.state === "object" ? host.state : host;
  /** @type {Record<string, any>} */
  var guard = deferredFallback;
  if (deferredLoads && keyHost && typeof keyHost === "object") {
    guard = deferredLoads.get(keyHost) || {};
    deferredLoads.set(keyHost, guard);
  }
  return guard;
}
/** @param {any} host @param {string} sessionId @param {string} path @returns {string} */
function deferredKey(host, sessionId, path) {
  var state = host && host.state ? host.state : {};
  var sid = String(sessionId || state.sessionId || "");
  return sid + ":" + helpers.workspaceScopeKey(state) + ":" + path;
}
/** @param {any} host @param {string} path @param {boolean} [force] @param {string} [sessionId] @returns {boolean} */
function scheduleTextLoad(host, path, force, sessionId) {
  if (!host || typeof host.readTextPreview !== "function") return false;
  var guard = deferredGuard(host);
  var key = deferredKey(host, sessionId || "", path);
  if (force) delete guard[key];
  if (!force && guard[key]) return false;
  var token = {};
  guard[key] = token;
  tasks.defer(function () {
    if (guard[key] !== token) return;
    try {
      var pending = force ? host.readTextPreview(path, { force: true }) : host.readTextPreview(path);
      if (pending && typeof pending.catch === "function") pending.catch(function () { /* cached error state */ });
    } catch (err) { logError(host, "readTextPreview", err); }
    finally { if (guard[key] === token) delete guard[key]; }
  });
  return true;
}
/** @param {any} host @returns {any} */
function loadingNode(host) {
  return ui.row({ key: "text-loading-row", gap: 8, align: "center" }, [ui.loader({ key: "text-loading-spinner" }), ui.text(tr(host, "status.loading", "Loading…"), { key: "text-loading-text", size: 12 })]);
}
/** @param {any} host @param {any} state @returns {any} */
function brandKitHeader(host, state) {
  var summary = state.brandSummary && typeof state.brandSummary === "object" ? state.brandSummary : {};
  var name = summary.brandName || summary.name ? String(summary.brandName || summary.name) : "";
  var colors = Array.isArray(summary.colors) ? summary.colors : [];
  /** @type {any[]} */
  var children = [ui.row({ key: "brand-head", gap: 8, align: "center", wrap: true }, [
    ui.icon("sparkles", { key: "brand-icon", size: 18 }),
    ui.text(tr(host, "preview.brandKitTitle", "Brand Kit"), { key: "brand-title", size: 15, weight: "semibold" }),
    name ? ui.text(name, { key: "brand-name", size: 12, weight: "medium" }) : null
  ])];
  if (colors.length) {
    children.push(ui.row({ key: "brand-colors", gap: 4, wrap: true, align: "center" }, colors.slice(0, 12).map(function (/** @type {any} */ color, /** @type {number} */ index) {
      /** @type {any} */
      var props = { key: "brand-swatch-" + index, w: 18, h: 18, radius: 4, help: String(color) };
      try { if (typeof ui.hex === "function") props.fill = ui.hex(String(color)); } catch (ignored) { /* neutral swatch */ }
      return ui.box(props);
    })));
  }
  return ui.col({ key: "brand-kit-header", gap: 6, pad: 8 }, children);
}
/** @param {any} asset @param {any} hostArg @param {any} [view] @param {string} [sessionId] @returns {any} */
function renderTextPreview(asset, hostArg, view, sessionId) {
  var args = resolveArgs(asset, hostArg, view, sessionId);
  var host = args.host;
  var state = stateOf(host);
  var path = helpers.assetPathOf(args.asset);
  var sid = String(args.sessionId || state.sessionId || "");
  var extension = extensionOf(path);
  var cacheKey = helpers.workspaceCacheKey(state, path);
  var cache = state.textPreviews && typeof state.textPreviews === "object" ? state.textPreviews[cacheKey] : undefined;
  var record = typeof cache === "string" ? { status: "loaded", ok: true, text: cache } : (cache && typeof cache === "object" ? cache : null);
  var canLoad = Boolean(host && typeof host.readTextPreview === "function");
  var isEmpty = !record || (record.status !== "loaded" && record.status !== "loading" && record.status !== "error" && record.ok !== true && record.ok !== false);
  if (isEmpty) {
    if (canLoad) { scheduleTextLoad(host, path, false, sid); return ui.col({ key: "preview-text-col", gap: 8 }, [loadingNode(host)]); }
    return ui.col({ key: "preview-text-col", gap: 8 }, [btn("text-load", tr(host, "preview.loadText", "Load Preview"), { icon: "eye" }, function () { scheduleTextLoad(host, path, true, sid); })]);
  }
  if (record.status === "loading") return ui.col({ key: "preview-text-col", gap: 8 }, [loadingNode(host)]);
  if (record.status === "error" || record.ok === false) {
    return ui.col({ key: "preview-text-col", gap: 8 }, [
      ui.text(record.error ? String(record.error) : tr(host, "status.error", "Something went wrong"), { key: "text-error", size: 12 }),
      btn("text-retry", tr(host, "status.retry", "Retry"), { icon: "refresh", disabled: !canLoad }, function () {
        try { if (state.textPreviews && typeof state.textPreviews === "object") delete state.textPreviews[cacheKey]; } catch (ignored) { /* cache already cleared */ }
        scheduleTextLoad(host, path, true, sid);
        fire(host);
      })
    ]);
  }
  var source = typeof record.text === "string" ? record.text : "";
  /** @type {any[]} */
  var children = [];
  if (path.toLowerCase().endsWith("brand-kit.json")) children.push(brandKitHeader(host, state));
  if (extension === "md" && typeof ui.markdown === "function") children.push(ui.markdown({ key: "text-markdown", source: source, size: 12, selectable: true }));
  else if (CODE_EXTS[extension] && typeof ui.code === "function") children.push(ui.code({ key: "text-code", content: source, language: extension, wrap: true, maxLines: 24 }));
  else if (extension !== "md") children.push(ui.text(source, { key: "text-mono", size: 12, mono: true, selectable: true }));
  else children.push(ui.text(source, { key: "text-markdown-fallback", size: 12, mono: true, selectable: true }));
  if (record.truncated) children.push(ui.text(tr(host, "preview.textTruncated", "Preview truncated to 64 KB."), { key: "text-truncated", size: 11 }));
  return ui.col({ key: "preview-text-col", gap: 8 }, children);
}
/** @param {any} asset @returns {boolean} */
function matchesMaster(asset) {
  var path = helpers.assetPathOf(asset);
  var extension = extensionOf(path);
  if (helpers.isMasterFile(path)) return true;
  if (extension !== "svg" || !asset || typeof asset !== "object") return false;
  return String(asset.assetRole || "") === "master" || Boolean(companionValue(asset.companionPreview));
}
/** @param {any} asset @returns {boolean} */
function matchesText(asset) { return helpers.isTextPreviewPath(helpers.assetPathOf(asset)); }
/** @param {any} registry @returns {void} */
function registerDocPreviewers(registry) {
  if (!registry || typeof registry.registerPreviewer !== "function") return;
  registry.registerPreviewer({ id: "master", order: 10, matches: matchesMaster, render: function (/** @type {any} */ a, /** @type {any} */ h, /** @type {any} */ v, /** @type {any} */ s) { return renderMasterPreview(a, h, v, s); } });
  registry.registerPreviewer({ id: "text", order: 45, matches: matchesText, render: function (/** @type {any} */ a, /** @type {any} */ h, /** @type {any} */ v, /** @type {any} */ s) { return renderTextPreview(a, h, v, s); } });
}
module.exports = { scheduleTextLoad: scheduleTextLoad, registerDocPreviewers: registerDocPreviewers, renderMasterPreview: renderMasterPreview, renderTextPreview: renderTextPreview };
