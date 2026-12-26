"use strict";

// Pure Team worker data: merging, lifecycle phase, telemetry, duration and
// status buckets. No UI imports, so the shell can use it too.

var teamSessions = require("./team-sessions.js");

/**
 * Parse a real ISO/epoch timestamp into epoch ms. Returns NaN when missing.
 * @param {any} value
 * @returns {number}
 */
function parseTimestamp(value) {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) return value;
  var text = typeof value === "string" ? value.trim() : "";
  if (!text) return NaN;
  var parsed = Date.parse(text);
  return typeof parsed === "number" && Number.isFinite(parsed) ? parsed : NaN;
}

/**
 * @param {number} ms
 * @returns {string}
 */
function formatDuration(ms) {
  if (typeof ms !== "number" || !Number.isFinite(ms) || ms <= 0) return "";
  var total = Math.round(ms);
  if (total < 1000) return total + "ms";
  var seconds = total / 1000;
  if (seconds < 60) {
    var rounded = Math.round(seconds * 10) / 10;
    if (rounded < 60) return rounded + "s";
  }
  var mins = Math.floor(seconds / 60);
  var rem = Math.round(seconds - mins * 60);
  if (rem === 60) { mins += 1; rem = 0; }
  if (mins < 60) return mins + "m" + (rem ? " " + rem + "s" : "");
  var hours = Math.floor(mins / 60);
  var remMin = mins - hours * 60;
  return hours + "h" + (remMin ? " " + remMin + "m" : "");
}

/**
 * @param {any} status
 * @param {any} [worker]
 * @returns {"running" | "completed" | "failed" | "idle"}
 */
function workerPhase(status, worker) {
  if (worker && (worker.error || worker.failed === true)) return "failed";
  var lower = String(status || "").toLowerCase();
  if (/error|fail|block|cancel|attention|interrupt|denied|timeout/.test(lower)) return "failed";
  if (/done|complete|pass|success|finish|closed|resolved|\bok\b/.test(lower)) return "completed";
  // A stalled worker is nudged but still running; its warning comes from `health`.
  if (/active|running|working|progress|busy|start|queued|delegat|pending|waiting|review|qa|validat|stalled/.test(lower)) return "running";
  return "idle";
}

/**
 * Semantic appearance for a worker phase across graph nodes and pills.
 * @param {string} phase
 * @returns {any}
 */
function phaseAppearance(phase) {
  if (phase === "running") {
    return { fill: "accent-subtle", border: "accent", dot: "accent", edge: "accent", badge: "accent", icon: "status-active" };
  }
  if (phase === "completed") {
    return { fill: "status-success-bg", border: "status-success", dot: "status-success", edge: "status-success", badge: "success", icon: "circle-check" };
  }
  if (phase === "failed") {
    return { fill: "status-danger-bg", border: "status-danger", dot: "status-danger", edge: "status-danger", badge: "danger", icon: "circle-x" };
  }
  return { fill: "surface-2", border: "border-weak", dot: "icon-weaker", edge: "border-base", badge: "subtle", icon: "clock" };
}

/**
 * Compact value formatter for live worker character counters (12.4k, 1.2M).
 * @param {number} value
 * @returns {string}
 */
function formatCharCount(value) {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return "";
  if (value >= 1000000) return String(Math.round(value / 100000) / 10) + "M";
  if (value >= 1000) return String(Math.round(value / 100) / 10) + "k";
  return String(Math.round(value));
}

/**
 * Normalize additive WorkerWatchdog telemetry fields without inventing zeros.
 * @param {any} worker
 * @returns {{ phase: string, health: string, stallReason: string, reasoningChars: number, outputChars: number, toolCount: number, lastTool: string, lastEventAt: string, signal: string, present: boolean }}
 */
