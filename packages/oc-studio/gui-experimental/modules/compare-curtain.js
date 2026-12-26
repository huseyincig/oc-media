"use strict";
// Pro Creative Review: pure-Rune interactive Before/After Curtain comparison.
var ui = require("@opencode/ui"), helpers = require("../rpc-helpers.js");
var mediaCache = require("../media-cache.js");
var projectScope = require("../shell/project-scope.js");
var tasks = require("../shell/studio-task.js");

var BASE_STAGE_H = 320;
var MIN_STAGE_W = 160;
var ZOOM_PRESETS = [
  { id: "fit", label: "Fit", factor: 1 },
  { id: "100%", label: "1.35×", factor: 1.35 },
  { id: "150%", label: "1.85×", factor: 1.85 }
];
// Readable on both light and dark themes when the accent token can't be resolved.
var GUIDE_FALLBACK = "#0ea5e9";
var SAFE_ZONE_PRESETS = ["off", "9:16", "4:5", "1:1", "16:9"];
var SAFE_ZONE_CACHE_LIMIT = 16;
var SAFE_9X16 = { top: 250 / 1920, staticBottom: 380 / 1920, caption: 520 / 1920, rail: 140 / 1080 };
/** @type {{ images: any, key: string, handle: any }[]} */
var safeZoneCache = [];
/** @type {{ images: any, key: string }[]} */
var safeZonePending = [];
/** @type {WeakMap<object, { trigger: () => void, cancel: () => void }>} */
var ratioFireThrottles = new WeakMap();

