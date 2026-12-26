"use strict";
// Team module: Overview workspace (KPIs, pipeline, workers, activity, roles) and view routing.
var ui = require("@opencode/ui");
var helpers = require("../rpc-helpers.js");
var projectScope = require("../shell/project-scope.js");
var teamCards = require("./team-cards.js");
var teamFlow = require("./team-flow-canvas.js");
var teamTaskgraph = require("./team-taskgraph.js");
var teamTrajectory = require("./team-trajectory.js");
var teamQueue = require("./team-queue.js");
var teamEnvironment = require("./team-environment.js");
var teamSeat = require("./team-seat.js");
/** @type {string[]} */
var CANONICAL_ROLE_IDS = ["creative-director", "brand-strategist", "copywriter", "art-director", "motion-designer", "brand-guardian"];
var STACKED = { grow: 0, w: "full" };
/** @param {any} host @param {string} key @param {any} [args] @param {string} [fallback] @returns {string} */
function safeT(host, key, args, fallback) {
  var raw = ""; try { if (host && typeof host.t === "function") raw = String(args === undefined ? host.t(key) : host.t(key, args)); } catch (ignored) { raw = ""; }
  if ((!raw || raw === key) && fallback !== undefined) return String(fallback);
  return raw || String(fallback !== undefined ? fallback : key);
}
/** @param {any} host @param {any} role @param {number} index @returns {any} */
function roleRow(host, role, index) {
  var custom = Boolean(role.custom), label = String(role.label || role.id || ""), id = String(role.id || "");
  /** @type {any[]} */
  var trailing = [];
  if (custom) trailing.push(ui.badge({ key: "role-custom-badge-" + index, text: safeT(host, "team.customRoles"), variant: "accent" }));
  if (role.disabled) trailing.push(ui.badge({ key: "role-disabled-badge-" + index, text: safeT(host, "team.disabled"), variant: "subtle" }));
  return ui.row({
    key: "role-row-" + index, gap: 8, align: "center", wrap: true, w: "full", minW: 0, clip: true,
    fill: "surface-2", border: "border-weak", radius: 8, pad: 8
  }, [
    ui.icon(custom ? "sparkles" : "brain", { key: "role-icon-" + index, size: 16 }),
    teamCards.clippedText("role-label-" + index, label, { size: 13, weight: "medium", color: "text-strong", help: label }),
    id && id !== label ? teamCards.clippedText("role-id-" + index, id, { size: 11, mono: true, color: "text-weak", help: id }) : null,
    trailing.length ? ui.row({ key: "role-badges-" + index, gap: 4, wrap: true, minW: 0 }, trailing) : null
  ]);
}
/** @param {any} host @param {string} sessionId @param {any} [layout] @returns {any} */
function effortSelector(host, sessionId, layout) {
  var state = host.state || {};
  /** @type {any} */
  var props = {
    key: "team-effort", value: state.effortMode, showLabels: true,
    items: helpers.EFFORT_MODES.map(function (/** @type {string} */ mode) { return { id: mode, label: safeT(host, "effort." + mode) }; }),
    onChange: async function (/** @type {any} */ event) {
      var mode = event && event.value ? String(event.value) : "";
      if (mode && typeof host.setEffortMode === "function") await host.setEffortMode(sessionId, mode);
    }
  };
  if (layout && (layout.isCompact || layout.width < 440)) props.w = "full";
  return teamCards.card("team-effort-col", [
    ui.text(safeT(host, "effort.label"), { key: "team-effort-label", size: 13, weight: "semibold", color: "text-strong" }),
    ui.segmented(props),
    state.appliedModel
      ? teamCards.clippedText("team-effort-model", state.appliedModel, { size: 11, mono: true, color: "text-weak", help: state.appliedModel }, STACKED)
      : null
  ]);
}
/** @param {any} state @returns {any[]} */
function workerEntries(state) {
  var details = state && Array.isArray(state.workerDetails) ? state.workerDetails : [];
  if (details.length) return details;
  var active = state && Array.isArray(state.activeWorkers) ? state.activeWorkers : [];
  return active.map(function (/** @type {any} */ row) {
    if (typeof row === "string") return { id: row, label: row, status: "active" };
    var worker = row && typeof row === "object" ? row : {};
    return Object.assign({}, worker, {
      id: String(worker.id || worker.workerId || worker.label || ""), label: String(worker.label || worker.name || worker.id || ""),
      role: String(worker.role || worker.roleId || ""), status: String(worker.status || worker.state || "active")
    });
  });
}
/** @param {any} state @returns {number} */
function workerCount(state) {
  if (state && Array.isArray(state.workerDetails) && state.workerDetails.length) return state.workerDetails.length;
  return state && Array.isArray(state.activeWorkers) ? state.activeWorkers.length : 0;
}
/** @param {any} host @param {string} childId @returns {any} */
function openSubagent(host, childId) {
  if (!childId) return null;
  if (typeof host.openSubagentSession === "function") { try { return host.openSubagentSession(childId); } catch (ignored) { /* fall through */ } }
  try { var tabs = typeof host.svc === "function" ? host.svc("Tabs") : null; if (tabs && typeof tabs.Open === "function") return tabs.Open({ sessionId: childId, focus: true }); } catch (ignored) { /* Tabs unavailable */ }
  return null;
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
function workerRow(host, worker, index) {
  var item = worker && typeof worker === "object" ? worker : { id: String(worker || ""), label: String(worker || "") };
  var id = String(item.id || item.workerId || item.label || ""), label = String(item.label || item.name || id || safeT(host, "team.trajectory.kind.worker", undefined, "Worker"));
  var role = String(item.roleId || item.role || ""), status = String(item.status || item.state || "active");
  var child = String(item.childSessionID || item.childSessionId || "");
  var started = String(item.startedAt || item.updatedAt || ""), task = String(item.taskSummary || item.task || item.description || "");
  var isSeat = teamSeat.isSeat(role);
  if (isSeat) label = teamSeat.seatMeta(host.t, item).label;
  /** @type {any[]} */
  var actions = [ui.button({ key: "worker-inspect-" + index, text: safeT(host, "team.graph.inspect", undefined, "Inspect"), icon: "eye", size: "small", variant: "ghost",
    onPress: function () { if (typeof host.openInspect === "function") host.openInspect({ kind: "worker", workerId: id, label: label }); } })];
  if (child) actions.push(ui.button({ key: "worker-subagent-" + index, text: safeT(host, "team.trajectory.openSubagent", undefined, "Open Subagent"), icon: "branch", size: "small", variant: "ghost",
    onPress: function () { openSubagent(host, child); } }));
  /** @type {any[]} */
  var children = [ui.row({ key: "worker-head-" + index, gap: 6, align: "center", w: "full", minW: 0 }, [
    ui.icon(statusVariant(status) === "success" ? "status-active" : "status", { key: "worker-icon-" + index, size: 16 }),
    teamCards.clippedText("worker-label-" + index, label, { size: 13, weight: "medium", color: "text-strong", help: label }),
    ui.badge({ key: "worker-status-" + index, text: teamCards.capText(status, 18), help: status, variant: statusVariant(status) })
  ])];
  if (isSeat) children.push.apply(children, teamSeat.seatNodes(ui, teamCards.clippedText, host.t, item, "worker-" + index, { role: true, model: true }));
  else if (role) children.push(ui.row({ key: "worker-meta-" + index, gap: 4, wrap: true, w: "full", minW: 0 }, [
    ui.badge({ key: "worker-role-" + index, text: teamCards.capText(role, 28), help: role, variant: "accent" })
  ]));
  if (task) children.push(teamCards.clippedText("worker-task-" + index, task, { size: 12, help: task }, STACKED));
  var telemetry = teamCards.workerTelemetryRow(host, item, index);
  if (telemetry) children.push(telemetry);
  if (started) children.push(teamCards.clippedText("worker-started-" + index, safeT(host, "team.started", undefined, "Started") + ": " + started,
    { size: 11, mono: true, color: "text-weak", selectable: true }, STACKED));
  children.push(ui.row({ key: "worker-actions-" + index, gap: 4, wrap: true, w: "full", minW: 0 }, actions));
  return teamCards.miniCard("worker-" + index, children, { gap: 4 });
}
/** @param {string} raw @returns {string} */
function shortTime(raw) {
  var parsed = teamCards.parseTimestamp(raw);
  if (!Number.isFinite(parsed)) return teamCards.capText(raw, 16);
  var date = new Date(parsed);
  /** @param {number} value @returns {string} */
  function two(value) { return (value < 10 ? "0" : "") + value; }
  return two(date.getMonth() + 1) + "-" + two(date.getDate()) + " " + two(date.getHours()) + ":" + two(date.getMinutes());
}
/** @param {any} host @param {string} sessionId @param {any} entry @param {number} index @returns {any} */
function activityRow(host, sessionId, entry, index) {
  var item = entry && typeof entry === "object" ? entry : { text: String(entry || "") };
  var kind = String(item.kind || "info").toLowerCase();
  var text = String(item.label || item.text || item.message || item.summary || item.title || kind);
  var rawPath = String(item.path || item.assetPath || "");
  var path = rawPath ? projectScope.relativizePath(host && host.state ? host.state : {}, rawPath) : "";
  var timestamp = String(item.timestamp || item.time || item.at || item.createdAt || "");
  var icon = kind === "delegation" ? "brain" : kind === "export" ? "download" : kind === "effort" ? "sliders" : kind === "preview" ? "eye" : "clock";
  /** @type {any[]} */
  var top = [
    ui.icon(icon, { key: "activity-icon-" + index, size: 14 }),
    teamCards.clippedText("activity-text-" + index, text, { size: 12, weight: "medium", color: "text-strong", help: text }),
    ui.badge({
      key: "activity-kind-" + index, text: teamCards.capText(kind, 14),
      variant: kind === "export" ? "success" : kind === "delegation" || kind === "effort" ? "accent" : "subtle"
    })
  ];
  if (path) top.push(ui.button({
    key: "activity-" + index, text: safeT(host, "team.open", undefined, "Open"), icon: "eye", size: "small", variant: "ghost",
    label: safeT(host, "team.openActivityPreview", undefined, "Open in Stage Preview") + ": " + path,
    onPress: async function () { if (typeof host.requestOpen === "function") await host.requestOpen({ sessionId: sessionId, path: path, mode: "studio" }); }
  }));
  var children = [ui.row({ key: "activity-top-" + index, gap: 6, align: "center", w: "full", minW: 0 }, top)];
  if (path || timestamp) children.push(ui.row({ key: "activity-meta-" + index, gap: 6, align: "center", w: "full", minW: 0 }, [
    path ? teamCards.clippedText("activity-path-" + index, path, { size: 11, mono: true, color: "text-weak", selectable: true, help: path }) : null,
    timestamp ? ui.text(shortTime(timestamp), { key: "activity-time-" + index, size: 10, mono: true, color: "text-weak", noWrap: true, shrink: false, help: timestamp }) : null
  ]));
  return ui.col({ key: "activity-row-" + index, w: "full", minW: 0, clip: true, fill: "surface-2", radius: 8, pad: 6, gap: 4 }, children);
}
/** @param {any} host @param {string} sessionId @param {any} state @returns {any} */
function activityFeed(host, sessionId, state) {
  var rawActivity = state && Array.isArray(state.activity) ? state.activity : [];
  var activeProject = projectScope.normalizeScope(state && state.activeProject);
  var activity = activeProject === "all" ? rawActivity : rawActivity.filter(function (/** @type {any} */ entry) {
    var item = entry && typeof entry === "object" ? entry : {};
    var rawPath = String(item.path || item.assetPath || "");
    if (!rawPath) return true;
    return projectScope.pathInScope(state, rawPath);
  });
  /** @type {any[]} */
  var children = [ui.row({ key: "team-activity-head", gap: 8, align: "center", wrap: true, w: "full", minW: 0 }, [
    ui.text(safeT(host, "team.activity", undefined, "Production activity"), { key: "team-activity-label", size: 13, weight: "semibold", color: "text-strong" }),
    ui.badge({ key: "team-activity-count", text: String(activity.length), variant: "subtle" })
  ])];
  if (!activity.length) {
    children.push(ui.text(safeT(host, "team.noActivity", undefined, "No production activity yet."), { key: "team-activity-empty", size: 12, color: "text-weak" }));
  } else if (ui && typeof ui.virtualList === "function") {
    var version = String(activity.length) + "|" + String(state.refreshedAt || 0) + "|" + activity.map(function (/** @type {any} */ entry, /** @type {number} */ index) {
      return entry && (entry.id || entry.timestamp || entry.label || entry.text) || index;
    }).join("~");
    children.push(ui.virtualList({ key: "team-activity-list", w: "full", minW: 0, count: activity.length, estimatedRowHeight: 64, version: version, scrollY: false, gap: 4,
      rowKey: function (/** @type {number} */ index) { var entry = activity[index]; return entry && entry.id ? String(entry.id) : "activity-" + index; },
      renderRow: function (/** @type {number} */ index) { return activityRow(host, sessionId, activity[index], index); } }));
  } else {
    children.push(ui.col({ key: "team-activity-list", w: "full", minW: 0, gap: 4 }, activity.map(function (/** @type {any} */ entry, /** @type {number} */ index) {
      return activityRow(host, sessionId, entry, index);
    })));
  }
  return teamCards.card("team-activity-col", children);
}
/**
 * Render the Team tab for a session.
 * @param {any} view render View (Handler/Memo)
 * @param {any} host studio host from studio-host.createHost
 * @param {string} sessionId routed session id
 * @param {any} [layout] layout props
 * @returns {any}
 */
function renderTeam(view, host, sessionId, layout) {
  var state = host.state || {};
  var compact = Boolean(layout && layout.isCompact);
  var teamView = teamCards.teamViewOf(state);
  /** @type {any[]} */
  var headerChildren = [
    ui.text(safeT(host, "team.title"), { key: "team-heading", size: 15, weight: "semibold", color: "text-strong" }),
    projectScope.scopeBadge(host, state, "team-project-badge")
  ];
  if (state.stale === true) {
    headerChildren.push(ui.badge({ key: "team-stale-badge", text: safeT(host, "team.toolHealth.stale", undefined, "Stale"), variant: "warning", icon: "warning" }));
  }
  var headerRow = ui.row({ key: "team-header", gap: 6, align: "center", wrap: true, w: "full", minW: 0 }, headerChildren);
  var viewRow = ui.row({ key: "team-view-row", gap: 6, align: "center", wrap: true, w: "full", minW: 0 }, [teamCards.viewSwitcher(host, state, layout)]);
  if (teamView !== "overview") {
    var pane = teamView === "graph"
      ? teamTaskgraph.renderTaskGraph(host, sessionId, layout)
      : teamView === "timeline"
        ? teamTrajectory.renderTrajectory(host, sessionId, layout)
        : teamQueue.renderQueue(host, sessionId, layout);
    return ui.col({ key: "team-root", w: "full", minW: 0, gap: compact ? 10 : 14, pad: compact ? 8 : 12 }, [headerRow, viewRow, pane]);
  }
  var serverRoles = Array.isArray(state.roles) ? state.roles : [];
  /** @type {any[]} */
  var roleRows = [];
  /** @type {any[]} */
  var customRows = [];
  var rolesUnavailable = !serverRoles.length && Boolean(state.error);
  if (rolesUnavailable) {
    roleRows.push(teamCards.card("team-offline-card", [
      ui.row({ key: "team-offline-head", gap: 8, align: "center", wrap: true }, [
        ui.icon("warning", { key: "team-offline-icon", size: 16 }),
        ui.text(safeT(host, "team.offlineTitle"), { key: "team-offline-title", size: 13, weight: "semibold", color: "text-strong" })
      ]),
      ui.text(safeT(host, "team.offlineBody"), { key: "team-offline-body", size: 12, color: "text-weak" }),
      ui.text(state.error, { key: "team-offline-detail", size: 12, color: "text-weak" }),
      ui.button({
        key: "team-offline-retry", text: safeT(host, "status.retry"), icon: "refresh", size: "small", variant: "ghost", loading: Boolean(state.loading),
        onPress: async function () { if (typeof host.refresh === "function") await host.refresh(sessionId); }
      })
    ]));
  } else if (!serverRoles.length) {
    CANONICAL_ROLE_IDS.forEach(function (/** @type {string} */ id, /** @type {number} */ index) {
      var key = helpers.ROLE_I18N_KEYS[id];
      var label = key ? safeT(host, key) : id;
      roleRows.push(ui.row({
        key: "role-fallback-" + id, gap: 8, align: "center", w: "full", minW: 0, clip: true,
        fill: "surface-2", border: "border-weak", radius: 8, pad: 8
      }, [
        ui.icon("brain", { key: "role-icon-fallback-" + index, size: 16 }),
        teamCards.clippedText("role-label-fallback-" + index, label, { size: 13, weight: "medium", color: "text-strong", help: label }),
        teamCards.clippedText("role-id-fallback-" + index, id, { size: 11, mono: true, color: "text-weak", help: id })
      ]));
    });
  } else {
    serverRoles.forEach(function (/** @type {any} */ role, /** @type {number} */ index) {
      if (role && role.custom) customRows.push(roleRow(host, role, index)); else roleRows.push(roleRow(host, role || {}, index));
    });
  }
  var workers = workerEntries(state);
  var workerRows = workers.map(function (/** @type {any} */ worker, /** @type {number} */ index) { return workerRow(host, worker, index); });
  var count = workers.length;
  var roleCols = layout && (layout.isCompact || layout.width < 480) ? 1 : 2;
  var rolesSection = teamCards.disclosureCard(host, state, {
    key: "team-roles-col", sectionId: "roles", icon: "brain", title: safeT(host, "team.roles"),
    badgeText: rolesUnavailable ? "" : String(roleRows.length + customRows.length), defaultOpen: rolesUnavailable,
    renderBody: function () {
      /** @type {any[]} */
      var body = [];
      if (rolesUnavailable) body = roleRows.slice();
      else if (roleRows.length) body.push(teamCards.grid("team-roles-grid", roleCols, roleRows));
      if (customRows.length) {
        body.push(ui.text(safeT(host, "team.customRoles"), { key: "team-custom-heading", size: 13, weight: "semibold", color: "text-strong", pt: 6 }));
        body.push(teamCards.grid("team-custom-grid", roleCols, customRows));
      }
      return body;
    }
  });
  var workersChildren = [
    ui.row({ key: "team-workers-head", gap: 8, align: "center", wrap: true, w: "full", minW: 0 }, [
      ui.text(safeT(host, "team.activeWorkers"), { key: "team-workers-label", size: 13, weight: "semibold", color: "text-strong" }),
      ui.badge({ key: "team-workers-count", text: safeT(host, "worker.active", { count: count }), variant: count ? "success" : "subtle" }),
      ui.button({
        key: "team-refresh", text: safeT(host, "status.refresh"), icon: "refresh", size: "small", variant: "ghost", loading: Boolean(state.loading),
        onPress: async function () { if (typeof host.refresh === "function") await host.refresh(sessionId); }
      })
    ])
  ].concat(workerRows.length ? workerRows : [ui.text(safeT(host, "team.noWorkers"), { key: "workers-empty", size: 13, color: "text-weak" })]);
  // Without a measured width only the stacked diagram is certain not to overflow.
  var flowCompact = !layout || compact || layout.width < 660;
  return ui.col({ key: "team-root", w: "full", minW: 0, gap: compact ? 8 : 10, pad: compact ? 8 : 12 }, [
    headerRow,
    viewRow,
    teamEnvironment.kpiStrip(host, state, count),
    teamFlow.renderAgencyFlow(host, state, flowCompact),
    teamCards.card("team-workers-col", workersChildren),
    effortSelector(host, sessionId, layout),
    teamEnvironment.mcpCard(host, state, layout),
    teamEnvironment.brandCard(host, state),
    activityFeed(host, sessionId, state),
    rolesSection,
    teamEnvironment.environmentSection(host, state),
    teamEnvironment.recentSection(host, sessionId, state),
    state.error && !rolesUnavailable ? ui.text(state.error, { key: "team-error", size: 12, color: "text-weak" }) : null
  ]);
}
/** @param {any} registry @param {any} host @returns {any} */
function registerTeamModule(registry, host) {
  if (!registry) return null;
  var handle = null;
  if (typeof registry.registerTab === "function") {
    handle = registry.registerTab({
      id: "team", order: 40, icon: "brain", titleKey: "tab.team",
      badge: function (/** @type {any} */ ctx) {
        var target = ctx && ctx.state ? ctx : host;
        var count = workerCount(target && target.state ? target.state : {});
        return count > 0 ? safeT(target, "worker.active", { count: count }) : "";
      },
      render: function (/** @type {any} */ view, /** @type {any} */ ctx, /** @type {string} */ sessionId, /** @type {any} */ layout) {
        return renderTeam(view, ctx && ctx.state ? ctx : host, sessionId, layout);
      }
    });
  }
  if (typeof registry.registerStatusProvider === "function") {
    registry.registerStatusProvider({
      id: "team-health", order: 40,
      provide: function (/** @type {any} */ ctx) {
        var target = ctx && (ctx.state || typeof ctx.t === "function") ? ctx : host;
        var state = target && target.state ? target.state : {};
        /** @type {any[]} */
        var items = [];
        var count = workerCount(state);
        if (count > 0) items.push({ id: "team-workers", text: safeT(target, "worker.active", { count: count }), variant: "success" });
        var health = teamEnvironment.toolHealthSnapshot(state);
        if (health.stale) items.push({ id: "team-stale", text: safeT(target, "team.toolHealth.stale", undefined, "Stale"), variant: "warning" });
        return items;
      }
    });
  }
  return handle;
}
module.exports = { renderTeam: renderTeam, registerTeamModule: registerTeamModule };