function telemetryOf(worker) {
  var item = worker && typeof worker === "object" ? worker : {};
  var phase = typeof item.telemetryPhase === "string"
    ? item.telemetryPhase.trim()
    : (typeof item.phase === "string" && !/^(running|completed|failed)$/.test(item.phase.trim().toLowerCase()) ? item.phase.trim() : "");
  var health = typeof item.health === "string" ? item.health.trim() : "";
  var stallReason = typeof item.stallReason === "string" ? item.stallReason.trim() : "";
  var reasoningChars = typeof item.reasoningChars === "number" && Number.isFinite(item.reasoningChars) && item.reasoningChars > 0 ? item.reasoningChars : 0;
  var outputChars = typeof item.outputChars === "number" && Number.isFinite(item.outputChars) && item.outputChars > 0 ? item.outputChars : 0;
  var toolCount = typeof item.toolCount === "number" && Number.isFinite(item.toolCount) && item.toolCount > 0 ? item.toolCount : 0;
  var lastTool = typeof item.lastTool === "string" ? item.lastTool.trim() : "";
  var lastEventAt = typeof item.lastEventAt === "string"
    ? item.lastEventAt.trim()
    : (typeof item.lastEventAt === "number" && Number.isFinite(item.lastEventAt) && item.lastEventAt > 0 ? String(item.lastEventAt) : "");
  var healthLower = health.toLowerCase();
  var statusLower = String(item.status || item.state || "").toLowerCase();
  var signal = "";
  if (/^interrupted/.test(healthLower) || /^interrupted/.test(statusLower)) signal = "interrupted";
  else if (healthLower === "loop_detected" || statusLower === "loop_detected" || statusLower === "loop") signal = "loop";
  else if (/^stalled/.test(healthLower) || /^stalled/.test(statusLower)) signal = "stalled";
  var present = Boolean(phase || signal || stallReason || reasoningChars > 0 || outputChars > 0 || toolCount > 0 || lastTool || lastEventAt);
  return {
    phase: phase, health: health, stallReason: stallReason,
    reasoningChars: reasoningChars, outputChars: outputChars, toolCount: toolCount,
    lastTool: lastTool, lastEventAt: lastEventAt, signal: signal, present: present
  };
}

/**
 * Merge real worker rows from workerDetails, workerHistory and activeWorkers,
 * then reconcile against live Sessions when a host is provided.
 * @param {any} state
 * @param {any} [host]
 * @param {string} [sessionId]
 * @returns {any[]}
 */