/** @param {any} host @param {string} key @param {any} [args] @param {string} [fallback] @returns {string} */
function tr(host, key, args, fallback) {
  var raw = "";
  try { if (host && typeof host.t === "function") raw = String(args === undefined ? host.t(key) : host.t(key, args)); } catch (ignored) { raw = ""; }
  if ((!raw || raw === key) && fallback !== undefined) return String(fallback);
  return raw || String(fallback !== undefined ? fallback : key);
}
/** @param {any} host @returns {void} */
function fire(host) { try { if (host && typeof host.fire === "function") host.fire(); } catch (ignored) { /* disposed */ } }
/** @param {number} value @param {number} min @param {number} max @returns {number} */
function clamp(value, min, max) { return Math.max(min, Math.min(max, value)); }
/** @param {any} layout @returns {number} */
function layoutWidth(layout) {
  var w = typeof layout === "number" ? layout : layout && typeof layout === "object" ? layout.width || layout.paneWidth || 0 : 0;
  return typeof w === "number" && Number.isFinite(w) && w > 0 ? w : 440;
}
/** Panel width minus the body, compare-root and curtain-card padding, so the stage never clips. @param {any} layout @returns {number} */
function stageWidth(layout) {
  var width = layoutWidth(layout);
  var wide = width >= 560 && !(layout && layout.isCompact);
  return Math.max(MIN_STAGE_W, Math.round(width) - (wide ? 72 : 64));
}
/** @param {any} state @returns {number} */
function curtainRatio(state) {
  var raw = state && typeof state.compareCurtainRatio === "number" ? state.compareCurtainRatio
    : state && typeof state.compareCurtain === "number" ? state.compareCurtain : 0.5;
  return clamp(Number.isFinite(raw) ? raw : 0.5, 0, 1);
}
/** @param {any} host @returns {void} */
function fireRatio(host) {
  if (!host || typeof host !== "object") { fire(host); return; }
  var throttled = ratioFireThrottles.get(host);
  if (!throttled) {
    throttled = tasks.throttle(0.024, function () { fire(host); });
    ratioFireThrottles.set(host, throttled);
  }
  throttled.trigger();
}
/** @param {any} host @param {any} state @param {number} ratio @returns {void} */
function setRatio(host, state, ratio) {
  var next = clamp(ratio, 0, 1);
  state.compareCurtainRatio = next; state.compareCurtain = next; fireRatio(host);
}
/** @param {any} host @param {string} path @returns {string} */
function pathKind(host, path) {
  try { if (host && typeof host.classifyPath === "function") return String(host.classifyPath(path)); } catch (ignored) { /* fallback */ }
  return helpers.classifyPath(path);
}
/** @param {any} host @param {string} path @returns {any} */
function imageHandle(host, path) {
  try {
    if (typeof host.progressiveImage === "function") {
      var progressive = host.progressiveImage(path);
      if (progressive !== null && progressive !== undefined) return progressive;
    }
    if (typeof host.imageFor === "function") {
      var image = host.imageFor(path);
      if (image !== null && image !== undefined) return image;
    }
    if (typeof host.svc === "function") return mediaCache.progressiveImage(host.svc, path, helpers.workspaceScopeKey(host.state));
  } catch (ignored) { /* unavailable image */ }
  return null;
}
/** @param {any} target @returns {any} */
function resolveImages(target) {
  if (!target) return null;
  if (typeof target === "function") {
    try { return target("Images") || null; } catch (ignored) { return null; }
  }
  if (typeof target.FromSvg === "function" || typeof target.Release === "function") return target;
  if (typeof target.svc === "function") {
    try { return target.svc("Images") || null; } catch (ignored) { return null; }
  }
  return null;
}
/** @param {number} value @returns {string} */
function num(value) { return String(Math.round(value * 100) / 100); }
/** @param {any} record @returns {{ width: number, height: number } | null} */
function sizeFrom(record) {
  if (!record || typeof record !== "object") return null;
  var dims = record.dimensions && typeof record.dimensions === "object" ? record.dimensions : {};
  var metrics = record.metrics && typeof record.metrics === "object" ? record.metrics : {};
  var width = Number(record.width || record.pixelWidth || record.pixel_width || record.intrinsicWidth || record.naturalWidth || dims.width || metrics.width || 0);
  var height = Number(record.height || record.pixelHeight || record.pixel_height || record.intrinsicHeight || record.naturalHeight || dims.height || metrics.height || 0);
  return Number.isFinite(width) && width > 0 && Number.isFinite(height) && height > 0 ? { width: width, height: height } : null;
}
/** @param {any} host @param {any} state @param {string} path @param {any} handle @returns {{ width: number, height: number } | null} */
function knownImageSize(host, state, path, handle) {
  var fromHandle = sizeFrom(handle);
  if (fromHandle) return fromHandle;
  if (handle && handle.image) { var nested = sizeFrom(handle.image); if (nested) return nested; }
  var list = state && Array.isArray(state.assets) ? state.assets : [];
  var target = helpers.normalizedWorkspacePath(path);
  for (var i = 0; i < list.length; i += 1) {
    var asset = list[i], raw = helpers.assetPathOf(asset);
    if (!raw) continue;
    if (helpers.normalizedWorkspacePath(raw) === target || helpers.normalizedWorkspacePath(projectScope.relativizePath(state, raw)) === target) {
      var found = sizeFrom(asset) || sizeFrom(asset && asset.raw);
      if (found) return found;
    }
  }
  return null;
}
/** @param {number} stageW @param {number} stageH @param {number} imageH @param {any} size @returns {{ x: number, y: number, w: number, h: number }} */
function fitOverlayRect(stageW, stageH, imageH, size) {
  var boxW = Math.max(1, stageW), boxH = Math.max(1, imageH || stageH);
  if (!size) return { x: 0, y: 0, w: Math.max(1, Math.round(stageW)), h: Math.max(1, Math.round(stageH)) };
  var ratio = size.width / size.height, fitW = boxW, fitH = boxH;
  if (boxW / boxH > ratio) { fitH = boxH; fitW = boxH * ratio; }
  else { fitW = boxW; fitH = boxW / ratio; }
  var w = Math.max(1, Math.round(fitW)), h = Math.max(1, Math.round(fitH));
  return { x: Math.round((stageW - w) / 2), y: Math.round((stageH - h) / 2), w: w, h: h };
}
/** @param {string} id @returns {number} */
function zoomFactor(id) {
  var match = ZOOM_PRESETS.filter(function (/** @type {any} */ entry) { return entry.id === id; })[0];
  return match ? match.factor : 1;
}

