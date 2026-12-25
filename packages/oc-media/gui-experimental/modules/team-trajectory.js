"use strict";

// Horizontal production trajectory timeline for the Team tab. Groups real
// worker and activity events with valid timestamps into five agency swimlanes
// (Director, Specialists, Tools, Exports, Brand QA). Pure CommonJS, contract 1.23.

var ui = require("@opencode/ui");
var teamCards = require("./team-cards.js");
var projectScope = require("../shell/project-scope.js");

var LANES = [
  { id: "director", icon: "brain", color: "accent" },
  { id: "specialists", icon: "sparkles", color: "status-info" },
  { id: "tools", icon: "mcp", color: "status-warning" },
  { id: "exports", icon: "download", color: "status-success" },
  { id: "qa", icon: "shield", color: "accent" }
];

/** @param {any} value @returns {string} */
function normRole(value) { return String(value || "").trim().toLowerCase().replace(/[\s_-]+/g, ""); }

/** @param {any} host @param {string} id @returns {string} */
function laneLabel(host, id) {
  if (id === "director") return teamCards.tr(host, "team.trajectory.lane.director", "Director");
  if (id === "specialists") return teamCards.tr(host, "team.trajectory.lane.specialists", "Specialists");
  if (id === "tools") return teamCards.tr(host, "team.trajectory.lane.tools", "Tools");
  if (id === "exports") return teamCards.tr(host, "team.trajectory.lane.exports", "Exports");
  return teamCards.tr(host, "team.trajectory.lane.qa", "Brand QA");
}

/** @param {string} id @returns {any} */
function laneColor(id) {
  for (var i = 0; i < LANES.length; i += 1) if (LANES[i].id === id) return LANES[i].color;
  return "accent";
}

/** @param {any} host @param {string} kind @returns {string} */
function kindLabel(host, kind) {
  var value = String(kind || "").toLowerCase();
  if (value === "worker") return teamCards.tr(host, "team.trajectory.kind.worker", "Worker");
  if (value === "delegation") return teamCards.tr(host, "team.trajectory.kind.delegation", "Delegation");
  if (value === "export") return teamCards.tr(host, "team.trajectory.kind.export", "Export");
  if (value === "effort") return teamCards.tr(host, "team.trajectory.kind.effort", "Effort");
  if (value === "preview") return teamCards.tr(host, "team.trajectory.kind.preview", "Preview");
  if (value === "tool") return teamCards.tr(host, "team.trajectory.kind.tool", "Tool");
  if (value === "review" || value === "qa") return teamCards.tr(host, "team.trajectory.kind.review", "Review");
  if (value === "error" || value === "failed") return teamCards.tr(host, "team.trajectory.kind.error", "Error");
  return teamCards.tr(host, "team.trajectory.kind.info", "Info");
}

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
 * Collect real timestamped events from workers and activity; untimed rows are skipped.
 * @param {any} state
 * @returns {any[]}
 */
function collectEvents(state) {
  /** @type {any[]} */
  var events = [];
  /** @type {Record<string, number>} */
  var seen = {};
  /** @type {Record<string, number>} */
  var workerIds = {};
  /** @type {Record<string, number>} */
  var workerLabels = {};
  teamCards.mergeWorkers(state).forEach(function (/** @type {any} */ worker) {
    workerIds[String(worker.id || "")] = 1;
    var workerLabel = String(worker.label || "").trim().toLowerCase();
    if (workerLabel) workerLabels[workerLabel] = 1;
    var rawTs = worker.startedAt || worker.updatedAt || worker.endedAt;
    var ts = teamCards.parseTimestamp(rawTs);
    if (!Number.isFinite(ts)) return;
    events.push({
      id: uniqueEventId("worker-" + worker.id, seen), source: "worker", lane: workerLane(worker), ts: ts, tsText: String(rawTs),
      kind: "worker", label: worker.label || worker.roleId || worker.id, detail: worker.task || worker.roleId || "",
      path: "", workerId: worker.id, roleId: worker.roleId, status: worker.status, phase: worker.phase,
      model: worker.model, variant: worker.variant, durationMs: teamCards.durationFor(worker), childSessionId: worker.childSessionId
    });
  });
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
      tsText: String(rawTs), kind: kind, label: text, detail: String(item.detail || item.description || ""), path: path,
      workerId: String(item.workerId || item.worker || ""), roleId: String(item.roleId || item.role || ""), status: String(item.status || ""),
      phase: kind === "export" || kind === "deliverable" ? "completed" : kind === "error" || kind === "failed" ? "failed" : "running",
      model: "", variant: "", durationMs: 0, childSessionId: ""
    });
  });
  events.sort(function (/** @type {any} */ a, /** @type {any} */ b) { return a.ts - b.ts; });
  return events;
}

