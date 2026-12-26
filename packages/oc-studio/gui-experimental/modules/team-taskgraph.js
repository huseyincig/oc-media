"use strict";

// Run graph for the Team tab: canvas connectors with pinned, pressable node
// cards in one shared point space. Zoom transforms coordinates, never paint.

var ui = require("@opencode/ui");
var teamCards = require("./team-cards.js");
var teamSeat = require("./team-seat.js");
var teamInspector = require("./team-inspector.js");
var graphModel = require("./team-graph-model.js");
var geometry = require("./team-graph-layout.js");

var ZOOM_FACTOR = 1.2;
var COMPACT_SCALE = 0.7;
var EDGES_PER_PATH = 100;
var MAX_NODES = 60;

/** @param {any} host @param {any} graph @param {any} node @param {any} rect @param {boolean} dense @param {boolean} selected @returns {any} */
function nodeCard(host, graph, node, rect, dense, selected) {
  var look = teamCards.phaseAppearance(node.phase);
  var key = "team-graph-node-" + node.key;
  var worker = node.worker;
  var seat = node.kind === "seat";
  var status = dense
    ? teamCards.clippedText(key + "-status", node.statusLabel, { size: 10, color: look.dot }, { grow: 0 })
    : ui.badge({ key: key + "-status", text: node.statusLabel, variant: look.badge, icon: look.icon });
  /** @type {any[]} */
  var head = [
    ui.box({ key: key + "-dot", w: 6, h: 6, radius: 3, shrink: false, fill: look.dot }),
    teamCards.clippedText(key + "-label", node.label, { size: 11, weight: "semibold", color: "text-strong", help: node.label })
  ];
  if (seat && !dense) head.push(status);
  /** @type {any[]} */
  var children = [ui.row({ key: key + "-head", gap: 4, align: "center", w: "full", minW: 0 }, head)];
  if (seat && !dense) {
    children.push.apply(children, teamSeat.seatNodes(ui, teamCards.clippedText, host.t, worker, key, { role: true, model: true }));
  } else {
    /** @type {any[]} */
    var meta = [status];
    if (!dense) {
      if (node.attemptCount > 1) meta.push(ui.badge({ key: "team-graph-attempts-" + node.key, text: node.attemptCount + "×", variant: "subtle", mono: true }));
      if (node.kind === "custom" && node.roleId) meta.push(ui.badge({ key: key + "-role", text: teamCards.capText(node.roleId, 24), label: node.roleId, variant: "subtle" }));
      if (node.model) meta.push(ui.badge({ key: "team-graph-model-" + node.key, text: teamCards.capText(node.model, 28), label: node.model, variant: "subtle", mono: true }));
      if (node.variant) meta.push(ui.badge({ key: "team-graph-variant-" + node.key, text: teamCards.capText(node.variant, 16), label: node.variant, variant: "accent", mono: true }));
    }
    children.push(ui.row({ key: key + "-meta", gap: 3, align: "center", w: "full", minW: 0, clip: true }, meta));
    var detail = "";
    var detailKey = key + "-worker";
    if (node.kind === "director") {
      detail = teamCards.tr(host, "worker.active", "{{count}} active", { count: graph.activeCount });
      detailKey = "team-graph-active-summary";
    } else if (worker && worker.label && worker.label.toLowerCase() !== String(node.label).toLowerCase()) {
      detail = worker.label;
    } else if (worker && worker.task) {
      detail = worker.task;
    }
    if (!dense && detail) children.push(teamCards.clippedText(detailKey, detail, { size: 10, color: "text-weak", help: detail }, { w: "full", grow: 0 }));
  }
  /** @type {any} */
  var props = {
    key: key, pin: { left: rect.x, top: rect.y }, w: rect.w, h: rect.h, minW: 0, clip: true,
    fill: look.fill, border: selected ? "accent" : look.border, radius: 8, pad: dense ? 2 : 6, gap: dense ? 0 : 2,
    label: node.label + " · " + node.statusLabel
  };
  if (worker) {
    Object.assign(props, {
      focusable: true, role: "button", cursor: "pointer", hover: "surface-hover",
      onPress: function () {
        host.state.teamSelection = { kind: "worker", id: worker.id };
        teamCards.safeFire(host);
      }
    });
  }
  return ui.col(props, children);
}

