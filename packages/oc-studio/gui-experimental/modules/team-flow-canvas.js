"use strict";

// LAZERS-inspired live agency production flow map using Rune native ui.canvas
// cubic Bézier connectors (contract 1.22+). Pure CommonJS, zero dependencies.

var ui = require("@opencode/ui");
var teamCards = require("./team-cards.js");
var teamSeat = require("./team-seat.js");

var SPECIALISTS = [
  { id: "brand-strategist", key: "team.graph.strategy", short: "Strategy", icon: "magnifying-glass" },
  { id: "copywriter", key: "team.graph.copy", short: "Copy", icon: "speech-bubble" },
  { id: "art-director", key: "team.graph.art", short: "Art", icon: "photo" },
  { id: "motion-designer", key: "team.graph.motion", short: "Motion", icon: "outline-video" }
];

/** @param {any} host @param {string} key @param {string} fallback @returns {string} */
function tr(host, key, fallback) {
  try {
    var raw = host && typeof host.t === "function" ? String(host.t(key)) : "";
    if (raw && raw !== key) return raw;
  } catch (ignored) { /* fallback */ }
  return fallback;
}

/** @param {string} status @returns {number} */
function statusRank(status) {
  if (status === "active") return 3;
  if (status === "error") return 2;
  if (status === "done") return 1;
  return 0;
}

/** @param {any} item @returns {string} */
function workerFlowStatus(item) {
  var phase = String(item.phase || "").toLowerCase();
  var status = String(item.status || item.state || "active").toLowerCase();
  if (/error|failed|blocked|interrupted/.test(phase) || /error|failed|blocked|interrupted/.test(status)) return "error";
  if (phase === "completed" || /done|complete|passed|ok/.test(status)) return "done";
  if (/^(running|active|tool|reasoning|thinking|streaming|shell|compacting|starting)$/.test(phase) || /running|active|busy|working|stalled/.test(status)) return "active";
  if (phase === "idle") return "idle";
  return status ? "active" : "idle";
}

/** @param {any} state @param {any[]} [workers] @returns {Record<string, { status: string, worker: any }>} */
function roleStatusMap(state, workers) {
  /** @type {Record<string, { status: string, worker: any }>} */
  var map = {};
  var details = state && Array.isArray(state.workerDetails) ? state.workerDetails : [];
  var active = state && Array.isArray(state.activeWorkers) ? state.activeWorkers : [];
  var list = Array.isArray(workers) ? workers : (details.length ? details : active);
  list.forEach(function (/** @type {any} */ entry) {
    var item = entry && typeof entry === "object" ? entry : { id: String(entry || ""), roleId: String(entry || "") };
    var role = String(item.roleId || item.role || item.id || "").toLowerCase();
    if (!role) return;
    var status = workerFlowStatus(item);
    var previous = map[role];
    if (!previous || statusRank(status) > statusRank(previous.status)) map[role] = { status: status, worker: item };
  });
  return map;
}

/** @param {string} status @returns {"accent" | "status-success" | "status-danger" | "border-base"} */
function edgeColor(status) {
  if (status === "active") return "accent";
  if (status === "done") return "status-success";
  if (status === "error") return "status-danger";
  return "border-base";
}

/** @param {string} status @returns {"accent-subtle" | "status-success-bg" | "status-danger-bg" | "surface-2"} */
function nodeFill(status) {
  if (status === "active") return "accent-subtle";
  if (status === "done") return "status-success-bg";
  if (status === "error") return "status-danger-bg";
  return "surface-2";
}

/** @param {string} status @returns {"accent" | "status-success" | "status-danger" | "border-weak"} */
function nodeBorder(status) {
  if (status === "active") return "accent";
  if (status === "done") return "status-success";
  if (status === "error") return "status-danger";
  return "border-weak";
}

/** @param {number} x0 @param {number} y0 @param {number} x1 @param {number} y1 @returns {string} */
function cubicPath(x0, y0, x1, y1) {
  var mx = Math.round((x0 + x1) / 2);
  return "M " + x0 + " " + y0 + " C " + mx + " " + y0 + " " + mx + " " + y1 + " " + x1 + " " + y1;
}