/** @param {any[]} events @returns {{ minTs: number, maxTs: number }} */
function timeWindow(events) {
  var min = Infinity, max = -Infinity;
  events.forEach(function (/** @type {any} */ event) { if (event.ts < min) min = event.ts; if (event.ts > max) max = event.ts; });
  return Number.isFinite(min) && Number.isFinite(max) ? { minTs: min, maxTs: max } : { minTs: 0, maxTs: 0 };
}

/** @param {number} ts @returns {string} */
function formatClock(ts) {
  if (!Number.isFinite(ts)) return "";
  try { return new Date(ts).toISOString().slice(11, 19); } catch (ignored) { return ""; }
}

/** @param {any} state @returns {number} */
function zoomOf(state) {
  var n = Number(state && state.teamTrajectoryZoom);
  return n === 2 || n === 4 ? n : 1;
}

/** @param {any} host @param {any} state @param {string} sessionId @param {any} event @returns {void} */
function openEventPath(host, state, sessionId, event) {
  if (!event || !event.path || !host || typeof host.requestOpen !== "function") return;
  try {
    var result = host.requestOpen({ sessionId: String(sessionId || (state && state.sessionId) || ""), path: event.path, mode: "studio" });
    if (result && typeof result.catch === "function") result.catch(function () { /* open failed */ });
  } catch (ignored) { /* open failed */ }
}

/** @param {any} host @param {any} event @returns {void} */
function inspectEventWorker(host, event) {
  if (!event || !host || typeof host.openInspect !== "function") return;
  var workerId = event.workerId || (event.kind === "delegation" ? event.roleId : "");
  if (!workerId) return;
  try { host.openInspect({ kind: "worker", workerId: String(workerId), label: String(event.label || workerId) }); } catch (ignored) { /* inspect failed */ }
}

/** @param {any} host @param {any} state @param {any} event @returns {void} */
function handleEventPress(host, state, event) {
  state.teamTrajectorySelected = event.id;
  teamCards.safeFire(host);
}

/** @param {any} host @param {any} state @param {string} sessionId @param {any} event @param {string} selectedId @returns {any} */
function eventPill(host, state, sessionId, event, selectedId) {
  var selected = event.id === selectedId;
  /** @type {any} */
  var props = {
    key: "team-trajectory-event-" + event.id, focusable: true, role: "button", cursor: "pointer", hover: "surface-hover",
    fill: selected ? "accent-subtle" : "surface-2", border: selected ? "accent" : "border-weak", radius: 6, px: 6, py: 3, gap: 4,
    align: "center", shrink: true, minW: 0, maxW: 260,
    label: formatClock(event.ts) + " " + kindLabel(host, event.kind) + ": " + event.label,
    onPress: function () { handleEventPress(host, state, event); }
  };
  return ui.box(props, [
    ui.box({ key: "team-trajectory-pill-dot-" + event.id, w: 6, h: 6, radius: 3, fill: laneColor(event.lane) }),
    ui.text(formatClock(event.ts), { key: "team-trajectory-pill-time-" + event.id, size: 10, mono: true, color: "text-weak" }),
    ui.text(event.label, { key: "team-trajectory-pill-label-" + event.id, size: 11, color: "text-strong", truncate: true, maxW: 150, minW: 0 }),
    event.path ? ui.icon("download", { key: "team-trajectory-pill-path-" + event.id, size: 11 }) : null
  ]);
}

