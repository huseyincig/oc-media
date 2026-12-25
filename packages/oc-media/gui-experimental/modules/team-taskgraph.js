"use strict";

// Interactive agency hierarchy graph for the Team tab: Director -> Specialists
// -> Brand QA. Uses native Rune ui.surface for pan/zoom gestures (feature-detected
// with a ui.col fallback) and ui.canvas cubic Bézier connectors. Pure CommonJS,
// contract 1.23.

var ui = require("@opencode/ui");
var teamCards = require("./team-cards.js");
var tasks = require("../shell/studio-task.js");

var MIN_ZOOM = 0.5;
var MAX_ZOOM = 1.6;
var ZOOM_STEP = 0.1;
var DIRECTOR_ROLE = "creative-director";
var QA_ROLE = "brand-guardian";
var SPECIALISTS = [
  { id: "brand-strategist", icon: "magnifying-glass" },
  { id: "copywriter", icon: "speech-bubble" },
  { id: "art-director", icon: "photo" },
  { id: "motion-designer", icon: "outline-video" }
];
/** @type {Record<string, string[]>} */
var ROLE_ALIASES = {
  "creative-director": ["creativedirector", "director"],
  "brand-strategist": ["brandstrategist", "strategy", "strategist"],
  "copywriter": ["copywriter", "copy"],
  "art-director": ["artdirector", "art"],
  "motion-designer": ["motiondesigner", "motion"],
  "brand-guardian": ["brandguardian", "brandqa", "qa"]
};
/** @type {any} */
var panGesture = { active: false, x: 0, y: 0 };
/** @type {WeakMap<object, { trigger: () => void, cancel: () => void }>} */
var panFireThrottles = new WeakMap();

/** @param {any} host @returns {void} */
function firePan(host) {
  if (!host || typeof host !== "object") { teamCards.safeFire(host); return; }
  var throttled = panFireThrottles.get(host);
  if (!throttled) {
    throttled = tasks.throttle(0.024, function () { teamCards.safeFire(host); });
    panFireThrottles.set(host, throttled);
  }
  throttled.trigger();
}

/** @param {any} value @returns {string} */
function normRole(value) { return String(value || "").trim().toLowerCase().replace(/[\s_-]+/g, ""); }

/** @param {any} worker @param {string} roleId @returns {boolean} */
function hasRole(worker, roleId) {
  if (!worker) return false;
  var declared = String(worker.roleId || worker.role || "").trim();
  var norm = normRole(declared || String(worker.id || worker.label || ""));
  if (!norm) return false;
  return (ROLE_ALIASES[roleId] || [normRole(roleId)]).indexOf(norm) >= 0;
}

/** @param {string} roleId @returns {string} */
function iconForRole(roleId) {
  if (roleId === "brand-strategist") return "magnifying-glass";
  if (roleId === "copywriter") return "speech-bubble";
  if (roleId === "art-director") return "photo";
  if (roleId === "motion-designer") return "outline-video";
  if (roleId === "brand-guardian") return "check";
  if (roleId === "creative-director") return "brain";
  return "sparkles";
}

/** @param {any} host @param {string} id @returns {string} */
function specialistLabel(host, id) {
  if (id === "brand-strategist") return teamCards.tr(host, "team.graph.strategy", "Strategy");
  if (id === "copywriter") return teamCards.tr(host, "team.graph.copy", "Copy");
  if (id === "art-director") return teamCards.tr(host, "team.graph.art", "Art");
  return teamCards.tr(host, "team.graph.motion", "Motion");
}

/** @param {any} host @param {string} phase @returns {string} */
function statusLabelFor(host, phase) {
  if (phase === "running") return teamCards.tr(host, "team.graph.status.running", "Running");
  if (phase === "completed") return teamCards.tr(host, "team.graph.status.completed", "Completed");
  if (phase === "failed") return teamCards.tr(host, "team.graph.status.failed", "Failed");
  return teamCards.tr(host, "team.graph.status.idle", "Idle");
}