/** @param {any} host @param {string} key @param {string} label @param {string} icon @param {string} status @param {any} worker @returns {any} */
function flowNode(host, key, label, icon, status, worker) {
  var active = status === "active";
  /** @type {import("@opencode/ui").Color} */
  var dotFill = status === "active" ? "accent" : status === "done" ? "status-success" : status === "error" ? "status-danger" : "icon-weaker";
  /** @type {any} */
  var props = {
    key: key,
    gap: 5,
    px: 7,
    py: 5,
    align: "center",
    fill: nodeFill(status),
    border: nodeBorder(status),
    radius: 7,
    w: "full",
    minW: 0,
    clip: true
  };
  if (worker && host && typeof host.openInspect === "function") {
    props.focusable = true;
    props.cursor = "pointer";
    props.hover = "surface-hover";
    props.role = "button";
    props.label = label;
    props.onPress = function () {
      var id = String(worker.id || worker.workerId || worker.roleId || label);
      host.openInspect({ kind: "worker", workerId: id, label: String(worker.label || label) });
    };
  }
  return ui.row(props, [
    ui.box({ key: key + "-dot", w: 6, h: 6, radius: 3, fill: dotFill }),
    ui.icon(icon, { key: key + "-icon", size: 12 }),
    teamCards.clippedText(key + "-text", label, { size: 11, weight: active ? "semibold" : "medium", color: "text-strong", help: label })
  ]);
}

/**
 * Render the native ui.canvas agency flow diagram (Director -> Specialists -> QA).
 * @param {any} host
 * @param {any} state
 * @param {boolean} compact
 * @returns {any}
 */
