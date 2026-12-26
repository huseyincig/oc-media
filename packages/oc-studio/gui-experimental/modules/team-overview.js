"use strict";

// Team Overview cards: status summary, active work and the latest result.

var ui = require("@opencode/ui");
var helpers = require("../rpc-helpers.js");
var projectScope = require("../shell/project-scope.js");
var teamCards = require("./team-cards.js");
var teamData = require("./team-data.js");
var teamDonut = require("./team-donut.js");
var teamSeat = require("./team-seat.js");

var tr = teamCards.tr;
var clippedText = teamCards.clippedText;
var STACKED = { grow: 0, w: "full" };
var MAX_ACTIVE = 4;
var MAX_BINS = 12;
var EXCERPT_MAX = 220;
/** @type {Record<string, number>} */
var BUCKET_ORDER = { attention: 0, running: 1, waiting: 2 };

/** @param {any} host @param {any} worker @returns {string} */
function roleLabel(host, worker) {
  if (teamSeat.isSeat(worker.roleId)) return teamSeat.seatMeta(host.t, worker).label;
  var role = (Array.isArray(host.state.roles) ? host.state.roles : []).filter(function (/** @type {any} */ entry) {
    return entry && entry.id === worker.roleId;
  })[0];
  var fallback = String((role && role.label) || worker.roleId || worker.label || worker.id);
  var key = helpers.ROLE_I18N_KEYS[worker.roleId];
  return key ? tr(host, key, fallback) : fallback;
}

/** @param {any} host @param {string} id */
function selectWorker(host, id) {
  host.state.teamSelection = { kind: "worker", id: id };
  teamCards.safeFire(host);
}

/** @param {any} state @returns {number[]} real activity timestamps in the active project */
function activityTimes(state) {
  var all = projectScope.normalizeScope(state.activeProject) === "all";
  return (Array.isArray(state.activity) ? state.activity : []).filter(function (/** @type {any} */ entry) {
    var path = String((entry && (entry.path || entry.assetPath)) || "");
    return all || !path || projectScope.pathInScope(state, path);
  }).map(function (/** @type {any} */ entry) {
    return teamData.parseTimestamp(entry && (entry.timestamp || entry.time || entry.at || entry.createdAt));
  }).filter(Number.isFinite);
}

/** @param {any} host @param {any} state @returns {any} null unless three timestamps span real time */
function activityChart(host, state) {
  var times = activityTimes(state);
  if (times.length < 3 || typeof ui.chart !== "function") return null;
  var first = Math.min.apply(null, times), span = Math.max.apply(null, times) - first;
  if (!(span > 0)) return null;
  var count = Math.min(MAX_BINS, times.length);
  /** @type {number[]} */
  var bins = [];
  for (var i = 0; i < count; i += 1) bins.push(0);
  times.forEach(function (time) { bins[Math.min(count - 1, Math.floor((time - first) / span * count))] += 1; });
  var title = tr(host, "team.overview.activityTitle", "Latest activity");
  return ui.col({ key: "team-chart", gap: 4, w: "full", minW: 0, clip: true }, [
    ui.text(title, { key: "team-chart-title", size: 11, color: "text-weak" }),
    ui.chart(/** @type {any} */ ({ key: "team-activity-chart", kind: "bar", w: "full", minW: 0, height: 48, series: [{ name: title, values: bins, color: "accent" }], label: title }))
  ]);
}

/** @param {any} host @param {any[]} workers @param {any} [layout] @returns {any} */
function statusCard(host, workers, layout) {
  var head = [
    ui.text(tr(host, "team.overview.statusTitle", "Worker status"), { key: "team-status-title", size: 13, weight: "semibold", color: "text-strong" }),
    ui.badge({ key: "team-status-scope", text: tr(host, "team.overview.thisSession", "This session"), variant: "subtle" })
  ];
  return teamCards.card("team-status-card", [
    ui.row({ key: "team-status-head", gap: 6, align: "center", wrap: true, w: "full", minW: 0 }, head),
    teamDonut.renderDonut(host, teamData.summarizeWorkers(workers), layout),
    activityChart(host, host.state)
  ]);
}

