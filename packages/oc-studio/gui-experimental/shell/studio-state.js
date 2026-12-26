"use strict";

// Pure state normalizers shared by studio-refresh.js and studio-host.js.
// Keeping these transformations separate keeps the stateful host small and
// makes recent-preview records, asset rows and server summaries consistent.

var helpers = require("./rpc-helpers.js");
var embedReconcile = require("./studio-embed-reconcile.js");
var qaStatus = require("./qa-status.js");
var teamSeat = require("../modules/team-seat.js");

/**
 * Deep-clone plain snapshot data (objects, arrays, primitives) safely.
 * @param {any} value
 * @returns {any}
 */
function clonePlain(value) {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map(clonePlain);
  /** @type {any} */
  var out = {};
  Object.keys(value).forEach(function (key) {
    if (typeof value[key] !== "function") out[key] = clonePlain(value[key]);
  });
  return out;
}

/**
 * Normalize recent-preview rows into `{ path, mode?, compareWith? }` objects
 * so the Team tab can reopen compare or studio previews accurately.
 * @param {any} rows
 * @returns {any[]}
 */
function normalizeRecentPreviews(rows) {
  if (!Array.isArray(rows)) return [];
  /** @type {any[]} */
  var result = [];
  rows.forEach(function (/** @type {any} */ row) {
    if (typeof row === "string") {
      var text = row.trim();
      if (text) result.push({ path: text });
      return;
    }
    if (!row || typeof row !== "object") return;
    var path = helpers.assetPathOf(row);
    if (!path) return;
    /** @type {any} */
    var entry = { path: path };
    if (row.mode) entry.mode = String(row.mode);
    if (row.compareWith) entry.compareWith = String(row.compareWith);
    result.push(entry);
  });
  return result;
}

/**
 * @param {any} value
 * @returns {any}
 */
function companionValue(value) {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  if (typeof value === "object") return clonePlain(value);
  return value;
}

/**
 * Normalize server asset rows for the Assets tab. `project` is derived from
 * the normalized workspace-relative path, never trusted from a mismatched row.
 * @param {any} rows
 * @param {any} [roots]
 * @returns {any[]}
 */
function normalizeAssetRows(rows, roots) {
  if (!Array.isArray(rows)) return [];
  return rows.map(function (/** @type {any} */ asset) {
    var r = asset && typeof asset === "object" ? asset : {};
    var path = helpers.relativizeWorkspacePath(helpers.assetPathOf(asset), roots);
    var qa = qaStatus.normalizeQa(r.qa);
    var row = /** @type {any} */ ({
      path: path,
      kind: helpers.assetKindOf(asset),
      label: helpers.assetLabelOf(asset),
      absolutePath: typeof r.absolutePath === "string" ? r.absolutePath : "",
      directory: typeof r.directory === "string" ? r.directory : "",
      sizeBytes: typeof r.sizeBytes === "number" ? r.sizeBytes : 0,
      modifiedAt: typeof r.modifiedAt === "string" ? r.modifiedAt : "",
      assetRole: typeof r.assetRole === "string" ? r.assetRole : "",
      companionPreview: companionValue(r.companionPreview),
      sourceMaster: typeof r.sourceMaster === "string" ? r.sourceMaster.trim() : "",
      sourceNewer: r.sourceNewer === true,
      project: helpers.assetProjectOf({ path: path }),
      raw: asset
    });
    if (qa) row.qa = qa;
    return row;
  }).filter(function (/** @type {any} */ a) { return a.path; });
}

/**
 * Normalize discovered project rows for the Studio project scope bar.
 * @param {any} rows
 * @returns {any[]}
 */
function normalizeProjects(rows) {
  if (!Array.isArray(rows)) return [];
  /** @type {Record<string, number>} */
  var seen = {};
  /** @type {any[]} */
  var result = [];
  rows.forEach(function (/** @type {any} */ row) {
    var r = typeof row === "string" ? { id: row, path: "projects/" + row } : (row && typeof row === "object" ? row : null);
    if (!r) return;
    var id = String(r.id || r.slug || r.name || "").trim();
    var lowerId = id.toLowerCase();
    if (!id || seen[id] || lowerId === "all" || lowerId === "__brand__") return;
    if (id.indexOf("..") >= 0 || id.indexOf("/") >= 0 || id.indexOf("\\") >= 0 || id.indexOf("\0") >= 0 || id.charAt(0) === ".") return;
    seen[id] = 1;
    var rawPath = typeof r.path === "string" && r.path.trim() ? r.path.trim() : "projects/" + id;
    var path = rawPath.replace(/\\/g, "/").replace(/\/+$/, "");
    var count = typeof r.assetCount === "number" && Number.isFinite(r.assetCount) ? Math.max(0, Math.floor(r.assetCount)) : 0;
    result.push({
      id: id,
      path: path,
      hasBrief: Boolean(r.hasBrief),
      assetCount: count,
      modifiedAt: typeof r.modifiedAt === "string" ? r.modifiedAt : ""
    });
  });
  return result;
}