/** Completed nodes with nothing unfinished below them. @param {any} graph @returns {{ nodes: any[], edges: any[], hidden: number }} */
function foldDone(graph) {
  var nodes = graph.nodes, edges = graph.edges;
  var hidden = 0;
  for (;;) {
    /** @type {Record<string, boolean>} */
    var parents = {};
    edges.forEach(function (/** @type {any} */ edge) { parents[edge.from] = true; });
    /** @type {Record<string, boolean>} */
    var gone = {};
    var found = 0;
    nodes.forEach(function (/** @type {any} */ node) {
      if (node.kind !== "director" && node.phase === "completed" && !parents[node.key]) { gone[node.key] = true; found += 1; }
    });
    if (!found) return { nodes: nodes, edges: edges, hidden: hidden };
    hidden += found;
    nodes = nodes.filter(function (/** @type {any} */ node) { return !gone[node.key]; });
    edges = edges.filter(function (/** @type {any} */ edge) { return !gone[edge.to]; });
  }
}

/**
 * Keep the Director, then the selected, running and failed nodes, each with its ancestors.
 * @param {{ nodes: any[], edges: any[] }} graph @param {string} selectedId
 * @returns {{ nodes: any[], edges: any[], overflow: number }}
 */
function capNodes(graph, selectedId) {
  if (graph.nodes.length <= MAX_NODES) return { nodes: graph.nodes, edges: graph.edges, overflow: 0 };
  /** @type {Record<string, any>} */
  var parent = Object.create(null);
  graph.edges.forEach(function (/** @type {any} */ edge) { parent[edge.to] = edge.from; });
  /** @param {any} node @returns {number} */
  function rank(node) {
    if (node.kind === "director") return 0;
    if (node.worker && node.worker.id === selectedId) return 1;
    return node.phase === "running" ? 2 : node.phase === "failed" ? 3 : 4;
  }
  /** @type {Record<string, boolean>} */
  var keep = Object.create(null);
  var count = 0;
  graph.nodes.slice().sort(function (/** @type {any} */ a, /** @type {any} */ b) { return rank(a) - rank(b); })
    .forEach(function (/** @type {any} */ node) {
      /** @type {string[]} */
      var chain = [];
      for (var at = node.key; at && !keep[at] && chain.length <= MAX_NODES; at = parent[at]) chain.push(at);
      if (count + chain.length > MAX_NODES) return;
      chain.forEach(function (key) { keep[key] = true; });
      count += chain.length;
    });
  return {
    nodes: graph.nodes.filter(function (/** @type {any} */ node) { return keep[node.key]; }),
    edges: graph.edges.filter(function (/** @type {any} */ edge) { return keep[edge.to]; }),
    overflow: graph.nodes.length - count
  };
}

/** @param {any} layout @param {Record<string, any>} rects @param {any} view @param {any} camera @returns {any[]} */
function canvasShapes(layout, rects, view, camera) {
  /** @type {any[]} */
  var shapes = [geometry.dotGrid(view.w, view.h)];
  if (layout.lab) {
    var frame = geometry.toScreen(layout.lab, camera);
    shapes.push({ kind: "rect", rect: [frame.x, frame.y, frame.w, frame.h], radius: 10, stroke: "border-base", strokeWidth: 1, dash: [4, 4] });
  }
  /** @type {Record<string, string[]>} */
  var byPhase = {};
  var phaseOf = view.phases;
  view.edges.forEach(function (/** @type {any} */ edge) {
    var phase = phaseOf[edge.to];
    (byPhase[phase] = byPhase[phase] || []).push(geometry.connectorPath(layout, rects[edge.from], rects[edge.to], edge.from === "director", camera));
  });
  Object.keys(byPhase).forEach(function (phase) {
    var look = teamCards.phaseAppearance(phase);
    for (var at = 0; at < byPhase[phase].length; at += EDGES_PER_PATH) {
      shapes.push({
        kind: "path", d: byPhase[phase].slice(at, at + EDGES_PER_PATH).join(" "), stroke: look.edge,
        strokeWidth: phase === "running" ? 2 : 1.4, cap: "round", join: "round"
      });
    }
  });
  return shapes;
}

