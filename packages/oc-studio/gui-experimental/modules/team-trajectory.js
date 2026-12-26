"use strict";

// Production trajectory data + vertical timeline renderer for the Team tab.
// Real spans come from workerDetails/workerHistory; activity rows become
// discrete milestones. Pure CommonJS, Rune contract 1.23.

var ui = require("@opencode/ui");
var teamCards = require("./team-cards.js");
var projectScope = require("../shell/project-scope.js");
var timeline = require("./team-trajectory-gantt.js");
var teamSeat = require("./team-seat.js");

/** @param {any} value @returns {string} */
function normRole(value) { return String(value || "").trim().toLowerCase().replace(/[\s_-]+/g, ""); }

/** @param {any} worker @returns {string} */
function workerLane(worker) {
  var role = normRole(worker.roleId || worker.role);
  if (role === "brandguardian" || role === "brandqa" || role === "qa") return "qa";
  if (role === "creativedirector" || role === "director") return "director";
  return "specialists";
}

/** @param {any} item @returns {string} */
function activityLane(item) {
  var kind = String(item.kind || item.type || "info").toLowerCase();
  var role = normRole(item.roleId || item.role);
  var rawPath = String(item.path || item.assetPath || "");
  if (role === "brandguardian" || role === "brandqa" || role === "qa") return "qa";
  if (kind === "review" || kind === "qa" || kind === "validate" || kind === "validation") return "qa";
  if (kind === "effort" || role === "creativedirector" || role === "director") return "director";
  if (kind === "delegation") return "specialists";
  if (kind === "export" || kind === "deliverable") return "exports";
  if (kind === "preview") return rawPath ? "exports" : "qa";
  if (kind === "tool" || kind === "mcp" || kind === "config" || kind === "doctor" || kind === "system") return "tools";
  return rawPath ? "exports" : "specialists";
}

/** @param {string} raw @param {Record<string, number>} seen @returns {string} */
function uniqueEventId(raw, seen) {
  var id = String(raw || "event");
  if (!seen[id]) { seen[id] = 1; return id; }
  seen[id] += 1;
  return id + "-" + seen[id];
}

/**
 * Build one real span row per merged worker. Untimed fallback workers have
 * unstarted=true and are never given a fabricated bar or duration.
 * @param {any} state
 * @param {any} [host]
 * @param {string} [sessionId]
 * @returns {any[]}
 */
