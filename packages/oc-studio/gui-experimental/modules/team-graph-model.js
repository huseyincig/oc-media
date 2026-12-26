"use strict";

// Run graph built only from reported workers: who ran, and who delegated to
// whom (recorded parentId). Nothing is inferred between specialists and QA.

var teamCards = require("./team-cards.js");
var teamSeat = require("./team-seat.js");

var ROLES = [
  { id: "brand-strategist", icon: "magnifying-glass", key: "team.graph.strategy", label: "Strategy", aliases: ["brandstrategist", "strategy", "strategist"] },
  { id: "copywriter", icon: "speech-bubble", key: "team.graph.copy", label: "Copy", aliases: ["copywriter", "copy"] },
  { id: "art-director", icon: "photo", key: "team.graph.art", label: "Art", aliases: ["artdirector", "art"] },
  { id: "motion-designer", icon: "outline-video", key: "team.graph.motion", label: "Motion", aliases: ["motiondesigner", "motion"] },
  { id: "brand-guardian", icon: "check", key: "team.graph.qa", label: "Brand QA", aliases: ["brandguardian", "brandqa", "qa"] }
];
var DIRECTOR_ALIASES = ["creativedirector", "director"];

/** @param {any} value @returns {string} */
function normRole(value) { return String(value || "").trim().toLowerCase().replace(/[\s_-]+/g, ""); }

/** @param {any} worker @returns {string} */
function roleOf(worker) { return normRole(worker.roleId || worker.role || worker.id || worker.label); }

/** @param {string} norm @returns {any} */
function canonicalRole(norm) {
  return ROLES.filter(function (role) { return role.aliases.indexOf(norm) >= 0; })[0] || null;
}

/** @param {any} host @param {string} phase @returns {string} */
function statusLabel(host, phase) {
  if (phase === "running") return teamCards.tr(host, "team.graph.status.running", "Running");
  if (phase === "completed") return teamCards.tr(host, "team.graph.status.completed", "Completed");
  if (phase === "failed") return teamCards.tr(host, "team.graph.status.failed", "Failed");
  return teamCards.tr(host, "team.graph.status.idle", "Idle");
}

/** A running attempt wins, then the newest finished one; idle rows come last. @param {any[]} runs @returns {any} */
function latestRun(runs) {
  var best = runs[0] || null, bestRank = 3, bestTime = -Infinity;
  runs.forEach(function (/** @type {any} */ worker) {
    var rank = worker.phase === "running" ? 0 : worker.phase === "failed" || worker.phase === "completed" ? 1 : 2;
    var ts = teamCards.parseTimestamp(worker.startedAt || worker.updatedAt || worker.endedAt);
    var time = Number.isFinite(ts) ? ts : -Infinity;
    if (rank < bestRank || (rank === bestRank && time > bestTime)) { best = worker; bestRank = rank; bestTime = time; }
  });
  return best;
}

/** @param {any} live @param {any} director @param {any[]} workers @returns {string} */
function directorPhase(live, director, workers) {
  var phases = workers.map(function (/** @type {any} */ worker) { return worker.phase; });
  if ((live.rootSessionFound && live.rootBusy === true) || phases.indexOf("running") >= 0) return "running";
  var failed = phases.indexOf("failed") >= 0, completed = phases.indexOf("completed") >= 0;
  if (!live.rootSessionFound || live.rootBusy === null) {
    if (director) return director.phase;
    return failed ? "failed" : completed ? "completed" : "idle";
  }
  return completed ? "completed" : failed ? "failed" : "idle";
}

/**
 * @param {any[]} nodes @param {Record<string, string>} owners worker and child session ids to node keys
 * @returns {Array<{ from: string, to: string }>}
 */
function resolveEdges(nodes, owners) {
  /** @type {Record<string, string>} */
  var parent = {};
  nodes.slice(1).forEach(function (/** @type {any} */ node) {
    var id = String((node.worker && node.worker.parentId) || "");
    var key = owners["w:" + id] || owners["s:" + id] || "director";
    parent[node.key] = key === node.key ? "director" : key;
  });
  nodes.slice(1).forEach(function (/** @type {any} */ node) {
    /** @type {Record<string, boolean>} */
    var seen = {};
    for (var at = node.key; at !== "director"; at = parent[at]) {
      if (seen[at]) { parent[at] = "director"; break; }
      seen[at] = true;
    }
  });
  return nodes.slice(1).map(function (/** @type {any} */ node) { return { from: parent[node.key], to: node.key }; });
}

