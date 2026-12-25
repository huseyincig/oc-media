"use strict";

// Gantt timeline presentation helpers for team-trajectory.js (Rune 1.23).

var ui = require("@opencode/ui");
var teamCards = require("./team-cards.js");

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

/** @param {number} ts @returns {string} */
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

/** @param {any} host @param {any} span @returns {string} */
function spanDurationLabel(host, span) {
  if (span.running) return teamCards.tr(host, "team.trajectory.running", "Running");
  if (span.unstarted) return span.durationMs > 0 ? teamCards.formatDuration(span.durationMs) : "";
  return teamCards.formatDuration(span.durationMs);
}

/** @param {any} host @param {any} window @param {number} gridW @param {number} labelW @returns {any} */
function timeRuler(host, window, gridW, labelW) {
  var spanMs = Math.max(0, window.maxTs - window.minTs);
  var ticks = [0, 25, 50, 75, 100].map(function (/** @type {number} */ pct) {
    var ts = window.minTs + (spanMs * pct) / 100;
    return ui.col({ key: "team-trajectory-tick-" + pct, gap: 0, align: "center", grow: 1, minW: 0 }, [
      ui.text(pct + "%", { key: "team-trajectory-tick-pct-" + pct, size: 9, mono: true, color: "text-weak" }),
      ui.text(formatClock(ts), { key: "team-trajectory-tick-clock-" + pct, size: 9, mono: true, color: "text-weak", truncate: true, minW: 0 })
    ]);
  });
  return ui.row({ key: "team-trajectory-ruler-row", gap: 6, align: "center", minW: labelW + 6 + gridW }, [
    ui.text(teamCards.tr(host, "team.trajectory.time", "Time"), {
      key: "team-trajectory-grid-time", w: labelW, minW: labelW, size: 10, mono: true, color: "text-weak"
    }),
    ui.row({ key: "team-trajectory-ruler", w: gridW, minW: gridW, gap: 0, align: "center" }, ticks)
  ]);
}

/**
 * @param {any} host @param {any} state @param {any} span @param {any} event
 * @param {any} window @param {number} gridW @param {number} labelW @param {string} selectedId @returns {any}
 */
