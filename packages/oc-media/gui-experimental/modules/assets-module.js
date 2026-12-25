"use strict";

// Modular Assets & Brand Explorer tab for OC-Media Studio (Rune/Psychoscript).
// Pure CommonJS: every newer host helper/service is feature-detected with a
// clean fallback so legacy fake-UI tests and older hosts keep working.

var ui = require("@opencode/ui");
var helpers = require("../rpc-helpers.js");
var mediaCache = require("../media-cache.js");
var projectScope = require("../shell/project-scope.js");
var assetsCards = require("./assets-cards.js");
var ASSET_GROUP = "oc-media-assets";
var SIDEBAR_ID = "oc-media-assets";
/** @type {Record<string, number>} */
var IMAGE_EXTS = { png: 1, jpg: 1, jpeg: 1, gif: 1, webp: 1, svg: 1, avif: 1, bmp: 1, ico: 1, tif: 1, tiff: 1, heic: 1, heif: 1 };
/** @type {Record<string, number>} */
var BUILTIN_MENU = { preview: 1, "compare-a": 1, "compare-b": 1, pin: 1, browser: 1, reveal: 1 };
/** @type {any[]} */
var FOLDERS = [
  { id: "all", key: "assets.folder.all", fallback: "All", icon: "folder" },
  { id: "deliverables", key: "assets.folder.deliverables", fallback: "Deliverables", icon: "archive" },
  { id: "exports", key: "assets.folder.exports", fallback: "Exports", icon: "download" },
  { id: "assets", key: "assets.folder.assets", fallback: "Assets", icon: "photo" },
  { id: "sources", key: "assets.folder.sources", fallback: "Sources", icon: "file-tree" },
  { id: "research", key: "assets.folder.research", fallback: "Research", icon: "magnifying-glass" },
  { id: "brand", key: "assets.folder.brand", fallback: "Brand", icon: "brain" },
  { id: "masters", key: "assets.folder.masters", fallback: "Masters", icon: "file-tree" }
];
/** @type {Record<string, string[]>} */
var ROLE_TEXT = { master: ["assets.role.master", "Master"], export: ["assets.role.export", "Export"], brand: ["assets.role.brand", "Brand"] };
/** @type {any[]} */
var DEFAULT_ACTIONS = [
  { id: "preview", title: "Preview", labelKey: "assets.preview", icon: "eye" },
  { id: "compare-a", title: "Compare A", labelKey: "assets.compareA", icon: "split" },
  { id: "compare-b", title: "Compare B", labelKey: "assets.compareB", icon: "split" },
  { id: "pin", title: "Pin in Tab", labelKey: "assets.pin", icon: "sidebar" },
  { id: "browser", title: "Open in Browser", labelKey: "assets.menu.browser", icon: "globe" },
  { id: "reveal", title: "Reveal in Folder", labelKey: "assets.menu.reveal", icon: "folder" }
];

