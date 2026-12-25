"use strict";

// Empty-state quick-pick gallery for the Preview tab. Shows up to four of the
// latest visual/deliverable assets in the active scope so a workspace with
// files never lands on a dead blank preview screen.

var ui = require("@opencode/ui");
var helpers = require("../rpc-helpers.js");
var projectScope = require("../shell/project-scope.js");

/**
 * @param {any} host
 * @param {string} key
 * @param {string} fallback
 * @param {any} [args]
 * @returns {string}
 */
function tr(host, key, fallback, args) {
  var value = "";
  try {
    if (host && typeof host.t === "function") value = String(args === undefined ? host.t(key) : host.t(key, args));
  } catch (ignored) { value = ""; }
  if (!value || value === key) {
    value = String(fallback !== undefined ? fallback : key);
    if (args && typeof args === "object") {
      value = value.replace(/\{\{(\w+)\}\}/g, function (match, name) {
        return Object.prototype.hasOwnProperty.call(args, name) ? String(args[name]) : match;
      });
    }
  }
  return value;
}

/** @param {any} asset @param {any} state @returns {string} */
function companionPath(asset, state) {
  var raw = asset && typeof asset === "object" ? asset.companionPreview : "";
  if (typeof raw === "string" && raw.trim()) return projectScope.relativizePath(state || {}, raw.trim());
  if (raw && typeof raw === "object" && typeof raw.path === "string" && raw.path.trim()) {
    return projectScope.relativizePath(state || {}, raw.path.trim());
  }
  return "";
}

/**
 * Pick up to `limit` latest visual/deliverable assets in the active scope.
 * @param {any} state
 * @param {number} [limit]
 * @returns {any[]}
 */
function latestQuickAssets(state, limit) {
  var max = typeof limit === "number" && limit > 0 ? Math.floor(limit) : 4;
  var list = state && Array.isArray(state.assets) ? state.assets : [];
  /** @type {any[]} */
  var all = [];
  /** @type {any[]} */
  var visual = [];
  list.forEach(function (/** @type {any} */ asset, /** @type {number} */ index) {
    if (!asset) return;
    var path = projectScope.relativizePath(state || {}, helpers.assetPathOf(asset));
    if (!path) return;
    if (String((state && state.activeProject) || "all") !== "all" && !projectScope.assetInScope(state || {}, asset)) return;
    var kind = String((asset && asset.kind) || helpers.classifyPath(path) || "");
    var role = String((asset && asset.assetRole) || "").toLowerCase();
    var raw = asset && typeof asset.modifiedAt === "string" ? Date.parse(asset.modifiedAt) : NaN;
    var item = {
      asset: asset,
      path: path,
      kind: kind,
      time: Number.isFinite(raw) ? raw : -Infinity,
      order: index
    };
    all.push(item);
    var isVisual = kind === "image" || kind === "master" || kind === "video" ||
      role === "master" || role === "export" || Boolean(companionPath(asset, state));
    if (isVisual) visual.push(item);
  });
  var pool = visual.length ? visual : all;
  pool.sort(function (/** @type {any} */ left, /** @type {any} */ right) {
    if (left.time > right.time) return -1;
    if (left.time < right.time) return 1;
    return left.order - right.order;
  });
  return pool.slice(0, max);
}

/** @param {any} host @param {any} asset @param {string} path @param {any} state @returns {any} */
function quickThumbnail(host, asset, path, state) {
  var kind = String((asset && asset.kind) || helpers.classifyPath(path) || "");
  var source = path;
  if (kind === "master") source = companionPath(asset, state);
  else if (kind !== "image") source = "";
  if (!source) return null;
  try {
    if (host && typeof host.thumbFor === "function") {
      var thumb = host.thumbFor(source);
      if (thumb !== null && thumb !== undefined) return thumb;
    }
  } catch (ignored) { /* fall through */ }
  try {
    if (host && typeof host.progressiveImage === "function") {
      var progressive = host.progressiveImage(source);
      if (progressive !== null && progressive !== undefined) return progressive;
    }
  } catch (ignored) { /* fall through */ }
  try {
    if (host && typeof host.imageFor === "function") {
      var full = host.imageFor(source);
      if (full !== null && full !== undefined) return full;
    }
  } catch (ignored) { /* unavailable image */ }
  return null;
}