/**
 * Drag on the canvas background pans; moves under 2pt are ignored.
 * @param {any} host @param {any} camera @param {any} box @param {number} vw @param {number} vh @returns {any}
 */
function panHandlers(host, camera, box, vw, vh) {
  var state = host.state;
  return {
    onPointerDown: function (/** @type {any} */ event) {
      if (!event || !((event.buttons || 0) & 1)) return;
      state.teamGraphDrag = { x: event.x, y: event.y, camera: state.teamGraphCamera || camera, moved: false };
    },
    onPointerMove: function (/** @type {any} */ event) {
      var drag = state.teamGraphDrag;
      if (!drag || !event) return;
      if (!((event.buttons || 0) & 1)) { state.teamGraphDrag = null; return; }
      var dx = event.x - drag.x, dy = event.y - drag.y;
      if (!drag.moved && Math.abs(dx) < 2 && Math.abs(dy) < 2) return;
      drag.moved = true;
      state.teamGraphCamera = geometry.clampCamera({ scale: drag.camera.scale, x: drag.camera.x + dx, y: drag.camera.y + dy }, box, vw, vh);
      teamCards.safeFire(host);
    },
    onPointerUp: function () { state.teamGraphDrag = null; }
  };
}

/** @param {any} host @param {string} key @param {any} props @param {() => void} run @returns {any} */
function control(host, key, props, run) {
  return ui.button(Object.assign({ key: key, size: "small", variant: "ghost", onPress: function () { run(); teamCards.safeFire(host); } }, props));
}

/**
 * @param {any} host studio host from studio-host.createHost
 * @param {string} sessionId routed session id
 * @param {any} [layoutProps] responsive layout ({ contentWidth, width, height })
 * @returns {any}
 */