/** @param {any} host @param {any} state @param {string} sessionId @param {any} lane @param {any[]} laneEvents @param {string} selectedId @param {number} gridW @param {number} laneLabelW @returns {any} */
function laneRow(host, state, sessionId, lane, laneEvents, selectedId, gridW, laneLabelW) {
  var track = laneEvents.length
    ? ui.row({ key: "team-trajectory-lane-" + lane.id + "-events", gap: 4, wrap: true, align: "center", minW: 0 }, laneEvents.map(function (/** @type {any} */ event) {
      return eventPill(host, state, sessionId, event, selectedId);
    }))
    : ui.text(teamCards.tr(host, "team.trajectory.noLaneEvents", "No events"), { key: "team-trajectory-lane-" + lane.id + "-empty", size: 11, color: "text-weak" });
  return ui.row({ key: "team-trajectory-lane-" + lane.id, gap: 6, align: "start", minW: laneLabelW + 6 + gridW }, [
    ui.col({ key: "team-trajectory-lane-label-" + lane.id, gap: 2, w: laneLabelW, minW: 0 }, [
      ui.row({ key: "team-trajectory-lane-head-" + lane.id, gap: 4, align: "center", minW: 0 }, [
        ui.icon(lane.icon, { key: "team-trajectory-lane-icon-" + lane.id, size: 12 }),
        ui.text(laneLabel(host, lane.id), { key: "team-trajectory-lane-name-" + lane.id, size: 11, weight: "semibold", color: "text-strong", grow: 1, truncate: true, minW: 0 })
      ]),
      ui.badge({ key: "team-trajectory-lane-count-" + lane.id, text: String(laneEvents.length), variant: laneEvents.length ? "subtle" : "neutral" })
    ]),
    ui.col({ key: "team-trajectory-lane-track-" + lane.id, gap: 4, grow: 1, shrink: true, minW: Math.max(120, gridW), fill: "surface-1", border: "border-weak", radius: 8, pad: 5 }, [track])
  ]);
}

/** @param {any} host @param {any} state @param {string} sessionId @param {any} event @returns {any} */
function detailCard(host, state, sessionId, event) {
  var look = teamCards.phaseAppearance(event.phase);
  /** @type {any[]} */
  var meta = [
    ui.badge({ key: "team-trajectory-detail-lane", text: laneLabel(host, event.lane), variant: "accent" }),
    ui.badge({ key: "team-trajectory-detail-kind", text: kindLabel(host, event.kind), variant: "subtle" })
  ];
  if (event.status) meta.push(ui.badge({ key: "team-trajectory-detail-status", text: event.status, variant: look.badge }));
  if (event.model) meta.push(ui.badge({ key: "team-trajectory-detail-model", text: event.model, variant: "subtle", mono: true }));
  if (event.variant) meta.push(ui.badge({ key: "team-trajectory-detail-variant", text: event.variant, variant: "accent", mono: true }));
  var durationText = teamCards.formatDuration(event.durationMs);
  if (durationText) meta.push(ui.badge({ key: "team-trajectory-detail-duration", text: durationText, variant: "subtle", icon: "clock", mono: true }));
  if (event.tsText) meta.push(ui.text(event.tsText, { key: "team-trajectory-detail-time", size: 11, mono: true, color: "text-weak", truncate: true }));
  /** @type {any[]} */
  var actions = [];
  if (event.path) {
    actions.push(ui.button({ key: "team-trajectory-detail-open", text: teamCards.tr(host, "team.trajectory.openPreview", "Open in Preview"), icon: "eye", size: "small", variant: "ghost", onPress: function () { openEventPath(host, state, sessionId, event); } }));
  }
  if (event.workerId || event.kind === "delegation") {
    actions.push(ui.button({ key: "team-trajectory-detail-inspect", text: teamCards.tr(host, "team.trajectory.inspectWorker", "Inspect worker"), icon: "brain", size: "small", variant: "ghost", onPress: function () { inspectEventWorker(host, event); } }));
  }
  actions.push(ui.button({ key: "team-trajectory-detail-clear", text: teamCards.tr(host, "team.trajectory.clear", "Clear"), icon: "close", size: "small", variant: "ghost", onPress: function () { state.teamTrajectorySelected = ""; teamCards.safeFire(host); } }));
  /** @type {any[]} */
  var children = [
    ui.row({ key: "team-trajectory-detail-head", gap: 6, align: "center", wrap: true }, [
      ui.icon("info", { key: "team-trajectory-detail-icon", size: 14 }),
      ui.text(teamCards.tr(host, "team.trajectory.detailTitle", "Event details"), { key: "team-trajectory-detail-title", size: 12, weight: "semibold", color: "text-strong" })
    ]),
    ui.text(event.label, { key: "team-trajectory-detail-label", size: 12, weight: "medium", color: "text-strong", wrap: true })
  ];
  if (event.detail) children.push(ui.text(event.detail, { key: "team-trajectory-detail-note", size: 11, color: "text-weak", wrap: true }));
  if (event.path) children.push(ui.text(event.path, { key: "team-trajectory-detail-path", size: 11, mono: true, color: "text-weak", selectable: true, truncate: true }));
  children.push(ui.row({ key: "team-trajectory-detail-meta", gap: 4, align: "center", wrap: true }, meta));
  children.push(ui.row({ key: "team-trajectory-detail-actions", gap: 4, align: "center", wrap: true }, actions));
  return teamCards.card("team-trajectory-detail", children, { fill: "surface-2", pad: 8, gap: 5 });
}