/** @param {any} host @param {string} sessionId @param {any} item @param {number} index @param {any} state @returns {any} */
function quickPickCard(host, sessionId, item, index, state) {
  var path = String(item.path || "");
  var name = String((item.asset && (item.asset.label || item.asset.title)) || helpers.baseName(path) || path);
  var handle = quickThumbnail(host, item.asset, path, state);
  var thumb = handle
    ? ui.image({ key: "preview-quick-pick-image-" + index, image: handle, label: name, fit: "cover", w: "full", h: 64, radius: 4 })
    : ui.col({
        key: "preview-quick-pick-icon-" + index,
        fill: "surface-1",
        border: "border-weak",
        radius: 4,
        h: 64,
        align: "center",
        justify: "center"
      }, [
        ui.icon(item.kind === "video" ? "outline-video" : item.kind === "audio" ? "outline-audio" : item.kind === "document" ? "file-document" : "photo", {
          key: "preview-quick-pick-glyph-" + index, size: 20
        })
      ]);
  return ui.col({
    key: "preview-quick-pick-" + index,
    fill: "surface-2",
    border: "border-weak",
    radius: 8,
    pad: 6,
    gap: 4,
    w: "full",
    minW: 0,
    clip: true,
    hover: "surface-hover",
    role: "button",
    label: tr(host, "preview.quickOpenLatest", "Open latest: {{name}}", { name: name }),
    help: path,
    onPress: async function () {
      if (host && typeof host.requestOpen === "function") {
        try {
          await host.requestOpen({ sessionId: String(sessionId || ""), path: path, mode: "studio" });
        } catch (ignored) { /* host reports open errors */ }
        return;
      }
      if (host && typeof host.setPreviewPath === "function") {
        host.setPreviewPath(path);
      } else if (host && host.editors && host.editors.path && typeof host.editors.path.SetText === "function") {
        host.editors.path.SetText(path);
      }
    }
  }, [
    thumb,
    ui.box({ key: "preview-quick-pick-name-box-" + index, w: "full", minW: 0, clip: true }, [
      ui.text(name, { key: "preview-quick-pick-name-" + index, size: 11, weight: "medium", color: "text-strong", truncate: true })
    ])
  ]);
}

/**
 * @param {any} host
 * @param {string} sessionId
 * @param {any} state
 * @param {any} [layout]
 * @returns {any}
 */
function renderQuickPickGallery(host, sessionId, state, layout) {
  var picks = latestQuickAssets(state, 4);
  if (!picks.length) return null;
  var cols = layout && (layout.isCompact || layout.width < 380) ? 1 : 2;
  return ui.col({ key: "preview-quick-picks-section", gap: 6, w: "full", minW: 0 }, [
    ui.row({ key: "preview-quick-picks-head", gap: 6, align: "center", wrap: true, w: "full", minW: 0 }, [
      ui.icon("sparkles", { key: "preview-quick-picks-icon", size: 14 }),
      ui.text(tr(host, "preview.latestDeliverables", "Latest deliverables"), {
        key: "preview-quick-picks-title", size: 12, weight: "semibold", color: "text-strong"
      })
    ]),
    ui.box({ key: "preview-quick-picks", cols: cols, gap: 6, w: "full", minW: 0 }, picks.map(function (/** @type {any} */ item, /** @type {number} */ index) {
      return quickPickCard(host, sessionId, item, index, state);
    }))
  ]);
}

module.exports = {
  latestQuickAssets: latestQuickAssets,
  renderQuickPickGallery: renderQuickPickGallery
};