function ganttRow(host, state, span, event, window, gridW, labelW, selectedId) {
  var selected = span.id === selectedId;
  var look = teamCards.phaseAppearance(span.phase);
  var rowId = span.id;
  var roleText = span.roleId || laneLabel(host, span.lane);
  var durationText = spanDurationLabel(host, span);
  /** @type {any[]} */
  var trackChildren = [];
  if (span.unstarted && !span.running) {
    trackChildren.push(ui.badge({
      key: "team-trajectory-unstarted-" + rowId,
      text: teamCards.tr(host, "team.trajectory.unstarted", "Unstarted") + " · " + (span.status || "active"),
      variant: look.badge
    }));
    if (durationText) trackChildren.push(ui.text(durationText, { key: "team-trajectory-duration-" + rowId, size: 10, mono: true, color: "text-weak", shrink: true }));
  } else if (!span.timed && span.running) {
    // No start time: a bar would invent a duration, so show a status marker only.
    trackChildren.push(ui.box({
      key: "team-trajectory-untimed-" + rowId, px: 2, radius: 4, border: selected ? "accent" : "border-weak",
      focusable: true, role: "button", cursor: "pointer", hover: "surface-hover",
      label: span.label + " · " + durationText,
      onPress: function () { handleEventPress(host, state, event); }
    }, [ui.badge({ key: "team-trajectory-duration-" + rowId, text: durationText, variant: look.badge })]));
  } else {
    var spanMs = Math.max(0, window.maxTs - window.minTs);
    var startNorm = spanMs > 0 ? (span.startedTs - window.minTs) / spanMs : 0;
    var endTs = span.running ? window.maxTs : (Number.isFinite(span.endTs) ? span.endTs : span.startedTs);
    var endNorm = spanMs > 0 ? (endTs - window.minTs) / spanMs : 1;
    startNorm = Math.max(0, Math.min(1, startNorm));
    endNorm = Math.max(startNorm, Math.min(1, endNorm));
    var offsetPx = Math.min(Math.round(startNorm * gridW), Math.max(0, gridW - 8));
    var rawWidth = spanMs > 0 ? Math.round((endNorm - startNorm) * gridW) : (span.running ? gridW : 0);
    var maxBarW = Math.max(8, gridW - offsetPx);
    var barWidth = Math.max(8, Math.min(rawWidth, maxBarW));
    var wideEnough = barWidth >= 72;
    var innerLabel = span.roleId || span.label;
    if (span.running) innerLabel = teamCards.tr(host, "team.trajectory.running", "Running") + (innerLabel ? " · " + innerLabel : "");
    var spaceAfterBar = Math.max(0, gridW - offsetPx - barWidth);
    var durationBeside = Boolean(durationText) && spaceAfterBar >= 24;
    /** @type {any[]} */
    var barChildren = [];
    if (wideEnough) {
      barChildren.push(ui.text(innerLabel, { key: "team-trajectory-bar-text-" + rowId, size: 10, weight: "semibold", color: "text-strong", truncate: true, minW: 0 }));
    }
    if (durationText && !durationBeside) {
      barChildren.push(ui.text(durationText, {
        key: "team-trajectory-duration-" + rowId, size: 10, mono: true,
        color: span.running ? "accent" : "text-weak", truncate: true, minW: 0, maxW: Math.max(8, barWidth - (wideEnough ? 28 : 8))
      }));
    }
    trackChildren.push(ui.box({ key: "team-trajectory-spacer-" + rowId, w: offsetPx, h: 18, shrink: false }));
    trackChildren.push(ui.box({
      key: "team-trajectory-bar-" + rowId, w: barWidth, h: 18, radius: 4,
      fill: look.fill, border: selected ? "accent" : look.border, px: wideEnough ? 4 : 0,
      align: "center", minW: 0, shrink: false, clip: true, focusable: true, role: "button",
      cursor: "pointer", hover: "surface-hover",
      label: span.label + " · " + (durationText || span.status || ""),
      onPress: function () { handleEventPress(host, state, event); }
    }, barChildren));
    if (durationText && durationBeside) {
      trackChildren.push(ui.text(durationText, {
        key: "team-trajectory-duration-" + rowId, size: 10, mono: true,
        color: span.running ? "accent" : "text-weak", truncate: true, shrink: false,
        w: Math.min(64, spaceAfterBar), minW: 0, maxW: Math.min(64, spaceAfterBar)
      }));
    }
  }
  return ui.row({ key: "team-trajectory-row-" + rowId, gap: 6, align: "center", minW: labelW + 6 + gridW }, [
    ui.col({ key: "team-trajectory-label-col-" + rowId, w: labelW, minW: labelW, gap: 2, shrink: false }, [
      ui.row({ key: "team-trajectory-label-head-" + rowId, gap: 4, align: "center", minW: 0 }, [
        ui.box({ key: "team-trajectory-row-dot-" + rowId, w: 6, h: 6, radius: 3, fill: look.dot }),
        ui.text(roleText, { key: "team-trajectory-role-" + rowId, size: 10, color: "text-weak", truncate: true, minW: 0, grow: 1 })
      ]),
      ui.text(span.label, {
        key: "team-trajectory-label-" + rowId, size: 11,
        weight: span.running ? "semibold" : "medium", color: "text-strong", truncate: true, minW: 0
      })
    ]),
    ui.row({
      key: "team-trajectory-track-" + rowId, w: gridW, minW: gridW, fill: "surface-2",
      border: "border-weak", radius: 6, gap: 0, align: "center", shrink: false
    }, trackChildren)
  ]);
}