/**
 * Render the horizontal Production Trajectory timeline view.
 * @param {any} host studio host from studio-host.createHost
 * @param {string} sessionId routed session id
 * @param {any} [layout] responsive layout ({ width, isCompact })
 * @returns {any}
 */
function renderTrajectory(host, sessionId, layout) {
  var state = host && host.state ? host.state : {};
  var compact = Boolean(layout && layout.isCompact);
  var events = collectEvents(state);
  var zoom = zoomOf(state);
  var selectedId = String(state.teamTrajectorySelected || "");
  var head = [
    ui.row({ key: "team-trajectory-head", gap: 6, align: "center", wrap: true }, [
      ui.icon("clock", { key: "team-trajectory-icon", size: 14 }),
      ui.text(teamCards.tr(host, "team.trajectory.title", "Production trajectory"), { key: "team-trajectory-title", size: 13, weight: "semibold", color: "text-strong", truncate: true }),
      ui.badge({ key: "team-trajectory-count", text: teamCards.tr(host, "team.trajectory.events", events.length + " events", { count: events.length }), variant: "subtle" })
    ]),
    ui.text(teamCards.tr(host, "team.trajectory.subtitle", "Director → Specialists → Tools → Exports → Brand QA"), { key: "team-trajectory-subtitle", size: 11, color: "text-weak", truncate: true }),
    ui.row({ key: "team-trajectory-toolbar", gap: 6, align: "center", wrap: true }, [
      ui.segmented({
        key: "team-trajectory-zoom", value: zoom + "x", showLabels: true,
        label: teamCards.tr(host, "team.trajectory.zoomLabel", "Timeline zoom"),
        items: [{ id: "1x", label: "1x" }, { id: "2x", label: "2x" }, { id: "4x", label: "4x" }],
        onChange: function (/** @type {any} */ event) {
          var next = event && event.value ? Number(String(event.value).replace(/x$/i, "")) : 1;
          state.teamTrajectoryZoom = next === 2 || next === 4 ? next : 1;
          teamCards.safeFire(host);
        }
      })
    ])
  ];
  if (!events.length) {
    return teamCards.card("team-trajectory-col", head.concat([
      ui.col({ key: "team-trajectory-empty", fill: "surface-2", border: "border-weak", radius: 8, pad: 8, gap: 4 }, [
        ui.icon("clock", { key: "team-trajectory-empty-icon", size: 16 }),
        ui.text(teamCards.tr(host, "team.trajectory.empty", "No timestamped production events yet."), { key: "team-trajectory-empty-text", size: 12, weight: "medium", color: "text-strong" }),
        ui.text(teamCards.tr(host, "team.trajectory.emptyHint", "Events appear here once workers or activity report real timestamps."), { key: "team-trajectory-empty-hint", size: 11, color: "text-weak" })
      ])
    ]));
  }
  var window = timeWindow(events);
  var span = Math.max(0, window.maxTs - window.minTs);
  var spanText = span > 0 ? teamCards.formatDuration(span) : "0ms";
  var spanLabel = teamCards.tr(host, "team.trajectory.span", "Span: ", { duration: spanText }).replace(/\{\{duration\}\}/g, spanText).trim();
  if (spanLabel.indexOf(spanText) < 0) spanLabel = spanLabel ? spanLabel + " " + spanText : spanText;
  var windowRow = ui.row({ key: "team-trajectory-window", gap: 4, align: "center", wrap: true }, [
    ui.badge({ key: "team-trajectory-window-start", text: formatClock(window.minTs), variant: "subtle", icon: "clock", mono: true }),
    ui.icon("arrow-right", { key: "team-trajectory-window-arrow", size: 12 }),
    ui.badge({ key: "team-trajectory-window-end", text: formatClock(window.maxTs), variant: "subtle", icon: "clock", mono: true }),
    ui.badge({ key: "team-trajectory-window-span", text: spanLabel, variant: "subtle" })
  ]);
  var laneMap = /** @type {Record<string, any[]>} */ ({});
  LANES.forEach(function (/** @type {any} */ lane) { laneMap[lane.id] = []; });
  events.forEach(function (/** @type {any} */ event) {
    if (laneMap[event.lane]) laneMap[event.lane].push(event);
    else laneMap.specialists.push(event);
  });
  var laneLabelW = compact ? 74 : 88;
  var gridW = Math.round((compact ? 208 : 256) * zoom);
  var gridH = 66;
  /** @type {any[]} */
  var timelineChildren = [];
  if (typeof ui.canvas === "function") {
    /** @type {any[]} */
    var gridShapes = [];
    for (var tick = 0; tick <= 4; tick += 1) {
      var gx = Math.round(8 + ((gridW - 16) * tick) / 4);
      gridShapes.push({ kind: "line", from: [gx, 4], to: [gx, gridH - 4], color: tick === 2 ? "border-base" : "border-weak", width: 1 });
    }
    for (var line = 1; line < LANES.length; line += 1) {
      var ly = Math.round(8 + line * 10);
      gridShapes.push({ kind: "line", from: [4, ly], to: [gridW - 4, ly], color: "border-weak", width: 1 });
    }
    var laneIndex = /** @type {Record<string, number>} */ ({});
    LANES.forEach(function (/** @type {any} */ lane, /** @type {number} */ index) { laneIndex[lane.id] = index; });
    events.forEach(function (/** @type {any} */ event) {
      var norm = span > 0 ? (event.ts - window.minTs) / span : 0.5;
      var ex = Math.round(8 + norm * (gridW - 16));
      var ey = Math.round(8 + (laneIndex[event.lane] || 0) * 10 + 5);
      /** @type {any} */
      var mark = { kind: "circle", center: [ex, ey], radius: event.id === selectedId ? 4.2 : 3, fill: laneColor(event.lane) };
      if (event.id === selectedId) { mark.stroke = "accent"; mark.strokeWidth = 1.5; }
      gridShapes.push(mark);
    });
    timelineChildren.push(ui.col({ key: "team-trajectory-grid-col", w: "full", gap: 4, minW: 0 }, [
      ui.text(teamCards.tr(host, "team.trajectory.time", "Time"), { key: "team-trajectory-grid-time", size: 10, mono: true, color: "text-weak" }),
      ui.canvas({ key: "team-trajectory-grid", w: gridW, h: gridH, viewBox: [gridW, gridH], shapes: gridShapes, fill: "surface-2", border: "border-weak", radius: 8, label: teamCards.tr(host, "team.trajectory.gridLabel", "Production time grid") })
    ]));
  }
  /** @type {any[]} */
  var laneRows = [];
  LANES.forEach(function (/** @type {any} */ lane) {
    laneRows.push(laneRow(host, state, sessionId, lane, laneMap[lane.id], selectedId, gridW, laneLabelW));
  });
  timelineChildren.push(ui.col({ key: "team-trajectory-lanes", w: "full", gap: 6, minW: 0 }, laneRows));
  var selectedEvent = null;
  for (var index = 0; index < events.length; index += 1) {
    if (events[index].id === selectedId) { selectedEvent = events[index]; break; }
  }
  /** @type {any[]} */
  var children = head.concat([windowRow, ui.col({ key: "team-trajectory-timeline", gap: 6, scrollX: true, minW: 0 }, timelineChildren)]);
  if (selectedEvent) children.push(detailCard(host, state, sessionId, selectedEvent));
  else children.push(ui.text(teamCards.tr(host, "team.trajectory.hint", "Select an event to inspect details or open deliverables."), { key: "team-trajectory-hint", size: 11, color: "text-weak" }));
  return teamCards.card("team-trajectory-col", children);
}

module.exports = { renderTrajectory: renderTrajectory, collectEvents: collectEvents, timeWindow: timeWindow };