/**
 * Normalize detailed worker rows for the Team/activity surfaces.
 * @param {any} rows
 * @returns {any[]}
 */
function normalizeWorkerDetails(rows) {
  if (!Array.isArray(rows)) return [];
  /** @type {any[]} */
  var result = [];
  rows.forEach(function (/** @type {any} */ row) {
    if (typeof row === "string") {
      result.push({
        id: row, label: row, role: "", roleId: "", status: "active",
        task: "", taskSummary: "", model: "", effort: "",
        childSessionId: "", childSessionID: "", updatedAt: "", startedAt: ""
      });
      return;
    }
    if (!row || typeof row !== "object") return;
    var id = String(row.id || row.workerId || row.sessionId || row.role || row.name || "");
    var label = String(row.label || row.name || row.title || row.role || id);
    if (!id && !label) return;
    result.push(Object.assign(teamSeat.normalizeSeatFields(row), {
      id: id || label,
      label: label || id,
      role: String(row.role || row.roleId || row.agent || ""),
      roleId: String(row.roleId || row.role || row.agent || ""),
      status: String(row.status || row.state || "active"),
      task: String(row.task || row.taskSummary || row.description || ""),
      taskSummary: String(row.taskSummary || row.task || row.description || ""),
      model: String(row.model || ""),
      variant: String(row.variant || row.modelVariant || ""),
      effort: String(row.effortMode || row.effort || ""),
      childSessionId: String(row.childSessionId || row.childSessionID || row.sessionId || ""),
      childSessionID: String(row.childSessionID || row.childSessionId || row.sessionId || ""),
      endedAt: String(row.endedAt || row.finishedAt || ""),
      durationMs: typeof row.durationMs === "number" && Number.isFinite(row.durationMs) && row.durationMs >= 0
        ? Math.round(row.durationMs)
        : 0,
      parentId: String(row.parentId || row.parentID || ""),
      phase: typeof row.phase === "string" ? row.phase : "",
      health: typeof row.health === "string" ? row.health : "",
      stallReason: typeof row.stallReason === "string" ? row.stallReason : "",
      reasoningChars: typeof row.reasoningChars === "number" && Number.isFinite(row.reasoningChars) && row.reasoningChars > 0 ? Math.round(row.reasoningChars) : 0,
      outputChars: typeof row.outputChars === "number" && Number.isFinite(row.outputChars) && row.outputChars > 0 ? Math.round(row.outputChars) : 0,
      toolCount: typeof row.toolCount === "number" && Number.isFinite(row.toolCount) && row.toolCount > 0 ? Math.round(row.toolCount) : 0,
      lastTool: typeof row.lastTool === "string" ? row.lastTool : "",
      lastEventAt: typeof row.lastEventAt === "string" ? row.lastEventAt : "",
      failureClass: typeof row.failureClass === "string" ? row.failureClass : "",
      updatedAt: String(row.updatedAt || row.startedAt || row.lastActivityAt || ""),
      startedAt: String(row.startedAt || row.updatedAt || row.lastActivityAt || "")
    }));
  });
  return result;
}

/** @param {any} rows @returns {any[]} */
function normalizeWorkerHistory(rows) {
  return normalizeWorkerDetails(rows);
}

/**
 * Normalize activity timeline rows for the Activity surface.
 * @param {any} rows
 * @returns {any[]}
 */
