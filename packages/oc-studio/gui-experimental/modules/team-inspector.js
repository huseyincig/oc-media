"use strict";

// Shared Inspector panel for one worker, used by the Team views.

var ui = require("@opencode/ui");
var teamData = require("./team-data.js");
var teamCards = require("./team-cards.js");
var teamSeat = require("./team-seat.js");

var SIDE_WIDTH = 300;
var SIDE_BREAKPOINT = 900;

/**
 * The merged worker behind state.teamSelection, or null.
 * @param {any} host @param {string} [sessionId]
 * @returns {any}
 */
function selectedWorker(host, sessionId) {
  var state = host && host.state ? host.state : {};
  var selected = state.teamSelection;
  if (!selected || !selected.id) return null;
  var id = String(selected.id);
  if (selected.kind === "event") id = id.indexOf("worker-") === 0 ? id.slice(7) : "";
  return teamData.mergeWorkers(state, host, sessionId).filter(function (/** @type {any} */ worker) {
    return worker.id === id;
  })[0] || null;
}

/** @param {string} key @param {string} label @param {string} value @param {boolean} [long] @returns {any} */
function field(key, label, value, long) {
  return ui.col({ key: key, gap: 1, w: "full", minW: 0, clip: true }, [
    ui.text(label, { key: key + "-label", size: 10, color: "text-weak" }),
    long
      ? ui.text(value, { key: key + "-value", size: 12, color: "text-strong", selectable: true, w: "full", minW: 0 })
      : teamCards.clippedText(key + "-value", value, { size: 12, color: "text-strong", selectable: true, help: value }, { w: "full", grow: 0 })
  ]);
}

/**
 * @param {any} host
 * @param {any} worker merged row
 * @param {{ sessionId?: string, attempts?: number, onClose?: () => void }} [options]
 * @returns {any} null without a worker
 */
function renderInspector(host, worker, options) {
  if (!worker) return null;
  var opts = options || {};
  /** @param {string} name @param {string} fallback @returns {string} */
  function say(name, fallback) { return teamCards.tr(host, "team.inspector." + name, fallback); }
  var missing = say("notReported", "Not reported");
  /** @param {any} value @returns {string} */
  function shown(value) { return value ? String(value) : missing; }
  /** @param {string} name @param {string} fallback @param {any} value @param {boolean} [long] @returns {any} */
  function row(name, fallback, value, long) {
    return field("team-inspector-" + name, say(name, fallback), shown(value), long);
  }

  var telemetry = teamData.telemetryOf(worker);
  var bucket = teamData.bucketOf(worker);
  var look = teamData.phaseAppearance(typeof worker.telemetryPhase === "string" ? worker.phase : teamData.workerPhase(worker.status, worker));
  if (bucket === "attention" && telemetry.signal && telemetry.signal !== "interrupted") {
    look = { icon: "warning", dot: "status-warning" };
  }
  var status = telemetry.signal === "loop" ? teamCards.tr(host, "team.worker.loopDetected", "Loop detected")
    : telemetry.signal === "stalled" ? teamCards.tr(host, "team.worker.stalled", "Stalled")
      : shown(worker.status);
  var running = bucket === "running" && !worker.endedAt;
  var end = running ? teamCards.tr(host, "team.trajectory.running", "Running") : shown(worker.endedAt);
  var start = teamData.parseTimestamp(worker.startedAt);
  var stop = teamData.parseTimestamp(worker.endedAt);
  var duration = worker.durationMs > 0 ? worker.durationMs : (Number.isFinite(start) && Number.isFinite(stop) ? stop - start : 0);
  var title = teamSeat.isSeat(worker) ? teamSeat.seatMeta(host.t, worker).label : String(worker.label || worker.id);

  /** @type {any[]} */
  var children = [
    ui.row({ key: "team-inspector-head", gap: 6, align: "center", w: "full", minW: 0 }, [
      ui.icon(look.icon, { key: "team-inspector-status-icon", size: 16, color: look.dot }),
      teamCards.clippedText("team-inspector-title", title, { size: 13, weight: "semibold", color: "text-strong", help: title }),
      ui.button({
        key: "team-inspector-close", text: say("close", "Close"), icon: "close", size: "small", variant: "ghost",
        onPress: function () {
          if (opts.onClose) opts.onClose();
          else if (host.state) host.state.teamSelection = null;
          teamCards.safeFire(host);
        }
      })
    ]),
    ui.text(status, { key: "team-inspector-status", size: 12, color: look.dot, w: "full", minW: 0 }),
    row("task", "Task", worker.task, true),
    row("model", "Model", worker.model),
    row("variant", "Variant", worker.variant),
    row("effort", "Effort", worker.effort),
    field("team-inspector-range", say("range", "Start → End"), shown(worker.startedAt) + " → " + end),
    row("duration", "Duration", teamData.formatDuration(duration)),
    row("phase", "Phase", telemetry.phase ? teamCards.tr(host, "team.worker.phase." + telemetry.phase, telemetry.phase) : ""),
    row("tools", "Tool calls", telemetry.toolCount),
    row("lastTool", "Last tool", telemetry.lastTool),
    field("team-inspector-failure", say("failureClass", "Failure class"), shown(worker.failureClass)),
    row("result", "Result", worker.resultExcerpt, true)
  ];
  if (teamSeat.isSeat(worker)) {
    var seat = teamSeat.seatMeta(host.t, worker);
    children.push(row("seat", "Seat", seat.label), row("round", "Round", seat.round), row("lens", "Lens", seat.lens, true));
  } else if (opts.attempts && opts.attempts > 1) {
    children.push(row("attempts", "Attempts", opts.attempts));
  }

  /** @type {any[]} */
  var actions = [];
  if (worker.childSessionId) {
    actions.push(ui.button({
      key: "team-inspector-open-session", text: say("openSession", "Open Session"), icon: "branch", size: "small", variant: "ghost",
      onPress: function () { teamCards.openSubagent(host, worker.childSessionId); }
    }));
  }
  if (typeof host.openInspect === "function") {
    actions.push(ui.button({
      key: "team-inspector-inspect", text: say("inspect", "Inspect"), icon: "eye", size: "small", variant: "ghost",
      onPress: function () { teamCards.openInspect(host, worker.id, title); }
    }));
  }
  if (actions.length) children.push(ui.row({ key: "team-inspector-actions", gap: 4, wrap: true, w: "full", minW: 0 }, actions));
  return teamCards.card("team-inspector", children);
}

/**
 * Put the Inspector beside `main` on wide panes and below it otherwise.
 * @param {any} layout @param {any} main @param {any} inspector
 * @returns {any}
 */
function withInspector(layout, main, inspector) {
  if (!inspector) return main;
  if (!layout || !(layout.contentWidth >= SIDE_BREAKPOINT)) {
    return ui.col({ key: "team-inspector-layout", w: "full", minW: 0, gap: 8 }, [main, inspector]);
  }
  return ui.row({ key: "team-inspector-layout", w: "full", minW: 0, gap: 8, align: "start" }, [
    ui.col({ key: "team-inspector-main", grow: 1, shrink: true, minW: 0, clip: true }, [main]),
    ui.col({ key: "team-inspector-side", w: SIDE_WIDTH, minW: SIDE_WIDTH, shrink: false, clip: true }, [inspector])
  ]);
}

module.exports = { selectedWorker: selectedWorker, renderInspector: renderInspector, withInspector: withInspector };