function mergeWorkers(state, host, sessionId) {
  /** @type {any[]} */
  var out = [];
  /** @type {Record<string, number>} */
  var seen = {};
  /** @param {any} entry @param {string} source @returns {void} */
  function addRow(entry, source) {
    var item = entry && typeof entry === "object" ? entry : { id: String(entry || ""), label: String(entry || "") };
    var id = String(item.id || item.workerId || item.sessionId || item.roleId || item.role || item.label || "").trim();
    var label = String(item.label || item.name || item.title || id || "").trim();
    if (!id && !label) return;
    var dedupe = id || label;
    if (seen[dedupe]) return;
    seen[dedupe] = 1;
    // Retired watchdog fallback rows; marked seen so a later bare id cannot revive them.
    if (String(item.status || item.state || "").toLowerCase() === "superseded") return;
    var roleId = String(item.roleId || item.role || item.agent || "").trim();
    var status = String(item.status || item.state || "active");
    var durationMs = typeof item.durationMs === "number" && Number.isFinite(item.durationMs) && item.durationMs >= 0
      ? Math.round(item.durationMs) : 0;
    var telemetry = telemetryOf(item);
    out.push({
      id: id || label,
      label: item.seatLabel || label || id,
      seatLabel: item.seatLabel, seatRound: item.seatRound, seatLens: item.seatLens,
      roleId: roleId,
      role: roleId,
      status: status,
      phase: workerPhase(status, item),
      telemetryPhase: telemetry.phase,
      health: telemetry.health,
      stallReason: telemetry.stallReason,
      reasoningChars: telemetry.reasoningChars,
      outputChars: telemetry.outputChars,
      toolCount: telemetry.toolCount,
      lastTool: telemetry.lastTool,
      lastEventAt: telemetry.lastEventAt,
      model: String(item.model || ""),
      variant: String(item.variant || item.modelVariant || ""),
      effort: String(item.effort || item.effortMode || ""),
      task: String(item.taskSummary || item.task || item.description || item.detail || ""),
      childSessionId: String(item.childSessionId || item.childSessionID || item.sessionId || ""),
      startedAt: String(item.startedAt || ""),
      endedAt: String(item.endedAt || item.finishedAt || ""),
      updatedAt: String(item.updatedAt || item.lastActivityAt || ""),
      durationMs: durationMs,
      failureClass: String(item.failureClass || ""),
      resultExcerpt: String(item.resultExcerpt || ""),
      parentId: String(item.parentId || item.parentID || ""),
      path: String(item.path || item.assetPath || ""),
      source: source,
      raw: item
    });
  }
  (Array.isArray(state && state.workerDetails) ? state.workerDetails : []).forEach(function (/** @type {any} */ row) { addRow(row, "details"); });
  (Array.isArray(state && state.workerHistory) ? state.workerHistory : []).forEach(function (/** @type {any} */ row) { addRow(row, "history"); });
  (Array.isArray(state && state.activeWorkers) ? state.activeWorkers : []).forEach(function (/** @type {any} */ row) { addRow(row, "active"); });
  if (host) teamSessions.reconcileWorkers(out, host, state, sessionId);
  return out;
}

/** @param {any} worker @returns {number} */
function durationFor(worker) {
  if (!worker) return 0;
  if (typeof worker.durationMs === "number" && Number.isFinite(worker.durationMs) && worker.durationMs > 0) {
    return Math.round(worker.durationMs);
  }
  var start = parseTimestamp(worker.startedAt);
  var end = parseTimestamp(worker.endedAt || worker.updatedAt);
  if (Number.isFinite(start) && Number.isFinite(end) && end > start) return Math.round(end - start);
  return 0;
}

/**
 * Exactly one bucket per worker; the first match wins.
 * @param {any} worker merged or normalized row
 * @returns {"attention" | "waiting" | "running" | "completed"}
 */
function bucketOf(worker) {
  var item = worker && typeof worker === "object" ? worker : {};
  var status = String(item.status || item.state || "").toLowerCase();
  // Only merged rows carry a lifecycle `phase`; raw rows carry the telemetry one.
  var phase = typeof item.telemetryPhase === "string" ? item.phase : workerPhase(status, item);
  var signal = telemetryOf(item).signal;
  if (phase === "failed" || signal === "interrupted" || (signal && phase !== "completed")) return "attention";
  if (phase === "idle" || /queued|pending|waiting/.test(status)) return "waiting";
  return phase === "completed" ? "completed" : "running";
}

/** @param {any[]} workers @returns {{ total: number, attention: number, waiting: number, running: number, completed: number }} */
function summarizeWorkers(workers) {
  var out = { total: 0, attention: 0, waiting: 0, running: 0, completed: 0 };
  (Array.isArray(workers) ? workers : []).forEach(function (/** @type {any} */ worker) {
    out.total += 1;
    out[bucketOf(worker)] += 1;
  });
  return out;
}

module.exports = {
  parseTimestamp: parseTimestamp,
  formatDuration: formatDuration,
  workerPhase: workerPhase,
  phaseAppearance: phaseAppearance,
  formatCharCount: formatCharCount,
  telemetryOf: telemetryOf,
  mergeWorkers: mergeWorkers,
  durationFor: durationFor,
  bucketOf: bucketOf,
  summarizeWorkers: summarizeWorkers,
  sessionContext: teamSessions.sessionContext
};