function normalizeActivity(rows) {
  if (!Array.isArray(rows)) return [];
  /** @type {any[]} */
  var result = [];
  rows.forEach(function (/** @type {any} */ row, /** @type {number} */ index) {
    if (typeof row === "string") {
      var text = row.trim();
      if (text) result.push({ id: "activity-" + index, kind: "info", text: text, detail: "", timestamp: "", path: "", workerId: "", roleId: "" });
      return;
    }
    if (!row || typeof row !== "object") return;
    var text = String(row.text || row.message || row.summary || row.title || row.label || row.action || "");
    if (!text) return;
    var roleId = String(row.roleId || row.role || "");
    result.push({
      id: String(row.id || row.eventId || "activity-" + index),
      kind: String(row.kind || row.type || "info"),
      text: text,
      detail: String(row.detail || row.description || ""),
      failureClass: typeof row.failureClass === "string" ? row.failureClass : "",
      timestamp: String(row.timestamp || row.time || row.at || row.createdAt || ""),
      path: String(row.path || row.assetPath || ""),
      roleId: roleId,
      workerId: String(row.workerId || row.worker || roleId || "")
    });
  });
  return result;
}

/** @type {Record<string, string>} */
var BRAND_PATHS = { profile: "brand/profile.md", kit: "brand/brand-kit.json", voice: "brand/brand-voice.md" };
/** @param {any} value @param {string} canonical @returns {string} */
function allowedBrandPath(value, canonical) {
  if (typeof value !== "string") return "";
  return value.trim().replace(/\\/g, "/") === canonical ? canonical : "";
}
/**
 * Normalize the optional brand summary payload. Brand paths are allowlisted so
 * an arbitrary/traversal path can never be opened or displayed as trusted.
 * @param {any} value
 * @returns {any}
 */
function normalizeBrandSummary(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === "string") {
    var text = value.trim();
    return text ? { summary: text, hasProfile: false, profilePath: "" } : null;
  }
  if (typeof value !== "object" || Array.isArray(value)) return null;
  var summary = /** @type {any} */ (clonePlain(value));
  var rawProfilePath = typeof summary.profilePath === "string" ? summary.profilePath.trim() : "";
  var allowedProfile = allowedBrandPath(rawProfilePath, BRAND_PATHS.profile);
  var explicit = typeof summary.hasProfile === "boolean" ? summary.hasProfile : undefined;
  var hasProfile = explicit !== undefined ? explicit : Boolean(allowedProfile);
  summary.hasProfile = hasProfile;
  summary.profilePath = allowedProfile || (hasProfile && !rawProfilePath ? BRAND_PATHS.profile : "");
  if (Object.prototype.hasOwnProperty.call(summary, "kitPath") || summary.hasKit) {
    var rawKit = typeof summary.kitPath === "string" ? summary.kitPath.trim() : "";
    var allowedKit = allowedBrandPath(rawKit, BRAND_PATHS.kit);
    summary.kitPath = allowedKit || (Boolean(summary.hasKit) && !rawKit ? BRAND_PATHS.kit : "");
  }
  if (Object.prototype.hasOwnProperty.call(summary, "voicePath") || summary.hasVoice) {
    var rawVoice = typeof summary.voicePath === "string" ? summary.voicePath.trim() : "";
    var allowedVoice = allowedBrandPath(rawVoice, BRAND_PATHS.voice);
    summary.voicePath = allowedVoice || (Boolean(summary.hasVoice) && !rawVoice ? BRAND_PATHS.voice : "");
  }
  return summary;
}

/**
 * @param {any} row
 * @returns {any}
 */
function normalizeToolRow(row) {
  if (typeof row === "string") return { id: row, label: row, status: "unknown", detail: "" };
  if (!row || typeof row !== "object") return null;
  var id = String(row.id || row.name || row.tool || row.key || "");
  if (!id) return null;
  var status = String(
    row.status ||
    (row.ok === true || row.healthy === true ? "ok" : row.ok === false || row.healthy === false ? "error" : "unknown")
  );
  return {
    id: id,
    label: String(row.label || row.name || row.tool || id),
    status: status,
    detail: String(row.detail || row.message || row.version || row.error || "")
  };
}

/**
 * @param {any} value
 * @returns {boolean}
 */
function isToolHealthSummary(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  if (Array.isArray(value.tools) || Array.isArray(value.items)) return false;
  return ["checkedAt", "stale", "configLoaded", "assetDirCount", "mcpServers"].some(function (/** @type {string} */ key) {
    return Object.prototype.hasOwnProperty.call(value, key);
  });
}