/** @param {any} workers @param {string} roleId @returns {any} */
function pickCanonical(workers, roleId) {
  var matches = workers.filter(function (/** @type {any} */ worker) { return hasRole(worker, roleId); });
  if (!matches.length) return null;
  var best = matches[0], bestRank = 3, bestTime = NaN;
  matches.forEach(function (/** @type {any} */ worker) {
    var rank = worker.phase === "running" ? 0 : worker.phase === "failed" ? 1 : worker.phase === "completed" ? 2 : 3;
    var ts = teamCards.parseTimestamp(worker.updatedAt || worker.startedAt);
    if (rank < bestRank || (rank === bestRank && Number.isFinite(ts) && (!Number.isFinite(bestTime) || ts > bestTime))) {
      best = worker; bestRank = rank; bestTime = ts;
    }
  });
  return best;
}

/** @param {string} id @returns {boolean} */
function isCanonicalRoleId(id) {
  var norm = normRole(id);
  if (!norm) return false;
  var ids = [DIRECTOR_ROLE, QA_ROLE].concat(SPECIALISTS.map(function (/** @type {any} */ spec) { return spec.id; }));
  for (var i = 0; i < ids.length; i += 1) {
    if ((ROLE_ALIASES[ids[i]] || [normRole(ids[i])]).indexOf(norm) >= 0) return true;
  }
  return false;
}

/** @param {any} host @param {any} state @returns {{ director: any, specialists: any[], qa: any, workerCount: number }} */
function buildGraph(host, state) {
  var workers = teamCards.mergeWorkers(state);
  /** @type {Record<string, number>} */
  var used = {};
  var directorWorker = pickCanonical(workers, DIRECTOR_ROLE);
  if (directorWorker) used[directorWorker.id] = 1;
  function makeNode(/** @type {string} */ key, /** @type {string} */ roleId, /** @type {string} */ label, /** @type {string} */ icon, /** @type {any} */ worker, /** @type {boolean} */ custom) {
    var phase = worker ? worker.phase : "idle";
    return { key: key, roleId: roleId, label: label, icon: icon, phase: phase, statusLabel: statusLabelFor(host, phase), worker: worker, custom: custom, model: "", variant: "" };
  }
  var specialists = SPECIALISTS.map(function (/** @type {any} */ spec) {
    var worker = pickCanonical(workers, spec.id);
    if (worker) used[worker.id] = 1;
    return makeNode(spec.id, spec.id, specialistLabel(host, spec.id), spec.icon, worker, false);
  });
  var qaWorker = pickCanonical(workers, QA_ROLE);
  if (qaWorker) used[qaWorker.id] = 1;
  var qa = makeNode(QA_ROLE, QA_ROLE, teamCards.tr(host, "team.graph.qa", "Brand QA"), "check", qaWorker, false);
  var customNodes = /** @type {any[]} */ ([]);
  workers.forEach(function (/** @type {any} */ worker) {
    if (used[worker.id] || hasRole(worker, DIRECTOR_ROLE)) return;
    used[worker.id] = 1;
    var label = worker.label || worker.roleId || teamCards.tr(host, "team.graph.custom", "Custom");
    var roleId = worker.roleId || "custom";
    customNodes.push(makeNode("custom-" + customNodes.length, roleId, label, iconForRole(roleId), worker, true));
  });
  /** @type {Record<string, number>} */
  var representedRoles = {};
  customNodes.forEach(function (/** @type {any} */ node) { if (node.roleId) representedRoles[normRole(node.roleId)] = 1; });
  var roleIndex = 0;
  (Array.isArray(state.roles) ? state.roles : []).forEach(function (/** @type {any} */ role) {
    if (!role || typeof role !== "object") return;
    var id = String(role.id || role.roleId || role.name || "").trim();
    var norm = normRole(id);
    if (!id || isCanonicalRoleId(id) || representedRoles[norm]) return;
    representedRoles[norm] = 1;
    customNodes.push(makeNode("custom-role-" + roleIndex, id, String(role.label || role.name || id), iconForRole(id), null, true));
    roleIndex += 1;
  });
  var directorPhase = "idle";
  if (directorWorker) {
    directorPhase = directorWorker.phase;
  } else {
    var phases = specialists.concat(customNodes, [qa]).map(function (/** @type {any} */ node) { return node.phase; });
    if (phases.indexOf("running") >= 0) directorPhase = "running";
    else if (phases.indexOf("failed") >= 0) directorPhase = "failed";
    else if (phases.indexOf("completed") >= 0) directorPhase = "completed";
  }
  var director = {
    key: "director", roleId: DIRECTOR_ROLE, label: teamCards.tr(host, "team.graph.director", "Director"),
    icon: "brain", phase: directorPhase, statusLabel: statusLabelFor(host, directorPhase), worker: directorWorker,
    custom: false, model: directorWorker ? "" : String(state.appliedModel || ""),
    variant: directorWorker ? "" : String(state.resolvedDirectorVariant || "")
  };
  return { director: director, specialists: specialists.concat(customNodes), qa: qa, workerCount: workers.length };
}

