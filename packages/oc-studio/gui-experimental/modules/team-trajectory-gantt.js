"use strict";

// Vertical rail timeline presentation helpers for team-trajectory.js (Rune 1.23).
// Built for a narrow side panel: cards wrap and nothing scrolls sideways.

var ui = require("@opencode/ui");
var teamCards = require("./team-cards.js");
var teamSeat = require("./team-seat.js");

/** @type {Record<string, import("@opencode/ui").Color>} */
var LANE_COLORS = {
  director: "accent",
  specialists: "status-info",
  tools: "status-warning",
  exports: "status-success",
  qa: "accent"
};

/** @param {any} host @param {string} id @returns {string} */
function laneLabel(host, id) {
  if (id === "director") return teamCards.tr(host, "team.trajectory.lane.director", "Director");
  if (id === "specialists") return teamCards.tr(host, "team.trajectory.lane.specialists", "Specialists");
  if (id === "tools") return teamCards.tr(host, "team.trajectory.lane.tools", "Tools");
  if (id === "exports") return teamCards.tr(host, "team.trajectory.lane.exports", "Exports");
  return teamCards.tr(host, "team.trajectory.lane.qa", "Brand QA");
}

/** @param {string} id @returns {import("@opencode/ui").Color} */
function laneColor(id) { return LANE_COLORS[id] || "accent"; }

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

