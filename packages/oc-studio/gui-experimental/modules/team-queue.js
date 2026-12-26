"use strict";

// Tabbed status-lane queue for the Team tab: Running, Review / QA, Attention
// (failed/error) and Done. Built over real workers (workerDetails, workerHistory,
// activeWorkers) plus activity rows, with virtualList rows and Stale honesty.

var ui = require("@opencode/ui");
var teamCards = require("./team-cards.js");
var teamSeat = require("./team-seat.js");
var projectScope = require("../shell/project-scope.js");

var LANES = ["running", "review", "attention", "done"];

/** @param {any} value @returns {string} */
function normRole(value) { return String(value || "").trim().toLowerCase().replace(/[\s_-]+/g, ""); }

/** @param {any} host @param {string} id @returns {string} */
function laneLabel(host, id) {
  if (id === "running") return teamCards.tr(host, "team.queue.running", "Running");
  if (id === "review") return teamCards.tr(host, "team.queue.review", "Review / QA");
  if (id === "attention") return teamCards.tr(host, "team.queue.attention", "Attention");
  return teamCards.tr(host, "team.queue.done", "Done");
}

/** @param {string} id @returns {string} */
function laneIcon(id) {
  if (id === "running") return "status-active";
  if (id === "review") return "shield";
  if (id === "attention") return "warning";
  return "check";
}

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
      task: worker.task, path: "", childSessionId: worker.childSessionId,
      seat: teamSeat.isSeat(worker) ? worker : null
    });
  });
  var activityTypes = ["export", "preview", "deliverable", "review", "qa", "validate", "validation", "error", "failed", "blocked", "delegation", "worker", "watchdog"];
  (Array.isArray(state && state.activity) ? state.activity : []).forEach(function (/** @type {any} */ entry, /** @type {number} */ index) {
    if (!entry) return;
    var item = typeof entry === "string" ? { text: entry } : (typeof entry === "object" ? entry : null);
    if (!item) return;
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
      key: "activity-" + String(item.id || index), kind: "activity", id: String(item.id || index),
      workerId: String(item.workerId || item.worker || ""), label: text, role: String(item.roleId || item.role || "").trim() || kind,
      status: statusText, statusText: statusText, phase: phase, lane: lane, model: "", variant: "", durationMs: 0,
      task: String(item.detail || item.description || ""), path: path, childSessionId: ""
    });
  });
  return lanes;
}

/** @param {any} host @param {string} sessionId @param {any} item @param {number} index @returns {any} */
function queueRow(host, sessionId, item, index) {
  var look = teamCards.phaseAppearance(item.phase || "running");
  /** @type {any[]} */
  var head = [
    ui.icon(look.icon, { key: "queue-icon-" + index, size: 14 }),
    ui.text(item.label, { key: "queue-label-" + index, size: 12, weight: "medium", color: "text-strong", grow: 1, shrink: true, truncate: true, minW: 0 })
  ];
  if (item.role && !item.seat) head.push(ui.badge({ key: "queue-role-" + index, text: teamSeat.roleLabel(host.t, item.role), variant: "accent" }));
  head.push(ui.badge({ key: "queue-status-" + index, text: item.statusText || item.status || "", variant: item.badge || look.badge }));
  /** @type {any[]} */
  var children = [ui.row({ key: "queue-head-" + index, gap: 4, align: "center", wrap: true, minW: 0 }, head)];
  /** @type {any[]} */
  var meta = [];
  if (item.seat) children.push.apply(children, teamSeat.seatNodes(ui, teamCards.clippedText, host.t, item.seat, "queue-" + index, { role: true, model: true }));
  if (item.model && !item.seat) meta.push(ui.badge({ key: "queue-model-" + index, text: item.model, variant: "subtle", mono: true }));
  if (item.variant) meta.push(ui.badge({ key: "queue-variant-" + index, text: item.variant, variant: "accent", mono: true }));
  var durationText = teamCards.formatDuration(item.durationMs);
  if (durationText) meta.push(ui.badge({ key: "queue-duration-" + index, text: durationText, variant: "subtle", icon: "clock", mono: true }));
  if (meta.length) children.push(ui.row({ key: "queue-meta-" + index, gap: 3, align: "center", wrap: true, minW: 0 }, meta));
  if (item.task && item.task !== item.label) {
    children.push(ui.text(item.task, { key: "queue-task-" + index, size: 11, color: "text-weak", truncate: true, minW: 0, help: item.task }));
  }
  /** @type {any[]} */
  var actions = [];
  if (item.kind === "worker") {
    actions.push(ui.button({
      key: "queue-inspect-" + index, text: teamCards.tr(host, "team.queue.inspect", "Inspect"), icon: "eye", size: "small", variant: "ghost",
      onPress: function () { teamCards.openInspect(host, item.workerId || item.id, item.label); }
    }));
    if (item.childSessionId) {
      actions.push(ui.button({
        key: "queue-session-" + index, text: teamCards.tr(host, "team.queue.openSession", "Open Session"), icon: "branch", size: "small", variant: "ghost",
        onPress: function () { teamCards.openSubagent(host, item.childSessionId); }
      }));
    }
  } else if (item.path) {
    actions.push(ui.button({
      key: "queue-preview-" + index, text: teamCards.tr(host, "team.queue.preview", "Preview"), icon: "eye", size: "small", variant: "ghost",
      onPress: function () {
        if (!host || typeof host.requestOpen !== "function") return;
        try {
          var result = host.requestOpen({ sessionId: String(sessionId || ""), path: item.path, mode: "studio" });
          if (result && typeof result.catch === "function") result.catch(function () { /* open failed */ });
        } catch (ignored) { /* open failed */ }
      }
    }));
  }
  if (actions.length) children.push(ui.row({ key: "queue-actions-" + index, gap: 3, align: "center", wrap: true, minW: 0 }, actions));
  return teamCards.miniCard("queue-item-" + index, children, { gap: 4 });
}