/** @param {any} host @param {any} node @param {boolean} compact @returns {any} */
function nodeCard(host, node, compact) {
  var phase = node.phase || "idle";
  var look = teamCards.phaseAppearance(phase);
  var key = "team-graph-node-" + node.key;
  var worker = node.worker;
  var workerId = worker ? worker.id : "";
  /** @type {any[]} */
  var children = [ui.row({ key: key + "-head", gap: 4, align: "center", minW: 0 }, [
    ui.box({ key: key + "-dot", w: 6, h: 6, radius: 3, fill: look.dot }),
    ui.icon(node.icon, { key: key + "-icon", size: 12 }),
    ui.text(node.label, { key: key + "-label", size: 11, weight: phase === "running" ? "semibold" : "medium", color: "text-strong", grow: 1, shrink: true, truncate: true, minW: 0 })
  ])];
  if (worker && worker.label && worker.label.toLowerCase() !== String(node.label).toLowerCase()) {
    children.push(ui.text(worker.label, { key: key + "-worker", size: 10, color: "text-weak", truncate: true, minW: 0 }));
  }
  var model = worker && worker.model ? worker.model : node.model;
  var variant = worker && worker.variant ? worker.variant : node.variant;
  /** @type {any[]} */
  var meta = [ui.badge({ key: key + "-status", text: node.statusLabel, variant: look.badge, icon: look.icon })];
  if (node.custom && node.roleId) meta.push(ui.badge({ key: key + "-role", text: node.roleId, variant: "subtle" }));
  if (model) meta.push(ui.badge({ key: "team-graph-model-" + node.key, text: model, variant: "subtle", mono: true }));
  if (variant) meta.push(ui.badge({ key: "team-graph-variant-" + node.key, text: variant, variant: "accent", mono: true }));
  var durationText = teamCards.formatDuration(worker ? teamCards.durationFor(worker) : 0);
  if (durationText) meta.push(ui.badge({ key: "team-graph-duration-" + node.key, text: durationText, variant: "subtle", icon: "clock", mono: true }));
  children.push(ui.row({ key: key + "-meta", gap: 3, align: "center", wrap: true, minW: 0 }, meta));
  /** @type {any[]} */
  var actions = [];
  if (worker) {
    actions.push(ui.button({
      key: "team-graph-inspect-" + node.key, text: teamCards.tr(host, "team.graph.inspect", "Inspect"), icon: "eye", size: "small", variant: "ghost",
      label: teamCards.tr(host, "team.graph.inspect", "Inspect") + ": " + (worker.label || node.label),
      onPress: function () { teamCards.openInspect(host, workerId, worker.label || node.label); }
    }));
    if (worker.childSessionId) {
      actions.push(ui.button({
        key: "team-graph-session-" + node.key, text: teamCards.tr(host, "team.graph.session", "Session"), icon: "branch", size: "small", variant: "ghost",
        onPress: function () { teamCards.openSubagent(host, worker.childSessionId); }
      }));
    }
  }
  if (actions.length) children.push(ui.row({ key: key + "-actions", gap: 3, align: "center", wrap: true, minW: 0 }, actions));
  return ui.col({ key: key, fill: look.fill, border: look.border, radius: 8, pad: compact ? 5 : 6, gap: 3, minW: 0, shrink: true }, children);
}