/**
 * @param {any} host @param {any} state @param {string} [sessionId]
 * @returns {{ nodes: any[], edges: Array<{ from: string, to: string }>, idleRoleCount: number, activeCount: number, empty: boolean }}
 */
function buildRunGraph(host, state, sessionId) {
  var workers = teamCards.mergeWorkers(state, host, sessionId);
  /** @type {any[]} */
  var directorRuns = [];
  /** @type {any[]} */
  var seats = [];
  /** @type {Record<string, any[]>} */
  var byRole = Object.create(null);
  /** @type {string[]} */
  var customOrder = [];
  workers.forEach(function (/** @type {any} */ worker) {
    var norm = roleOf(worker);
    if (teamSeat.isSeat(worker)) { seats.push(worker); return; }
    if (DIRECTOR_ALIASES.indexOf(norm) >= 0) { directorRuns.push(worker); return; }
    var canonical = canonicalRole(norm);
    var bucket = canonical ? canonical.id : "custom:" + norm;
    if (!byRole[bucket]) {
      byRole[bucket] = [];
      if (!canonical) customOrder.push(bucket);
    }
    byRole[bucket].push(worker);
  });

  /** @type {Record<string, string>} */
  var owners = Object.create(null);
  /** @type {any[]} */
  var nodes = [];
  /** @param {any} node @param {any[]} runs */
  function add(node, runs) {
    runs.forEach(function (/** @type {any} */ run) {
      owners["w:" + run.id] = node.key;
      if (run.childSessionId) owners["s:" + run.childSessionId] = node.key;
    });
    node.statusLabel = statusLabel(host, node.phase);
    node.attemptCount = runs.length;
    nodes.push(node);
  }

  var director = latestRun(directorRuns);
  add({
    key: "director", kind: "director", roleId: "creative-director", icon: "brain", worker: director,
    label: teamCards.tr(host, "team.graph.director", "Director"),
    phase: directorPhase(teamCards.sessionContext(host, sessionId, state), director, workers),
    model: director ? director.model : String(state.appliedModel || ""),
    variant: director ? director.variant : String(state.resolvedDirectorVariant || "")
  }, directorRuns);

  /** @param {string} key @param {string} roleId @param {string} label @param {string} icon @param {any[]} runs @param {string} kind */
  function addRole(key, roleId, label, icon, runs, kind) {
    var worker = latestRun(runs);
    add({
      key: key, kind: kind, roleId: roleId, label: label, icon: icon, worker: worker,
      phase: worker.phase, model: worker.model, variant: worker.variant
    }, runs);
  }

  var idleRoleCount = 0;
  ROLES.forEach(function (role) {
    var runs = byRole[role.id];
    if (!runs) { idleRoleCount += 1; return; }
    addRole(role.id, role.id, teamCards.tr(host, role.key, role.label), role.icon, runs, "role");
  });
  customOrder.forEach(function (bucket, index) {
    var runs = byRole[bucket], worker = latestRun(runs);
    var roleId = String(worker.roleId || "");
    addRole("custom-" + index, roleId, String(worker.label || roleId || teamCards.tr(host, "team.graph.custom", "Custom")), "sparkles", runs, "custom");
  });
  seats.forEach(function (/** @type {any} */ seat) {
    addRole("seat-" + seat.id, teamSeat.CREATIVE_LAB_SEAT_ID, teamSeat.seatMeta(host.t, seat).label, "sparkles", [seat], "seat");
  });

  (Array.isArray(state.roles) ? state.roles : []).forEach(function (/** @type {any} */ role) {
    var norm = normRole(role && (role.id || role.roleId || role.name));
    if (!norm || canonicalRole(norm) || DIRECTOR_ALIASES.indexOf(norm) >= 0 || teamSeat.isSeat(role.id)) return;
    if (!byRole["custom:" + norm]) idleRoleCount += 1;
  });

  return {
    nodes: nodes,
    edges: resolveEdges(nodes, owners),
    idleRoleCount: idleRoleCount,
    activeCount: workers.filter(function (/** @type {any} */ worker) { return worker.phase === "running"; }).length,
    empty: workers.length === 0
  };
}

module.exports = { buildRunGraph: buildRunGraph };