/**
 * Validate and preserve the server ToolHealthSummary shape instead of
 * flattening it into bogus key-value tool rows.
 * @param {any} value
 * @returns {any}
 */
function normalizeToolHealthSummary(value) {
  /** @type {any} */
  var out = {
    checkedAt: typeof value.checkedAt === "string" ? value.checkedAt : "",
    configLoaded: typeof value.configLoaded === "number" && Number.isFinite(value.configLoaded) ? value.configLoaded : 0,
    assetDirCount: typeof value.assetDirCount === "number" && Number.isFinite(value.assetDirCount) ? value.assetDirCount : 0
  };
  if (typeof value.stale === "boolean") out.stale = value.stale;
  if (Array.isArray(value.mcpServers)) {
    out.mcpServers = value.mcpServers.reduce(function (/** @type {any[]} */ list, /** @type {any} */ entry) {
      if (typeof entry === "string") {
        var text = entry.trim();
        if (text) list.push({ name: text, status: "" });
        return list;
      }
      if (!entry || typeof entry !== "object") return list;
      var name = typeof entry.name === "string" ? entry.name.trim() : (typeof entry.id === "string" ? entry.id.trim() : "");
      if (name) list.push({ name: name, status: typeof entry.status === "string" ? entry.status : "" });
      return list;
    }, []);
  }
  return out;
}

/**
 * Normalize tool health entries (array, `{ tools }`, name-keyed map, or the
 * server ToolHealthSummary object, which is preserved structurally).
 * @param {any} value
 * @returns {any}
 */
function normalizeToolHealth(value) {
  if (value === null || value === undefined) return [];
  if (Array.isArray(value)) {
    return value.map(normalizeToolRow).filter(Boolean);
  }
  if (typeof value !== "object") return [];
  if (Array.isArray(value.tools)) return normalizeToolHealth(value.tools);
  if (Array.isArray(value.items)) return normalizeToolHealth(value.items);
  if (isToolHealthSummary(value)) return normalizeToolHealthSummary(value);
  /** @type {any[]} */
  var rows = [];
  Object.keys(value).forEach(function (key) {
    var entry = value[key];
    if (typeof entry === "string") {
      rows.push({ id: key, label: key, status: "unknown", detail: entry });
    } else if (typeof entry === "boolean") {
      rows.push({ id: key, label: key, status: entry ? "ok" : "error", detail: "" });
    } else if (entry && typeof entry === "object") {
      var row = normalizeToolRow({ id: key, name: key, label: key, ...entry });
      if (row) rows.push(row);
    }
  });
  return rows;
}

/** @type {Record<string, number>} */
var TOOL_SURFACE_STATUSES = { running: 1, stopped: 1, available: 1, unavailable: 1 };

/**
 * Normalize one ToolSurfaceInfo row from the server or a registry shim.
 * @param {any} row
 * @returns {any}
 */
function normalizeToolSurface(row) {
  var r = typeof row === "string" ? { id: row } : (row && typeof row === "object" ? row : null);
  if (!r) return null;
  var id = String(r.id || r.toolId || r.tool || r.name || "").trim();
  if (!id) return null;
  var title = String(r.title || r.label || r.name || id).trim() || id;
  var url = String(r.url || r.embedUrl || r.href || "").trim();
  var rawStatus = String(r.status || r.state || "").toLowerCase();
  if (!TOOL_SURFACE_STATUSES[rawStatus]) {
    if (r.running === true) rawStatus = "running";
    else if (rawStatus === "active" || rawStatus === "ready" || rawStatus === "started") rawStatus = "running";
    else if (rawStatus === "installed" || rawStatus === "idle") rawStatus = "available";
    else if (rawStatus === "missing" || rawStatus === "error" || rawStatus === "failed") rawStatus = "unavailable";
    else rawStatus = url ? "available" : "unavailable";
  }
  var surface = /** @type {any} */ ({ id: id, title: title, status: rawStatus });
  if (url) surface.url = url;
  var projectDir = String(r.projectDir || r.project_dir || r.project || "").trim();
  if (projectDir) surface.projectDir = projectDir;
  var rawCapabilities = r.capabilities;
  if (typeof rawCapabilities === "string") rawCapabilities = [rawCapabilities];
  if (Array.isArray(rawCapabilities)) {
    var capabilities = /** @type {string[]} */ ([]);
    rawCapabilities.forEach(function (/** @type {any} */ capability) {
      if (typeof capability !== "string") return;
      var value = capability.trim();
      if (value && capabilities.indexOf(value) < 0) capabilities.push(value);
    });
    surface.capabilities = capabilities;
  }
  var detail = String(r.detail || r.message || r.error || "").trim();
  if (detail) surface.detail = detail;
  if (typeof r.launchable === "boolean") surface.launchable = r.launchable;
  return surface;
}