/** @param {number} x0 @param {number} y0 @param {number} x1 @param {number} y1 @returns {string} */
function cubicPath(x0, y0, x1, y1) {
  var mx = Math.round((x0 + x1) / 2);
  return "M " + x0 + " " + y0 + " C " + mx + " " + y0 + " " + mx + " " + y1 + " " + x1 + " " + y1;
}

/** @param {any} state @returns {number} */
function zoomOf(state) { return teamCards.clampNumber(state && state.teamGraphZoom, MIN_ZOOM, MAX_ZOOM, 1); }

/** @param {any} host @param {any} state @param {number} next @returns {void} */
function applyZoom(host, state, next) {
  state.teamGraphZoom = teamCards.clampNumber(Math.round(next * 100) / 100, MIN_ZOOM, MAX_ZOOM, 1);
  teamCards.safeFire(host);
}

/**
 * Render the interactive Agency Hierarchy Graph.
 * @param {any} host studio host from studio-host.createHost
 * @param {string} sessionId routed session id
 * @param {any} [layout] responsive layout ({ width, isCompact })
 * @returns {any}
 */
function renderTaskGraph(host, sessionId, layout) {
  var state = host && host.state ? host.state : {};
  var compact = Boolean(layout && layout.isCompact);
  var graph = buildGraph(host, state);
  var folded = Boolean(state.teamGraphFoldDone);
  var zoom = zoomOf(state);
  var panX = teamCards.clampNumber(state.teamGraphPanX, -1000, 1000, 0);
  var panY = teamCards.clampNumber(state.teamGraphPanY, -1000, 1000, 0);
  var hiddenCount = 0;
  var visibleSpecialists = graph.specialists.filter(function (/** @type {any} */ node) {
    if (folded && node.phase === "completed") { hiddenCount += 1; return false; }
    return true;
  });
  var qaVisible = true;
  if (folded && graph.qa.phase === "completed") { qaVisible = false; hiddenCount += 1; }
  var wireW = compact ? 16 : 20;
  var slotH = compact ? 68 : 76;
  var wireH = Math.max(slotH, visibleSpecialists.length * slotH);
  var midY = Math.round(wireH / 2);
  /** @type {any[]} */
  var leftShapes = [];
  /** @type {any[]} */
  var rightShapes = [];
  var qaLook = teamCards.phaseAppearance(qaVisible ? graph.qa.phase : "idle");
  visibleSpecialists.forEach(function (/** @type {any} */ node, /** @type {number} */ index) {
    var y = visibleSpecialists.length <= 1 ? midY : Math.round(slotH / 2 + ((wireH - slotH) * index) / (visibleSpecialists.length - 1));
    var look = teamCards.phaseAppearance(node.phase);
    var width = node.phase === "running" ? 2.2 : node.phase === "idle" ? 1.2 : 1.8;
    leftShapes.push({ kind: "path", d: cubicPath(1, midY, wireW - 1, y), stroke: look.edge, strokeWidth: width, cap: "round", join: "round" });
    leftShapes.push({ kind: "circle", center: [wireW - 2, y], radius: node.phase === "running" ? 2.5 : 1.8, fill: look.edge });
    if (qaVisible) {
      var edge = graph.qa.phase === "idle" ? look.edge : qaLook.edge;
      rightShapes.push({ kind: "path", d: cubicPath(1, y, wireW - 1, midY), stroke: edge, strokeWidth: graph.qa.phase === "running" ? 2.2 : width, cap: "round", join: "round" });
      rightShapes.push({ kind: "circle", center: [wireW - 2, midY], radius: graph.qa.phase === "running" ? 2.5 : 1.8, fill: edge });
    }
  });
  var hasCanvas = typeof ui.canvas === "function";
  var leftCanvas = hasCanvas ? ui.canvas(/** @type {any} */ ({ key: "team-graph-wires-left", w: wireW, h: wireH, viewBox: [wireW, wireH], shapes: leftShapes, label: "Director to specialists hierarchy edges" })) : null;
  var rightCanvas = hasCanvas && qaVisible ? ui.canvas(/** @type {any} */ ({ key: "team-graph-wires-right", w: wireW, h: wireH, viewBox: [wireW, wireH], shapes: rightShapes, label: "Specialists to brand QA hierarchy edges" })) : null;
  var specialistChildren = visibleSpecialists.length
    ? visibleSpecialists.map(function (/** @type {any} */ node) { return nodeCard(host, node, compact); })
    : [ui.text(teamCards.tr(host, "team.graph.allFolded", "Completed specialists folded"), { key: "team-graph-all-folded", size: 11, color: "text-weak", truncate: true, minW: 0 })];
  var qaChildren = qaVisible
    ? [nodeCard(host, graph.qa, compact)]
    : [ui.badge({ key: "team-graph-qa-folded", text: teamCards.tr(host, "team.graph.foldedLabel", "Done folded"), variant: "success" })];
  /** @type {any[]} */
  var stageChildren = [
    ui.col({ key: "team-graph-director-col", w: compact ? 82 : 90, minW: 0, justify: "center" }, [nodeCard(host, graph.director, compact)]),
    leftCanvas,
    ui.col({ key: "team-graph-specialists-col", gap: 5, grow: 1, shrink: true, minW: 0 }, specialistChildren)
  ];
  if (qaVisible) stageChildren.push(rightCanvas);
  stageChildren.push(ui.col({ key: "team-graph-qa-col", w: compact ? 74 : 94, minW: 0, justify: "center" }, qaChildren));
  var stageRow = ui.row({ key: "team-graph-stage", gap: 3, align: "center", w: "full", minW: 0 }, stageChildren);
  /** @param {any} event @param {string} axis @returns {number | null} */
  function pointerCoord(event, axis) {
    if (!event || typeof event !== "object") return null;
    var value = event[axis];
    return typeof value === "number" && Number.isFinite(value) ? value : null;
  }
  /** @type {any} */
  var surfaceHandlers = {
    onPointerDown: function (/** @type {any} */ event) {
      var x = pointerCoord(event, "x"), y = pointerCoord(event, "y");
      if (x === null || y === null) return;
      panGesture.active = true; panGesture.x = x; panGesture.y = y;
    },
    onPointerMove: function (/** @type {any} */ event) {
      if (!panGesture.active) return;
      var x = pointerCoord(event, "x"), y = pointerCoord(event, "y");
      if (x === null || y === null) return;
      var dx = x - panGesture.x, dy = y - panGesture.y;
      panGesture.x = x; panGesture.y = y;
      if (!dx && !dy) return;
      state.teamGraphPanX = teamCards.clampNumber(teamCards.clampNumber(state.teamGraphPanX, -1000, 1000, 0) + dx, -1000, 1000, 0);
      state.teamGraphPanY = teamCards.clampNumber(teamCards.clampNumber(state.teamGraphPanY, -1000, 1000, 0) + dy, -1000, 1000, 0);
      firePan(host);
    },
    onPointerUp: function () { panGesture.active = false; },
    onScroll: function (/** @type {any} */ event) {
      if (!event) return;
      if (event.ctrl || event.meta) {
        var delta = typeof event.dy === "number" && event.dy ? event.dy : (typeof event.dx === "number" ? event.dx : 0);
        if (delta) applyZoom(host, state, zoomOf(state) - (delta > 0 ? ZOOM_STEP : -ZOOM_STEP));
        return;
      }
      var sdx = typeof event.dx === "number" && Number.isFinite(event.dx) ? event.dx : 0;
      var sdy = typeof event.dy === "number" && Number.isFinite(event.dy) ? event.dy : 0;
      if (!sdx && !sdy) return;
      state.teamGraphPanX = teamCards.clampNumber(teamCards.clampNumber(state.teamGraphPanX, -1000, 1000, 0) - sdx, -1000, 1000, 0);
      state.teamGraphPanY = teamCards.clampNumber(teamCards.clampNumber(state.teamGraphPanY, -1000, 1000, 0) - sdy, -1000, 1000, 0);
      firePan(host);
    }
  };
  var surfaceNode = typeof ui.surface === "function" ? ui.surface(/** @type {any} */ ({
    key: "team-graph-surface", w: "full", h: compact ? 34 : 40, radius: 8, placeholder: "surface-2", focusable: true,
    label: teamCards.tr(host, "team.graph.panLabel", "Graph pan and zoom surface"),
    onPointerDown: surfaceHandlers.onPointerDown, onPointerMove: surfaceHandlers.onPointerMove, onPointerUp: surfaceHandlers.onPointerUp, onScroll: surfaceHandlers.onScroll
  })) : ui.col({ key: "team-graph-surface-fallback", gap: 2, fill: "surface-2", border: "border-weak", radius: 8, pad: 6 }, [
    ui.text(teamCards.tr(host, "team.graph.panHint", "Drag to pan · scroll to zoom"), { key: "team-graph-pan-hint", size: 11, color: "text-weak", truncate: true, minW: 0 })
  ]);
  /** @type {any[]} */
  var headerChildren = [
    ui.icon("branch", { key: "team-graph-icon", size: 14 }),
    ui.text(teamCards.tr(host, "team.graph.title", "Agency hierarchy"), { key: "team-graph-title", size: 13, weight: "semibold", color: "text-strong", truncate: true }),
    ui.badge({ key: "team-graph-zoom-value", text: Math.round(zoom * 100) + "%", variant: "subtle", mono: true })
  ];
  if (hiddenCount > 0) {
    headerChildren.push(ui.badge({
      key: "team-graph-folded-count", text: teamCards.tr(host, "team.graph.foldedCount", hiddenCount + " completed folded", { count: hiddenCount }), variant: "success"
    }));
  }
  /** @type {any[]} */
  var controls = [
    ui.button({ key: "team-graph-zoom-out", text: teamCards.tr(host, "team.graph.zoomOut", "Zoom -"), icon: "minus", size: "small", variant: "ghost", onPress: function () { applyZoom(host, state, zoomOf(state) - ZOOM_STEP); } }),
    ui.button({ key: "team-graph-fit", text: teamCards.tr(host, "team.graph.fit", "Fit"), icon: "expand", size: "small", variant: "ghost", onPress: function () { state.teamGraphZoom = 1; state.teamGraphPanX = 0; state.teamGraphPanY = 0; teamCards.safeFire(host); } }),
    ui.button({ key: "team-graph-zoom-in", text: teamCards.tr(host, "team.graph.zoomIn", "Zoom +"), icon: "plus", size: "small", variant: "ghost", onPress: function () { applyZoom(host, state, zoomOf(state) + ZOOM_STEP); } }),
    ui.button({ key: "team-graph-fold-done", text: teamCards.tr(host, "team.graph.foldDone", "Fold done"), icon: "check", size: "small", variant: folded ? "outline" : "ghost", pressed: folded, onPress: function () { state.teamGraphFoldDone = !folded; teamCards.safeFire(host); } })
  ];
  if (panX !== 0 || panY !== 0) {
    controls.push(ui.badge({ key: "team-graph-pan-value", text: teamCards.tr(host, "team.graph.panValue", "Pan " + panX + ", " + panY, { x: panX, y: panY }), variant: "subtle", mono: true }));
  }
  /** @type {any[]} */
  var children = [
    ui.row({ key: "team-graph-head", gap: 6, align: "center", wrap: true }, headerChildren),
    ui.row({ key: "team-graph-controls", gap: 4, align: "center", wrap: true }, controls),
    surfaceNode
  ];
  if (typeof ui.surface === "function") {
    children.push(ui.text(teamCards.tr(host, "team.graph.panHint", "Drag to pan · scroll to zoom"), { key: "team-graph-pan-hint", size: 10, color: "text-weak", truncate: true }));
  }
  children.push(ui.col({ key: "team-graph-transform", gap: 5, w: "full", minW: 0, offset: { x: Math.round(panX), y: Math.round(panY) }, scale: zoom, origin: { x: 0.5, y: 0 } }, [stageRow]));
  if (graph.workerCount === 0) {
    children.push(ui.text(teamCards.tr(host, "team.graph.noWorkers", "No delegated workers yet. The agency roles remain ready."), { key: "team-graph-empty-hint", size: 11, color: "text-weak" }));
  }
  return teamCards.card("team-graph-col", children);
}

module.exports = { renderTaskGraph: renderTaskGraph, MIN_ZOOM: MIN_ZOOM, MAX_ZOOM: MAX_ZOOM };