/**
 * Render the status-lane queue view.
 * @param {any} host studio host from studio-host.createHost
 * @param {string} sessionId routed session id
 * @param {any} [layout] responsive layout ({ width, isCompact })
 * @returns {any}
 */
function renderQueue(host, sessionId, layout) {
  var state = host && host.state ? host.state : {};
  var lanes = collectQueue(state, host, sessionId);
  var counts = { running: lanes.running.length, review: lanes.review.length, attention: lanes.attention.length, done: lanes.done.length };
  var total = counts.running + counts.review + counts.attention + counts.done;
  var activeLane = String(state.teamQueueLane || "running").toLowerCase();
  if (LANES.indexOf(activeLane) < 0) activeLane = "running";
  var stale = Boolean(state && state.stale === true);
  /** @type {any[]} */
  var header = [
    ui.icon("task", { key: "team-queue-icon", size: 14 }),
    ui.text(teamCards.tr(host, "team.queue.title", "Status queue"), { key: "team-queue-title", size: 13, weight: "semibold", color: "text-strong", truncate: true }),
    ui.badge({ key: "team-queue-total", text: String(total), variant: "subtle" })
  ];
  if (stale) header.push(ui.badge({ key: "team-queue-stale", text: teamCards.tr(host, "team.toolHealth.stale", "Stale"), variant: "warning", icon: "warning" }));
  /** @type {any[]} */
  var children = [
    ui.row({ key: "team-queue-head", gap: 6, align: "center", wrap: true }, header),
    ui.text(teamCards.tr(host, "team.queue.subtitle", "Live worker and activity lanes"), { key: "team-queue-subtitle", size: 11, color: "text-weak", truncate: true })
  ];
  if (stale) children.push(ui.text(teamCards.tr(host, "team.queue.staleNote", "Showing last known snapshot while server data is stale."), { key: "team-queue-stale-note", size: 11, color: "text-weak" }));
  children.push(ui.tabs(/** @type {any} */ ({
    key: "team-queue-tabs", variant: "pill", size: "small", value: activeLane,
    items: [
      { id: "running", label: laneLabel(host, "running"), icon: laneIcon("running"), badge: String(counts.running) },
      { id: "review", label: laneLabel(host, "review"), icon: laneIcon("review"), badge: String(counts.review) },
      { id: "attention", label: laneLabel(host, "attention"), icon: laneIcon("attention"), badge: String(counts.attention) },
      { id: "done", label: laneLabel(host, "done"), icon: laneIcon("done"), badge: String(counts.done) }
    ],
    onChange: function (/** @type {any} */ event) {
      var next = event && event.value ? String(event.value).toLowerCase() : "running";
      state.teamQueueLane = LANES.indexOf(next) >= 0 ? next : "running";
      teamCards.safeFire(host);
    }
  })));
  var items = lanes[activeLane] || [];
  if (!items.length) {
    children.push(ui.text(teamCards.tr(host, "team.queue.emptyLane", "Nothing in this lane yet."), { key: "team-queue-empty", size: 12, color: "text-weak" }));
  } else if (typeof ui.virtualList === "function") {
    var version = activeLane + "|" + items.length + "|" + String(state.refreshedAt || "") + "|" + items.map(function (/** @type {any} */ item) { return item.key + ":" + item.statusText; }).join("~");
    children.push(ui.virtualList({
      key: "team-queue-list", count: items.length, estimatedRowHeight: 84, version: version, scrollY: true, maxH: 320, gap: 4,
      rowKey: function (/** @type {number} */ index) { var item = items[index]; return item && item.key ? item.key : "queue-item-" + index; },
      renderRow: function (/** @type {number} */ index) { return queueRow(host, sessionId, items[index], index); }
    }));
  } else {
    children.push(ui.col({ key: "team-queue-list", gap: 4 }, items.map(function (/** @type {any} */ item, /** @type {number} */ index) {
      return queueRow(host, sessionId, item, index);
    })));
  }
  return teamCards.card("team-queue-col", children);
}

module.exports = { renderQueue: renderQueue, collectQueue: collectQueue };