/**
 * Build a clean transparent social safe-zone SVG for the given preset and size.
 * @param {string} preset
 * @param {number} width
 * @param {number} height
 * @param {string} [color] SVG paint, normally the resolved "accent" theme token
 * @returns {string}
 */
function buildSafeZoneSvg(preset, width, height, color) {
  var w = Math.max(1, Math.round(width || 1)), h = Math.max(1, Math.round(height || 1));
  var stroke = color || GUIDE_FALLBACK;
  /** @type {string[]} */
  var parts = [];
  /** @param {number} x @param {number} y @param {number} rw @param {number} rh @param {number} opacity @param {string} guide */
  function rect(x, y, rw, rh, opacity, guide) {
    parts.push('<rect data-guide="' + guide + '" x="' + num(x) + '" y="' + num(y) + '" width="' + num(rw) + '" height="' + num(rh) + '" fill="' + stroke + '" fill-opacity="' + num(opacity) + '"/>');
  }
  /** @param {number} x1 @param {number} y1 @param {number} x2 @param {number} y2 @param {string} guide */
  function line(x1, y1, x2, y2, guide) {
    parts.push('<line data-guide="' + guide + '" x1="' + num(x1) + '" y1="' + num(y1) + '" x2="' + num(x2) + '" y2="' + num(y2) + '" stroke="' + stroke + '" stroke-width="1.5" stroke-dasharray="6 5" stroke-opacity="0.95"/>');
  }
  if (preset === "9:16") {
    var top = h * SAFE_9X16.top, staticY = h - h * SAFE_9X16.staticBottom;
    var cap = h - h * SAFE_9X16.caption, rail = w * (1 - SAFE_9X16.rail);
    rect(0, 0, w, top, 0.1, "top-13"); rect(0, cap, w, h - cap, 0.14, "caption-27"); rect(rail, 0, w - rail, h, 0.1, "rail-13");
    rect(0, staticY, w, h - staticY, 0.06, "static-bottom-20");
    line(0, top, w, top, "top-13-line"); line(0, staticY, w, staticY, "static-bottom-20-line");
    line(0, cap, w, cap, "caption-27-line"); line(rail, 0, rail, h, "rail-13-line");
  } else if (preset === "4:5" || preset === "1:1") {
    var mx = w * 0.08, my = h * 0.08;
    rect(mx, my, w - mx * 2, h - my * 2, 0.04, preset === "4:5" ? "margin-4x5" : "margin-1x1");
    line(mx, my, w - mx, my, "margin-top"); line(mx, h - my, w - mx, h - my, "margin-bottom");
    line(mx, my, mx, h - my, "margin-left"); line(w - mx, my, w - mx, h - my, "margin-right");
  } else if (preset === "16:9") {
    var tx = w * 0.1, ty = h * 0.1;
    rect(tx, ty, w - tx * 2, h - ty * 2, 0.04, "title-safe-10");
    line(tx, ty, w - tx, ty, "title-top"); line(tx, h - ty, w - tx, h - ty, "title-bottom");
    line(tx, ty, tx, h - ty, "title-left"); line(w - tx, ty, w - tx, h - ty, "title-right");
  }
  return '<svg xmlns="http://www.w3.org/2000/svg" width="' + w + '" height="' + h + '" viewBox="0 0 ' + w + ' ' + h + '" fill="none">' + parts.join("") + "</svg>";
}

