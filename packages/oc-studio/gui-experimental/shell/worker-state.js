"use strict";

// Pure worker, activity and Creative Lab normalizers used by studio-state.js.
// Absent timestamps stay empty: nothing here derives one from another.

var teamSeat = require("../modules/team-seat.js");

var RESULT_EXCERPT_MAX = 2000;
var DECISION_EXCERPT_MAX = 4000;
var DECISION_MEDIA_MAX = 12;

/** @param {any} value @returns {number} */
function positiveCount(value) {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.round(value) : 0;
}

/** @param {any} value @param {number} max @returns {string} */
function text(value, max) {
  return typeof value === "string" ? value.slice(0, max) : "";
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
  rows.forEach(function (/** @type {any} */ entry) {
    var row = typeof entry === "string" ? { id: entry } : entry;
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
      reasoningChars: positiveCount(row.reasoningChars),
      outputChars: positiveCount(row.outputChars),
      toolCount: positiveCount(row.toolCount),
      lastTool: typeof row.lastTool === "string" ? row.lastTool : "",
      lastEventAt: typeof row.lastEventAt === "string" ? row.lastEventAt : "",
      failureClass: typeof row.failureClass === "string" ? row.failureClass : "",
      resultExcerpt: text(row.resultExcerpt, RESULT_EXCERPT_MAX),
      updatedAt: String(row.updatedAt || row.lastActivityAt || ""),
      startedAt: String(row.startedAt || "")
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
      var line = row.trim();
      if (line) result.push({ id: "activity-" + index, kind: "info", text: line, detail: "", status: "", timestamp: "", path: "", workerId: "", roleId: "" });
      return;
    }
    if (!row || typeof row !== "object") return;
    var summary = String(row.text || row.message || row.summary || row.title || row.label || row.action || "");
    if (!summary) return;
    var roleId = String(row.roleId || row.role || "");
    result.push({
      id: String(row.id || row.eventId || "activity-" + index),
      kind: String(row.kind || row.type || "info"),
      text: summary,
      detail: String(row.detail || row.description || ""),
      status: String(row.status || ""),
      failureClass: typeof row.failureClass === "string" ? row.failureClass : "",
      timestamp: String(row.timestamp || row.time || row.at || row.createdAt || ""),
      path: String(row.path || row.assetPath || ""),
      roleId: roleId,
      workerId: String(row.workerId || row.worker || roleId || "")
    });
  });
  return result;
}

/** @param {any} value @returns {string} a workspace-relative path, or "" when it could escape */
function relativePath(value) {
  var path = typeof value === "string" ? value.trim().replace(/\\/g, "/") : "";
  if (!path || path.charAt(0) === "/" || /^[a-z][a-z0-9+.-]*:/i.test(path) || path.indexOf("\0") >= 0) return "";
  return path.split("/").indexOf("..") >= 0 ? "" : path;
}

/**
 * @param {any} raw getState `creativeLabDecision`
 * @returns {null | { projectId: string, path: string, title: string, updatedAt: string, excerpt: string, hasRecommendation: boolean, truncated: boolean, mediaPaths: string[] }}
 */
function normalizeCreativeLabDecision(raw) {
  if (!raw || typeof raw !== "object") return null;
  var projectId = typeof raw.projectId === "string" ? raw.projectId.trim() : "";
  var path = relativePath(raw.path);
  if (!path) return null;
  var excerpt = typeof raw.excerpt === "string" ? raw.excerpt : "";
  return {
    projectId: projectId,
    path: path,
    title: text(raw.title, 200),
    updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : "",
    excerpt: excerpt.slice(0, DECISION_EXCERPT_MAX),
    hasRecommendation: raw.hasRecommendation === true,
    truncated: raw.truncated === true || excerpt.length > DECISION_EXCERPT_MAX,
    mediaPaths: (Array.isArray(raw.mediaPaths) ? raw.mediaPaths : []).map(relativePath).filter(Boolean).slice(0, DECISION_MEDIA_MAX)
  };
}

module.exports = {
  normalizeWorkerDetails: normalizeWorkerDetails,
  normalizeWorkerHistory: normalizeWorkerHistory,
  normalizeActivity: normalizeActivity,
  normalizeCreativeLabDecision: normalizeCreativeLabDecision
};
