"use strict";

// Pure queue model: files real workers and activity rows into the four status
// lanes and keeps their recorded timestamps.

var teamCards = require("./team-cards.js");
var teamSeat = require("./team-seat.js");
var projectScope = require("../shell/project-scope.js");

var LANES = ["running", "review", "attention", "done"];

/** @param {any} value @returns {string} */
function normRole(value) { return String(value || "").trim().toLowerCase().replace(/[\s_-]+/g, ""); }

/** Live watchdog signal that puts a worker in Attention, or "". @param {any} worker @returns {string} */
function healthSignal(worker) {
  var health = String(worker.health || "").toLowerCase();
  if (/^interrupted/.test(health)) return "interrupted";
  if (worker.phase === "completed") return "";
  if (health === "loop_detected") return "loop";
  return health === "stalled_warning" ? "stalled" : "";
}

/** @param {any} host @param {string} signal @returns {string} */
function signalLabel(host, signal) {
  if (signal === "interrupted") return teamCards.tr(host, "team.worker.interrupted", "Interrupted");
  if (signal === "loop") return teamCards.tr(host, "team.worker.loopDetected", "Loop detected");
  return teamCards.tr(host, "team.worker.stalled", "Stalled");
}

/** Returns "" for idle workers, which belong to no lane. @param {any} worker @returns {string} */
function workerLane(worker) {
  var role = normRole(worker.roleId || worker.role);
  var status = String(worker.status || "").toLowerCase();
  if (worker.phase === "failed" || healthSignal(worker)) return "attention";
  if (worker.phase === "completed") return "done";
  if (worker.phase === "idle") return "";
  if (role === "brandguardian" || role === "brandqa" || role === "qa") return "review";
  if (/review|qa|validat|approv|pending|wait/.test(status)) return "review";
  return "running";
}

/** @param {any} item @returns {string} */
function activityLane(item) {
  var kind = String(item.kind || item.type || "info").toLowerCase();
  var role = normRole(item.roleId || item.role);
  var status = String(item.status || "").toLowerCase();
  var text = String(item.text || item.label || item.message || "").toLowerCase();
  if (/error|fail|block|cancel|attention|watchdog|stall|loop|interrupt/.test(kind) ||
      /error|fail|block|stall|interrupt/.test(status) ||
      /\b(failed|failure|error|watchdog|stalled|loop detected|interrupted|cancelled|canceled)\b/.test(text)) {
    return "attention";
  }
  if (kind === "export" || kind === "deliverable" || kind === "preview" ||
      /done|complete|pass|success|finish|resolved/.test(status) ||
      /\b(completed|finished|done|passed|resolved)\b/.test(text)) {
    return "done";
  }
  if (kind === "review" || kind === "qa" || kind === "validate" || kind === "validation" || role === "brandguardian" || role === "brandqa" || role === "qa") return "review";
  return "running";
}