/**
 * Normalize the server tool-surface list, tolerating `{ surfaces }` wrappers.
 * @param {any} value
 * @returns {any[]}
 */
function normalizeToolSurfaces(value) {
  var rows = Array.isArray(value) ? value : (value && typeof value === "object" && Array.isArray(value.surfaces) ? value.surfaces : []);
  /** @type {Record<string, number>} */
  var seen = {};
  /** @type {any[]} */
  var result = [];
  rows.forEach(function (/** @type {any} */ row) {
    var surface = normalizeToolSurface(row);
    if (!surface || seen[surface.id]) return;
    seen[surface.id] = 1;
    result.push(surface);
  });
  return result;
}

/**
 * Apply a getState payload onto the shared studio state. Omitted
 * appliedModel/resolvedDirectorVariant values reset instead of keeping a
 * stale variant from a previous effort mode.
 * @param {any} state
 * @param {any} data
 * @param {number} now
 * @param {(key: string, args?: any) => string} translate
 * @param {any} [options]
 */
function applyServerState(state, data, now, translate, options) {
  var previousSurfaces = Array.isArray(state.toolSurfaces) ? state.toolSurfaces : [];
  if (data.effortMode) state.effortMode = String(data.effortMode);
  state.appliedModel = data.appliedModel ? String(data.appliedModel) : "";
  if (data.directorId) state.directorId = String(data.directorId);
  state.resolvedDirectorVariant = data.resolvedDirectorVariant
    ? String(data.resolvedDirectorVariant)
    : "";
  if (data.configPaths) state.configPaths = data.configPaths;
  state.roles = helpers.normalizeRoles(data.roles, translate);
  state.customRoles = state.roles.filter(function (/** @type {any} */ r) { return r.custom; });
  state.activeWorkers = helpers.normalizeWorkers(data.activeWorkers);
  state.workerDetails = normalizeWorkerDetails(data.workerDetails);
  state.workerHistory = normalizeWorkerHistory(data.workerHistory);
  state.activity = normalizeActivity(data.activity);
  state.brandSummary = normalizeBrandSummary(data.brandSummary);
  state.projects = normalizeProjects(data.projects);
  state.sharedLibraryDir = typeof data.sharedLibraryDir === "string" ? data.sharedLibraryDir : "";
  var activeProject = String(state.activeProject || "all").trim() || "all";
  if (activeProject !== "all" && activeProject !== "__brand__" && !state.projects.some(function (/** @type {any} */ project) {
    return project && project.id === activeProject;
  })) {
    activeProject = "all";
  }
  state.activeProject = activeProject;
  state.toolHealth = normalizeToolHealth(data.toolHealth);
  var retained = embedReconcile.retainRegistrySurfaces(previousSurfaces, normalizeToolSurfaces(data.toolSurfaces),
    options && typeof options.registrySurfaces === "function" ? options.registrySurfaces() : []);
  state.toolSurfaces = retained.rows;
  embedReconcile.reconcileStaleToolEmbeds(state, previousSurfaces, retained.desired, options);
  state.recentPreviews = normalizeRecentPreviews(data.recentPreviews);
  state.stale = false;
  state.refreshedAt = now;
}

module.exports = {
  normalizeRecentPreviews: normalizeRecentPreviews,
  normalizeAssetRows: normalizeAssetRows,
  normalizeProjects: normalizeProjects,
  normalizeWorkerDetails: normalizeWorkerDetails,
  normalizeWorkerHistory: normalizeWorkerHistory,
  normalizeActivity: normalizeActivity,
  normalizeBrandSummary: normalizeBrandSummary,
  normalizeToolSurface: normalizeToolSurface,
  normalizeToolSurfaces: normalizeToolSurfaces,
  normalizeToolHealth: normalizeToolHealth,
  reconcileStaleToolEmbeds: embedReconcile.reconcileStaleToolEmbeds,
  applyServerState: applyServerState
};