function renderTaskGraph(host, sessionId, layoutProps) {
  var state = host && host.state ? host.state : {};
  var graph = graphModel.buildRunGraph(host, state, sessionId);
  var folded = Boolean(state.teamGraphFoldDone);
  var shown = folded ? foldDone(graph) : { nodes: graph.nodes, edges: graph.edges, hidden: 0 };
  var selected = state.teamSelection && state.teamSelection.kind === "worker" ? teamInspector.selectedWorker(host, sessionId) : null;
  var capped = capNodes(shown, selected ? selected.id : "");
  var contentWidth = (layoutProps && (layoutProps.contentWidth || layoutProps.width)) || 360;
  var mainWidth = selected && contentWidth >= 900 ? contentWidth - 308 : contentWidth;
  var vw = Math.max(160, Math.floor(mainWidth - 22));
  var vh = layoutProps && layoutProps.height > 0 ? teamCards.clampNumber(layoutProps.height - 260, 280, 560, 380) : 380;
  var layout = geometry.computeLayout(capped.nodes, capped.edges, mainWidth, vw);
  var camera = state.teamGraphCamera
    ? geometry.clampCamera(state.teamGraphCamera, layout.box, vw, vh)
    : geometry.fitCamera(layout.box, vw, vh);
  var dense = camera.scale < COMPACT_SCALE;
  /** @type {Record<string, any>} */
  var rects = {};
  /** @type {Record<string, string>} */
  var phases = {};
  capped.nodes.forEach(function (/** @type {any} */ node) {
    rects[node.key] = geometry.toScreen(layout.rects[node.key], camera);
    phases[node.key] = node.phase;
  });

  /** @type {any[]} */
  var layers = [typeof ui.canvas === "function" ? ui.canvas(/** @type {any} */ (Object.assign({
    key: "team-graph-canvas", pin: { left: 0, top: 0 }, w: vw, h: vh, viewBox: [vw, vh], cursor: "grab",
    label: teamCards.tr(host, "team.graph.canvasLabel", "Delegation graph"), help: teamCards.tr(host, "team.graph.pan", "Drag to pan"),
    shapes: canvasShapes(layout, rects, { w: vw, h: vh, edges: capped.edges, phases: phases }, camera)
  }, panHandlers(host, camera, layout.box, vw, vh)))) : null];
  if (layout.lab) {
    var frame = geometry.toScreen(layout.lab, camera);
    layers.push(ui.box({ key: "team-graph-lab-label", pin: { left: frame.x + 6, top: frame.y + 2 }, w: Math.max(40, frame.w - 12), minW: 0, clip: true }, [
      ui.text(teamCards.tr(host, "team.lab.title", "Creative Lab"), { key: "team-graph-lab-label-text", size: 10, color: "text-weak", truncate: true })
    ]));
  }
  capped.nodes.forEach(function (/** @type {any} */ node) {
    var isSelected = Boolean(selected && node.worker && node.worker.id === selected.id);
    layers.push(nodeCard(host, graph, node, rects[node.key], dense, isSelected));
  });

  /** @param {number} factor */
  function zoom(factor) {
    state.teamGraphCamera = geometry.clampCamera(geometry.zoomCamera(camera, factor, vw, vh), layout.box, vw, vh);
  }
  /** @type {any[]} */
  var toolbar = [
    control(host, "team-graph-zoom-out", { text: "−", label: teamCards.tr(host, "team.graph.zoomOut", "Zoom -") }, function () { zoom(1 / ZOOM_FACTOR); }),
    ui.badge({ key: "team-graph-zoom-value", text: Math.round(camera.scale * 100) + "%", variant: "subtle", mono: true }),
    control(host, "team-graph-zoom-in", { text: "+", label: teamCards.tr(host, "team.graph.zoomIn", "Zoom +") }, function () { zoom(ZOOM_FACTOR); }),
    control(host, "team-graph-fit", { text: teamCards.tr(host, "team.graph.fit", "Fit"), icon: "expand" }, function () { state.teamGraphCamera = null; }),
    control(host, "team-graph-fold-done", { text: teamCards.tr(host, "team.graph.foldDone", "Fold done"), icon: "check", variant: folded ? "outline" : "ghost", pressed: folded }, function () { state.teamGraphFoldDone = !folded; })
  ];
  if (graph.idleRoleCount > 0) {
    toolbar.push(ui.badge({ key: "team-graph-idle-roles", text: teamCards.tr(host, "team.graph.idle", "Idle") + ": " + graph.idleRoleCount, variant: "subtle" }));
  }
  if (shown.hidden > 0) {
    toolbar.push(ui.badge({ key: "team-graph-folded-count", text: teamCards.tr(host, "team.graph.foldedCount", "{{count}} completed folded", { count: shown.hidden }), variant: "success" }));
  }

  if (capped.overflow > 0) {
    toolbar.push(ui.badge({ key: "team-graph-overflow", text: teamCards.tr(host, "team.graph.overflow", "+{{count}} more not shown", { count: capped.overflow }), variant: "warning" }));
  }

  /** @type {any[]} */
  var children = [
    ui.row({ key: "team-graph-toolbar", gap: 4, align: "center", wrap: true, w: "full", minW: 0 }, toolbar),
    ui.box({ key: "team-graph-viewport", w: "full", h: vh, minW: 0, clip: true, radius: 8, fill: "surface-2" }, layers)
  ];
  if (graph.empty) {
    children.push(ui.text(teamCards.tr(host, "team.graph.empty", "No delegated workers in this session."), { key: "team-graph-empty-hint", size: 11, color: "text-weak", wrap: true }));
  }
  var main = teamCards.card("team-graph-col", children);
  if (!selected) return main;
  var owner = graph.nodes.filter(function (/** @type {any} */ node) { return node.worker && node.worker.id === selected.id; })[0];
  return teamInspector.withInspector(layoutProps, main, teamInspector.renderInspector(host, selected, { sessionId: sessionId, attempts: owner ? owner.attemptCount : 1 }));
}

module.exports = { renderTaskGraph: renderTaskGraph };