/** @param {any} state @param {any} [host] @param {string} [sessionId] @returns {Record<string, any[]>} */
function collectQueue(state, host, sessionId) {
  /** @type {Record<string, any[]>} */
  var lanes = { running: [], review: [], attention: [], done: [] };
  /** @type {Record<string, number>} */
  var workerIds = {};
  /** @type {Record<string, number>} */
  var workerLabels = {};
  /** @type {Record<string, number>} */
  var workerRoles = {};
  /** @type {Record<string, number>} */
  var failedRoles = {};
  teamCards.mergeWorkers(state, host, sessionId).forEach(function (/** @type {any} */ worker) {
    workerIds[String(worker.id || "")] = 1;
    var workerLabel = String(worker.label || "").trim().toLowerCase();
    if (workerLabel) workerLabels[workerLabel] = 1;
    var roleNorm = normRole(worker.roleId || worker.role);
    if (roleNorm) workerRoles[roleNorm] = 1;
    if (roleNorm && (worker.phase === "failed" || healthSignal(worker) === "interrupted")) failedRoles[roleNorm] = 1;
    var lane = workerLane(worker);
    if (!lane) return;
    var signal = lane === "attention" ? healthSignal(worker) : "";
    lanes[lane].push({
      key: "worker-" + worker.id, kind: "worker", id: worker.id, workerId: worker.id,
      label: worker.label || worker.roleId || worker.id, role: worker.roleId || "",
      status: worker.status, statusText: signal ? signalLabel(host, signal) : worker.status, phase: worker.phase, lane: lane,
      badge: signal ? (signal === "interrupted" ? "danger" : "warning") : "",
      model: worker.model, variant: worker.variant, durationMs: teamCards.durationFor(worker),
      startedAt: worker.startedAt, endedAt: worker.endedAt, timestamp: String((worker.raw && worker.raw.timestamp) || ""),
      task: worker.task, path: "", childSessionId: worker.childSessionId,
      seat: teamSeat.isSeat(worker) ? worker : null
    });
  });
  var activityTypes = ["export", "preview", "deliverable", "review", "qa", "validate", "validation", "error", "failed", "blocked", "delegation", "worker", "watchdog"];
  /** @type {Record<string, number>} */
  var repeats = {};
  (Array.isArray(state && state.activity) ? state.activity : []).forEach(function (/** @type {any} */ entry, /** @type {number} */ index) {
    if (!entry) return;
    var item = typeof entry === "string" ? { text: entry } : (typeof entry === "object" ? entry : null);
    if (!item) return;
    // Same suffixing as selection pruning, so a selected event survives a refresh.
    var base = "activity-" + String(item.id || index);
    repeats[base] = (repeats[base] || 0) + 1;
    var key = repeats[base] === 1 ? base : base + "-" + repeats[base];
    var text = String(item.label || item.text || item.message || item.summary || item.title || "").trim();
    if (!text) return;
    var kind = String(item.kind || item.type || "info").toLowerCase();
    if (activityTypes.indexOf(kind) < 0) return;
    // Nudges are history; a still-stuck worker reaches Attention through its own health.
    if (/^watchdog nudge\b/i.test(text)) return;
    var itemWorkerId = String(item.workerId || item.worker || "").trim();
    if (kind === "worker" || kind === "delegation") {
      if (itemWorkerId && workerIds[itemWorkerId]) return;
      if (workerIds[String(item.id || "")] || workerLabels[text.toLowerCase()]) return;
      var itemRoleNorm = normRole(item.roleId || item.role);
      var textNorm = normRole(text);
      // A failure may belong to an evicted row, so only a failed same-role worker can stand in for it.
      var roles = /fail|error|interrupt|block|cancel/i.test(String(item.status || "")) ? failedRoles : workerRoles;
      if (itemRoleNorm ? roles[itemRoleNorm] : Object.keys(roles).some(function (r) { return textNorm.indexOf(r) >= 0; })) return;
    }
    var lane = activityLane(item);
    var rawPath = String(item.path || item.assetPath || "");
    var path = rawPath ? projectScope.relativizePath(state || {}, rawPath) : "";
    if (path && state && state.activeProject && String(state.activeProject) !== "all" && !projectScope.pathInScope(state, path)) return;
    var phase = lane === "attention" ? "failed" : lane === "done" ? "completed" : "running";
    var statusText = String(item.status || (lane === "attention" ? "error" : lane === "done" ? "done" : kind));
    lanes[lane].push({
      key: key, kind: "activity", id: String(item.id || index),
      workerId: String(item.workerId || item.worker || ""), label: text, role: String(item.roleId || item.role || "").trim() || kind,
      status: statusText, statusText: statusText, phase: phase, lane: lane, model: "", variant: "", durationMs: 0,
      startedAt: String(item.startedAt || ""), endedAt: String(item.endedAt || ""), timestamp: String(item.timestamp || ""),
      task: String(item.detail || item.description || ""), path: path, childSessionId: ""
    });
  });
  return lanes;
}

module.exports = { LANES: LANES, collectQueue: collectQueue };
