"use strict";

// Framed card primitives and shared Team command-center helpers. Keeps
// section styling, worker normalization and translation fallbacks consistent
// across the Team views while staying pure CommonJS (contract 1.23).

var ui = require("@opencode/ui");
var teamSessions = require("./team-sessions.js");

/**
 * @param {string} key
 * @param {any[]} children
 * @param {any} [extra]
 * @returns {any}
 */
function card(key, children, extra) {
  /** @type {any} */
  var props = {
    key: key,
    fill: "surface-1",
    border: "border-weak",
    radius: 10,
    pad: 10,
    gap: 8
  };
  if (extra && typeof extra === "object") {
    Object.keys(extra).forEach(function (/** @type {string} */ name) { props[name] = extra[name]; });
  }
  return ui.col(props, children);
}

/**
 * @param {string} key
 * @param {any[]} children
 * @param {any} [extra]
 * @returns {any}
 */
function miniCard(key, children, extra) {
  /** @type {any} */
  var props = {
    key: key,
    fill: "surface-2",
    border: "border-weak",
    radius: 8,
    pad: 8
  };
  if (extra && typeof extra === "object") {
    Object.keys(extra).forEach(function (/** @type {string} */ name) { props[name] = extra[name]; });
  }
  return ui.col(props, children);
}

/**
 * @param {string} key
 * @param {number} cols
 * @param {any[]} children
 * @returns {any}
 */
function grid(key, cols, children) {
  return ui.box({ key: key, cols: cols, gap: 6 }, children);
}

/**
 * @param {any} host
 * @param {string} key
 * @param {string} fallback
 * @param {any} [args]
 * @returns {string}
 */
function tr(host, key, fallback, args) {
  try {
    var raw = host && typeof host.t === "function"
      ? String(args === undefined ? host.t(key) : host.t(key, args))
      : "";
    if (raw && raw !== key) return raw;
  } catch (ignored) { /* fall back to English */ }
  return fallback !== undefined ? String(fallback) : String(key || "");
}

/** @param {any} host @returns {void} */
function safeFire(host) {
  try { if (host && typeof host.fire === "function") host.fire(); } catch (ignored) { /* disposed host */ }
}

/**
 * @param {any} value
 * @param {number} min
 * @param {number} max
 * @param {number} fallback
 * @returns {number}
 */
function clampNumber(value, min, max, fallback) {
  var n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) n = fallback;
  return Math.max(min, Math.min(max, n));
}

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
  if (/error|fail|block|cancel|attention|stalled|denied|timeout/.test(lower)) return "failed";
  if (/done|complete|pass|success|finish|closed|resolved|\bok\b/.test(lower)) return "completed";
  if (/active|running|working|progress|busy|start|queued|delegat|pending|waiting|review|qa|validat/.test(lower)) return "running";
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
    var roleId = String(item.roleId || item.role || item.agent || "").trim();
    var status = String(item.status || item.state || "active");
    var startedAt = String(item.startedAt || item.updatedAt || item.lastActivityAt || "");
    var endedAt = String(item.endedAt || item.finishedAt || "");
    var updatedAt = String(item.updatedAt || item.lastActivityAt || item.startedAt || "");
    var durationMs = typeof item.durationMs === "number" && Number.isFinite(item.durationMs) && item.durationMs >= 0
      ? Math.round(item.durationMs) : 0;
    out.push({
      id: id || label,
      label: label || id,
      roleId: roleId,
      role: roleId,
      status: status,
      phase: workerPhase(status, item),
      model: String(item.model || ""),
      variant: String(item.variant || item.modelVariant || ""),
      effort: String(item.effort || item.effortMode || ""),
      task: String(item.taskSummary || item.task || item.description || item.detail || ""),
      childSessionId: String(item.childSessionId || item.childSessionID || item.sessionId || ""),
      startedAt: startedAt,
      endedAt: endedAt,
      updatedAt: updatedAt,
      durationMs: durationMs,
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

/** @param {any} host @param {string} childId @returns {any} */
function openSubagent(host, childId) {
  if (!childId) return null;
  if (host && typeof host.openSubagentSession === "function") {
    try { return host.openSubagentSession(childId); } catch (ignored) { /* fall through */ }
  }
  try {
    var tabs = host && typeof host.svc === "function" ? host.svc("Tabs") : null;
    if (tabs && typeof tabs.Open === "function") return tabs.Open({ sessionId: childId, focus: true });
  } catch (ignored) { /* Tabs unavailable */ }
  return null;
}

/** @param {any} host @param {string} workerId @param {string} label @returns {any} */
function openInspect(host, workerId, label) {
  if (!host || typeof host.openInspect !== "function") return null;
  try {
    return host.openInspect({ kind: "worker", workerId: String(workerId || ""), label: String(label || workerId || "") });
  } catch (ignored) { return null; }
}

/** @param {any} state @returns {"overview" | "graph" | "timeline" | "queue"} */
function teamViewOf(state) {
  var value = String(state && state.teamView ? state.teamView : "overview").toLowerCase();
  if (value === "graph" || value === "timeline" || value === "queue") return value;
  return "overview";
}

/**
 * Segmented Overview | Graph | Timeline | Queue switcher stored on state.teamView.
 * @param {any} host
 * @param {any} state
 * @returns {any}
 */
function viewSwitcher(host, state) {
  /** @type {any} */
  var props = {
    key: "team-view-switcher",
    value: teamViewOf(state),
    label: tr(host, "team.view.label", "Team view"),
    showLabels: true,
    items: [
      { id: "overview", label: tr(host, "team.view.overview", "Overview"), icon: "brain" },
      { id: "graph", label: tr(host, "team.view.graph", "Graph"), icon: "branch" },
      { id: "timeline", label: tr(host, "team.view.timeline", "Timeline"), icon: "clock" },
      { id: "queue", label: tr(host, "team.view.queue", "Queue"), icon: "task" }
    ],
    onChange: function (/** @type {any} */ event) {
      var next = event && event.value ? String(event.value).toLowerCase() : "overview";
      state.teamView = next === "graph" || next === "timeline" || next === "queue" ? next : "overview";
      safeFire(host);
    }
  };
  return ui.segmented(props);
}

module.exports = {
  card: card,
  miniCard: miniCard,
  grid: grid,
  tr: tr,
  safeFire: safeFire,
  clampNumber: clampNumber,
  parseTimestamp: parseTimestamp,
  formatDuration: formatDuration,
  workerPhase: workerPhase,
  phaseAppearance: phaseAppearance,
  mergeWorkers: mergeWorkers,
  sessionContext: teamSessions.sessionContext,
  durationFor: durationFor,
  openSubagent: openSubagent,
  openInspect: openInspect,
  teamViewOf: teamViewOf,
  viewSwitcher: viewSwitcher
};