function collectSpans(state, host, sessionId) {
  /** @type {any[]} */
  var spans = [];
  /** @type {Record<string, number>} */
  var seen = {};
  teamCards.mergeWorkers(state, host, sessionId).forEach(function (/** @type {any} */ worker) {
    var id = uniqueEventId("worker-" + (worker.id || worker.label || "worker"), seen);
    var startedTs = teamCards.parseTimestamp(worker.startedAt);
    var endedTs = teamCards.parseTimestamp(worker.endedAt);
    var timed = Number.isFinite(startedTs);
    var durationMs = worker.durationMs > 0
      ? Math.round(worker.durationMs)
      : (timed && Number.isFinite(endedTs) && endedTs > startedTs ? Math.round(endedTs - startedTs) : 0);
    // Live telemetry phases (thinking, tool, …) are not lifecycle states.
    var phase = String(worker.phase || "");
    if (!/^(running|completed|failed|idle)$/.test(phase)) phase = teamCards.workerPhase(worker.status, worker);
    var running = phase === "running";
    var endTs = NaN;
    if (timed) {
      if (Number.isFinite(endedTs) && endedTs >= startedTs) endTs = endedTs;
      else if (!running && durationMs > 0) endTs = startedTs + durationMs;
      else endTs = startedTs;
    }
    spans.push(Object.assign(teamSeat.normalizeSeatFields(worker), {
      id: id, workerId: String(worker.id || ""),
      label: String(worker.label || worker.roleId || worker.id || "Worker"),
      roleId: String(worker.roleId || ""), status: String(worker.status || "active"),
      phase: phase,
      task: String(worker.task || ""), model: String(worker.model || ""),
      variant: String(worker.variant || ""), childSessionId: String(worker.childSessionId || ""),
      effort: String(worker.effort || ""), startedAt: String(worker.startedAt || ""),
      endedAt: String(worker.endedAt || ""), startedTs: startedTs,
      endedTs: Number.isFinite(endedTs) ? endedTs : NaN, durationMs: durationMs,
      endTs: endTs, running: running, timed: timed, unstarted: !timed, lane: workerLane(worker)
    }));
  });
  spans.sort(function (/** @type {any} */ a, /** @type {any} */ b) {
    if (a.timed && b.timed) {
      if (a.startedTs !== b.startedTs) return a.startedTs - b.startedTs;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    }
    if (a.timed) return -1;
    if (b.timed) return 1;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
  return spans;
}

/** @param {any} span @returns {any} */
function spanEvent(span) {
  var endTs = NaN;
  if (span.timed && !span.running) {
    if (Number.isFinite(span.endedTs) && span.endedTs >= span.startedTs) endTs = span.endedTs;
    else if (span.durationMs > 0) endTs = span.startedTs + span.durationMs;
    else endTs = span.startedTs;
  }
  return {
    seatLabel: span.seatLabel, seatRound: span.seatRound, seatLens: span.seatLens,
    id: span.id, source: "worker", lane: span.lane, ts: span.startedTs, endTs: endTs,
    tsText: span.startedAt, kind: "worker", label: span.label, detail: span.task || (teamSeat.isSeat(span) ? "" : span.roleId || ""),
    path: "", workerId: span.workerId, roleId: span.roleId, status: span.status, phase: span.phase,
    model: span.model, variant: span.variant, durationMs: span.durationMs,
    childSessionId: span.childSessionId, effort: span.effort,
    startedAt: span.startedAt, endedAt: span.endedAt,
    running: span.running, unstarted: span.unstarted, timed: span.timed
  };
}

/**
 * Discrete activity rows (effort switches, previews, exports, delegations)
 * never rendered as spans.
 * @param {any} state
 * @param {any[]} [spans]
 * @returns {any[]}
 */
function collectMilestones(state, spans) {
  var workerSpans = Array.isArray(spans) ? spans : collectSpans(state);
  /** @type {Record<string, number>} */
  var workerIds = {};
  /** @type {Record<string, number>} */
  var workerLabels = {};
  workerSpans.forEach(function (/** @type {any} */ span) {
    if (span.workerId) workerIds[String(span.workerId)] = 1;
    var workerLabel = String(span.label || "").trim().toLowerCase();
    if (workerLabel) workerLabels[workerLabel] = 1;
  });
  /** @type {any[]} */
  var events = [];
  /** @type {Record<string, number>} */
  var seen = {};
  (Array.isArray(state && state.activity) ? state.activity : []).forEach(function (/** @type {any} */ entry, /** @type {number} */ index) {
    if (!entry) return;
    var item = typeof entry === "string" ? { text: entry } : (typeof entry === "object" ? entry : null);
    if (!item) return;
    var text = String(item.label || item.text || item.message || item.summary || item.title || "").trim();
    if (!text) return;
    var rawPath = String(item.path || item.assetPath || "");
    var path = rawPath ? projectScope.relativizePath(state || {}, rawPath) : "";
    if (path && state && state.activeProject && String(state.activeProject) !== "all" && !projectScope.pathInScope(state, path)) return;
    var rawTs = item.timestamp || item.time || item.at || item.createdAt || "";
    var ts = teamCards.parseTimestamp(rawTs);
    if (!Number.isFinite(ts)) return;
    var kind = String(item.kind || item.type || "info").toLowerCase();
    var itemWorkerId = String(item.workerId || item.worker || "").trim();
    var workerActivity = kind === "worker" || kind === "delegation";
    if (workerActivity && itemWorkerId && workerIds[itemWorkerId]) return;
    if (workerActivity && (workerIds[String(item.id || "")] || workerLabels[text.toLowerCase()])) return;
    events.push({
      id: uniqueEventId("activity-" + String(item.id || index), seen), source: "activity", lane: activityLane(item), ts: ts,
      endTs: NaN, tsText: String(rawTs), kind: kind, label: text,
      detail: String(item.detail || item.description || ""), path: path,
      workerId: String(item.workerId || item.worker || ""), roleId: String(item.roleId || item.role || ""),
      status: String(item.status || ""),
      phase: kind === "export" || kind === "deliverable" ? "completed" : kind === "error" || kind === "failed" ? "failed" : "running",
      model: "", variant: "", durationMs: 0, childSessionId: "", effort: "",
      startedAt: "", endedAt: "", running: false, unstarted: false, timed: true
    });
  });
  events.sort(function (/** @type {any} */ a, /** @type {any} */ b) { return a.ts - b.ts; });
  return events;
}

/**
 * Collect timed worker events and discrete activity milestones.
 * @param {any} state
 * @param {any} [host]
 * @param {string} [sessionId]
 * @returns {any[]}
 */
function collectEvents(state, host, sessionId) {
  var spans = collectSpans(state, host, sessionId);
  return spans.filter(function (/** @type {any} */ span) { return span.timed; }).map(spanEvent)
    .concat(collectMilestones(state, spans))
    .sort(function (/** @type {any} */ a, /** @type {any} */ b) { return a.ts - b.ts; });
}

/** @param {any[]} events @returns {{ minTs: number, maxTs: number }} */
function timeWindow(events) {
  var min = Infinity, max = -Infinity;
  events.forEach(function (/** @type {any} */ event) {
    if (Number.isFinite(event.ts)) { if (event.ts < min) min = event.ts; if (event.ts > max) max = event.ts; }
    if (Number.isFinite(event.endTs)) { if (event.endTs < min) min = event.endTs; if (event.endTs > max) max = event.endTs; }
  });
  return Number.isFinite(min) && Number.isFinite(max) ? { minTs: min, maxTs: max } : { minTs: 0, maxTs: 0 };
}

/** @param {any} state @returns {"all" | "workers" | "milestones"} */
function filterOf(state) {
  var value = state && state.teamTrajectoryFilter;
  return value === "workers" || value === "milestones" ? value : "all";
}

/**
 * One top-to-bottom stream: timed workers and milestones by timestamp, then
 * workers without a start time.
 * @param {any[]} spans
 * @param {any[]} milestones
 * @returns {any[]}
 */
function chronology(spans, milestones) {
  var workers = spans.map(spanEvent);
  return workers.filter(function (/** @type {any} */ event) { return event.timed; })
    .concat(milestones)
    .sort(function (/** @type {any} */ a, /** @type {any} */ b) { return a.ts - b.ts; })
    .concat(workers.filter(function (/** @type {any} */ event) { return !event.timed; }));
}

/** @param {any} host @param {any} state @param {number} workers @param {number} milestones @returns {any} */
function filterPills(host, state, workers, milestones) {
  return ui.tabs({
    key: "team-trajectory-filter", variant: "pill", size: "small", value: filterOf(state),
    items: [
      { id: "all", label: teamCards.tr(host, "team.trajectory.filterAll", "All"), badge: String(workers + milestones) },
      { id: "workers", label: teamCards.tr(host, "team.trajectory.filterWorkers", "Workers"), badge: String(workers) },
      { id: "milestones", label: teamCards.tr(host, "team.trajectory.milestones", "Milestones"), badge: String(milestones) }
    ],
    onChange: function (/** @type {any} */ event) {
      if (!event || !event.value) return;
      state.teamTrajectoryFilter = String(event.value);
      teamCards.safeFire(host);
    }
  });
}

/** @param {any[]} events @returns {any} local time window badge, or null without timestamps */
function windowBadge(events) {
  var timed = events.filter(function (/** @type {any} */ event) { return Number.isFinite(event.ts); });
  if (!timed.length) return null;
  var range = timeWindow(timed);
  var text = timeline.formatClock(range.minTs);
  if (range.maxTs > range.minTs) text += " → " + timeline.formatClock(range.maxTs) + " · " + teamCards.formatDuration(range.maxTs - range.minTs);
  return ui.badge({ key: "team-trajectory-window", text: text, variant: "subtle", icon: "clock", mono: true });
}

/**
 * Render the vertical Production Trajectory timeline.
 * @param {any} host studio host from studio-host.createHost
 * @param {string} sessionId routed session id
 * @param {any} [layout] unused: the timeline reflows at every panel width
 * @returns {any}
 */
function renderTrajectory(host, sessionId, layout) {
  var state = host && host.state ? host.state : {};
  var spans = collectSpans(state, host, sessionId);
  var milestones = collectMilestones(state, spans);
  var events = chronology(spans, milestones);
  var children = [
    ui.row({ key: "team-trajectory-head", gap: 6, align: "center", wrap: true }, [
      ui.icon("clock", { key: "team-trajectory-icon", size: 14 }),
      ui.text(teamCards.tr(host, "team.trajectory.title", "Production trajectory"), { key: "team-trajectory-title", size: 13, weight: "semibold", color: "text-strong", truncate: true }),
      ui.badge({ key: "team-trajectory-count", text: teamCards.tr(host, "team.trajectory.events", events.length + " events", { count: events.length }), variant: "subtle" }),
      windowBadge(events)
    ]),
    ui.text(teamCards.tr(host, "team.trajectory.subtitle", "Director → Specialists → Tools → Exports → Brand QA"), { key: "team-trajectory-subtitle", size: 11, color: "text-weak", truncate: true })
  ];
  if (!events.length) {
    children.push(ui.col({ key: "team-trajectory-empty", fill: "surface-2", border: "border-weak", radius: 8, pad: 8, gap: 4 }, [
      ui.icon("clock", { key: "team-trajectory-empty-icon", size: 16 }),
      ui.text(teamCards.tr(host, "team.trajectory.empty", "No timestamped production events yet."), { key: "team-trajectory-empty-text", size: 12, weight: "medium", color: "text-strong" }),
      ui.text(teamCards.tr(host, "team.trajectory.emptyHint", "Events appear here once workers or activity report real timestamps."), { key: "team-trajectory-empty-hint", size: 11, color: "text-weak" })
    ]));
    return teamCards.card("team-trajectory-col", children);
  }
  children.push(filterPills(host, state, spans.length, milestones.length));
  var filter = filterOf(state);
  var visible = events.filter(function (/** @type {any} */ event) {
    return filter === "all" || (filter === "workers") === (event.source === "worker");
  });
  if (!visible.length) {
    children.push(ui.text(teamCards.tr(host, "team.trajectory.filterEmpty", "No events in this filter yet."), { key: "team-trajectory-filter-empty", size: 11, color: "text-weak", wrap: true }));
    return teamCards.card("team-trajectory-col", children);
  }
  var longestMs = spans.reduce(function (/** @type {number} */ max, /** @type {any} */ span) { return span.timed ? Math.max(max, span.durationMs) : max; }, 0);
  var selectedId = String(state.teamTrajectorySelected || "");
  var selectedEvent = visible.filter(function (/** @type {any} */ event) { return event.id === selectedId; })[0];
  children.push(ui.col({ key: "team-trajectory-timeline", gap: 0, w: "full", minW: 0 }, visible.map(function (/** @type {any} */ event, /** @type {number} */ index) {
    return timeline.timelineItem(host, state, sessionId, event, {
      first: index === 0, last: index === visible.length - 1, selected: event === selectedEvent, longestMs: longestMs
    });
  })));
  if (selectedEvent) children.push(timeline.detailCard(host, state, sessionId, selectedEvent));
  else children.push(ui.text(teamCards.tr(host, "team.trajectory.hint", "Select an event to inspect details or open deliverables."), { key: "team-trajectory-hint", size: 11, color: "text-weak", wrap: true }));
  return teamCards.card("team-trajectory-col", children);
}

module.exports = {
  renderTrajectory: renderTrajectory,
  collectEvents: collectEvents,
  collectSpans: collectSpans,
  collectMilestones: collectMilestones,
  timeWindow: timeWindow
};
