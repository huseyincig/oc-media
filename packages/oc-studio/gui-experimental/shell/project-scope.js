"use strict";

// Shared 3-layer project scope helpers for Studio surfaces: path/asset
// classification, scope labels and badges, latest/recent project candidates
// and the project selector strip rendered under the Studio header.

var ui = require("@opencode/ui");
var helpers = require("../rpc-helpers.js");

/** @param {any} host @param {string} key @param {string} fallback @param {any} [args] @returns {string} */
function tr(host, key, fallback, args) {
  try {
    var value = host && typeof host.t === "function" ? host.t(key, args) : "";
    if (typeof value === "string" && value && value !== key) return value;
  } catch (ignored) { /* fallback */ }
  return fallback || String(key || "");
}
/** @param {string} projectId @returns {string} */
function normalizeScope(projectId) {
  var value = String(projectId || "all").trim();
  return value || "all";
}
/** @param {any} host @param {string} projectId @returns {string} */
function scopeLabel(host, projectId) {
  var scope = normalizeScope(projectId);
  if (scope === "all") return tr(host, "projects.all", "All");
  if (scope === "__brand__") return tr(host, "projects.brandShared", "Brand & Shared");
  return scope;
}
/** @param {any} host @param {any} state @param {string} [key] @returns {any} */
function scopeBadge(host, state, key) {
  var scope = normalizeScope(state && state.activeProject);
  var text = scope === "all" ? tr(host, "projects.scopeAll", "All projects") : scopeLabel(host, scope);
  var icon = scope === "all" ? "folder" : (scope === "__brand__" ? "brain" : "workspace");
  return ui.badge({
    key: key || "project-scope-badge",
    text: text.length > 24 ? text.slice(0, 23) + "…" : text,
    help: text,
    variant: scope === "all" ? "subtle" : "accent",
    icon: icon
  });
}
/** @param {any} state @param {string} path @returns {string} */
function relativizePath(state, path) {
  return helpers.relativizeWorkspacePath(path, [state && state.workspaceRoot, state && state.sessionDirectory]);
}
/** @param {any} state @param {string} path @returns {any} */
function findAsset(state, path) {
  var target = relativizePath(state, path);
  if (!target || !state || !Array.isArray(state.assets)) return null;
  for (var i = 0; i < state.assets.length; i += 1) {
    var asset = state.assets[i];
    if (relativizePath(state, helpers.assetPathOf(asset)) === target) return asset;
  }
  return null;
}
/** @param {any} state @param {string} path @returns {boolean} */
function pathInScope(state, path) {
  var scope = normalizeScope(state && state.activeProject);
  if (scope === "all") return true;
  var target = relativizePath(state, path);
  if (!target) return false;
  return helpers.pathInProjectScope(scope, target);
}
/** @param {any} state @param {any} asset @returns {boolean} */
function assetInScope(state, asset) {
  var scope = normalizeScope(state && state.activeProject);
  if (scope === "all") return true;
  var target = relativizePath(state, helpers.assetPathOf(asset));
  if (!target) return false;
  return helpers.pathInProjectScope(scope, target);
}
/** Project tag for row badges derived from the workspace-relative path. @param {any} asset @param {any} [state] @returns {string} */
function assetProjectId(asset, state) {
  return helpers.assetProjectOf(asset, [state && state.workspaceRoot, state && state.sessionDirectory]);
}
/**
 * Pick the latest project asset, preferring non-master deliverables and the
 * newest modified timestamp.
 * @param {any} state
 * @returns {any}
 */
function latestProjectAsset(state) {
  var scope = normalizeScope(state && state.activeProject);
  if (scope === "all") return null;
  var list = state && Array.isArray(state.assets) ? state.assets : [];
  /** @type {any} */
  var best = null;
  var bestTime = -Infinity;
  var bestMaster = true;
  list.forEach(function (/** @type {any} */ asset) {
    var path = relativizePath(state, helpers.assetPathOf(asset));
    if (!path || !helpers.pathInProjectScope(scope, path)) return;
    var role = String((asset && asset.assetRole) || "").toLowerCase();
    var master = role === "master" || helpers.isMasterFile(path);
    var raw = asset && typeof asset.modifiedAt === "string" ? Date.parse(asset.modifiedAt) : NaN;
    var time = Number.isFinite(raw) ? raw : -Infinity;
    if (best === null || (bestMaster && !master) || (bestMaster === master && time > bestTime)) {
      best = asset;
      bestTime = time;
      bestMaster = master;
    }
  });
  return best;
}
/**
 * Recent previews filtered to the active project scope.
 * @param {any} state
 * @param {number} [limit]
 * @returns {any[]}
 */