/** SVG paint cannot name a theme token, so resolve "accent" through the Theme service. @param {any} target @returns {string} */
function guideColor(target) {
  try {
    var theme = typeof target === "function" ? target("Theme") : target && typeof target.svc === "function" ? target.svc("Theme") : null;
    var value = theme && typeof theme.Resolve === "function" ? String(theme.Resolve("accent") || "").trim() : "";
    if (/^(#[0-9a-f]{3,8}|(rgb|hsl)a?\([\d\s.,%\/-]+\))$/i.test(value)) return value;
  } catch (ignored) { /* theme unavailable */ }
  return GUIDE_FALLBACK;
}
/** @param {any} svc @param {string} preset @param {number} width @param {number} height @returns {any} */
function findCachedSafeZone(svc, preset, width, height) {
  if (!preset || preset === "off" || SAFE_ZONE_PRESETS.indexOf(preset) < 0) return null;
  var images = resolveImages(svc);
  if (!images) return null;
  var w = Math.max(1, Math.round(width || 1)), h = Math.max(1, Math.round(height || 1));
  var key = preset + "@" + w + "x" + h + "@" + guideColor(svc);
  for (var i = 0; i < safeZoneCache.length; i += 1) {
    var entry = safeZoneCache[i];
    if (entry.images === images && entry.key === key) {
      safeZoneCache.splice(i, 1); safeZoneCache.push(entry); return entry;
    }
  }
  return null;
}
/**
 * Get or allocate a cached SVG overlay handle; bounded LRU releases evictions.
 * Call from user interactions/actions, never from synchronous render().
 * @param {any} svc service getter, host, or Images service
 * @param {string} preset
 * @param {number} width
 * @param {number} height
 * @returns {any}
 */
function getSafeZoneImage(svc, preset, width, height) {
  if (!preset || preset === "off" || SAFE_ZONE_PRESETS.indexOf(preset) < 0) return null;
  var cached = findCachedSafeZone(svc, preset, width, height);
  if (cached) return cached.handle;
  var images = resolveImages(svc);
  if (!images || typeof images.FromSvg !== "function") return null;
  var w = Math.max(1, Math.round(width || 1)), h = Math.max(1, Math.round(height || 1));
  var color = guideColor(svc);
  var key = preset + "@" + w + "x" + h + "@" + color;
  var handle = null;
  try { handle = images.FromSvg(buildSafeZoneSvg(preset, w, h, color)); } catch (ignored) { handle = null; }
  if (handle === null || handle === undefined) return null;
  safeZoneCache.push({ images: images, key: key, handle: handle });
  while (safeZoneCache.length > SAFE_ZONE_CACHE_LIMIT) {
    var evicted = safeZoneCache.shift();
    if (!evicted) break;
    try { if (evicted.images && typeof evicted.images.Release === "function") evicted.images.Release(evicted.handle); } catch (ignored) { /* already gone */ }
  }
  return handle;
}
/** Read-only cache lookup used by synchronous render(); never allocates. @param {any} svc @param {string} preset @param {number} width @param {number} height @returns {any} */
function peekSafeZoneImage(svc, preset, width, height) {
  var cached = findCachedSafeZone(svc, preset, width, height);
  return cached ? cached.handle : null;
}
/**
 * Schedule lazy safe-zone allocation outside render when a cache miss occurs
 * on resize, reopen or session switch; the deferred fire repaints the guide.
 * @param {any} host @param {string} preset @param {number} width @param {number} height
 */
function scheduleSafeZone(host, preset, width, height) {
  if (!preset || preset === "off" || SAFE_ZONE_PRESETS.indexOf(preset) < 0) return;
  var images = resolveImages(host);
  if (!images || typeof images.FromSvg !== "function") return;
  var w = Math.max(1, Math.round(width || 1)), h = Math.max(1, Math.round(height || 1));
  if (findCachedSafeZone(host, preset, w, h)) return;
  var key = preset + "@" + w + "x" + h;
  for (var i = 0; i < safeZonePending.length; i += 1) {
    if (safeZonePending[i].images === images && safeZonePending[i].key === key) return;
  }
  var entry = { images: images, key: key };
  safeZonePending.push(entry);
  tasks.defer(function () {
    var idx = safeZonePending.indexOf(entry);
    if (idx >= 0) safeZonePending.splice(idx, 1);
    var state = host && host.state ? host.state : {};
    if (String(state.compareSafeZone || "off") !== preset) return;
    if (findCachedSafeZone(host, preset, w, h)) return;
    var handle = getSafeZoneImage(host, preset, w, h);
    if (handle !== null && handle !== undefined) fire(host);
  });
}

/**
 * Release cached safe-zone handles for one Images service (or all when omitted).
 * @param {any} [svc]
 * @returns {number} released handle count
 */
function releaseSafeZoneCache(svc) {
  var releaseAll = arguments.length === 0;
  var images = releaseAll ? null : resolveImages(svc);
  var released = 0;
  /** @type {{ images: any, key: string, handle: any }[]} */
  var remaining = [];
  safeZoneCache.forEach(function (/** @type {any} */ entry) {
    if (!releaseAll && entry.images !== images) { remaining.push(entry); return; }
    released += 1;
    try { if (entry.images && typeof entry.images.Release === "function") entry.images.Release(entry.handle); } catch (ignored) { /* already gone */ }
  });
  safeZoneCache = remaining;
  return released;
}

/** @param {any} host @param {string} preset @returns {string} */
function safeZoneDescribe(host, preset) {
  if (preset === "9:16") return tr(host, "compare.curtain.zone.9x16", undefined, "9:16 · Top 13% · Static bottom 20% · Caption 27% · Rail 13%");
  if (preset === "4:5") return tr(host, "compare.curtain.zone.4x5", undefined, "4:5 · 8% safe margin");
  if (preset === "1:1") return tr(host, "compare.curtain.zone.1x1", undefined, "1:1 · 8% safe margin");
  if (preset === "16:9") return tr(host, "compare.curtain.zone.16x9", undefined, "16:9 · 10% title-safe box");
  return tr(host, "compare.curtain.zone.off", undefined, "Off");
}
/** @param {any} host @param {string} preset @returns {string[]} */
function safeZoneLabels(host, preset) {
  if (preset === "9:16") return [tr(host, "compare.curtain.zone.top", undefined, "Top 13%"), tr(host, "compare.curtain.zone.staticBottom", undefined, "Static bottom 20%"), tr(host, "compare.curtain.zone.caption", undefined, "Caption 27%"), tr(host, "compare.curtain.zone.rail", undefined, "Right icon rail 13%")];
  if (preset === "4:5" || preset === "1:1") return [tr(host, "compare.curtain.zone.margin8", undefined, "8% margin")];
  if (preset === "16:9") return [tr(host, "compare.curtain.zone.titleSafe", undefined, "Title-safe 10%")];
  return [];
}
/** @param {any} host @param {any} state @param {{ x: number, y: number, w: number, h: number }} rect @returns {any} */
function safeZoneOverlay(host, state, rect) {
  var zone = typeof state.compareSafeZone === "string" && SAFE_ZONE_PRESETS.indexOf(state.compareSafeZone) >= 0 ? state.compareSafeZone : "off";
  if (zone === "off") return null;
  var left = rect && typeof rect.x === "number" ? rect.x : 0, top = rect && typeof rect.y === "number" ? rect.y : 0;
  var boxW = Math.max(1, Math.round(rect && rect.w || 1)), boxH = Math.max(1, Math.round(rect && rect.h || 1));
  var handle = peekSafeZoneImage(host, zone, boxW, boxH);
  if (handle === null || handle === undefined) scheduleSafeZone(host, zone, boxW, boxH);
  /** @type {any[]} */
  var children = [];
  if (handle !== null && handle !== undefined) {
    children.push(ui.image({ key: "compare-curtain-safe-image", image: handle, label: safeZoneDescribe(host, zone), w: boxW, h: boxH, fit: "fill", pin: { left: 0, top: 0 } }));
  }
  safeZoneLabels(host, zone).forEach(function (/** @type {string} */ text, /** @type {number} */ index) {
    children.push(ui.badge({ key: "compare-curtain-safe-label-" + index, text: text, variant: "accent", pin: { left: 8, top: 8 + index * 22 } }));
  });
  children.push(ui.badge({ key: "compare-curtain-safe-badge", text: zone, variant: "subtle", pin: { right: 12, top: 8 } }));
  return ui.box({ key: "compare-curtain-safe-overlay", w: boxW, h: boxH, pin: { left: left, top: top }, clip: true }, children);
}
/** @param {any} host @param {any} state @returns {any} */
function fallbackCard(host, state) {
  var a = state.compareA ? projectScope.relativizePath(state, String(state.compareA)) : "";
  var b = state.compareB ? projectScope.relativizePath(state, String(state.compareB)) : "";
  /** @type {any[]} */
  var rows = [
    ui.row({ key: "compare-curtain-fallback-head", gap: 6, align: "center" }, [
      ui.icon("split", { key: "compare-curtain-fallback-icon", size: 16 }),
      ui.text(tr(host, "compare.curtain.fallbackTitle", undefined, "Curtain needs two images"), { key: "compare-curtain-fallback-title", size: 13, weight: "semibold", color: "text-strong" })
    ]),
    ui.text(tr(host, "compare.curtain.fallbackBody", undefined, "Curtain (before/after) comparison works with two image files. Switch back to Split to compare videos, audio or other files."), { key: "compare-curtain-fallback-body", size: 12, color: "text-weak" })
  ];
  if (a) rows.push(ui.text("A: " + a, { key: "compare-curtain-fallback-a", size: 11, mono: true, truncate: true, selectable: true }));
  if (b) rows.push(ui.text("B: " + b, { key: "compare-curtain-fallback-b", size: 11, mono: true, truncate: true, selectable: true }));
  rows.push(ui.row({ key: "compare-curtain-fallback-actions", gap: 6, wrap: true }, [
    ui.button({ key: "compare-curtain-switch-split", text: tr(host, "compare.curtain.switchSplit", undefined, "Switch to Split"), icon: "split", size: "small", variant: "ghost",
      onPress: function () { state.compareMode = "split"; fire(host); } })
  ]));
  return ui.col({ key: "compare-curtain-fallback", fill: "surface-1", border: "border-weak", radius: 10, pad: 12, gap: 8, w: "full", minW: 0, clip: true }, rows);
}

/**
 * Render the Curtain (Before/After) comparison surface.
 * @param {any} view render View
 * @param {any} host studio host
 * @param {string} sessionId routed session id
 * @param {any} [layout] layout props ({ width })
 * @returns {any}
 */
function renderCurtainCompare(view, host, sessionId, layout) {
  var h = host || {}, state = h.state || {};
  var pathA = state.compareA ? projectScope.relativizePath(state, String(state.compareA)) : "";
  var pathB = state.compareB ? projectScope.relativizePath(state, String(state.compareB)) : "";
  if (!pathA || !pathB || pathKind(h, pathA) !== "image" || pathKind(h, pathB) !== "image") return fallbackCard(h, state);
  var ratio = curtainRatio(state), stageW = stageWidth(layout), stageH = BASE_STAGE_H;
  var beforeW = Math.round(stageW * ratio);
  var zoom = typeof state.compareZoom === "string" && ZOOM_PRESETS.some(function (/** @type {any} */ e) { return e.id === state.compareZoom; }) ? state.compareZoom : "fit";
  var imageH = Math.round(stageH * zoomFactor(zoom));
  var handleA = imageHandle(h, pathA), handleB = imageHandle(h, pathB);
  var imageSize = knownImageSize(h, state, pathA, handleA) || knownImageSize(h, state, pathB, handleB);
  var overlayRect = fitOverlayRect(stageW, stageH, imageH, imageSize);
  var afterLayer = handleB !== null && handleB !== undefined
    ? ui.image({ key: "compare-curtain-after-image", image: handleB, label: pathB, fit: "contain", w: stageW, h: imageH, radius: 8 })
    : ui.col({ key: "compare-curtain-after-placeholder", w: stageW, h: stageH, align: "center", justify: "center" }, [
        ui.text(pathB, { key: "compare-curtain-after-placeholder-text", size: 12, mono: true, color: "text-weak", truncate: true })
      ]);
  var beforeLayer = handleA !== null && handleA !== undefined
    ? ui.image({ key: "compare-curtain-before-image", image: handleA, label: pathA, fit: "contain", w: stageW, h: imageH, radius: 8 })
    : ui.col({ key: "compare-curtain-before-placeholder", w: stageW, h: stageH, align: "center", justify: "center" }, [
        ui.text(pathA, { key: "compare-curtain-before-placeholder-text", size: 12, mono: true, color: "text-weak", truncate: true })
      ]);
  var stage = ui.frame({
    key: "compare-curtain-stage", w: stageW, h: stageH, fill: "surface-2", border: "border-weak", radius: 10, clip: true,
    cursor: "ew-resize", align: "center", justify: "center", role: "group",
    label: tr(h, "compare.curtain.dragHint", undefined, "Before / After comparison"),
    onDrag: function (/** @type {any} */ event) {
      if (!event || event.cancelled) return;
      var next = null;
      if (typeof event.fx === "number" && Number.isFinite(event.fx)) next = event.fx;
      else if (typeof event.nx === "number" && Number.isFinite(event.nx)) next = event.nx;
      else if (typeof event.x === "number" && typeof event.width === "number" && event.width > 0) next = event.x / event.width;
      if (next === null || !Number.isFinite(next)) return;
      setRatio(h, state, next);
    }
  }, [
    afterLayer,
    ui.box({ key: "compare-curtain-before-clip", clip: true, w: beforeW, h: stageH, pin: { left: 0, top: 0 }, align: "start", justify: "center" }, [beforeLayer]),
    safeZoneOverlay(h, state, overlayRect),
    ui.box({ key: "compare-curtain-divider", w: 1, h: stageH, fill: "accent", pin: { left: beforeW, top: 0 } }),
    ui.box({ key: "compare-curtain-handle", w: 16, h: 36, pin: { left: Math.max(0, beforeW - 8), top: Math.round(stageH / 2) - 18 },
      fill: "surface-1", border: "accent", radius: 8, cursor: "ew-resize", role: "button", label: tr(h, "compare.curtain.handle", undefined, "Drag to compare"), align: "center", justify: "center"
    }, [ui.icon("split", { key: "compare-curtain-handle-icon", size: 12 })]),
    ui.badge({ key: "compare-curtain-badge-before", text: tr(h, "compare.curtain.beforeBadge", undefined, "Before") + " · A", variant: "accent", pin: { left: 8, bottom: 8 } }),
    ui.badge({ key: "compare-curtain-badge-after", text: tr(h, "compare.curtain.afterBadge", undefined, "After") + " · B", variant: "success", pin: { right: 8, bottom: 8 } })
  ]);
  var slider = typeof ui.slider === "function"
    ? ui.slider({
        key: "compare-curtain-slider", value: Math.round(ratio * 100), min: 0, max: 100, step: 1, showValue: true,
        label: tr(h, "compare.curtain.position", undefined, "Curtain position"),
        onChange: function (/** @type {any} */ event) {
          var value = event && typeof event.numberValue === "number" ? event.numberValue : event && event.value !== undefined ? Number(event.value) : NaN;
          if (!Number.isFinite(value)) return;
          setRatio(h, state, value / 100);
        }
      })
    : ui.row({ key: "compare-curtain-slider-fallback", gap: 4, wrap: true, align: "center" }, []);
  var presetButtons = [
    // The ratio is the visible share of Before (A): 100 shows only A, 0 only B.
    { key: "compare-curtain-preset-before", pct: 100, labelKey: "compare.curtain.before", fallback: "Before 100%" },
    { key: "compare-curtain-preset-split", pct: 50, labelKey: "compare.curtain.split", fallback: "Split 50%" },
    { key: "compare-curtain-preset-after", pct: 0, labelKey: "compare.curtain.after", fallback: "After 100%" }
  ].map(function (/** @type {any} */ entry) {
    var active = Math.abs(ratio * 100 - entry.pct) < 0.5;
    return ui.button({ key: entry.key, text: tr(h, entry.labelKey, undefined, entry.fallback), size: "small", variant: active ? "primary" : "ghost", pressed: active,
      onPress: function () { setRatio(h, state, entry.pct / 100); } });
  });
  var zone = typeof state.compareSafeZone === "string" && SAFE_ZONE_PRESETS.indexOf(state.compareSafeZone) >= 0 ? state.compareSafeZone : "off";
  var zoomControl = ui.segmented({
    key: "compare-curtain-zoom", value: zoom, showLabels: true,
    items: ZOOM_PRESETS.map(function (/** @type {any} */ e) { return { id: e.id, label: e.id === "fit" ? tr(h, "compare.curtain.zoom.fit", undefined, "Fit") : e.label }; }),
    onChange: function (/** @type {any} */ event) {
      var next = event && event.value ? String(event.value) : "";
      if (!ZOOM_PRESETS.some(function (/** @type {any} */ e) { return e.id === next; })) return;
      state.compareZoom = next;
      var activeZone = typeof state.compareSafeZone === "string" && SAFE_ZONE_PRESETS.indexOf(state.compareSafeZone) >= 0 ? state.compareSafeZone : "off";
      var nextRect = fitOverlayRect(stageW, stageH, Math.round(stageH * zoomFactor(next)), imageSize);
      if (activeZone !== "off") getSafeZoneImage(h, activeZone, nextRect.w, nextRect.h);
      fire(h);
    }
  });
  var safeControl = ui.segmented({
    key: "compare-curtain-safe-zone", value: zone, showLabels: true,
    items: SAFE_ZONE_PRESETS.map(function (/** @type {string} */ id) { return { id: id, label: id === "off" ? tr(h, "compare.curtain.zone.off", undefined, "Off") : id }; }),
    onChange: function (/** @type {any} */ event) {
      var next = event && event.value ? String(event.value) : "off";
      if (SAFE_ZONE_PRESETS.indexOf(next) < 0) return;
      state.compareSafeZone = next;
      if (next === "off") releaseSafeZoneCache(h);
      else getSafeZoneImage(h, next, overlayRect.w, overlayRect.h);
      fire(h);
    }
  });
  return ui.col({ key: "compare-curtain-root", fill: "surface-1", border: "border-weak", radius: 10, pad: 10, gap: 8, w: "full", minW: 0, clip: true }, [
    ui.row({ key: "compare-curtain-header", gap: 6, align: "center", wrap: true }, [
      ui.text(tr(h, "compare.title", undefined, "Split comparison") + " · " + tr(h, "compare.mode.curtain", undefined, "Curtain"), { key: "compare-curtain-heading", size: 13, weight: "semibold", color: "text-strong" }),
      ui.badge({ key: "compare-curtain-value-badge", text: Math.round(ratio * 100) + "%", variant: "subtle" })
    ]),
    stage,
    ui.col({ key: "compare-curtain-controls", gap: 6, w: "full", minW: 0 }, [
      ui.row({ key: "compare-curtain-slider-row", gap: 8, align: "center", wrap: true }, [slider]),
      ui.row({ key: "compare-curtain-presets", gap: 4, wrap: true, align: "center" }, presetButtons),
      ui.row({ key: "compare-curtain-zoom-row", gap: 6, align: "center", wrap: true }, [
        ui.text(tr(h, "compare.curtain.zoomLabel", undefined, "Zoom"), { key: "compare-curtain-zoom-label", size: 11, color: "text-weak" }),
        zoomControl
      ]),
      ui.row({ key: "compare-curtain-safe-row", gap: 6, align: "center", wrap: true }, [
        ui.text(tr(h, "compare.curtain.safeZoneLabel", undefined, "Safe zones"), { key: "compare-curtain-safe-label", size: 11, color: "text-weak" }),
        safeControl
      ]),
      zone !== "off" ? ui.text(safeZoneDescribe(h, zone), { key: "compare-curtain-safe-description", size: 11, color: "text-weak", truncate: true }) : null
    ])
  ]);
}

module.exports = {
  BASE_STAGE_H: BASE_STAGE_H, ZOOM_PRESETS: ZOOM_PRESETS, SAFE_ZONE_PRESETS: SAFE_ZONE_PRESETS, SAFE_ZONE_CACHE_LIMIT: SAFE_ZONE_CACHE_LIMIT,
  buildSafeZoneSvg: buildSafeZoneSvg, getSafeZoneImage: getSafeZoneImage, peekSafeZoneImage: peekSafeZoneImage, releaseSafeZoneCache: releaseSafeZoneCache, renderCurtainCompare: renderCurtainCompare
};