/** @param {string} status @returns {"success" | "danger" | "warning" | "subtle"} */
function statusVariant(status) {
  var lower = String(status || "").toLowerCase();
  if (/error|failed|blocked|interrupt/.test(lower)) return "danger";
  if (/active|running|working|queued/.test(lower)) return "success";
  if (/wait|pause|stalled|loop/.test(lower)) return "warning";
  return "subtle";
}

/** @param {any} host @param {any} worker @param {number} index @returns {any} */
function activeRow(host, worker, index) {
  var seat = teamSeat.isSeat(worker.roleId);
  var label = seat ? roleLabel(host, worker) : String(worker.label || worker.id);
  var status = String(worker.status || "active");
  var selected = host.state.teamSelection && host.state.teamSelection.id === worker.id;
  /** @type {any[]} */
  var summary = [ui.row({ key: "worker-head-" + index, gap: 6, align: "center", w: "full", minW: 0 }, [
    ui.icon(statusVariant(status) === "success" ? "status-active" : "status", { key: "worker-icon-" + index, size: 16 }),
    clippedText("worker-label-" + index, label, { size: 13, weight: "medium", color: "text-strong", help: label }),
    ui.badge({ key: "worker-status-" + index, text: teamCards.capText(status, 18), help: status, variant: statusVariant(status) })
  ])];
  if (seat) summary.push.apply(summary, teamSeat.seatNodes(ui, clippedText, host.t, worker, "worker-" + index, { role: true, model: true }));
  else if (worker.roleId) summary.push(ui.row({ key: "worker-meta-" + index, gap: 4, wrap: true, w: "full", minW: 0 }, [
    ui.badge({ key: "worker-role-" + index, text: teamCards.capText(roleLabel(host, worker), 28), help: worker.roleId, variant: "accent" })
  ]));
  if (worker.task) summary.push(clippedText("worker-task-" + index, worker.task, { size: 12, help: worker.task }, STACKED));
  var child = String(worker.childSessionId || worker.childSessionID || "");
  /** @type {any[]} */
  var actions = [ui.button({
    key: "worker-inspect-" + index, text: tr(host, "team.graph.inspect", "Inspect"), icon: "eye", size: "small", variant: "ghost",
    onPress: function () { teamCards.openInspect(host, worker.id, label); }
  })];
  if (child) actions.push(ui.button({
    key: "worker-subagent-" + index, text: tr(host, "team.trajectory.openSubagent", "Open Subagent"), icon: "branch", size: "small", variant: "ghost",
    onPress: function () { teamCards.openSubagent(host, child); }
  }));
  return teamCards.miniCard("worker-" + index, [
    ui.col({
      key: "team-active-run-" + index, gap: 4, w: "full", minW: 0, clip: true, radius: 6,
      role: "button", focusable: true, cursor: "pointer", hover: "surface-hover", label: label,
      onPress: function () { selectWorker(host, worker.id); }
    }, summary),
    teamCards.workerTelemetryRow(host, worker, index),
    ui.row({ key: "worker-actions-" + index, gap: 4, wrap: true, w: "full", minW: 0 }, actions)
  ], { gap: 4, border: selected ? "accent" : "border-weak" });
}