function recentInScope(state, limit) {
  var scope = normalizeScope(state && state.activeProject);
  var max = typeof limit === "number" && limit > 0 ? Math.floor(limit) : 3;
  var recent = state && Array.isArray(state.recentPreviews) ? state.recentPreviews : [];
  /** @type {any[]} */
  var out = [];
  recent.forEach(function (/** @type {any} */ entry) {
    if (out.length >= max) return;
    var rawPath = typeof entry === "string" ? entry : String((entry && entry.path) || "");
    var path = relativizePath(state, rawPath);
    if (!path) return;
    if (scope !== "all" && !pathInScope(state, path)) return;
    if (out.some(function (/** @type {any} */ item) { return item.path === path; })) return;
    var mode = entry && entry.mode ? String(entry.mode) : "studio";
    var rawCompare = entry && entry.compareWith ? String(entry.compareWith) : "";
    var compareWith = "";
    if (rawCompare) {
      var candidate = relativizePath(state, rawCompare);
      if (candidate && (scope === "all" || pathInScope(state, candidate))) compareWith = candidate;
    }
    out.push({ path: path, mode: mode, compareWith: compareWith });
  });
  return out;
}
/**
 * Render the responsive project selector strip below the Studio header.
 * Returns null when no projects were discovered.
 * @param {any} host
 * @param {any} state
 * @param {string} sessionId
 * @param {string} directory
 * @param {any} layout
 * @returns {any}
 */
function renderProjectBar(host, state, sessionId, directory, layout) {
  var projects = state && Array.isArray(state.projects) ? state.projects : [];
  var active = normalizeScope(state.activeProject);
  if (!projects.length && active === "all") return null;
  /** @type {any} */
  var activeEntry = null;
  /** @type {any[]} */
  var items = [
    { id: "all", label: scopeLabel(host, "all"), icon: "folder" },
    { id: "__brand__", label: scopeLabel(host, "__brand__"), icon: "brain" }
  ];
  projects.forEach(function (/** @type {any} */ project) {
    var id = project && project.id ? String(project.id).trim() : "";
    if (!id) return;
    if (id === active) activeEntry = project;
    /** @type {any} */
    var item = { id: id, label: id.length > 28 ? id.slice(0, 14) + "…" + id.slice(-13) : id };
    if (typeof project.assetCount === "number" && Number.isFinite(project.assetCount)) {
      item.badge = String(Math.max(0, Math.floor(project.assetCount)));
    }
    items.push(item);
  });
  var hasActive = items.some(function (/** @type {any} */ item) { return item.id === active; });
  var props = /** @type {any} */ ({
    key: "studio-project-tabs",
    variant: "pill",
    size: "small",
    value: hasActive ? active : "all",
    items: items,
    onChange: function (/** @type {any} */ event) {
      var next = event && event.value ? String(event.value) : "";
      if (!next || next === normalizeScope(state.activeProject)) return;
      try {
        if (host && typeof host.setActiveProject === "function") {
          var pending = host.setActiveProject(next, sessionId, directory);
          if (pending && typeof pending.catch === "function") pending.catch(function () {});
        } else {
          state.activeProject = next;
          if (host && typeof host.fire === "function") host.fire();
        }
      } catch (err) {
        try { if (host && typeof host.logError === "function") host.logError("OC-Studio project switch failed", err); } catch (ignored) { /* best effort */ }
      }
    }
  });
  if (layout && (layout.isCompact || layout.width < 460)) props.w = "full";
  /** @type {any[]} */
  var headChildren = [
    ui.text(tr(host, "projects.scope", "Project scope"), { key: "studio-project-scope-label", size: 11, weight: "semibold", color: "text-weak" }),
    scopeBadge(host, state, "studio-project-active-badge")
  ];
  if (activeEntry && activeEntry.hasBrief === true && active !== "all" && active !== "__brand__") {
    var briefPath = "projects/" + active + "/brief.md";
    var briefText = tr(host, "project.openBrief", "Brief");
    headChildren.push(ui.button({
      key: "studio-project-open-brief", text: briefText, icon: "file-document", size: "small", variant: "ghost",
      label: briefText + ": " + briefPath, help: briefPath,
      onPress: async function () {
        var sid = String(sessionId || (state && state.sessionId) || "");
        try {
          if (host && typeof host.requestOpen === "function") {
            await host.requestOpen({ sessionId: sid, path: briefPath, mode: "studio" });
            return;
          }
        } catch (err) {
          try { if (host && typeof host.logError === "function") host.logError("OC-Studio open brief failed", err); } catch (ignored) { /* best effort */ }
          return;
        }
        if (host && typeof host.setPreviewPath === "function") host.setPreviewPath(briefPath);
        state.tab = "preview";
        try { if (host && typeof host.fire === "function") host.fire(); } catch (ignored) { /* disposed */ }
      }
    }));
  }
  return ui.col({
    key: "studio-project-scope",
    gap: 4,
    fill: "surface-1",
    border: "border-weak",
    radius: 10,
    pad: 8,
    w: "full",
    minW: 0,
    clip: true
  }, [
    ui.row({ key: "studio-project-scope-head", gap: 6, align: "center", wrap: true, w: "full", minW: 0 }, headChildren),
    ui.tabs(props)
  ]);
}

module.exports = {
  tr: tr,
  normalizeScope: normalizeScope,
  scopeLabel: scopeLabel,
  scopeBadge: scopeBadge,
  relativizePath: relativizePath,
  findAsset: findAsset,
  pathInScope: pathInScope,
  assetInScope: assetInScope,
  assetProjectId: assetProjectId,
  latestProjectAsset: latestProjectAsset,
  recentInScope: recentInScope,
  renderProjectBar: renderProjectBar
};