/** @param {any} host @param {string} key @param {string} fallback @param {any} [args] @returns {string} */
function label(host, key, fallback, args) {
  try {
    var value = host && typeof host.t === "function" ? host.t(key, args) : null;
    if (typeof value === "string" && value && value !== key) return value;
  } catch (ignored) { /* English fallback */ }
  return fallback;
}
/** @param {any} host @returns {void} */
function safeFire(host) { try { if (host && typeof host.fire === "function") host.fire(); } catch (ignored) { /* disposed */ } }
/** @param {any} host @param {string} where @param {any} err @returns {void} */
function logError(host, where, err) {
  try {
    if (host && typeof host.logError === "function") host.logError("OC-Media Assets: " + where + " failed", err);
    else console.error("OC-Media Assets: " + where + " failed", err);
  } catch (ignored) { /* best effort */ }
}
/** @param {any} host @param {string} name @returns {any} */
function serviceFor(host, name) {
  if (!host) return null;
  if (typeof host.svc === "function") { try { var found = host.svc(name); if (found) return found; } catch (ignored) { /* unavailable */ } }
  try { return host.ctx && typeof host.ctx.GetService === "function" ? host.ctx.GetService(name) || null : null; } catch (ignored) { return null; }
}
/** @param {any} host @returns {any} */
function menuService(host) {
  if (host && host.menu && typeof host.menu.OpenAsync === "function") return host.menu;
  var menu = serviceFor(host, "Menu");
  return menu && typeof menu.OpenAsync === "function" ? menu : null;
}
/** @param {any} host @returns {{ opened: boolean, side: "start" | "end" }} */
function sidebarInfo(host) {
  try {
    var layout = serviceFor(host, "Layout");
    if (layout && typeof layout.PanelSidebar === "function") {
      var info = layout.PanelSidebar();
      if (info && typeof info === "object") return { opened: info.opened !== false, side: info.side === "end" ? "end" : "start" };
    }
  } catch (ignored) { /* older host: default sidebar */ }
  return { opened: true, side: "start" };
}
/** @param {string} path @returns {string} */
function extensionOf(path) {
  var clean = String(path || "").split(/[?#]/)[0];
  var dot = clean.lastIndexOf(".");
  return dot < 0 ? "" : clean.slice(dot + 1).toLowerCase();
}
/** @param {any} asset @returns {string} */
function assetPath(asset) { return String((asset && asset.path) || ""); }
/** @param {any} asset @returns {string} */
function companionPathOf(asset) {
  var value = asset && asset.companionPreview;
  if (typeof value === "string") return value.trim();
  return value && typeof value === "object" && typeof value.path === "string" ? value.path.trim() : "";
}
/** @param {any} asset @returns {string} */
function roleOf(asset) {
  var role = String((asset && asset.assetRole) || "").toLowerCase();
  if (role === "master" || role === "export" || role === "brand") return role;
  var folder = relativeDir(asset);
  if (folder === "exports" || folder.indexOf("exports/") === 0 || folder === "deliverables" || folder.indexOf("deliverables/") === 0 ||
      folder === "outputs" || folder.indexOf("outputs/") === 0) return "";
  var ext = extensionOf(assetPath(asset));
  if (ext === "xcf" || ext === "kra" || ext === "svg") return "master";
  return assetPath(asset).replace(/\\/g, "/").toLowerCase().indexOf("brand/") === 0 ? "brand" : "";
}
/** @param {any} asset @returns {string} */
function assetDir(asset) {
  var declared = asset && typeof asset.directory === "string" && asset.directory ? asset.directory.replace(/\\/g, "/").replace(/^\.\/?/, "").replace(/\/$/, "").toLowerCase() : "";
  if (declared && declared !== ".") return declared;
  var path = assetPath(asset).replace(/\\/g, "/").replace(/^\.?\//, "");
  var slash = path.lastIndexOf("/");
  return slash > 0 ? path.slice(0, slash).toLowerCase() : "";
}
/** @param {any} host @param {string} path @returns {any} */
function thumbHandle(host, path) {
  if (!path) return null;
  if (host && typeof host.thumbFor === "function") { try { var handle = host.thumbFor(path); if (handle !== null && handle !== undefined) return handle; } catch (ignored) { /* cache */ } }
  try { return mediaCache.thumbFor(host && host.svc, path, helpers.workspaceScopeKey(host && host.state)); } catch (ignored) { return null; }
}
/** @param {any} host @param {any} asset @returns {any} */
function thumbnailNode(host, asset) {
  var master = roleOf(asset) === "master";
  var source = master ? companionPathOf(asset) : asset && (asset.kind === "image" || IMAGE_EXTS[extensionOf(asset.path)]) ? assetPath(asset) : "";
  var handle = source ? thumbHandle(host, source) : null;
  if (handle) return ui.image({ key: "asset-thumb", image: handle, label: String((asset && (asset.label || asset.path)) || ""), fit: "cover", w: 40, h: 40, radius: 6 });
  var kind = asset && asset.kind;
  return ui.icon(kind === "image" ? "photo" : kind === "video" ? "outline-video" : kind === "audio" ? "outline-audio" : "folder", { key: "asset-icon", size: 16 });
}
/** @param {string} key @param {string} text @param {string} icon @param {any} onPress @param {any} [extra] @returns {any} */
function btn(key, text, icon, onPress, extra) {
  var props = /** @type {any} */ ({ key: key, text: text, size: "small", variant: "ghost", onPress: onPress });
  if (icon) props.icon = icon;
  if (extra) Object.keys(extra).forEach(function (/** @type {string} */ k) { props[k] = extra[k]; });
  return ui.button(props);
}
/** @param {string} kindFilter @param {string} kind @returns {boolean} */
function matchesKindFilter(kindFilter, kind) {
  var filter = String(kindFilter || "all"); if (!filter || filter === "all") return true;
  var current = kind === "master" ? "image" : String(kind || "");
  return filter === "other" ? current !== "image" && current !== "video" && current !== "audio" : current === filter;
}
/** Directory relative to a project root when the asset lives under `projects/<id>/`. @param {any} asset @returns {string} */
function relativeDir(asset) {
  var dir = assetDir(asset);
  var match = /^(?:.*\/)?projects\/[^/]+\/(.*)$/i.exec(dir);
  return match ? match[1] : dir;
}
/** @param {any} asset @param {string} folder @returns {boolean} */
function matchesFolder(asset, folder) {
  var id = String(folder || "all"); if (!id || id === "all") return true;
  if (id === "masters") return roleOf(asset) === "master";
  var role = roleOf(asset); var dir = relativeDir(asset);
  if (id === "brand") return role === "brand" || dir === "brand" || dir.indexOf("brand/") === 0;
  if (id === "exports") return role === "export" || dir === "exports" || dir.indexOf("exports/") === 0;
  if (id === "deliverables") return dir === "deliverables" || dir.indexOf("deliverables/") === 0 || dir === "outputs" || dir.indexOf("outputs/") === 0;
  if (id === "sources") return dir === "sources" || dir.indexOf("sources/") === 0;
  if (id === "research") return dir === "research" || dir.indexOf("research/") === 0;
  return id === "assets" ? dir === "assets" || dir.indexOf("assets/") === 0 : true;
}
/** @param {any[]} assets @param {any} state @param {string} query @returns {any[]} */
function filterAssets(assets, state, query) {
  var list = Array.isArray(assets) ? assets : [];
  var q = String(query || "").trim().toLowerCase(); var kind = String((state && state.assetKind) || "all"); var folder = String((state && state.assetFolder) || "all");
  return list.filter(function (/** @type {any} */ asset) {
    return Boolean(asset && typeof asset === "object" && projectScope.assetInScope(state || {}, asset) && matchesKindFilter(kind, asset.kind) && matchesFolder(asset, folder) && (!q || (String(asset.label || "") + " " + assetPath(asset)).toLowerCase().indexOf(q) >= 0));
  });
}
/** @param {any} host @param {string} sessionId @param {string} path @param {string} [mode] @returns {Promise<any>} */
function requestOpen(host, sessionId, path, mode) {
  if (!host || typeof host.requestOpen !== "function" || !path) return Promise.resolve(null);
  try { return Promise.resolve(host.requestOpen({ sessionId: String(sessionId || ""), path: String(path), mode: mode || "studio" })); } catch (err) { logError(host, "requestOpen", err); return Promise.resolve(null); }
}
/** @param {any} host @param {string} sessionId @returns {Promise<any>} */
function refreshAssets(host, sessionId) {
  if (!host) return Promise.resolve(null);
  try {
    if (typeof host.refreshAssets === "function") return Promise.resolve(host.refreshAssets(sessionId));
    if (typeof host.refresh === "function") return Promise.resolve(host.refresh(sessionId));
  } catch (err) { logError(host, "refreshAssets", err); }
  return Promise.resolve(null);
}
/** @param {any} host @param {any} state @param {string} slot @param {any} asset @returns {void} */
function setCompare(host, state, slot, asset) {
  var path = assetPath(asset); if (!path) return; var key = slot === "A" ? "compareA" : "compareB"; state[key] = path;
  try { var editor = host && host.editors ? host.editors[key] : null; if (editor && typeof editor.SetText === "function") editor.SetText(path); } catch (ignored) { /* no editor */ }
  safeFire(host);
}
/** @param {any} host @param {any} asset @returns {any} */
function pinAsset(host, asset) {
  if (!host || typeof host.openInspect !== "function") return null;
  try { return host.openInspect({ kind: "asset", path: assetPath(asset), label: String((asset && asset.label) || assetPath(asset)) }); } catch (err) { logError(host, "openInspect", err); return null; }
}
/** @param {any} host @param {string} path @returns {void} */
function revealInFolder(host, path) {
  if (!path) return;
  try { if (host && typeof host.revealInExplorer === "function") { host.revealInExplorer(path); return; } var system = serviceFor(host, "System"); if (system && typeof system.Reveal === "function") system.Reveal(String(path)); } catch (err) { logError(host, "revealInFolder", err); }
}
/** @param {any} host @param {string} id @param {any} asset @param {string} sessionId @returns {Promise<any>} */
async function runDefaultAction(host, id, asset, sessionId) {
  var state = host && host.state ? host.state : {};
  if (id === "preview") return requestOpen(host, sessionId, assetPath(asset), "studio");
  if (id === "compare-a") { setCompare(host, state, "A", asset); return null; }
  if (id === "compare-b") { setCompare(host, state, "B", asset); return null; }
  if (id === "pin") return pinAsset(host, asset);
  if (id === "browser") return requestOpen(host, sessionId, assetPath(asset), "browser");
  revealInFolder(host, id === "reveal" ? assetPath(asset) : ""); return null;
}
/** @param {any} host @param {string} sessionId @param {any} state @returns {any} */
function brandCard(host, sessionId, state) {
  var summary = state && state.brandSummary;
  if (!summary || typeof summary !== "object") return null;
  var hasColors = Array.isArray(summary.colors) && summary.colors.some(assetsCards.isValidBrandColor);
  if (!summary.hasKit && !summary.hasVoice && !summary.hasProfile && !summary.brandName && !hasColors) return null;
  var head = [
    ui.icon("folder", { key: "brand-kit-icon", size: 16 }),
    ui.text(label(host, "assets.brandKit", "Brand Kit"), { key: "brand-kit-title", size: 13, weight: "semibold", color: "text-strong" })
  ];
  if (summary.brandName) head.push(ui.text(String(summary.brandName), { key: "brand-name", size: 12, weight: "medium", color: "text-weak", truncate: true }));
  /** @type {any[]} */
  var children = [ui.row({ key: "brand-kit-head", gap: 6, align: "center", wrap: true }, head)];
  var chips = assetsCards.swatchChips(host, summary);
  if (chips) children.push(chips);
  /** @type {any[]} */
  var actions = [];
  if (summary.hasKit) { var kitPath = String(summary.kitPath || "brand/brand-kit.json"); actions.push(btn("brand-open-kit", label(host, "assets.openBrandKit", "Open brand kit"), "file-document", async function () { await requestOpen(host, sessionId, kitPath, "studio"); }, { help: kitPath })); }
  if (summary.hasVoice) { var voicePath = String(summary.voicePath || "brand/brand-voice.md"); actions.push(btn("brand-open-voice", label(host, "assets.openBrandVoice", "Open brand voice"), "speech-bubble", async function () { await requestOpen(host, sessionId, voicePath, "studio"); }, { help: voicePath })); }
  if (summary.hasProfile) { var profilePath = String(summary.profilePath || "brand/profile.md"); actions.push(btn("brand-open-profile", label(host, "assets.openBrandProfile", "Open brand profile"), "file-document", async function () { await requestOpen(host, sessionId, profilePath, "studio"); }, { help: profilePath })); }
  if (actions.length) children.push(ui.row({ key: "brand-kit-actions", gap: 4, wrap: true }, actions));
  return ui.col({
    key: "assets-brand-card",
    fill: "surface-1",
    border: "border-weak",
    radius: 10,
    pad: 10,
    gap: 6
  }, children);
}
/** @param {any} host @param {any} state @param {boolean} compact @returns {any[]} */
function folderButtons(host, state, compact) {
  var current = String((state && state.assetFolder) || "all");
  return FOLDERS.map(function (/** @type {any} */ folder) {
    var extra = /** @type {any} */ ({ pressed: current === folder.id, variant: current === folder.id ? "primary" : "ghost" });
    if (!compact) extra.icon = folder.icon;
    return btn("assets-folder-" + folder.id, label(host, folder.key, folder.fallback), "", function () { if (state) state.assetFolder = folder.id; safeFire(host); }, extra);
  });
}
/** @param {any} host @param {string} sessionId @param {any} asset @param {any} event @returns {Promise<any>} */
async function openAssetMenu(host, sessionId, asset, event) {
  var menu = menuService(host); if (!menu) return null;
  var state = host && host.state ? host.state : {}; var path = assetPath(asset);
  /** @type {any[]} */
  var items = [
    { id: "preview", title: label(host, "assets.preview", "Preview"), icon: "eye" },
    { id: "compare-a", title: label(host, "assets.compareA", "Compare A"), icon: "split", checked: state.compareA === path },
    { id: "compare-b", title: label(host, "assets.compareB", "Compare B"), icon: "split", checked: state.compareB === path },
    { id: "pin", title: label(host, "assets.menu.pin", "Pin in Tab"), icon: "sidebar" },
    { id: "browser", title: label(host, "assets.menu.browser", "Open in Browser"), icon: "globe" },
    { id: "reveal", title: label(host, "assets.menu.reveal", "Reveal in Folder"), icon: "folder" }
  ];
  /** @type {Record<string, any>} */
  var actions = {}; var external = []; var registry = host && host.registry;
  if (registry && typeof registry.actionsFor === "function") { try { external = registry.actionsFor(asset, host) || []; } catch (err) { logError(host, "actionsFor", err); } }
  var index = 0;
  (Array.isArray(external) ? external : []).forEach(function (/** @type {any} */ action) {
    if (!action || typeof action !== "object") return;
    var rawId = action.id ? String(action.id) : ""; if (rawId && BUILTIN_MENU[rawId]) return;
    var id = rawId || "action-" + index; index += 1; if (actions[id]) return;
    actions[id] = action;
    var entry = /** @type {any} */ ({ id: id, title: String(action.label || action.title || (action.labelKey ? label(host, String(action.labelKey), action.name || id) : action.name || id)) });
    if (typeof action.icon === "string" && action.icon) entry.icon = action.icon;
    if (action.danger) entry.danger = true;
    if (action.checked !== undefined) entry.checked = Boolean(action.checked);
    items.push(entry);
  });
  var spec = { x: event && typeof event.x === "number" ? event.x : 0, y: event && typeof event.y === "number" ? event.y : 0, label: String((asset && asset.label) || path), items: items };
  var chosen = null;
  try { chosen = await menu.OpenAsync(spec); } catch (err) { logError(host, "menu.open", err); return null; }
  if (!chosen) return null;
  var pick = String(chosen);
  if (BUILTIN_MENU[pick]) return runDefaultAction(host, pick, asset, sessionId);
  var action = actions[pick]; if (!action) return pick;
  var run = action.run || action.perform || action.onSelect;
  if (typeof run === "function") { try { await run.call(action, asset, host); } catch (err) { logError(host, "action.run", err); } }
  return pick;
}
/** @param {any} state @returns {any[]} */
function activeProducers(state) {
  var details = state && Array.isArray(state.workerDetails) ? state.workerDetails : [];
  var source = details.length ? details : (state && Array.isArray(state.activeWorkers) ? state.activeWorkers : []);
  /** @type {any[]} */
  var out = [];
  source.forEach(function (/** @type {any} */ row) {
    if (!row) return;
    if (typeof row === "string") { out.push({ role: "", label: row, task: "" }); return; }
    var status = String(row.status || row.state || "active").toLowerCase();
    if (!/active|running|working|queued/.test(status)) return;
    out.push({ role: String(row.roleId || row.role || ""), label: String(row.label || row.name || ""), task: String(row.taskSummary || row.task || row.description || "") });
  });
  return out;
}
/** @param {any} host @param {any} state @param {any} view @returns {any} */
function producingStrip(host, state, view) {
  var workers = activeProducers(state);
  if (!workers.length) return null;
  var animated = !(view && view.reducedMotion) && typeof ui.shimmer === "function";
  var rows = workers.map(function (/** @type {any} */ worker, /** @type {number} */ index) {
    var roleKey = helpers.ROLE_I18N_KEYS[worker.role];
    var roleLabel = roleKey ? label(host, roleKey, worker.role || worker.label || "Specialist") : (worker.label || worker.role || "Specialist");
    var task = worker.task || roleLabel;
    var taskNode = animated
      ? ui.shimmer(task, { key: "assets-producing-task-" + index, size: 12, truncate: true, grow: 1 })
      : ui.text(task, { key: "assets-producing-task-" + index, size: 12, truncate: true, grow: 1 });
    return ui.row({ key: "assets-producing-row-" + index, gap: 6, align: "center" }, [
      ui.badge({ key: "assets-producing-role-" + index, text: roleLabel, variant: "accent" }), taskNode
    ]);
  });
  return ui.col({ key: "assets-producing-strip", fill: "surface-1", border: "border-weak", radius: 10, pad: 8, gap: 4 }, [
    ui.row({ key: "assets-producing-head", gap: 6, align: "center" }, [
      ui.badge({ key: "assets-producing-badge", text: label(host, "assets.producing", "Producing…"), variant: "success", icon: "status-active" })
    ])
  ].concat(rows));
}

/** @param {any} view @param {any} host @param {string} sessionId @param {any} [layout] @returns {any} */
function renderAssets(view, host, sessionId, layout) {
  var state = host && host.state ? host.state : {};
  var lay = layout && typeof layout === "object" ? layout : {};
  var compact = Boolean(lay.isCompact); var wide = Boolean(lay.isWide);
  var query = ""; var searchVersion = 0; var searchEditor = host && host.editors ? host.editors.search : null;
  if (searchEditor) { try { if (typeof searchEditor.Version === "function") searchVersion = searchEditor.Version(); if (typeof searchEditor.Text === "function") query = String(searchEditor.Text() || ""); } catch (ignored) { /* no editor */ } }
  var changedVersion = 0; try { if (host && host.changed && typeof host.changed.Version === "function") changedVersion = host.changed.Version(); } catch (ignored) { /* no signal */ }
  var panelWidth = typeof lay.width === "number" && lay.width > 0 ? lay.width : (wide ? 900 : 520);
  var useSidebar = wide && panelWidth >= 860 && typeof ui.panelSidebar === "function";
  var sidebar = useSidebar ? sidebarInfo(host) : { opened: true, side: /** @type {"start" | "end"} */ ("start") };
  var visible = filterAssets(Array.isArray(state.assets) ? state.assets : [], state, query);
  var defaultView = compact ? "list" : "grid";
  var viewMode = state.assetView === "cards" || state.assetView === "grid" || state.assetView === "list" ? state.assetView : defaultView;
  var sid = String(sessionId || state.sessionId || ""); var pad = compact ? 8 : 12; var gap = compact ? 8 : 10;
  /** @type {any[]} */
  var rows = [ui.text(label(host, "assets.title", "Workspace assets"), { key: "assets-heading", size: 15, weight: "semibold" })];
  rows.push(ui.row({ key: "assets-project-scope", gap: 6, align: "center", wrap: true }, [
    ui.icon("workspace", { key: "assets-project-scope-icon", size: 14 }),
    ui.text(label(host, "projects.scope", "Project scope"), { key: "assets-project-scope-label", size: 11, weight: "semibold" }),
    projectScope.scopeBadge(host, state, "assets-project-scope-badge")
  ]));
  if (state.workspaceRoot) rows.push(ui.text(label(host, "assets.workspaceRoot", "Workspace") + ": " + state.workspaceRoot, { key: "assets-root", size: 11, mono: true, truncate: true, selectable: true }));
  var producing = producingStrip(host, state, view); if (producing) rows.push(producing);
  var brand = brandCard(host, sid, state); if (brand) rows.push(brand);
  /** @type {any[]} */
  var controls = [];
  if (searchEditor) controls.push(ui.field({ key: "assets-search", editor: searchEditor, grow: 1, shrink: true, minW: 160, icon: "magnifying-glass", clearable: Boolean(query), placeholder: label(host, "assets.searchPlaceholder", "Filter by name or path…"), onSubmit: function () { safeFire(host); } }));
  controls.push(btn("assets-refresh", label(host, "assets.refresh", "Refresh assets"), "refresh", async function () { await refreshAssets(host, sid); }, { loading: Boolean(state.assetsLoading) }));
  var viewProps = /** @type {any} */ ({
    key: "assets-view",
    value: viewMode,
    showLabels: true,
    items: [
      { id: "grid", label: label(host, "assets.view.grid", "Grid"), icon: "grid-plus" },
      { id: "list", label: label(host, "assets.view.list", "List"), icon: "bullet-list" }
    ],
    onChange: function (/** @type {any} */ event) {
      var next = event && event.value ? String(event.value) : "";
      if (next !== "grid" && next !== "list" && next !== "cards") return;
      state.assetView = next;
      safeFire(host);
    }
  });
  if (compact) viewProps.w = "full";
  controls.push(ui.segmented(viewProps));
  controls.push(btn("assets-view-cards", label(host, "assets.view.cards", "Cards"), "photo", function () {
    state.assetView = "cards";
    safeFire(host);
  }, { pressed: viewMode === "cards", variant: viewMode === "cards" ? "primary" : "ghost" }));
  rows.push(ui.row({ key: "assets-controls", gap: 6, wrap: true, align: "center" }, controls));
  if (!useSidebar) rows.push(ui.row({ key: "assets-folder-pills", gap: 4, wrap: true, align: "center" }, folderButtons(host, state, true)));
  var kindProps = /** @type {any} */ ({
    key: "assets-filter", value: state.assetKind || "all", showLabels: true,
    items: [
      { id: "all", label: label(host, "assets.filter.all", "All"), icon: "folder" },
      { id: "image", label: label(host, "assets.filter.image", "Images"), icon: "photo" },
      { id: "video", label: label(host, "assets.filter.video", "Videos"), icon: "outline-video" },
      { id: "audio", label: label(host, "assets.filter.audio", "Audio"), icon: "outline-audio" },
      { id: "other", label: label(host, "assets.filter.other", "Other") }
    ],
    onChange: async function (/** @type {any} */ event) { state.assetKind = event && event.value ? String(event.value) : "all"; safeFire(host); await refreshAssets(host, sid); }
  });
  if (compact) kindProps.w = "full";
  rows.push(ui.segmented(kindProps));
  var localFilter = Boolean(String(query || "").trim()) || (String(state.assetFolder || "all") !== "all");
  var declaredTotal = typeof state.assetsTotalCount === "number" && Number.isFinite(state.assetsTotalCount) ? Math.max(0, Math.floor(state.assetsTotalCount)) : 0;
  var count = localFilter ? visible.length : Math.max(visible.length, declaredTotal);
  var countKey = count === 1 ? "assets.count.one" : "assets.count.other";
  /** @type {any[]} */
  var countChildren = [ui.badge({ key: "assets-count", text: label(host, countKey, count === 1 ? "1 asset" : count + " assets", { count: count }), variant: "subtle" })];
  if (state.assetsLoading) countChildren.push(ui.loader({ key: "assets-loading" }));
  if (state.error) countChildren.push(btn("assets-retry", label(host, "status.retry", "Retry"), "", async function () { try { if (host && typeof host.refresh === "function") await host.refresh(sid); } catch (err) { logError(host, "refresh", err); } }));
  rows.push(ui.row({ key: "assets-count-row", gap: 6, align: "center" }, countChildren));
  if (state.error) rows.push(ui.text(String(state.error), { key: "assets-error", size: 12 }));
  var cardOps = {
    assetPath: assetPath,
    companionPathOf: companionPathOf,
    roleOf: roleOf,
    extensionOf: extensionOf,
    thumbHandle: thumbHandle,
    thumbnailNode: thumbnailNode,
    relativize: function (/** @type {any} */ currentState, /** @type {string} */ path) {
      return projectScope.relativizePath(currentState || {}, path);
    },
    isImage: function (/** @type {any} */ asset) {
      return Boolean(asset && (asset.kind === "image" || IMAGE_EXTS[extensionOf(assetPath(asset))]));
    },
    ASSET_GROUP: ASSET_GROUP,
    assetTotal: localFilter ? visible.length : count,
    gridVersion: changedVersion + "|" + String(state.assetsTotalCount || 0),
    btn: btn,
    safeFire: safeFire,
    openAssetMenu: openAssetMenu,
    requestOpen: requestOpen,
    setCompare: setCompare,
    pinAsset: pinAsset
  };
  if (!visible.length) {
    rows.push(ui.text(label(host, "assets.empty", "No assets match this filter yet. Deliverables produced by the team appear here."), { key: "assets-empty", size: 13, color: "text-weak" }));
  } else if (viewMode === "cards") {
    var cardsVersion = [changedVersion, searchVersion, query, state.assetKind || "", state.assetFolder || "", state.activeProject || "all", state.compareA || "", state.compareB || "", wide ? "w" : "n", compact ? "c" : "r", layout && layout.width ? String(layout.width) : "", sidebar.side, sidebar.opened ? "1" : "0", String(visible.length)].join("|");
    rows.push(assetsCards.renderAssetCards(host, sid, visible, lay, cardOps, cardsVersion));
  } else if (viewMode === "grid") {
    rows.push(assetsCards.renderAssetGrid(host, sid, visible, lay, cardOps));
  } else if (typeof ui.virtualList === "function") {
    var signature = visible.map(function (/** @type {any} */ asset) { return [assetPath(asset), asset.label || "", asset.kind || "", roleOf(asset), companionPathOf(asset), String(asset.project || "")].join("~"); }).join("|");
    var version = [changedVersion, searchVersion, query, state.assetKind || "", state.assetFolder || "", state.activeProject || "all", state.compareA || "", state.compareB || "", wide ? "w" : "n", compact ? "c" : "r", layout && layout.width ? String(layout.width) : "", sidebar.side, sidebar.opened ? "1" : "0", String(visible.length), signature, viewMode].join("|");
    rows.push(ui.virtualList({
      key: "assets-vlist", count: visible.length, estimatedRowHeight: 78, version: version, scrollY: false,
      rowKey: function (/** @type {number} */ index) { return assetPath(visible[index]) || "asset-row-" + index; },
      renderRow: function (/** @type {number} */ index) { return visible[index] ? assetsCards.renderAssetRow(host, sid, visible[index], cardOps) : ui.text("", { key: "asset-row-empty-" + index }); }
    }));
  } else {
    /** @type {any[]} */
    var listChildren = [];
    visible.forEach(function (/** @type {any} */ asset, /** @type {number} */ index) { listChildren.push(assetsCards.renderAssetRow(host, sid, asset, cardOps)); if (index < visible.length - 1) listChildren.push(ui.divider({ key: "asset-divider-" + index })); });
    rows.push(ui.col({ key: "assets-list", gap: 4 }, listChildren));
  }
  /** @type {any} */
  var mainProps = useSidebar
    ? { key: "assets-root-col", gap: gap, pad: pad, grow: 1, shrink: true, minW: 0 }
    : { key: "assets-root-col", gap: gap, pad: pad, w: "full", shrink: false, minW: 0 };
  if (useSidebar && sidebar.side === "end") mainProps.pr = 32;
  var mainCol = ui.col(mainProps, rows);
  if (!useSidebar) return mainCol;
  /** @type {any[]} */
  var sidebarChildren = [ui.text(label(host, "assets.folders", "Folders"), { key: "assets-folders-title", size: 11, weight: "semibold" })];
  folderButtons(host, state, false).forEach(function (/** @type {any} */ node) { sidebarChildren.push(node); });
  var sidebarCol = ui.col({ key: "assets-sidebar-col", gap: 4, pad: 8, grow: 1, minH: 0, scrollY: true }, sidebarChildren);
  var maxWidth = Math.min(240, Math.max(170, Math.floor(panelWidth * 0.25)));
  var sidebarNode = ui.panelSidebar({ id: SIDEBAR_ID, maxWidth: maxWidth }, [sidebarCol]);
  return ui.row({ key: "assets-root-row", gap: 8, align: "start", grow: 1, w: "full" }, sidebar.side === "end" ? [mainCol, sidebarNode] : [sidebarNode, mainCol]);
}
/** @param {any} registry @param {any} host @returns {any} */
function registerAssetsModule(registry, host) {
  if (!registry || typeof registry.registerTab !== "function") return null;
  /** @type {any[]} */
  var actionHandles = [];
  if (typeof registry.registerAssetAction === "function") {
    DEFAULT_ACTIONS.forEach(function (/** @type {any} */ action, /** @type {number} */ index) {
      actionHandles.push(registry.registerAssetAction({
        id: action.id, title: action.title, labelKey: action.labelKey, icon: action.icon, priority: 10 + index,
        run: function (/** @type {any} */ asset, /** @type {any} */ ctx) { var h = host && host.state ? host : (ctx || host); var sid = h && h.state && h.state.sessionId ? String(h.state.sessionId) : ""; return runDefaultAction(h, action.id, asset || {}, sid); }
      }));
    });
  }
  var tabHandle = registry.registerTab({
    id: "assets", labelKey: "tab.assets", titleKey: "tab.assets", icon: "folder", order: 30,
    label: function (/** @type {any} */ ctx) { return label(host || ctx, "tab.assets", "Assets"); },
    badge: function (/** @type {any} */ ctx) {
      var state = (ctx && ctx.state) || (host && host.state) || {};
      var list = Array.isArray(state.assets) ? state.assets : [];
      var declared = typeof state.assetsTotalCount === "number" && Number.isFinite(state.assetsTotalCount) ? Math.max(0, Math.floor(state.assetsTotalCount)) : 0;
      var total = Math.max(list.length, declared);
      return total ? String(total) : undefined;
    },
    render: function (/** @type {any} */ view, /** @type {any} */ ctx, /** @type {any} */ sessionId, /** @type {any} */ layout) { var h = host || ctx; var sid = sessionId ? String(sessionId) : String((h && h.state && h.state.sessionId) || ""); return renderAssets(view, h, sid, layout || (ctx && ctx.layout) || undefined); }
  });
  return tabHandle;
}
module.exports = { renderAssets: renderAssets, registerAssetsModule: registerAssetsModule };