/** @param {any} host @param {string} sessionId @param {any[]} workers @returns {any} */
function activeCard(host, sessionId, workers) {
  var state = host.state;
  var active = workers.filter(function (worker) {
    var bucket = teamData.bucketOf(worker);
    // Stalled, looping and watchdog-interrupted runs still need eyes; plain failures are not active work.
    return bucket === "running" || bucket === "waiting" ||
      (bucket === "attention" && (worker.phase === "running" || teamCards.telemetryOf(worker).signal === "interrupted"));
  }).sort(function (a, b) { return BUCKET_ORDER[teamData.bucketOf(a)] - BUCKET_ORDER[teamData.bucketOf(b)]; });
  /** @type {any[]} */
  var children = [ui.row({ key: "team-workers-head", gap: 8, align: "center", wrap: true, w: "full", minW: 0 }, [
    ui.text(tr(host, "team.activeWorkers", "Active workers"), { key: "team-workers-label", size: 13, weight: "semibold", color: "text-strong" }),
    ui.badge({ key: "team-workers-count", text: tr(host, "worker.active", "{{count}} active", { count: active.length }), variant: active.length ? "success" : "subtle" }),
    ui.button({
      key: "team-refresh", text: tr(host, "status.refresh", "Refresh"), icon: "refresh", size: "small", variant: "ghost", loading: Boolean(state.loading),
      onPress: async function () { if (typeof host.refresh === "function") await host.refresh(sessionId); }
    })
  ])];
  if (!active.length) {
    children.push(ui.text(tr(host, "team.noWorkers", "No workers are running right now."), { key: "workers-empty", size: 12, color: "text-weak", w: "full", minW: 0 }));
  }
  active.slice(0, MAX_ACTIVE).forEach(function (worker, index) { children.push(activeRow(host, worker, index)); });
  if (active.length > MAX_ACTIVE) {
    children.push(ui.button({
      key: "team-active-more", text: tr(host, "preview.analysis.more", "+{{count}} more", { count: active.length - MAX_ACTIVE }), icon: "task", size: "small", variant: "ghost",
      onPress: function () {
        state.teamView = "queue";
        state.teamQueueLane = "running";
        teamCards.safeFire(host);
      }
    }));
  }
  return teamCards.card("team-workers-col", children);
}

/** @param {any} worker @returns {number} */
function finishedAt(worker) {
  var time = teamData.parseTimestamp(worker.endedAt || worker.updatedAt);
  return Number.isFinite(time) ? time : 0;
}

/** @param {any} host @param {any[]} workers @returns {any} null without a real result or synthesis */
function resultCard(host, workers) {
  var state = host.state;
  var latest = workers.filter(function (worker) { return worker.resultExcerpt && teamData.bucketOf(worker) === "completed"; })
    .sort(function (a, b) { return finishedAt(b) - finishedAt(a); })[0];
  var decision = state.creativeLabDecision;
  if (decision && latest && finishedAt(latest) > (teamData.parseTimestamp(decision.updatedAt) || Infinity)) decision = null;
  if (!decision && !latest) return null;
  var title = decision ? tr(host, "team.lab.synthesis", "Chair synthesis") : tr(host, "team.inspector.result", "Result");
  var source = decision ? decision.title || decision.path : roleLabel(host, latest);
  var excerpt = teamCards.capText(String(decision ? decision.excerpt : latest.resultExcerpt).replace(/\s+/g, " ").trim(), EXCERPT_MAX);
  return teamCards.card("team-result-card", [
    ui.row({ key: "team-result-head", gap: 6, align: "center", w: "full", minW: 0 }, [
      ui.icon(decision ? "sparkles" : "circle-check", { key: "team-result-icon", size: 14 }),
      clippedText("team-result-title", title, { size: 13, weight: "semibold", color: "text-strong" }),
      decision && decision.hasRecommendation ? ui.badge({ key: "team-result-recommendation", text: tr(host, "team.lab.recommendation", "Recommendation"), variant: "accent" }) : null
    ]),
    clippedText("team-result-source", source, { size: 11, color: "text-weak", help: source }, STACKED),
    excerpt ? ui.text(excerpt, { key: "team-result-excerpt", size: 12, color: "text-strong", w: "full", minW: 0 }) : null
  ], {
    gap: 4, role: "button", focusable: true, cursor: "pointer", hover: "surface-hover", label: title + ": " + source,
    onPress: function () {
      if (!decision) return selectWorker(host, latest.id);
      state.teamView = "lab";
      state.labDetailId = "synthesis";
      teamCards.safeFire(host);
    }
  });
}

module.exports = { statusCard: statusCard, activeCard: activeCard, resultCard: resultCard };
