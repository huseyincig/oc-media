"use strict";
// Compare module: split compare with ratio sizing, metadata strips, quick pairs and safe media.
var ui = require("@opencode/ui");
var helpers = require("../rpc-helpers.js");
var mediaCache = require("../media-cache.js");
var projectScope = require("../shell/project-scope.js");
var compareCurtain = require("./compare-curtain.js");
var comparePairs = require("./compare-pairs.js");
var MIN_PANE_SIZE = 140, MIN_RATIO = 0.15, MAX_RATIO = 0.85;

/** @param {any} host @param {string} key @param {any} [args] @param {string} [fallback] @returns {string} */
function safeT(host, key, args, fallback) {
  var raw = ""; try { if (host && typeof host.t === "function") raw = String(args === undefined ? host.t(key) : host.t(key, args)); } catch (ignored) { raw = ""; }
  if ((!raw || raw === key) && fallback !== undefined) return String(fallback);
  return raw || String(fallback !== undefined ? fallback : key);
}
/** @param {number} value @param {number} min @param {number} max @returns {number} */
function clamp(value, min, max) { return Math.max(min, Math.min(max, value)); }
/** @param {any} layout @returns {number} */
function layoutWidth(layout) {
  var w = typeof layout === "number" ? layout : layout && typeof layout === "object" ? layout.width || layout.paneWidth || 0 : 0;
  return typeof w === "number" && Number.isFinite(w) && w > 0 ? w : 440;
}
/** @param {any} host @param {string} path @returns {string} */
function pathKind(host, path) {
  try { if (host && typeof host.classifyPath === "function") return String(host.classifyPath(path)); } catch (ignored) { /* shared fallback */ }
  return helpers.classifyPath(path);
}
/** @param {any} value @returns {string} */
function companionPath(value) {
  if (typeof value === "string") return value;
  return value && typeof value === "object" ? String(value.path || value.file || "") : "";
}
/** @param {any} state @param {string} path @returns {any} */
function findAsset(state, path) {
  var target = projectScope.relativizePath(state, path);
  if (!target || !state || !Array.isArray(state.assets)) return null;
  for (var i = 0; i < state.assets.length; i += 1) {
    var asset = state.assets[i];
    if (typeof asset === "string") { if (projectScope.relativizePath(state, asset) === target) return { path: target }; continue; }
    if (asset && typeof asset === "object" && projectScope.relativizePath(state, String(asset.path || asset.file || asset.relativePath || "")) === target) return asset;
  }
  return null;
}
/** @param {number} bytes @returns {string} */
function formatSize(bytes) {
  if (typeof bytes !== "number" || !Number.isFinite(bytes) || bytes <= 0) return "";
  if (bytes < 1024) return Math.round(bytes) + " B";
  if (bytes < 1024 * 1024) return Number((bytes / 1024).toFixed(1)) + " KB";
  return Number((bytes / (1024 * 1024)).toFixed(1)) + " MB";
}
/** @param {any} state @param {string} path @param {any} asset @returns {string} */
function companionFor(state, path, asset) {
  var target = projectScope.relativizePath(state, path);
  var candidate = companionPath(asset && asset.companionPreview);
  if (candidate) candidate = projectScope.relativizePath(state, candidate);
  if (!candidate && state && Array.isArray(state.assets)) for (var i = 0; i < state.assets.length; i += 1) {
    var other = state.assets[i];
    var otherPath = other && typeof other === "object" ? projectScope.relativizePath(state, String(other.path || "")) : "";
    if (otherPath && otherPath !== target && projectScope.relativizePath(state, companionPath(other.companionPreview)) === target) { candidate = otherPath; break; }
  }
  return candidate && candidate !== target && !helpers.isMasterFile(candidate) ? candidate : "";
}
/** @param {any} host @param {string} path @returns {any} */
function resolveImageHandle(host, path) {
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
/** @param {any} host @param {string} slot @param {string} path @returns {any} */
function paneMedia(host, slot, path) {
  if (!path) return ui.text(safeT(host, "compare.empty"), { key: "compare-pane-empty-" + slot, size: 13, color: "text-weak" });
  var state = host.state || {}, asset = findAsset(state, path);
  if (helpers.isMasterFile(path)) {
    var companion = companionFor(state, path, asset);
    if (companion && pathKind(host, companion) === "image") {
      var masterImage = resolveImageHandle(host, companion);
      if (masterImage !== null && masterImage !== undefined) {
        return ui.col({ key: "compare-master-" + slot, gap: 4 }, [
          ui.image({ key: "compare-image-" + slot, image: masterImage, label: companion, fit: "contain", preview: true, w: "full", h: 320, radius: 8 }),
          ui.text(companion, { key: "compare-master-hint-" + slot, size: 11, mono: true, truncate: true, color: "text-weak" })
        ]);
      }
    }
    return ui.text(safeT(host, "preview.unsupported") + " " + shortName(helpers.baseName(path)), { key: "compare-master-empty-" + slot, size: 12, color: "text-weak", help: path });
  }
  var kind = pathKind(host, path);
  if (kind === "image") {
    var handle = resolveImageHandle(host, path);
    if (handle !== null && handle !== undefined) {
      return ui.image({ key: "compare-image-" + slot, image: handle, label: path, fit: "contain", preview: true, w: "full", h: 320, radius: 8 });
    }
  }
  if (helpers.isPlayableVideoPath(path)) {
    return ui.video({ key: "compare-video-" + slot, src: path, w: "full", h: 320, radius: 8, controls: true, playing: false, muted: true });
  }
  if (kind === "audio") return ui.col({ key: "compare-audio-" + slot, gap: 8 }, [
    ui.icon("outline-audio", { size: 20 }),
    ui.button({ key: "compare-audio-play-" + slot, text: safeT(host, "preview.audioPlay"), size: "small", variant: "ghost",
      onPress: async function () { if (typeof host.playAudioFile === "function") await host.playAudioFile(path); } }),
    state.audioPlaying && state.audioPath === path
      ? ui.button({ key: "compare-audio-stop-" + slot, text: safeT(host, "preview.audioStop", undefined, "Stop audio"), icon: "stop", size: "small", variant: "ghost",
        onPress: function () {
          if (typeof host.stopAudio === "function") host.stopAudio();
          if (typeof host.fire === "function") host.fire();
        } })
      : null
  ]);
  return ui.text(safeT(host, "preview.unsupported") + " " + shortName(helpers.baseName(path)), { key: "compare-other-" + slot, size: 12, color: "text-weak", help: path });
}
/** @param {any} host @param {any} state @param {string} slot @param {string} path @returns {any} */
function metadataStrip(host, state, slot, path) {
  var asset = findAsset(state, path);
  if (!asset) return null;
  var kind = String(asset.kind || pathKind(host, path) || ""), sizeText = formatSize(asset.sizeBytes);
  var companion = companionPath(asset.companionPreview);
  if (companion) companion = projectScope.relativizePath(state, companion);
  /** @type {any[]} */
  var badges = [];
  if (kind) badges.push(ui.badge({ key: "compare-meta-kind-" + slot, text: kind, variant: "subtle" }));
  if (asset.assetRole) badges.push(ui.badge({ key: "compare-meta-role-" + slot, text: String(asset.assetRole), variant: "accent" }));
  if (sizeText) badges.push(ui.badge({ key: "compare-meta-size-" + slot, text: sizeText, variant: "subtle" }));
  /** @type {any[]} */
  var rows = [];
  if (badges.length) rows.push(ui.row({ key: "compare-meta-row-" + slot, gap: 4, wrap: true, align: "center" }, badges));
  if (asset.modifiedAt) rows.push(ui.text(safeT(host, "compare.modified", undefined, "Modified") + ": " + String(asset.modifiedAt), {
    key: "compare-meta-modified-" + slot, size: 11, mono: true, selectable: true, truncate: true }));
  if (companion) rows.push(ui.text(safeT(host, "compare.companion", undefined, "Companion") + ": " + companion, {
    key: "compare-meta-companion-" + slot, size: 11, mono: true, selectable: true, truncate: true }));
  return rows.length ? ui.col({ key: "compare-meta-" + slot, gap: 4 }, rows) : null;
}
/** @param {any} host @param {string} slot @param {string} rawPath @returns {any} */
function pane(host, slot, rawPath) {
  var state = host.state || {};
  var path = rawPath ? projectScope.relativizePath(state, rawPath) : "";
  var titleKey = slot === "A" ? "compare.a" : "compare.b";
  /** @type {any[]} */
  var children = [
    ui.row({ key: "compare-pane-head-" + slot, gap: 6, align: "center", wrap: true }, [
      ui.badge({
        key: "compare-badge-" + slot,
        text: safeT(host, slot === "A" ? "assets.compareA" : "assets.compareB", undefined, slot === "A" ? "Compare A" : "Compare B"),
        variant: slot === "A" ? "accent" : "success"
      }),
      ui.text(safeT(host, titleKey), { key: "compare-title-" + slot, size: 13, weight: "semibold", color: "text-strong" })
    ])
  ];
  if (path) children.push(ui.text(path, { key: "compare-path-" + slot, size: 12, mono: true, selectable: true, truncate: true, color: "text-weak" }));
  var meta = path ? metadataStrip(host, state, slot, path) : null;
  if (meta) children.push(meta);
  children.push(paneMedia(host, slot, path));
  return ui.col({
    key: "compare-pane-" + slot,
    gap: 8,
    pad: 10,
    grow: 1,
    fill: "surface-1",
    border: "border-weak",
    radius: 10,
    w: "full", minW: 0, clip: true
  }, children);
}
/** @param {string} path @returns {{ dir: string, stem: string }} */
function splitPath(path) {
  var text = String(path || ""), slash = Math.max(text.lastIndexOf("/"), text.lastIndexOf("\\"));
  var name = slash >= 0 ? text.slice(slash + 1) : text, dot = name.lastIndexOf(".");
  return { dir: slash >= 0 ? text.slice(0, slash + 1).toLowerCase() : "", stem: dot > 0 ? name.slice(0, dot) : name };
}
/** @param {any} state @returns {any[]} */
function findQuickPairs(state) {
  /** @type {any[]} */
  var pairs = [];
  /** @type {Record<string, number>} */
  var seen = {};
  var activeProject = projectScope.normalizeScope(state && state.activeProject);
  var limit = 3;
  /** @param {string} first @param {string} second */
  function addPair(first, second) {
    if (pairs.length >= limit) return;
    var a = String(first || ""), b = String(second || "");
    if (!a || !b || a === b) return;
    if (activeProject !== "all") {
      if (!projectScope.pathInScope(state, a) || !projectScope.pathInScope(state, b)) return;
    }
    var dedupe = [a, b].slice().sort().join("|");
    if (seen[dedupe]) return;
    seen[dedupe] = 1;
    pairs.push({ a: a, b: b });
  }
  /** @type {Record<string, { raw?: string, clean?: string, versions: { version: number, path: string }[] }>} */
  var groups = {};
  var assets = state && Array.isArray(state.assets) ? state.assets : [];
  var scopedAssets = activeProject === "all" ? assets : assets.filter(function (/** @type {any} */ entry) {
    if (entry && typeof entry === "object") return projectScope.assetInScope(state, entry);
    return projectScope.pathInScope(state, String(entry || ""));
  });
  scopedAssets.forEach(function (/** @type {any} */ entry) {
    var rawPath = typeof entry === "string" ? entry : String(entry && (entry.path || entry.file) || "");
    var path = projectScope.relativizePath(state, rawPath);
    if (!path) return;
    var asset = entry && typeof entry === "object" ? entry : { path: path };
    var companion = companionPath(asset.companionPreview);
    if (companion) companion = projectScope.relativizePath(state, companion);
    if (companion) {
      if (asset.assetRole === "export") addPair(companion, path);
      else if (asset.assetRole === "master" || !asset.assetRole) addPair(path, companion);
    }
    var parts = splitPath(path);
    var rawClean = /^(.*?)[-_](raw|clean)$/i.exec(parts.stem);
    if (rawClean) {
      var rcKey = parts.dir + rawClean[1].toLowerCase();
      if (!groups[rcKey]) groups[rcKey] = { versions: [] };
      if (rawClean[2].toLowerCase() === "raw") groups[rcKey].raw = path; else groups[rcKey].clean = path;
    }
    var revision = /^(.*?)[-_ ]?v(\d+)$/i.exec(parts.stem);
    if (revision) {
      var revKey = parts.dir + revision[1].toLowerCase();
      if (!groups[revKey]) groups[revKey] = { versions: [] };
      groups[revKey].versions.push({ version: Number(revision[2]), path: path });
    }
  });
  Object.keys(groups).forEach(function (/** @type {string} */ key) {
    var group = groups[key];
    if (group.raw && group.clean) addPair(group.raw, group.clean);
    if (group.versions.length >= 2) {
      group.versions.sort(function (/** @type {any} */ left, /** @type {any} */ right) { return left.version - right.version; });
      for (var i = 1; i < group.versions.length; i += 1) { addPair(group.versions[i - 1].path, group.versions[i].path); if (pairs.length >= limit) break; }
    }
  });
  // Up to two extra slots so master/export and version pairs never hide creative comparisons.
  limit = pairs.length + 2;
  comparePairs.addCreativePairs(scopedAssets.map(function (/** @type {any} */ entry) {
    return projectScope.relativizePath(state, helpers.assetPathOf(entry));
  }).filter(Boolean).sort(), addPair);
  return pairs;
}
/** Middle-truncate long filenames, keeping the version suffix and extension visible. @param {string} name @returns {string} */
function shortName(name) {
  return name.length > 18 ? name.slice(0, 8) + "…" + name.slice(-9) : name;
}
/** @param {any} host @param {any} state @returns {any} */
function quickPairsRow(host, state) {
  var pairs = findQuickPairs(state);
  if (!pairs.length) return null;
  var pills = pairs.map(function (/** @type {any} */ pair, /** @type {number} */ index) {
    var names = helpers.baseName(pair.a) + " ↔ " + helpers.baseName(pair.b);
    return ui.button({ key: "compare-pair-" + index, text: shortName(helpers.baseName(pair.a)) + " ↔ " + shortName(helpers.baseName(pair.b)), label: names,
      help: names, icon: "split", size: "small", variant: "ghost",
      onPress: function () {
        state.compareA = pair.a; state.compareB = pair.b;
        if (host.editors && host.editors.compareA) host.editors.compareA.SetText(pair.a);
        if (host.editors && host.editors.compareB) host.editors.compareB.SetText(pair.b);
        if (typeof host.fire === "function") host.fire();
      } });
  });
  return ui.row({ key: "compare-pairs", gap: 6, wrap: true, align: "center" }, [
    ui.text(safeT(host, "compare.quickPairs", undefined, "Quick pairs"), { key: "compare-pairs-label", size: 12, color: "text-weak" })
  ].concat(pills));
}
/** @param {any} host @param {any} state @returns {any[]} */
function compareModeItems(host, state) {
  /** @type {any[]} */
  var items = [
    { id: "split", label: safeT(host, "compare.mode.split", undefined, "Split") },
    { id: "curtain", label: safeT(host, "compare.mode.curtain", undefined, "Curtain") }
  ];
  var modes = [];
  try { if (host && host.registry && typeof host.registry.compareModesFor === "function") modes = host.registry.compareModesFor(host) || []; } catch (ignored) { modes = []; }
  (Array.isArray(modes) ? modes : []).forEach(function (/** @type {any} */ def) {
    if (!def || !def.id) return;
    var id = String(def.id);
    if (id === "split" || id === "curtain" || items.some(function (/** @type {any} */ item) { return item.id === id; })) return;
    var rawLabel = "";
    try { rawLabel = typeof def.label === "function" ? def.label(host) : def.label || def.title || def.name || ""; } catch (ignored) { rawLabel = ""; }
    items.push({ id: id, label: String(rawLabel || id) });
  });
  return items;
}
/** @param {any} host @param {any} state @param {any[]} options @returns {string} */
function activeCompareMode(host, state, options) {
  var raw = typeof state.compareMode === "string" && state.compareMode ? state.compareMode : "split";
  return options.some(function (/** @type {any} */ item) { return item.id === raw; }) ? raw : "split";
}
/** @param {any} host @param {string} message @param {any} err @returns {void} */
function logHostError(host, message, err) {
  try { if (host && typeof host.logError === "function") host.logError(message, err); else console.error(message, err); } catch (ignored) { /* best effort */ }
}
/** @param {any} host @param {string} type @returns {any} */
function customModeFallback(host, type) {
  var isError = type === "error";
  return ui.col({ key: isError ? "compare-custom-error" : "compare-custom-empty", fill: "surface-1", border: "border-weak", radius: 10, pad: 10, gap: 6 }, [
    ui.text(isError ? safeT(host, "compare.mode.error", undefined, "This compare mode failed to render.") : safeT(host, "compare.mode.empty", undefined, "This compare mode did not render anything."), {
      key: isError ? "compare-custom-error-text" : "compare-custom-empty-text", size: 12, color: "text-weak"
    })
  ]);
}
/** @param {any} view @param {any} host @param {string} sessionId @param {any} layout @param {any} def @param {any} state @returns {any} */
function renderCustomCompare(view, host, sessionId, layout, def, state) {
  var props = {
    sessionId: String(sessionId || state.sessionId || ""), compareA: state.compareA || "", compareB: state.compareB || "",
    layout: layout, state: state
  };
  try {
    var node = typeof def.render === "function" ? def.render(view, host, props) : null;
    return node !== undefined && node !== null ? node : customModeFallback(host, "empty");
  } catch (err) {
    logHostError(host, "OC-Studio: compare mode " + String(def && def.id || "") + " failed", err);
    return customModeFallback(host, "error");
  }
}
/** @param {any} host @param {any} state @param {any} layout @returns {any} */
function renderSplitBody(host, state, layout) {
  if (!state.compareA && !state.compareB) {
    return ui.text(safeT(host, "compare.empty"), { key: "compare-empty", size: 13, color: "text-weak" });
  }
  var width = layoutWidth(layout), minSize = MIN_PANE_SIZE, maxSize = Math.max(160, width - MIN_PANE_SIZE);
  var ratio = typeof state.compareRatio === "number" && Number.isFinite(state.compareRatio) ? clamp(state.compareRatio, MIN_RATIO, MAX_RATIO) : 0.5;
  var legacySize = typeof state.compareSplit === "number" && Number.isFinite(state.compareSplit) && state.compareSplit > 0 ? state.compareSplit : 0;
  var size = clamp(legacySize > 0 ? legacySize : Math.round(ratio * width), minSize, maxSize);
  /** @type {any} */
  var splitProps = {
    key: "compare-split", dir: "horizontal", minSize: minSize, maxSize: maxSize, size: size,
    onResize: function (/** @type {any} */ event) {
      if (!event || typeof event.size !== "number" || !Number.isFinite(event.size)) return;
      state.compareRatio = clamp(event.size / width, MIN_RATIO, MAX_RATIO);
      state.compareSplit = 0;
    }
  };
  return ui.splitPane(splitProps, [pane(host, "A", state.compareA || ""), pane(host, "B", state.compareB || "")]);
}
/**
 * Render the Compare tab for a session.
 * @param {any} view render View (Handler/Memo)
 * @param {any} host studio host from studio-host.createHost
 * @param {string} sessionId routed session id
 * @param {any} [layout] layout props ({ width }) for responsive ratio sizing
 * @returns {any}
 */
function renderCompare(view, host, sessionId, layout) {
  var state = host.state || {};
  /**
   * Route compare path submissions through the server-backed open request.
   * @param {string} slot "A" or "B"
   * @param {string} rawText
   * @returns {Promise<void>}
   */
  async function submitComparePath(slot, rawText) {
    var text = String(rawText || "").trim();
    if (!text) {
      if (slot === "A") { state.compareA = ""; if (host.editors && host.editors.compareA) host.editors.compareA.SetText(""); }
      else { state.compareB = ""; if (host.editors && host.editors.compareB) host.editors.compareB.SetText(""); }
      if (typeof host.fire === "function") host.fire();
      return;
    }
    if (slot === "A") {
      var currentB = state.compareB || (host.editors && host.editors.compareB ? host.editors.compareB.Text() : "") || "";
      await host.requestOpen({ sessionId: sessionId, path: text, mode: "compare", ...(currentB ? { compareWith: currentB } : {}) });
      return;
    }
    var currentA = state.compareA || (host.editors && host.editors.compareA ? host.editors.compareA.Text() : "") || "";
    if (currentA) {
      await host.requestOpen({ sessionId: sessionId, path: currentA, mode: "compare", compareWith: text });
      return;
    }
    var result = await host.requestOpen({ sessionId: sessionId, path: text, mode: "compare" });
    if (result && result.ok) {
      var normalizedB = projectScope.relativizePath(state, String(result.normalizedPath || ""));
      state.compareA = ""; state.compareB = normalizedB;
      if (host.editors && host.editors.compareA) host.editors.compareA.SetText("");
      if (host.editors && host.editors.compareB) host.editors.compareB.SetText(state.compareB);
      if (typeof host.fire === "function") host.fire();
    }
  }
  var editorA = host.editors && host.editors.compareA, editorB = host.editors && host.editors.compareB;
  var compareA = Boolean(state.compareA), compareB = Boolean(state.compareB);
  var modeItems = compareModeItems(host, state);
  var compareMode = activeCompareMode(host, state, modeItems);
  var controlsCard = ui.col({
    key: "compare-controls-card",
    fill: "surface-1",
    border: "border-weak",
    radius: 10,
    pad: 10,
    gap: 8,
    w: "full", minW: 0, clip: true
  }, [
    ui.text(safeT(host, "compare.hint", undefined, "Paste a workspace path for each side, then compare."), {
      key: "compare-hint", size: 11, color: "text-weak"
    }),
    ui.row({ key: "compare-mode-row", gap: 6, align: "center", wrap: true }, [
      ui.text(safeT(host, "compare.mode.label", undefined, "Compare mode"), { key: "compare-mode-label", size: 11, color: "text-weak" }),
      ui.segmented({
        key: "compare-mode", value: compareMode, showLabels: true, items: modeItems,
        onChange: function (/** @type {any} */ event) {
          var next = event && event.value ? String(event.value) : "";
          if (!modeItems.some(function (/** @type {any} */ item) { return item.id === next; })) return;
          state.compareMode = next;
          if (typeof host.fire === "function") host.fire();
        }
      })
    ]),
    ui.row({ key: "compare-editors", gap: 6, wrap: true }, [
      ui.field({ key: "compare-field-a", editor: editorA, grow: 1, shrink: true, minW: 0, placeholder: safeT(host, "compare.a") + " — " + safeT(host, "compare.pathPlaceholder"),
        clearable: Boolean(editorA && editorA.Text()),
        onSubmit: async function (event) { await submitComparePath("A", (event && event.text) || (editorA ? editorA.Text() : "")); } }),
      ui.field({ key: "compare-field-b", editor: editorB, grow: 1, shrink: true, minW: 0, placeholder: safeT(host, "compare.b") + " — " + safeT(host, "compare.pathPlaceholder"),
        clearable: Boolean(editorB && editorB.Text()),
        onSubmit: async function (event) { await submitComparePath("B", (event && event.text) || (editorB ? editorB.Text() : "")); } })
    ]),
    ui.row({ key: "compare-actions", gap: 6, wrap: true }, [
      ui.button({
        key: "compare-set-a", text: safeT(host, "compare.a") + " " + safeT(host, "compare.set"), size: "small", variant: "ghost",
        onPress: async function () { await submitComparePath("A", editorA ? editorA.Text() : ""); }
      }),
      ui.button({
        key: "compare-set-b", text: safeT(host, "compare.b") + " " + safeT(host, "compare.set"), size: "small", variant: "ghost",
        onPress: async function () { await submitComparePath("B", editorB ? editorB.Text() : ""); }
      }),
      ui.button({
        key: "compare-swap", text: safeT(host, "compare.swap"), icon: "split", size: "small", variant: "ghost", disabled: !compareA && !compareB,
        onPress: function () {
          var previousA = state.compareA; state.compareA = state.compareB; state.compareB = previousA;
          if (editorA) editorA.SetText(state.compareA); if (editorB) editorB.SetText(state.compareB);
          if (typeof host.fire === "function") host.fire();
        }
      }),
      ui.button({
        key: "compare-clear", text: safeT(host, "compare.clear"), size: "small", variant: "ghost", disabled: !compareA && !compareB,
        onPress: function () {
          state.compareA = ""; state.compareB = "";
          if (editorA) editorA.SetText(""); if (editorB) editorB.SetText("");
          if (typeof host.fire === "function") host.fire();
        }
      })
    ])
  ]);
  var children = [
    ui.row({ key: "compare-header", gap: 6, align: "center", wrap: true }, [
      ui.text(safeT(host, "compare.title"), { key: "compare-heading", size: 15, weight: "semibold", color: "text-strong" }),
      projectScope.scopeBadge(host, state, "compare-project-badge")
    ]),
    controlsCard
  ];
  var pairs = quickPairsRow(host, state);
  if (pairs) children.push(pairs);
  if (compareMode === "curtain") {
    children.push(compareCurtain.renderCurtainCompare(view, host, sessionId, layout));
  } else if (compareMode !== "split") {
    var customDef = null;
    try {
      var customModes = host.registry && typeof host.registry.compareModesFor === "function" ? host.registry.compareModesFor(host) || [] : [];
      for (var index = 0; index < customModes.length; index += 1) {
        if (customModes[index] && String(customModes[index].id) === compareMode) { customDef = customModes[index]; break; }
      }
    } catch (err) { logHostError(host, "OC-Studio: compareModesFor failed", err); }
    children.push(customDef ? renderCustomCompare(view, host, sessionId, layout, customDef, state) : renderSplitBody(host, state, layout));
  } else {
    children.push(renderSplitBody(host, state, layout));
  }
  return ui.col({ key: "compare-root", gap: 10, pad: 12, w: "full", minW: 0, clip: true }, children);
}
/** @param {any} registry @param {any} host @returns {any} */
function registerCompareModule(registry, host) {
  if (!registry || typeof registry.registerTab !== "function") return null;
  return registry.registerTab({
    id: "compare", order: 20, icon: "split", titleKey: "tab.compare",
    render: function (/** @type {any} */ view, /** @type {any} */ ctx, /** @type {string} */ sessionId, /** @type {any} */ layout) {
      return renderCompare(view, ctx && ctx.state ? ctx : host, sessionId, layout);
    }
  });
}
module.exports = { renderCompare: renderCompare, registerCompareModule: registerCompareModule };