/** @param {number} ts @returns {string} local HH:mm:ss */
function formatClock(ts) {
  if (!Number.isFinite(ts)) return "";
  var date = new Date(ts);
  if (!Number.isFinite(date.getTime())) return "";
  return [date.getHours(), date.getMinutes(), date.getSeconds()].map(function (/** @type {number} */ part) { return String(part).padStart(2, "0"); }).join(":");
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

/** @param {any} host @param {any} event @returns {string} */
function eventDurationText(host, event) {
  if (event.running) return teamCards.tr(host, "team.trajectory.running", "Running");
  var text = teamCards.formatDuration(event.durationMs);
  if (text) return text;
  if (Number.isFinite(event.ts) && Number.isFinite(event.endTs) && event.endTs > event.ts) {
    return teamCards.formatDuration(event.endTs - event.ts);
  }
  if (event.unstarted) return teamCards.tr(host, "team.trajectory.unstarted", "Unstarted");
  return "";
}

/** @param {any} host @param {any} event @returns {string} badge text built only from reported data */
function workerStateText(host, event) {
  if (event.running) return teamCards.tr(host, "team.trajectory.running", "Running");
  var duration = teamCards.formatDuration(event.durationMs);
  if (duration) return duration;
  if (event.unstarted) return teamCards.tr(host, "team.trajectory.unstarted", "Unstarted") + " · " + (event.status || "active");
  return event.status || "active";
}

/**
 * Preview / Subagent / Inspect buttons that apply to an event.
 * @param {any} host @param {any} state @param {string} sessionId @param {any} event
 * @param {(action: string) => string} keyFor @returns {any[]}
 */
function eventActions(host, state, sessionId, event, keyFor) {
  /** @type {any[]} */
  var actions = [];
  if (event.path) {
    actions.push(ui.button({ key: keyFor("open"), text: teamCards.tr(host, "team.trajectory.openPreview", "Open in Preview"), icon: "eye", size: "small", variant: "ghost", onPress: function () { openEventPath(host, state, sessionId, event); } }));
  }
  if (event.childSessionId) {
    actions.push(ui.button({ key: keyFor("subagent"), text: teamCards.tr(host, "team.trajectory.openSubagent", "Open Subagent"), icon: "branch", size: "small", variant: "ghost", onPress: function () { teamCards.openSubagent(host, event.childSessionId); } }));
  }
  if (event.workerId || event.kind === "delegation") {
    actions.push(ui.button({ key: keyFor("inspect"), text: teamCards.tr(host, "team.trajectory.inspectWorker", "Inspect worker"), icon: "brain", size: "small", variant: "ghost", onPress: function () { inspectEventWorker(host, event); } }));
  }
  return actions;
}

/**
 * Status dot plus the spine segments that join it to its neighbours.
 * @param {any} event @param {boolean} isWorker @param {boolean} first @param {boolean} last @returns {any}
 */
function rail(event, isWorker, first, last) {
  var size = isWorker ? 10 : 8;
  /** @type {any} */
  var lead = { key: "team-trajectory-lead-" + event.id, w: 2, h: isWorker ? 10 : 11, shrink: false };
  if (!first) lead.fill = "border-weak";
  return ui.col({ key: "team-trajectory-rail-" + event.id, w: 18, minW: 18, shrink: false, gap: 0, align: "center" }, [
    ui.box(lead),
    ui.box({
      key: "team-trajectory-dot-" + event.id, w: size, h: size, radius: size / 2, shrink: false,
      fill: isWorker ? teamCards.phaseAppearance(event.phase).dot : laneColor(event.lane)
    }),
    last ? null : ui.box({ key: "team-trajectory-stem-" + event.id, w: 2, grow: 1, fill: "border-weak" })
  ]);
}

/**
 * Duration bar relative to the longest timed worker. Returns null unless the
 * worker has a real start and either a real duration or is running now.
 * @param {any} event @param {number} longestMs @returns {any}
 */
function durationBar(event, longestMs) {
  if (event.source !== "worker" || !event.timed) return null;
  if (!event.running && !(event.durationMs > 0 && longestMs > 0)) return null;
  var percent = event.running ? 100 : Math.max(2, Math.min(100, Math.round((event.durationMs / longestMs) * 100)));
  return ui.row({ key: "team-trajectory-track-" + event.id, w: "full", h: 4, radius: 2, fill: "surface-1", gap: 0, clip: true }, [
    ui.box({
      key: "team-trajectory-bar-" + event.id, w: event.running ? "full" : `${percent}%`, h: 4, radius: 2,
      fill: event.running ? "accent" : teamCards.phaseAppearance(event.phase).dot
    })
  ]);
}

/** @param {any} host @param {any} event @param {boolean} isWorker @returns {any} */
function metaRow(host, event, isWorker) {
  var clock = formatClock(event.ts);
  /** @type {any[]} */
  var meta = [];
  if (clock) meta.push(ui.text(clock, { key: "team-trajectory-time-" + event.id, size: 10, mono: true, color: "text-weak" }));
  meta.push(ui.badge({ key: "team-trajectory-lane-" + event.id, text: (isWorker && teamSeat.roleLabel(host.t, event.roleId)) || laneLabel(host, event.lane), variant: "subtle" }));
  if (isWorker) {
    meta.push(ui.badge({ key: "team-trajectory-duration-" + event.id, text: workerStateText(host, event), variant: teamCards.phaseAppearance(event.phase).badge }));
  } else if (event.phase === "failed") {
    meta.push(ui.badge({ key: "team-trajectory-failed-" + event.id, text: kindLabel(host, event.kind), variant: "danger" }));
  }
  if (event.path) meta.push(ui.icon("eye", { key: "team-trajectory-path-" + event.id, size: 11 }));
  return ui.row({ key: "team-trajectory-meta-" + event.id, gap: 4, align: "center", wrap: true, minW: 0 }, meta);
}

/**
 * One timeline entry: rail on the left, pressable card on the right and, when
 * selected, quick actions as siblings of the card (never nested inside it).
 * @param {any} host @param {any} state @param {string} sessionId @param {any} event
 * @param {{ first: boolean, last: boolean, selected: boolean, longestMs: number }} options @returns {any}
 */
function timelineItem(host, state, sessionId, event, options) {
  var isWorker = event.source === "worker";
  var note = String((isWorker ? event.detail : event.detail || event.path) || "");
  if (isWorker && note === event.roleId) note = "";
  var cardChildren = [
    metaRow(host, event, isWorker),
    ui.text(event.label, { key: "team-trajectory-label-" + event.id, size: 12, weight: event.running ? "semibold" : "medium", color: "text-strong", wrap: true, minW: 0 }),
    note ? ui.text(note, { key: "team-trajectory-note-" + event.id, size: 11, color: "text-weak", truncate: true, minW: 0 }) : null,
    durationBar(event, options.longestMs)
  ].concat(teamSeat.seatNodes(ui, teamCards.clippedText, host.t, event, "team-trajectory-" + event.id, { role: false, model: true }));
  var body = [
    ui.col({
      key: "team-trajectory-event-" + event.id, grow: 1, minW: 0, gap: 4, pad: 8, radius: 8,
      fill: options.selected ? "accent-subtle" : "surface-2", border: options.selected ? "accent" : "border-weak",
      focusable: true, role: "button", cursor: "pointer", hover: "surface-hover",
      label: [formatClock(event.ts), event.label, isWorker ? workerStateText(host, event) : kindLabel(host, event.kind)].filter(Boolean).join(" · "),
      onPress: function () { handleEventPress(host, state, event); }
    }, cardChildren)
  ];
  if (options.selected) {
    var chips = eventActions(host, state, sessionId, event, function (action) { return "team-trajectory-chip-" + action + "-" + event.id; });
    if (chips.length) body.push(ui.row({ key: "team-trajectory-chips-" + event.id, gap: 4, align: "center", wrap: true }, chips));
  }
  return ui.row({ key: "team-trajectory-row-" + event.id, gap: 8, align: "stretch", w: "full", minW: 0 }, [
    rail(event, isWorker, options.first, options.last),
    ui.col({ key: "team-trajectory-body-" + event.id, grow: 1, minW: 0, gap: 4, pt: 2, pb: options.last ? 0 : 6 }, body)
  ]);
}

/** @param {any} host @param {any} state @param {string} sessionId @param {any} event @returns {any} */
function detailCard(host, state, sessionId, event) {
  var look = teamCards.phaseAppearance(event.phase);
  var isWorker = event.source === "worker" || event.kind === "worker";
  /** @type {any[]} */
  var meta = [
    ui.badge({ key: "team-trajectory-detail-lane", text: laneLabel(host, event.lane), variant: "accent" }),
    ui.badge({ key: "team-trajectory-detail-kind", text: kindLabel(host, event.kind), variant: "subtle" })
  ];
  if (event.status) meta.push(ui.badge({ key: "team-trajectory-detail-status", text: event.status, variant: look.badge }));
  var durationText = eventDurationText(host, event);
  if (durationText) meta.push(ui.badge({ key: "team-trajectory-detail-duration", text: durationText, variant: "subtle", icon: "clock", mono: true }));
  if (!isWorker && event.tsText) meta.push(ui.text(formatClock(event.ts) || event.tsText, { key: "team-trajectory-detail-time", size: 11, mono: true, color: "text-weak", truncate: true }));
  /** @type {any[]} */
  var children = [
    ui.row({ key: "team-trajectory-detail-head", gap: 6, align: "center", wrap: true }, [
      ui.icon("info", { key: "team-trajectory-detail-icon", size: 14 }),
      ui.text(teamCards.tr(host, "team.trajectory.detailTitle", "Event details"), { key: "team-trajectory-detail-title", size: 12, weight: "semibold", color: "text-strong" })
    ]),
    ui.text(event.label, { key: "team-trajectory-detail-label", size: 12, weight: "medium", color: "text-strong", wrap: true })
  ];
  if (event.detail) children.push(ui.text(event.detail, { key: "team-trajectory-detail-note", size: 11, color: "text-weak", wrap: true }));
  children.push.apply(children, teamSeat.seatNodes(ui, teamCards.clippedText, host.t, event, "team-trajectory-detail", { role: true, model: false }));
  if (isWorker) {
    var unstartedText = teamCards.tr(host, "team.trajectory.unstarted", "Unstarted");
    var runningText = teamCards.tr(host, "team.trajectory.running", "Running");
    var startText = Number.isFinite(event.ts) ? formatClock(event.ts) : (event.running ? runningText : unstartedText);
    var endText = event.running ? runningText
      : event.unstarted ? unstartedText
        : (Number.isFinite(event.endTs) ? formatClock(event.endTs) : startText);
    children.push(ui.row({ key: "team-trajectory-detail-range-row", gap: 6, align: "center", wrap: true }, [
      ui.text(teamCards.tr(host, "team.trajectory.timeRange", "Start → End"), { key: "team-trajectory-detail-range-label", size: 10, color: "text-weak" }),
      ui.text(startText + " → " + endText, { key: "team-trajectory-detail-range", size: 11, mono: true, color: "text-strong", selectable: true })
    ]));
  }
  if (event.path) children.push(ui.text(event.path, { key: "team-trajectory-detail-path", size: 11, mono: true, color: "text-weak", selectable: true, truncate: true }));
  if (event.model || event.variant) {
    /** @type {any[]} */
    var modelMeta = [
      ui.text(teamCards.tr(host, "team.trajectory.modelVariant", "Model / Variant"), { key: "team-trajectory-detail-model-label", size: 10, color: "text-weak" })
    ];
    var modelText = teamSeat.isSeat(event) ? teamCards.capText(event.model, 28) : event.model;
    if (event.model) modelMeta.push(ui.badge({ key: "team-trajectory-detail-model", text: modelText, label: event.model, variant: "subtle", mono: true }));
    if (event.variant) modelMeta.push(ui.badge({ key: "team-trajectory-detail-variant", text: event.variant, variant: "accent", mono: true }));
    children.push(ui.row({ key: "team-trajectory-detail-model-row", gap: 4, align: "center", wrap: true }, modelMeta));
  }
  children.push(ui.row({ key: "team-trajectory-detail-meta", gap: 4, align: "center", wrap: true }, meta));
  var actions = eventActions(host, state, sessionId, event, function (action) { return "team-trajectory-detail-" + action; });
  actions.push(ui.button({ key: "team-trajectory-detail-clear", text: teamCards.tr(host, "team.trajectory.clear", "Clear"), icon: "close", size: "small", variant: "ghost", onPress: function () { state.teamTrajectorySelected = ""; teamCards.safeFire(host); } }));
  children.push(ui.row({ key: "team-trajectory-detail-actions", gap: 4, align: "center", wrap: true }, actions));
  return teamCards.card("team-trajectory-detail", children, { fill: "surface-2", pad: 8, gap: 5 });
}

module.exports = {
  formatClock: formatClock,
  timelineItem: timelineItem,
  detailCard: detailCard
};
