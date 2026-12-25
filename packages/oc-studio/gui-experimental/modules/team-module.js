"use strict";
// Team module: roles, structured workers, production activity, tool health, effort and config.
var ui = require("@opencode/ui");
var helpers = require("../rpc-helpers.js");
var projectScope = require("../shell/project-scope.js");
var teamCards = require("./team-cards.js");
var teamFlow = require("./team-flow-canvas.js");
var teamTaskgraph = require("./team-taskgraph.js");
var teamTrajectory = require("./team-trajectory.js");
var teamQueue = require("./team-queue.js");
/** @type {string[]} */
var CANONICAL_ROLE_IDS = ["creative-director", "brand-strategist", "copywriter", "art-director", "motion-designer", "brand-guardian"];
/** @param {any} host @param {string} key @param {any} [args] @param {string} [fallback] @returns {string} */
function safeT(host, key, args, fallback) {
  var raw = ""; try { if (host && typeof host.t === "function") raw = String(args === undefined ? host.t(key) : host.t(key, args)); } catch (ignored) { raw = ""; }
  if ((!raw || raw === key) && fallback !== undefined) return String(fallback);
  return raw || String(fallback !== undefined ? fallback : key);
}
/** @param {any} host @param {string} text @param {boolean} [mono] @param {string} [key] @returns {any} */
function configRow(host, text, mono, key) {
  return ui.text(text, { key: key || "team-config-value", size: 12, mono: Boolean(mono), selectable: true, truncate: true });
}
/** @param {any} host @param {any} role @param {number} index @returns {any} */
function roleRow(host, role, index) {
  var custom = Boolean(role.custom), label = String(role.label || role.id || ""), id = String(role.id || "");
  /** @type {any[]} */
  var trailing = [];
  if (custom) trailing.push(ui.badge({ key: "role-custom-badge-" + index, text: safeT(host, "team.customRoles"), variant: "accent" }));
  if (role.disabled) trailing.push(ui.badge({ key: "role-disabled-badge-" + index, text: safeT(host, "team.disabled"), variant: "subtle" }));
  return ui.row({
    key: "role-row-" + index,
    gap: 8,
    align: "center",
    wrap: true,
    fill: "surface-2",
    border: "border-weak",
    radius: 8,
    pad: 8
  }, [
    ui.icon(custom ? "sparkles" : "brain", { key: "role-icon-" + index, size: 16 }),
    ui.text(label, { key: "role-label-" + index, size: 13, weight: "medium", color: "text-strong", grow: 1, truncate: true }),
    id && id !== label ? ui.text(id, { key: "role-id-" + index, size: 11, mono: true, color: "text-weak", truncate: true }) : null,
    trailing.length ? ui.row({ key: "role-badges-" + index, gap: 4 }, trailing) : null
  ]);
}
/** @param {any} host @param {string} sessionId @returns {any} */
function effortSelector(host, sessionId) {
  var state = host.state || {};
  return teamCards.card("team-effort-col", [
    ui.text(safeT(host, "effort.label"), { key: "team-effort-label", size: 13, weight: "semibold", color: "text-strong" }),
    ui.segmented({
      key: "team-effort", value: state.effortMode, showLabels: true,
      items: helpers.EFFORT_MODES.map(function (/** @type {string} */ mode) { return { id: mode, label: safeT(host, "effort." + mode) }; }),
      onChange: async function (/** @type {any} */ event) {
        var mode = event && event.value ? String(event.value) : "";
        if (mode && typeof host.setEffortMode === "function") await host.setEffortMode(sessionId, mode);
      }
    }),
    state.appliedModel
      ? ui.text(state.appliedModel, { key: "team-effort-model", size: 12, mono: true, truncate: true, color: "text-weak" })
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
  /** @type {any[]} */
  var actions = [ui.button({ key: "worker-inspect-" + index, text: safeT(host, "team.graph.inspect", undefined, "Inspect"), icon: "eye", size: "small", variant: "ghost",
    onPress: function () { if (typeof host.openInspect === "function") host.openInspect({ kind: "worker", workerId: id, label: label }); } })];
  if (child) actions.push(ui.button({ key: "worker-subagent-" + index, text: safeT(host, "team.trajectory.openSubagent", undefined, "Open Subagent"), icon: "branch", size: "small", variant: "ghost",
    onPress: function () { openSubagent(host, child); } }));
  /** @type {any[]} */
  var children = [ui.row({ key: "worker-head-" + index, gap: 6, align: "center", wrap: true }, [
    ui.icon(statusVariant(status) === "success" ? "status-active" : "status", { key: "worker-icon-" + index, size: 16 }),
    ui.text(label, { key: "worker-label-" + index, size: 13, weight: "medium", grow: 1, truncate: true, color: "text-strong" }),
    role ? ui.badge({ key: "worker-role-" + index, text: role, variant: "accent" }) : null,
    ui.badge({ key: "worker-status-" + index, text: status, variant: statusVariant(status) })
  ])];
  if (task) children.push(ui.text(task, { key: "worker-task-" + index, size: 12, truncate: true }));
  var telemetry = teamCards.workerTelemetryRow(host, item, index);
  if (telemetry) children.push(telemetry);
  if (started) children.push(ui.text(safeT(host, "team.started", undefined, "Started") + ": " + started, { key: "worker-started-" + index, size: 11, mono: true, truncate: true, selectable: true }));
  children.push(ui.row({ key: "worker-actions-" + index, gap: 4, wrap: true }, actions));
  return teamCards.miniCard("worker-" + index, children, { gap: 4 });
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
  var body = path
    ? ui.button({ key: "activity-" + index, text: text, label: safeT(host, "team.openActivityPreview", undefined, "Open in Stage Preview") + ": " + path,
      icon: icon, size: "small", variant: "ghost",
      onPress: async function () { if (typeof host.requestOpen === "function") await host.requestOpen({ sessionId: sessionId, path: path, mode: "studio" }); } })
    : ui.row({ key: "activity-" + index, gap: 6, align: "center" }, [ui.icon(icon, { key: "activity-icon-" + index, size: 14 }),
      ui.text(text, { key: "activity-text-" + index, size: 12, grow: 1, truncate: true })]);
  /** @type {any[]} */
  var meta = [ui.badge({
    key: "activity-kind-" + index, text: kind, icon: icon,
    variant: kind === "export" ? "success" : kind === "preview" ? "subtle" : kind === "delegation" || kind === "effort" ? "accent" : "subtle"
  })];
  if (path) meta.push(ui.text(path, { key: "activity-path-" + index, size: 11, mono: true, truncate: true, selectable: true }));
  if (timestamp) meta.push(ui.text(timestamp, { key: "activity-time-" + index, size: 10, mono: true, truncate: true }));
  return ui.col({ key: "activity-row-" + index, gap: 3 }, [body, ui.row({ key: "activity-meta-" + index, gap: 4, align: "center", wrap: true }, meta)]);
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
  var children = [ui.row({ key: "team-activity-head", gap: 8, align: "center" }, [
    ui.text(safeT(host, "team.activity", undefined, "Production activity"), { key: "team-activity-label", size: 13, weight: "semibold", color: "text-strong" }),
    ui.badge({ key: "team-activity-count", text: String(activity.length), variant: "subtle" })
  ])];
  if (!activity.length) {
    children.push(ui.text(safeT(host, "team.noActivity", undefined, "No production activity yet."), { key: "team-activity-empty", size: 12, color: "text-weak" }));
  } else if (ui && typeof ui.virtualList === "function") {
    var version = String(activity.length) + "|" + String(state.refreshedAt || 0) + "|" + activity.map(function (/** @type {any} */ entry, /** @type {number} */ index) {
      return entry && (entry.id || entry.timestamp || entry.label || entry.text) || index;
    }).join("~");
    children.push(ui.virtualList({ key: "team-activity-list", count: activity.length, estimatedRowHeight: 52, version: version, scrollY: false, gap: 4,
      rowKey: function (/** @type {number} */ index) { var entry = activity[index]; return entry && entry.id ? String(entry.id) : "activity-" + index; },
      renderRow: function (/** @type {number} */ index) { return activityRow(host, sessionId, activity[index], index); } }));
  } else {
    children.push(ui.col({ key: "team-activity-list", gap: 4 }, activity.map(function (/** @type {any} */ entry, /** @type {number} */ index) {
      return activityRow(host, sessionId, entry, index);
    })));
  }
  return teamCards.card("team-activity-col", children);
}
/** @param {string} status @returns {boolean} */
function isConnectedStatus(status) {
  var value = String(status || "").toLowerCase();
  return !value || /^(connected|ready|ok|active|online|running|healthy)$/.test(value);
}
/** @param {any} state @returns {{ mcpNames: string[], stale: boolean, configLoaded: number, present: boolean }} */
function toolHealthSnapshot(state) {
  var raw = state ? state.toolHealth : null;
  /** @type {string[]} */
  var mcpNames = [];
  var stale = false, configLoaded = null;
  var present = raw !== null && raw !== undefined && !(Array.isArray(raw) && raw.length === 0);
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    stale = Boolean(raw.stale);
    if (typeof raw.configLoaded === "number" && Number.isFinite(raw.configLoaded)) configLoaded = raw.configLoaded;
    (Array.isArray(raw.mcpServers) ? raw.mcpServers : []).forEach(function (/** @type {any} */ server) {
      if (typeof server === "string") { if (server) mcpNames.push(server); return; }
      var name = server && typeof server === "object" ? String(server.name || server.id || "").trim() : "";
      if (name && isConnectedStatus(server.status)) mcpNames.push(name);
    });
  } else if (Array.isArray(raw)) {
    raw.forEach(function (/** @type {any} */ row) {
      var name = row && typeof row === "object" ? String(row.name || row.id || row.label || "").trim() : "";
      if (name && /^oc-/i.test(name) && isConnectedStatus(row.status)) mcpNames.push(name);
    });
  }
  if (configLoaded === null) {
    var paths = state && state.configPaths ? state.configPaths : {};
    var loaded = Array.isArray(paths.loaded) ? paths.loaded : (typeof paths.loaded === "string" && paths.loaded ? [paths.loaded] : []);
    configLoaded = loaded.filter(Boolean).length;
  }
  return { mcpNames: mcpNames, stale: stale, configLoaded: configLoaded, present: present };
}
/** @param {any} host @param {any} state @returns {any} */
function toolHealthStrip(host, state) {
  var snap = toolHealthSnapshot(state);
  if (!snap.present && !snap.mcpNames.length && !(snap.configLoaded > 0)) return null;
  /** @type {any[]} */
  var badges = [];
  var names = snap.mcpNames.join(", ");
  if (names) badges.push(ui.badge({ key: "team-tool-health-mcp", variant: "success", icon: "mcp",
    text: safeT(host, "team.toolHealth.mcp", { count: snap.mcpNames.length, names: names }, "MCP: " + snap.mcpNames.length + " connected (" + names + ")") }));
  else if (snap.present) badges.push(ui.badge({ key: "team-tool-health-mcp", variant: "subtle", icon: "mcp", text: safeT(host, "team.toolHealth.mcpNone", undefined, "MCP: none connected") }));
  badges.push(ui.badge({ key: "team-tool-health-config", variant: "subtle",
    text: safeT(host, "team.toolHealth.config", { count: snap.configLoaded }, "Config: " + snap.configLoaded + " loaded") }));
  if (snap.stale) badges.push(ui.badge({ key: "team-tool-health-stale", variant: "warning", icon: "warning", text: safeT(host, "team.toolHealth.stale", undefined, "Stale") }));
  return ui.col({ key: "team-tool-health-col", gap: 4 }, [
    ui.text(safeT(host, "team.toolHealth", undefined, "Tool & MCP health"), { key: "team-tool-health-label", size: 12, weight: "semibold" }),
    ui.row({ key: "team-tool-health-strip", gap: 4, wrap: true, align: "center" }, badges)
  ]);
}
/** @param {any} host @param {any} state @returns {any} */
function brandSummarySection(host, state) {
  var summary = state && state.brandSummary;
  if (!summary || typeof summary !== "object") return null;
  var profilePath = String(summary.profilePath || "brand/profile.md");
  var hasProfile = Boolean(summary.hasProfile) || (summary.hasProfile === undefined && Boolean(summary.profilePath));
  /** @type {any[]} */
  var meta = [];
  if (summary.brandName) meta.push(ui.badge({ key: "team-brand-name-badge", text: String(summary.brandName), variant: "accent" }));
  return ui.col({ key: "team-brand-kit-col", gap: 4 }, [
    ui.row({ key: "team-brand-kit-head", gap: 6, align: "center", wrap: true }, [
      ui.icon("folder", { key: "team-brand-kit-icon", size: 16 }),
      ui.text(safeT(host, "assets.brandKit", undefined, "Brand Kit"), { key: "team-brand-kit-heading", size: 13, weight: "semibold" })
    ].concat(meta)),
    ui.row({ key: "team-brand-profile-row", gap: 6, align: "center", wrap: true }, [
      ui.text(safeT(host, "team.brandProfile", undefined, "Brand profile") + ":", { key: "team-brand-profile-label", size: 12 }),
      ui.badge({
        key: "team-brand-profile-status",
        text: hasProfile
          ? safeT(host, "team.brandProfileReady", { path: profilePath }, profilePath + " ready")
          : safeT(host, "team.brandProfileMissing", { path: profilePath }, profilePath + " not found"),
        variant: hasProfile ? "success" : "subtle",
        icon: "file-document",
        mono: true
      })
    ])
  ]);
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
  var state = host.state || {}, config = state.configPaths || {}, none = safeT(host, "team.configNone");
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
  var headerRow = ui.row({ key: "team-header", gap: 6, align: "center", wrap: true }, headerChildren);
  var viewRow = ui.row({ key: "team-view-row", gap: 6, align: "center", wrap: true }, [teamCards.viewSwitcher(host, state)]);
  if (teamView !== "overview") {
    var pane = teamView === "graph"
      ? teamTaskgraph.renderTaskGraph(host, sessionId, layout)
      : teamView === "timeline"
        ? teamTrajectory.renderTrajectory(host, sessionId, layout)
        : teamQueue.renderQueue(host, sessionId, layout);
    return ui.col({ key: "team-root", gap: compact ? 10 : 14, pad: compact ? 8 : 12 }, [headerRow, viewRow, pane]);
  }
  var serverRoles = Array.isArray(state.roles) ? state.roles : [];
  /** @type {string[]} */
  var loadedPaths = Array.isArray(config.loaded) ? config.loaded.map(String).filter(Boolean) : typeof config.loaded === "string" && config.loaded ? [config.loaded] : [];
  /** @type {any[]} */
  var roleRows = [];
  /** @type {any[]} */
  var customRows = [];
  var rolesUnavailable = !serverRoles.length && Boolean(state.error);
  if (rolesUnavailable) {
    roleRows.push(teamCards.card("team-offline-card", [
      ui.row({ key: "team-offline-head", gap: 8, align: "center" }, [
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
      roleRows.push(ui.row({
        key: "role-fallback-" + id,
        gap: 8,
        align: "center",
        fill: "surface-2",
        border: "border-weak",
        radius: 8,
        pad: 8
      }, [
        ui.icon("brain", { key: "role-icon-fallback-" + index, size: 16 }),
        ui.text(key ? safeT(host, key) : id, { key: "role-label-fallback-" + index, size: 13, weight: "medium", color: "text-strong", grow: 1, truncate: true }),
        ui.text(id, { key: "role-id-fallback-" + index, size: 11, mono: true, color: "text-weak", truncate: true })
      ]));
    });
  } else {
    serverRoles.forEach(function (/** @type {any} */ role, /** @type {number} */ index) {
      if (role && role.custom) customRows.push(roleRow(host, role, index)); else roleRows.push(roleRow(host, role || {}, index));
    });
  }
  var workers = workerEntries(state);
  var workerRows = workers.map(function (/** @type {any} */ worker, /** @type {number} */ index) { return workerRow(host, worker, index); });
  /** @type {any[]} */
  var recentRows = [];
  var activeProject = projectScope.normalizeScope(state.activeProject);
  (Array.isArray(state.recentPreviews) ? state.recentPreviews : []).forEach(function (/** @type {any} */ entry) {
    if (recentRows.length >= 8) return;
    var item = typeof entry === "string" ? { path: entry } : (entry || {});
    var path = projectScope.relativizePath(state, String(item.path || ""));
    if (!path) return;
    if (activeProject !== "all" && !projectScope.pathInScope(state, path)) return;
    var mode = item.mode ? String(item.mode) : "studio", compareWith = "";
    if (item.compareWith) {
      var candidate = projectScope.relativizePath(state, String(item.compareWith));
      if (candidate && (activeProject === "all" || projectScope.pathInScope(state, candidate))) compareWith = candidate;
    }
    recentRows.push(ui.button({
      key: "recent-" + recentRows.length, text: path, icon: "eye", size: "small", variant: "ghost", label: safeT(host, "team.recentPreviews") + ": " + path,
      onPress: async function () {
        await host.requestOpen({ sessionId: sessionId, path: path, mode: mode, ...(compareWith ? { compareWith: compareWith } : {}) });
      }
    }));
  });
  var count = workers.length;
  var roleCols = layout && layout.isCompact ? 1 : 2;
  /** @type {any[]} */
  var healthParts = [];
  var brandNode = brandSummarySection(host, state);
  if (brandNode) healthParts.push(brandNode);
  var healthNode = toolHealthStrip(host, state);
  if (healthNode) healthParts.push(healthNode);
  var healthCard = healthParts.length ? teamCards.card("team-health-card", healthParts) : null;
  /** @type {any[]} */
  var roleChildren = [
    ui.text(safeT(host, "team.roles"), { key: "team-roles-heading", size: 13, weight: "semibold", color: "text-strong" })
  ];
  if (rolesUnavailable) {
    roleRows.forEach(function (/** @type {any} */ node) { roleChildren.push(node); });
  } else if (roleRows.length) {
    roleChildren.push(teamCards.grid("team-roles-grid", roleCols, roleRows));
  }
  if (customRows.length) {
    roleChildren.push(ui.text(safeT(host, "team.customRoles"), { key: "team-custom-heading", size: 13, weight: "semibold", color: "text-strong", pt: 6 }));
    roleChildren.push(teamCards.grid("team-custom-grid", roleCols, customRows));
  }
  var workersChildren = [
    ui.row({ key: "team-workers-head", gap: 8, align: "center", wrap: true }, [
      ui.text(safeT(host, "team.activeWorkers"), { key: "team-workers-label", size: 13, weight: "semibold", color: "text-strong" }),
      ui.badge({ key: "team-workers-count", text: safeT(host, "worker.active", { count: count }), variant: count ? "success" : "subtle" }),
      ui.button({
        key: "team-refresh", text: safeT(host, "status.refresh"), icon: "refresh", size: "small", variant: "ghost", loading: Boolean(state.loading),
        onPress: async function () { if (typeof host.refresh === "function") await host.refresh(sessionId); }
      })
    ])
  ].concat(workerRows.length ? workerRows : [ui.text(safeT(host, "team.noWorkers"), { key: "workers-empty", size: 13, color: "text-weak" })]);
  return ui.col({ key: "team-root", gap: compact ? 10 : 14, pad: compact ? 8 : 12 }, [
    headerRow,
    viewRow,
    teamFlow.renderAgencyFlow(host, state, compact || Boolean(layout && typeof layout.width === "number" && layout.width < 660)),
    healthCard,
    effortSelector(host, sessionId),
    teamCards.card("team-director-col", [
      ui.row({ key: "team-director-row", gap: 8, align: "center" }, [
        ui.icon("brain", { key: "team-director-icon", size: 16 }),
        ui.text(safeT(host, "team.director"), { key: "team-director-label", size: 13, weight: "semibold", color: "text-strong" })
      ]),
      ui.text(safeT(host, "team.directorVariant") + ": " + (state.resolvedDirectorVariant || none), { key: "team-director-variant", size: 12, selectable: true, color: "text-weak" }),
      ui.text(safeT(host, "team.directorId") + ": " + (state.directorId || none), { key: "team-director-id-text", size: 12, mono: true, selectable: true, truncate: true, color: "text-weak" })
    ]),
    teamCards.card("team-config-col", [
      ui.text(safeT(host, "team.configTitle", undefined, "Configuration"), { key: "team-config-heading", size: 13, weight: "semibold", color: "text-strong" }),
      ui.row({ key: "team-config-global-row", gap: 6 }, [
        ui.text(safeT(host, "team.configGlobal") + ":", { key: "team-config-global-label", size: 12, color: "text-weak" }),
        configRow(host, config.global || none, true, "team-config-global-value")
      ]),
      ui.row({ key: "team-config-project-row", gap: 6 }, [
        ui.text(safeT(host, "team.configProject") + ":", { key: "team-config-project-label", size: 12, color: "text-weak" }),
        configRow(host, config.project || none, true, "team-config-project-value")
      ]),
      ui.col({ key: "team-config-loaded-row", gap: 3 }, [
        ui.text(safeT(host, "team.configLoaded") + ":", { key: "team-config-loaded-label", size: 12, color: "text-weak" }),
        loadedPaths.length ? ui.col({ key: "team-config-loaded-list", gap: 2 }, loadedPaths.map(function (/** @type {string} */ path, /** @type {number} */ index) {
          return configRow(host, path, true, "team-config-loaded-path-" + index);
        })) : configRow(host, none, true, "team-config-loaded-none")
      ]),
      String(state.sharedLibraryDir || "").trim() ? ui.row({ key: "team-config-shared-library-row", gap: 6 }, [
        ui.text(safeT(host, "team.sharedLibraryDir", undefined, "Shared library") + ":", { key: "team-config-shared-library-label", size: 12, color: "text-weak" }),
        configRow(host, String(state.sharedLibraryDir).trim(), true, "team-config-shared-library-value")
      ]) : null
    ]),
    teamCards.card("team-workers-col", workersChildren),
    activityFeed(host, sessionId, state),
    teamCards.card("team-roles-col", roleChildren),
    recentRows.length ? teamCards.card("team-recent-col", [
      ui.text(safeT(host, "team.recentPreviews"), { key: "team-recent-heading", size: 13, weight: "semibold", color: "text-strong" }),
      ui.row({ key: "team-recent-row", gap: 6, wrap: true }, recentRows)
    ]) : null,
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
        var health = toolHealthSnapshot(state);
        if (health.mcpNames.length) items.push({ id: "team-mcp", text: "MCP: " + health.mcpNames.length, variant: "success" });
        if (health.stale) items.push({ id: "team-stale", text: safeT(target, "team.toolHealth.stale", undefined, "Stale"), variant: "warning" });
        return items;
      }
    });
  }
  return handle;
}
module.exports = { renderTeam: renderTeam, registerTeamModule: registerTeamModule };