/** @param {any} host @param {any} state @param {any} event @param {boolean} selected @returns {any} */
function milestonePill(host, state, event, selected) {
  return ui.box({
    key: "team-trajectory-event-" + event.id, focusable: true, role: "button", cursor: "pointer", hover: "surface-hover",
    fill: selected ? "accent-subtle" : "surface-2", border: selected ? "accent" : "border-weak", radius: 6, px: 6, py: 3, gap: 4,
    align: "center", shrink: true, minW: 0, maxW: 260,
    label: formatClock(event.ts) + " " + kindLabel(host, event.kind) + ": " + event.label,
    onPress: function () { handleEventPress(host, state, event); }
  }, [
    ui.box({ key: "team-trajectory-milestone-dot-" + event.id, w: 6, h: 6, radius: 3, fill: laneColor(event.lane) }),
    ui.text(formatClock(event.ts), { key: "team-trajectory-milestone-time-" + event.id, size: 10, mono: true, color: "text-weak" }),
    ui.badge({ key: "team-trajectory-milestone-kind-" + event.id, text: kindLabel(host, event.kind), variant: "subtle" }),
    ui.text(event.label, { key: "team-trajectory-milestone-label-" + event.id, size: 11, color: "text-strong", truncate: true, maxW: 150, minW: 0 }),
    event.path ? ui.icon("download", { key: "team-trajectory-milestone-path-" + event.id, size: 11 }) : null
  ]);
}

/** @param {any} host @param {any} state @param {any[]} milestones @param {string} selectedId @returns {any} */
function milestonesStrip(host, state, milestones, selectedId) {
  if (!milestones.length) return null;
  return ui.col({ key: "team-trajectory-milestones", gap: 4, w: "full", minW: 0 }, [
    ui.row({ key: "team-trajectory-milestones-head", gap: 6, align: "center", wrap: true }, [
      ui.icon("mcp", { key: "team-trajectory-milestones-icon", size: 13 }),
      ui.text(teamCards.tr(host, "team.trajectory.milestones", "Milestones"), { key: "team-trajectory-milestones-title", size: 11, weight: "semibold", color: "text-strong" }),
      ui.badge({ key: "team-trajectory-milestones-count", text: String(milestones.length), variant: "subtle" })
    ]),
    ui.row({ key: "team-trajectory-milestone-strip", gap: 4, align: "center", wrap: true, minW: 0 }, milestones.map(function (/** @type {any} */ event) {
      return milestonePill(host, state, event, event.id === selectedId);
    }))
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
    if (event.model) modelMeta.push(ui.badge({ key: "team-trajectory-detail-model", text: event.model, variant: "subtle", mono: true }));
    if (event.variant) modelMeta.push(ui.badge({ key: "team-trajectory-detail-variant", text: event.variant, variant: "accent", mono: true }));
    children.push(ui.row({ key: "team-trajectory-detail-model-row", gap: 4, align: "center", wrap: true }, modelMeta));
  }
  children.push(ui.row({ key: "team-trajectory-detail-meta", gap: 4, align: "center", wrap: true }, meta));
  /** @type {any[]} */
  var actions = [];
  if (event.path) {
    actions.push(ui.button({ key: "team-trajectory-detail-open", text: teamCards.tr(host, "team.trajectory.openPreview", "Open in Preview"), icon: "eye", size: "small", variant: "ghost", onPress: function () { openEventPath(host, state, sessionId, event); } }));
  }
  if (event.childSessionId) {
    actions.push(ui.button({ key: "team-trajectory-detail-subagent", text: teamCards.tr(host, "team.trajectory.openSubagent", "Open Subagent"), icon: "branch", size: "small", variant: "ghost", onPress: function () { teamCards.openSubagent(host, event.childSessionId); } }));
  }
  if (event.workerId || event.kind === "delegation") {
    actions.push(ui.button({ key: "team-trajectory-detail-inspect", text: teamCards.tr(host, "team.trajectory.inspectWorker", "Inspect worker"), icon: "brain", size: "small", variant: "ghost", onPress: function () { inspectEventWorker(host, event); } }));
  }
  actions.push(ui.button({ key: "team-trajectory-detail-clear", text: teamCards.tr(host, "team.trajectory.clear", "Clear"), icon: "close", size: "small", variant: "ghost", onPress: function () { state.teamTrajectorySelected = ""; teamCards.safeFire(host); } }));
  children.push(ui.row({ key: "team-trajectory-detail-actions", gap: 4, align: "center", wrap: true }, actions));
  return teamCards.card("team-trajectory-detail", children, { fill: "surface-2", pad: 8, gap: 5 });
}

module.exports = {
  formatClock: formatClock,
  timeRuler: timeRuler,
  ganttRow: ganttRow,
  milestonesStrip: milestonesStrip,
  detailCard: detailCard
};
