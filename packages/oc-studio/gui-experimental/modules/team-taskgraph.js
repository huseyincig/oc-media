"use strict";

// Interactive agency workflow graph for the Team tab: Director -> Specialists
// -> Brand Guardian QA. Responsive stacked stages on standard/narrow panels
// and spacious columns with ui.canvas Bézier connectors on wide panels.
// Pure CommonJS, contract 1.23.

var ui = require("@opencode/ui");
var teamCards = require("./team-cards.js");
var teamSeat = require("./team-seat.js");

var MIN_ZOOM = 0.5;
var MAX_ZOOM = 1.6;
var ZOOM_STEP = 0.1;
var DIRECTOR_ROLE = "creative-director";
var QA_ROLE = "brand-guardian";
var STACKED = { w: "full", grow: 0 };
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

/** A running attempt wins, then the newest finished one; idle rows come last. @param {any[]} matches @returns {any} */
function pickCanonical(matches) {
  if (!matches.length) return null;
  var best = matches[0], bestRank = 3, bestTime = NaN;
  matches.forEach(function (/** @type {any} */ worker) {
    var rank = worker.phase === "running" ? 0 : worker.phase === "failed" || worker.phase === "completed" ? 1 : 2;
    var ts = teamCards.parseTimestamp(worker.updatedAt || worker.endedAt || worker.startedAt);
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

/** @param {any} host @param {any} state @param {string} [sessionId] @returns {{ director: any, specialists: any[], qa: any, workerCount: number, activeCount: number }} */
function buildGraph(host, state, sessionId) {
  var live = teamCards.sessionContext(host, sessionId, state);
  var workers = teamCards.mergeWorkers(state, host, sessionId);
  /** @type {Record<string, number>} */
  var used = {};
  var activeCount = workers.filter(function (/** @type {any} */ worker) { return worker.phase === "running"; }).length;
  /** @param {string} roleId @returns {any[]} every attempt of a role; none of them becomes a custom node */
  function claim(roleId) {
    var matches = workers.filter(function (/** @type {any} */ worker) { return hasRole(worker, roleId); });
    matches.forEach(function (/** @type {any} */ worker) { used[worker.id] = 1; });
    return matches;
  }
  var directorWorker = pickCanonical(claim(DIRECTOR_ROLE));
  function makeNode(/** @type {string} */ key, /** @type {string} */ roleId, /** @type {string} */ label, /** @type {string} */ icon, /** @type {any} */ worker, /** @type {boolean} */ custom) {
    var phase = worker ? worker.phase : "idle";
    return {
      key: key, roleId: roleId, label: label, icon: icon, phase: phase, statusLabel: statusLabelFor(host, phase),
      worker: worker, custom: custom, model: "", variant: "", effort: worker && worker.effort ? String(worker.effort) : ""
    };
  }
  var specialists = SPECIALISTS.map(function (/** @type {any} */ spec) {
    var attempts = claim(spec.id);
    var node = makeNode(spec.id, spec.id, specialistLabel(host, spec.id), spec.icon, pickCanonical(attempts), false);
    return Object.assign(node, { attemptCount: attempts.length });
  });
  var qaAttempts = claim(QA_ROLE);
  var qa = Object.assign(
    makeNode(QA_ROLE, QA_ROLE, teamCards.tr(host, "team.graph.qa", "Brand QA"), "check", pickCanonical(qaAttempts), false),
    { attemptCount: qaAttempts.length }
  );
  var customNodes = /** @type {any[]} */ ([]);
  workers.forEach(function (/** @type {any} */ worker) {
    if (used[worker.id]) return;
    used[worker.id] = 1;
    var label = worker.label || worker.roleId || teamCards.tr(host, "team.graph.custom", "Custom");
    var roleId = worker.roleId || "custom";
    if (teamSeat.isSeat(roleId)) label = teamSeat.seatMeta(host.t, worker).label;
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
  var nodePhases = specialists.concat(customNodes, [qa]).map(function (/** @type {any} */ node) { return node.phase; });
  var anyNodeRunning = nodePhases.indexOf("running") >= 0;
  var anyFailed = nodePhases.indexOf("failed") >= 0 || Boolean(directorWorker && directorWorker.phase === "failed");
  var anyCompleted = nodePhases.indexOf("completed") >= 0 || Boolean(directorWorker && directorWorker.phase === "completed");
  var directorPhase = "idle";
  if (live.rootSessionFound && live.rootBusy === true) {
    directorPhase = "running";
  } else if (anyNodeRunning || Boolean(directorWorker && directorWorker.phase === "running")) {
    directorPhase = "running";
  } else if (live.rootSessionFound && live.rootBusy === false && anyCompleted) {
    directorPhase = "completed";
  } else if (!live.rootSessionFound || live.rootBusy === null) {
    if (directorWorker && directorWorker.phase) directorPhase = directorWorker.phase;
    else if (anyFailed) directorPhase = "failed";
    else if (anyCompleted) directorPhase = "completed";
  } else if (anyFailed) {
    directorPhase = "failed";
  }
  var director = {
    key: "director", roleId: DIRECTOR_ROLE, label: teamCards.tr(host, "team.graph.director", "Director"),
    icon: "brain", phase: directorPhase, statusLabel: statusLabelFor(host, directorPhase), worker: directorWorker,
    custom: false, model: directorWorker ? "" : String(state.appliedModel || ""),
    variant: directorWorker ? "" : String(state.resolvedDirectorVariant || ""),
    effort: directorWorker && directorWorker.effort ? String(directorWorker.effort) : String(state.effortMode || ""),
    activeCount: activeCount
  };
  return { director: director, specialists: specialists.concat(customNodes), qa: qa, workerCount: workers.length, activeCount: activeCount };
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
    teamCards.clippedText(key + "-label", node.label, { size: 11, weight: phase === "running" ? "semibold" : "medium", color: "text-strong", minW: 0, help: node.label })
  ])];
  var isSeat = teamSeat.isSeat(node.roleId);
  children.push.apply(children, teamSeat.seatNodes(ui, teamCards.clippedText, host.t, worker, key, { role: true, model: false }));
  if (worker && !isSeat && worker.label && worker.label.toLowerCase() !== String(node.label).toLowerCase()) {
    children.push(teamCards.clippedText(key + "-worker", worker.label, { size: 10, color: "text-weak", minW: 0, help: worker.label }, STACKED));
  }
  if (worker && worker.task) {
    children.push(ui.text(worker.task, { key: key + "-task", size: 11, color: "text-base", wrap: true, minW: 0 }));
  }
  if (node.key === "director" && typeof node.activeCount === "number") {
    children.push(teamCards.clippedText("team-graph-active-summary", teamCards.tr(host, "worker.active", node.activeCount + " active", { count: node.activeCount }),
      { size: 11, color: "text-weak", minW: 0 }, STACKED));
  }
  var model = worker && worker.model ? worker.model : node.model;
  var variant = worker && worker.variant ? worker.variant : node.variant;
  var effort = worker && worker.effort ? worker.effort : node.effort;
  /** @type {any[]} */
  var meta = [ui.badge({ key: key + "-status", text: node.statusLabel, variant: look.badge, icon: look.icon })];
  if (node.attemptCount > 1) meta.push(ui.badge({ key: "team-graph-attempts-" + node.key, text: node.attemptCount + "×", variant: "subtle", mono: true }));
  if (node.custom && node.roleId && !isSeat) meta.push(ui.badge({ key: key + "-role", text: teamCards.capText(node.roleId, 24), label: node.roleId, variant: "subtle" }));
  if (effort) meta.push(ui.badge({ key: "team-graph-effort-" + node.key, text: teamCards.tr(host, "effort.label", "Effort") + ": " + effort, variant: "subtle" }));
  if (model) meta.push(ui.badge({ key: "team-graph-model-" + node.key, text: teamCards.capText(model, 28), label: model, variant: "subtle", mono: true }));
  if (variant) meta.push(ui.badge({ key: "team-graph-variant-" + node.key, text: teamCards.capText(variant, 16), label: variant, variant: "accent", mono: true }));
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
  return ui.col({ key: key, fill: look.fill, border: look.border, radius: 8, pad: compact ? 6 : 8, gap: 4, minW: 0, w: "full", clip: true }, children);
}

/** @param {any} host @param {string} id @param {string} step @param {string} labelKey @param {string} fallback @returns {any} */
function stageCaption(host, id, step, labelKey, fallback) {
  return ui.row({ key: "team-graph-caption-" + id, gap: 4, align: "center", minW: 0, w: "full" }, [
    ui.badge({ key: "team-graph-caption-" + id + "-step", text: step, variant: "subtle" }),
    ui.text(teamCards.tr(host, labelKey, fallback), {
      key: "team-graph-caption-" + id + "-text", size: 11, weight: "semibold", color: "text-weak", truncate: true, minW: 0, grow: 1
    })
  ]);
}

/** @param {any} host @param {string} key @param {string} phase @returns {any} */
function downwardConnector(host, key, phase) {
  var look = teamCards.phaseAppearance(phase);
  var hasCanvas = typeof ui.canvas === "function";
  var node = hasCanvas ? ui.canvas(/** @type {any} */ ({
    key: key + "-canvas", w: 16, h: 16, viewBox: [16, 16],
    shapes: [
      { kind: "line", from: [8, 0], to: [8, 11], color: look.edge, width: 1.8 },
      { kind: "path", d: "M 4 8 L 8 14 L 12 8", stroke: look.edge, strokeWidth: 1.8, cap: "round", join: "round" }
    ],
    label: teamCards.tr(host, "team.graph.flowConnector", "Stage flow connector")
  })) : ui.text("↓", { key: key + "-arrow", size: 12, color: "text-weak" });
  return ui.col({ key: key, w: "full", align: "center", gap: 0 }, [node]);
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
 * Render the interactive Agency Workflow Graph.
 * @param {any} host studio host from studio-host.createHost
 * @param {string} sessionId routed session id
 * @param {any} [layout] responsive layout ({ width, isCompact })
 * @returns {any}
 */
function renderTaskGraph(host, sessionId, layout) {
  var state = host && host.state ? host.state : {};
  var compact = Boolean(layout && (layout.isCompact || (typeof layout.width === "number" && layout.width < 420)));
  var width = layout && typeof layout.width === "number" && Number.isFinite(layout.width) ? layout.width : 0;
  var wide = width >= 660;
  var graph = buildGraph(host, state, sessionId);
  var folded = Boolean(state.teamGraphFoldDone);
  var zoom = zoomOf(state);
  var hiddenCount = 0;
  var visibleSpecialists = graph.specialists.filter(function (/** @type {any} */ node) {
    if (folded && node.phase === "completed") { hiddenCount += 1; return false; }
    return true;
  });
  var qaVisible = true;
  if (folded && graph.qa.phase === "completed") { qaVisible = false; hiddenCount += 1; }
  var specialistChildren = visibleSpecialists.length
    ? visibleSpecialists.map(function (/** @type {any} */ node) { return nodeCard(host, node, compact); })
    : [ui.text(teamCards.tr(host, "team.graph.allFolded", "Completed specialists folded"), { key: "team-graph-all-folded", size: 11, color: "text-weak", truncate: true, minW: 0 })];
  var qaChildren = qaVisible
    ? [nodeCard(host, graph.qa, compact)]
    : [ui.badge({ key: "team-graph-qa-folded", text: teamCards.tr(host, "team.graph.foldedLabel", "Done folded"), variant: "success" })];
  var directorCaption = stageCaption(host, "director", "1", "team.graph.stage.director", "Creative Director");
  var specialistsCaption = stageCaption(host, "specialists", "2", "team.graph.stage.specialists", "Specialists (parallel)");
  var qaCaption = stageCaption(host, "qa", "3", "team.graph.stage.qa", "Brand Guardian QA");
  /** @type {any} */
  var stageNode;
  if (wide) {
    var wireW = 16;
    var slotH = compact ? 84 : 96;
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
      var widthPx = node.phase === "running" ? 2.2 : node.phase === "idle" ? 1.2 : 1.8;
      leftShapes.push({ kind: "path", d: cubicPath(1, midY, wireW - 1, y), stroke: look.edge, strokeWidth: widthPx, cap: "round", join: "round" });
      leftShapes.push({ kind: "circle", center: [wireW - 2, y], radius: node.phase === "running" ? 2.5 : 1.8, fill: look.edge });
      if (qaVisible) {
        var edge = graph.qa.phase === "idle" ? look.edge : qaLook.edge;
        rightShapes.push({ kind: "path", d: cubicPath(1, y, wireW - 1, midY), stroke: edge, strokeWidth: graph.qa.phase === "running" ? 2.2 : widthPx, cap: "round", join: "round" });
        rightShapes.push({ kind: "circle", center: [wireW - 2, midY], radius: graph.qa.phase === "running" ? 2.5 : 1.8, fill: edge });
      }
    });
    var hasCanvas = typeof ui.canvas === "function";
    var leftCanvas = hasCanvas ? ui.canvas(/** @type {any} */ ({ key: "team-graph-wires-left", w: wireW, h: wireH, viewBox: [wireW, wireH], shapes: leftShapes, label: teamCards.tr(host, "team.graph.wiresIn", "Director to specialists connections") })) : null;
    var rightCanvas = hasCanvas && qaVisible ? ui.canvas(/** @type {any} */ ({ key: "team-graph-wires-right", w: wireW, h: wireH, viewBox: [wireW, wireH], shapes: rightShapes, label: teamCards.tr(host, "team.graph.wiresOut", "Specialists to Brand QA connections") })) : null;
    /** @type {any[]} */
    var wideChildren = [
      ui.col({ key: "team-graph-director-col", w: 140, minW: 140, gap: 4, shrink: false }, [directorCaption, nodeCard(host, graph.director, compact)]),
      leftCanvas,
      ui.col({ key: "team-graph-specialists-col", gap: 5, grow: 1, shrink: true, minW: 190 }, [specialistsCaption].concat(specialistChildren))
    ];
    if (qaVisible) wideChildren.push(rightCanvas);
    wideChildren.push(ui.col({ key: "team-graph-qa-col", w: 140, minW: 140, gap: 4, shrink: false }, [qaCaption].concat(qaChildren)));
    stageNode = ui.row({ key: "team-graph-stage", gap: 6, align: "start", w: "full", minW: 0 }, wideChildren);
  } else {
    var nextPhase = visibleSpecialists.length ? visibleSpecialists[0].phase : "idle";
    stageNode = ui.col({ key: "team-graph-stage", gap: 6, w: "full", minW: 0 }, [
      ui.col({ key: "team-graph-director-col", gap: 4, w: "full", minW: 0 }, [directorCaption, nodeCard(host, graph.director, compact)]),
      downwardConnector(host, "team-graph-connector-1", nextPhase),
      ui.col({ key: "team-graph-specialists-col", gap: 5, w: "full", minW: 0 }, [specialistsCaption].concat(specialistChildren)),
      downwardConnector(host, "team-graph-connector-2", qaVisible ? graph.qa.phase : "idle"),
      ui.col({ key: "team-graph-qa-col", gap: 4, w: "full", minW: 0 }, [qaCaption].concat(qaChildren))
    ]);
  }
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
    ui.button({ key: "team-graph-fit", text: teamCards.tr(host, "team.graph.fit", "Fit"), icon: "expand", size: "small", variant: "ghost", onPress: function () { state.teamGraphZoom = 1; teamCards.safeFire(host); } }),
    ui.button({ key: "team-graph-zoom-in", text: teamCards.tr(host, "team.graph.zoomIn", "Zoom +"), icon: "plus", size: "small", variant: "ghost", onPress: function () { applyZoom(host, state, zoomOf(state) + ZOOM_STEP); } }),
    ui.button({ key: "team-graph-fold-done", text: teamCards.tr(host, "team.graph.foldDone", "Fold done"), icon: "check", size: "small", variant: folded ? "outline" : "ghost", pressed: folded, onPress: function () { state.teamGraphFoldDone = !folded; teamCards.safeFire(host); } })
  ];
  // `scale` is paint-only, so a zoomed graph needs an explicit scaled width to be scrollable.
  var zoomed = zoom > 1;
  var baseW = Math.max(wide ? 620 : 260, width - 40);
  /** @type {any} */
  var transform = { key: "team-graph-transform", gap: 5, w: zoomed ? baseW : "full", minW: 0, offset: { x: 0, y: 0 }, scale: zoom, origin: { x: zoomed ? 0 : 0.5, y: 0 } };
  /** @type {any[]} */
  var children = [
    ui.row({ key: "team-graph-head", gap: 6, align: "center", wrap: true }, headerChildren.concat([
      ui.row({ key: "team-graph-controls", gap: 4, align: "center", wrap: true }, controls)
    ])),
    ui.col({ key: "team-graph-scroll", w: "full", minW: 0, scrollX: true }, [
      ui.col({ key: "team-graph-sizer", w: zoomed ? Math.round(baseW * zoom) : "full", minW: 0, shrink: false }, [
        ui.col(transform, [stageNode])
      ])
    ])
  ];
  if (graph.workerCount === 0) {
    children.push(ui.text(teamCards.tr(host, "team.graph.noWorkers", "No delegated workers yet. The agency roles remain ready."), { key: "team-graph-empty-hint", size: 11, color: "text-weak" }));
  }
  return teamCards.card("team-graph-col", children);
}

module.exports = { renderTaskGraph: renderTaskGraph, MIN_ZOOM: MIN_ZOOM, MAX_ZOOM: MAX_ZOOM };