function renderAgencyFlow(host, state, compact) {
  var stateObj = state || {};
  var sessionId = stateObj.sessionId ? String(stateObj.sessionId) : "";
  var mergedWorkers = teamCards.mergeWorkers(stateObj, host, sessionId);
  var live = teamCards.sessionContext(host, sessionId, stateObj);
  var statuses = roleStatusMap(stateObj, mergedWorkers);
  var statusKeys = Object.keys(statuses);
  var anyRunningWorker = mergedWorkers.some(function (/** @type {any} */ worker) {
    return String(worker.phase || "").toLowerCase() === "running";
  });
  var hasActive = anyRunningWorker || statusKeys.some(function (/** @type {string} */ key) { return statuses[key].status === "active"; });
  var hasError = statusKeys.some(function (/** @type {string} */ key) { return statuses[key].status === "error"; });
  var hasDone = statusKeys.some(function (/** @type {string} */ key) { return statuses[key].status === "done"; });
  var rootBusy = live.rootSessionFound && live.rootBusy === true;
  var directorStatus = rootBusy || hasActive ? "active" : hasError ? "error" : hasDone ? "done" : "idle";
  var qaInfo = statuses["brand-guardian"] || { status: "idle", worker: null };

  /** @type {any[]} */
  var wireShapesLeft = [];
  /** @type {any[]} */
  var wireShapesRight = [];
  var wireH = 128;
  var wireW = 16;
  var midY = Math.round(wireH / 2);
  SPECIALISTS.forEach(function (/** @type {any} */ spec, /** @type {number} */ idx) {
    var info = statuses[spec.id] || { status: "idle", worker: null };
    var y = Math.round(16 + idx * 32);
    var color = edgeColor(info.status);
    var width = info.status === "active" ? 2.2 : info.status === "done" ? 1.8 : 1.2;
    wireShapesLeft.push({ kind: "path", d: cubicPath(1, midY, wireW - 1, y), stroke: color, strokeWidth: width, cap: "round", join: "round" });
    wireShapesLeft.push({ kind: "circle", center: [wireW - 2, y], radius: info.status === "active" ? 2.5 : 1.8, fill: color });
    var qaColor = qaInfo.status !== "idle" ? edgeColor(qaInfo.status) : color;
    var qaWidth = qaInfo.status === "active" ? 2.2 : width;
    wireShapesRight.push({ kind: "path", d: cubicPath(1, y, wireW - 1, midY), stroke: qaColor, strokeWidth: qaWidth, cap: "round", join: "round" });
    wireShapesRight.push({ kind: "circle", center: [wireW - 2, midY], radius: qaInfo.status === "active" ? 2.5 : 1.8, fill: qaColor });
  });

  var hasCanvas = typeof ui.canvas === "function";
  var directorLabel = tr(host, "team.graph.director", "Director");
  var qaLabel = tr(host, "team.graph.qa", "Brand QA");

  var specialistCol = ui.col({ key: "team-flow-specialists", gap: 6, grow: 1, shrink: true, minW: compact ? 0 : 190, w: compact ? "full" : undefined, clip: true }, SPECIALISTS.map(function (/** @type {any} */ spec) {
    var info = statuses[spec.id] || { status: "idle", worker: null };
    return flowNode(host, "team-flow-" + spec.id, tr(host, spec.key, spec.short), spec.icon, info.status, info.worker);
  }));

  /** @type {any[]} */
  var diagramChildren = [];
  if (compact) {
    /** @param {string} key @param {string} status @returns {any} */
    function compactConnector(key, status) {
      var color = edgeColor(status);
      var arrow = hasCanvas ? ui.canvas({
        key: key + "-canvas", w: 16, h: 16, viewBox: [16, 16],
        shapes: [
          { kind: "line", from: [8, 0], to: [8, 11], color: color, width: 1.8 },
          { kind: "path", d: "M 4 8 L 8 14 L 12 8", stroke: color, strokeWidth: 1.8, cap: "round", join: "round" }
        ],
        label: tr(host, "team.graph.flowConnector", "Stage flow connector")
      }) : ui.text("↓", { key: key + "-arrow", size: 12, color: "text-weak" });
      return ui.col({ key: key, w: "full", align: "center", gap: 0 }, [arrow]);
    }
    diagramChildren = [
      ui.col({ key: "team-flow-director-col", gap: 4, w: "full", minW: 0, clip: true }, [
        flowNode(host, "team-flow-director", directorLabel, "brain", directorStatus, null)
      ]),
      compactConnector("team-flow-connector-1", hasActive ? "active" : hasError ? "error" : hasDone ? "done" : "idle"),
      specialistCol,
      compactConnector("team-flow-connector-2", qaInfo.status),
      ui.col({ key: "team-flow-qa-col", gap: 4, w: "full", minW: 0, clip: true }, [
        flowNode(host, "team-flow-qa", qaLabel, "check", qaInfo.status, qaInfo.worker)
      ])
    ];
  } else {
    var leftCanvas = hasCanvas ? ui.canvas({
      key: "team-flow-wires-left", w: wireW, h: wireH, viewBox: [wireW, wireH],
      shapes: wireShapesLeft, label: tr(host, "team.graph.wiresIn", "Director to specialists connections")
    }) : null;
    var rightCanvas = hasCanvas ? ui.canvas({
      key: "team-flow-wires-right", w: wireW, h: wireH, viewBox: [wireW, wireH],
      shapes: wireShapesRight, label: tr(host, "team.graph.wiresOut", "Specialists to Brand QA connections")
    }) : null;
    diagramChildren = [
      ui.col({ key: "team-flow-director-col", w: 140, minW: 140, gap: 4, justify: "center", clip: true }, [
        flowNode(host, "team-flow-director", directorLabel, "brain", directorStatus, null)
      ]),
      leftCanvas,
      specialistCol,
      rightCanvas,
      ui.col({ key: "team-flow-qa-col", w: 140, minW: 140, gap: 4, justify: "center", clip: true }, [
        flowNode(host, "team-flow-qa", qaLabel, "check", qaInfo.status, qaInfo.worker)
      ])
    ];
  }

  var diagram = compact
    ? ui.col({ key: "team-flow-diagram", gap: 6, w: "full", minW: 0 }, diagramChildren)
    : ui.row({ key: "team-flow-diagram", gap: 6, align: "center", w: "full", minW: 0 }, diagramChildren);

  return teamCards.card("team-flow-card", [
    ui.row({ key: "team-flow-head", gap: 6, align: "center", wrap: true, w: "full", minW: 0 }, [
      ui.icon("sparkles", { key: "team-flow-icon", size: 14 }),
      ui.text(tr(host, "team.flowTitle", "Agency pipeline"), { key: "team-flow-title", size: 13, weight: "semibold", color: "text-strong" }),
      ui.text(tr(host, "team.flowSubtitle", "Director → Specialists → QA"), { key: "team-flow-subtitle", size: 11, color: "text-weak" })
    ]),
    diagram
  ].concat(seatRows(host, mergedWorkers, statuses[teamSeat.CREATIVE_LAB_SEAT_ID])));
}

/** One summary row for Creative Lab seats, below the production pipeline; absent without seats. @param {any} host @param {any[]} workers @param {any} info @returns {any[]} */
function seatRows(host, workers, info) {
  var count = workers.filter(teamSeat.isSeat).length;
  if (!count) return [];
  var label = teamSeat.roleLabel(host && host.t, teamSeat.CREATIVE_LAB_SEAT_ID) + " ×" + count;
  return [flowNode(host, "team-flow-seats", label, "sparkles", info ? info.status : "idle", info ? info.worker : null)];
}

module.exports = { renderAgencyFlow: renderAgencyFlow };
