"use strict";

// Team setup section: effort, MCP server grid, Brand Kit, roles,
// Director/Configuration and recent previews.

var ui = require("@opencode/ui");
var helpers = require("../rpc-helpers.js");
var projectScope = require("../shell/project-scope.js");
var brandColors = require("./brand-colors.js");
var teamCards = require("./team-cards.js");

var tr = teamCards.tr;
var clippedText = teamCards.clippedText;
var STACKED = { grow: 0, w: "full" };

/** @param {string} status @returns {boolean} */
function isConnectedStatus(status) {
  var value = String(status || "").toLowerCase();
  return !value || /^(connected|ready|ok|active|online|running|healthy)$/.test(value);
}

/** @param {any} state @returns {{ servers: { name: string, status: string }[], connected: string[], stale: boolean, configLoaded: number, present: boolean }} */
function toolHealthSnapshot(state) {
  var raw = state ? state.toolHealth : null;
  /** @type {{ name: string, status: string }[]} */
  var servers = [];
  var stale = false, configLoaded = null;
  var present = raw !== null && raw !== undefined && !(Array.isArray(raw) && raw.length === 0);
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    stale = Boolean(raw.stale);
    if (typeof raw.configLoaded === "number" && Number.isFinite(raw.configLoaded)) configLoaded = raw.configLoaded;
    (Array.isArray(raw.mcpServers) ? raw.mcpServers : []).forEach(function (/** @type {any} */ server) {
      if (typeof server === "string") { if (server) servers.push({ name: server, status: "" }); return; }
      var name = server && typeof server === "object" ? String(server.name || server.id || "").trim() : "";
      if (name) servers.push({ name: name, status: String(server.status || "") });
    });
  } else if (Array.isArray(raw)) {
    raw.forEach(function (/** @type {any} */ row) {
      var name = row && typeof row === "object" ? String(row.name || row.id || row.label || "").trim() : "";
      if (name && /^oc-/i.test(name)) servers.push({ name: name, status: String(row.status || "") });
    });
  }
  if (configLoaded === null) {
    var paths = state && state.configPaths ? state.configPaths : {};
    var loaded = Array.isArray(paths.loaded) ? paths.loaded : (typeof paths.loaded === "string" && paths.loaded ? [paths.loaded] : []);
    configLoaded = loaded.filter(Boolean).length;
  }
  var connected = servers.filter(function (server) { return isConnectedStatus(server.status); }).map(function (server) { return server.name; });
  return { servers: servers, connected: connected, stale: stale, configLoaded: configLoaded, present: present };
}

/** @param {any} summary @returns {{ path: string, ready: boolean }} */
function brandProfile(summary) {
  return {
    path: String(summary.profilePath || "brand/profile.md"),
    ready: Boolean(summary.hasProfile) || (summary.hasProfile === undefined && Boolean(summary.profilePath))
  };
}

/** @param {any} host @param {{ name: string, status: string }} server @param {number} index @returns {any} */
function mcpTile(host, server, index) {
  var status = String(server.status || "").trim();
  var connected = isConnectedStatus(status);
  var connecting = !connected && /^(pending|connecting|starting|initializing|reconnecting|loading)$/i.test(status);
  var needsAuth = !connected && !connecting && /^(needs_auth|needs-auth|auth_required|unauthorized)$/i.test(status);
  var failed = !connected && !connecting && !needsAuth && /error|fail/i.test(status);
  var offline = !connected && !connecting && !needsAuth && !failed && /^(offline|disconnected|stopped|disabled|closed|down)$/i.test(status);
  var text = connected ? tr(host, "team.mcp.status.connected", "Connected")
    : connecting ? tr(host, "team.mcp.status.connecting", "Connecting")
      : needsAuth ? tr(host, "team.mcp.status.needsAuth", "Needs auth")
        : failed ? tr(host, "team.mcp.status.error", "Error")
          : offline ? tr(host, "team.mcp.status.offline", "Offline")
            : tr(host, "team.mcp.status.unknown", "Unknown");
  return teamCards.miniCard("team-mcp-tile-" + index, [
    ui.row({ key: "team-mcp-row-" + index, gap: 6, align: "center", w: "full", minW: 0 }, [
      ui.box({ key: "team-mcp-dot-" + index, w: 7, h: 7, radius: 4, fill: connected ? "status-success" : (connecting || needsAuth) ? "status-warning" : failed ? "status-danger" : "icon-weaker" }),
      clippedText("team-mcp-name-" + index, server.name, { size: 12, weight: "medium", mono: true, color: "text-strong", help: server.name }),
      ui.badge({ key: "team-mcp-status-" + index, text: text, variant: connected ? "success" : (connecting || needsAuth) ? "warning" : failed ? "danger" : "subtle" })
    ])
  ]);
}

/** @param {any} host @param {any} state @param {any} [layout] @returns {any} */
function mcpCard(host, state, layout) {
  var snap = toolHealthSnapshot(state);
  if (!snap.present && !(snap.configLoaded > 0)) return null;
  var count = snap.connected.length;
  var badges = [
    ui.badge({
      key: "team-tool-health-mcp", variant: count ? "success" : "subtle",
      text: count ? tr(host, "team.mcp.summary", "{{count}} connected", { count: count }) : tr(host, "team.mcp.summaryNone", "None connected"),
      help: snap.connected.join(", ")
    }),
    ui.badge({ key: "team-tool-health-config", variant: "subtle", text: tr(host, "team.toolHealth.config", "Config: {{count}} loaded", { count: snap.configLoaded }) })
  ];
  if (snap.stale) badges.push(ui.badge({ key: "team-tool-health-stale", variant: "warning", icon: "warning", text: tr(host, "team.toolHealth.stale", "Stale") }));
  var cols = layout && (layout.isCompact || layout.width < 440) ? 1 : 2;
  return teamCards.card("team-mcp-card", [
    ui.row({ key: "team-mcp-head", justify: "between", align: "center", gap: 6, wrap: true, w: "full", minW: 0 }, [
      ui.row({ key: "team-mcp-head-title", gap: 6, align: "center", shrink: true, minW: 0 }, [
        ui.icon("mcp", { key: "team-mcp-icon", size: 14 }),
        ui.text(tr(host, "team.mcp.title", "MCP Servers"), { key: "team-mcp-title", size: 13, weight: "semibold", color: "text-strong" })
      ]),
      ui.row({ key: "team-mcp-summary", gap: 4, align: "center", wrap: true, minW: 0 }, badges)
    ]),
    snap.servers.length
      ? teamCards.grid("team-mcp-grid", cols, snap.servers.map(function (server, index) { return mcpTile(host, server, index); }))
      : ui.text(tr(host, "team.mcp.empty", "No MCP servers reported yet."), { key: "team-mcp-empty", size: 12, color: "text-weak" })
  ]);
}

/** @param {any} host @param {any} state @returns {any} */
function brandCard(host, state) {
  var summary = state && state.brandSummary;
  if (!summary || typeof summary !== "object") return null;
  var profile = brandProfile(summary);
  var brandName = summary.brandName ? String(summary.brandName) : "";
  return teamCards.card("team-health-card", [
    ui.row({ key: "team-brand-kit-head", gap: 6, align: "center", wrap: true, w: "full", minW: 0 }, [
      ui.icon("folder", { key: "team-brand-kit-icon", size: 14 }),
      ui.text(tr(host, "assets.brandKit", "Brand Kit"), { key: "team-brand-kit-heading", size: 13, weight: "semibold", color: "text-strong" }),
      brandName ? clippedText("team-brand-name-badge", brandName, { size: 11, weight: "medium", color: "text-strong", help: brandName },
        { grow: 0, maxW: 160, fill: "accent-subtle", radius: 8, px: 8, py: 2 }) : null
    ]),
    brandColors.swatchChips(host, summary),
    ui.row({ key: "team-brand-profile-row", gap: 6, align: "center", wrap: true, w: "full", minW: 0 }, [
      ui.badge({
        key: "team-brand-profile-status", icon: "file-document", variant: profile.ready ? "success" : "subtle",
        text: profile.ready ? tr(host, "team.brand.ready", "Ready") : tr(host, "team.brand.missing", "Missing"),
        help: tr(host, "team.brandProfile", "Brand profile")
      }),
      clippedText("team-brand-profile-path", profile.path, { size: 11, mono: true, color: "text-weak", selectable: true, help: profile.path })
    ])
  ]);
}

/** Label above value, so long OS paths never compete with their label for width. @param {string} key @param {string} label @param {string} value @returns {any} */
function stackedField(key, label, value) {
  return ui.col({ key: key + "-field", gap: 2, w: "full", minW: 0 }, [
    ui.text(label, { key: key + "-label", size: 11, color: "text-weak" }),
    clippedText(key + "-value", value, { size: 11, mono: true, selectable: true, help: value }, STACKED)
  ]);
}

/** @param {any} host @param {any} state @returns {any} */
function environmentSection(host, state) {
  var config = state.configPaths || {};
  var none = tr(host, "team.configNone", "Not set");
  /** @type {string[]} */
  var loaded = Array.isArray(config.loaded) ? config.loaded.map(String).filter(Boolean) : typeof config.loaded === "string" && config.loaded ? [config.loaded] : [];
  return teamCards.disclosureCard(host, state, {
    key: "team-env-col", sectionId: "environment", icon: "sliders",
    title: tr(host, "team.environment", "Director & Configuration"),
    badgeText: loaded.length ? String(loaded.length) : "",
    renderBody: function () {
      var shared = String(state.sharedLibraryDir || "").trim();
      return [
        ui.col({ key: "team-director-col", gap: 6, w: "full", minW: 0 }, [
          ui.text(tr(host, "team.director", "Creative Director"), { key: "team-director-label", size: 12, weight: "semibold", color: "text-strong" }),
          stackedField("team-director-variant", tr(host, "team.directorVariant", "Resolved director variant"), String(state.resolvedDirectorVariant || none)),
          stackedField("team-director-id", tr(host, "team.directorId", "Director id"), String(state.directorId || none))
        ]),
        ui.divider({ key: "team-env-divider" }),
        ui.col({ key: "team-config-col", gap: 6, w: "full", minW: 0 }, [
          ui.text(tr(host, "team.configTitle", "Configuration"), { key: "team-config-heading", size: 12, weight: "semibold", color: "text-strong" }),
          stackedField("team-config-global", tr(host, "team.configGlobal", "Global config"), String(config.global || none)),
          stackedField("team-config-project", tr(host, "team.configProject", "Project config"), String(config.project || none)),
          ui.col({ key: "team-config-loaded-row", gap: 2, w: "full", minW: 0 }, [
            ui.text(tr(host, "team.configLoaded", "Loaded config"), { key: "team-config-loaded-label", size: 11, color: "text-weak" })
          ].concat((loaded.length ? loaded : [none]).map(function (/** @type {string} */ path, /** @type {number} */ index) {
            return clippedText(loaded.length ? "team-config-loaded-path-" + index : "team-config-loaded-none", path,
              { size: 11, mono: true, selectable: true, help: path }, STACKED);
          }))),
          shared ? stackedField("team-config-shared-library", tr(host, "team.sharedLibraryDir", "Shared library"), shared) : null
        ])
      ];
    }
  });
}

/** @param {any} state @returns {{ path: string, mode: string, compareWith: string }[]} */
function recentEntries(state) {
  var activeProject = projectScope.normalizeScope(state.activeProject);
  /** @type {{ path: string, mode: string, compareWith: string }[]} */
  var out = [];
  (Array.isArray(state.recentPreviews) ? state.recentPreviews : []).forEach(function (/** @type {any} */ entry) {
    if (out.length >= 8) return;
    var item = typeof entry === "string" ? { path: entry } : (entry || {});
    var path = projectScope.relativizePath(state, String(item.path || ""));
    if (!path) return;
    if (activeProject !== "all" && !projectScope.pathInScope(state, path)) return;
    var compareWith = "";
    if (item.compareWith) {
      var candidate = projectScope.relativizePath(state, String(item.compareWith));
      if (candidate && (activeProject === "all" || projectScope.pathInScope(state, candidate))) compareWith = candidate;
    }
    out.push({ path: path, mode: item.mode ? String(item.mode) : "studio", compareWith: compareWith });
  });
  return out;
}

/** @param {any} host @param {string} sessionId @param {any} state @returns {any} */
function recentSection(host, sessionId, state) {
  var entries = recentEntries(state);
  if (!entries.length) return null;
  var title = tr(host, "team.recentPreviews", "Recent previews");
  return teamCards.disclosureCard(host, state, {
    key: "team-recent-col", sectionId: "recent", icon: "clock", title: title, badgeText: String(entries.length),
    renderBody: function () {
      return [ui.col({ key: "team-recent-list", gap: 2, w: "full", minW: 0 }, entries.map(function (entry, index) {
        var key = "recent-" + index;
        var name = helpers.baseName(entry.path);
        var folder = entry.path.slice(0, Math.max(0, entry.path.length - name.length - 1));
        return ui.row({
          key: key, w: "full", minW: 0, clip: true, gap: 6, align: "center", radius: 6, px: 6, py: 4,
          role: "button", focusable: true, cursor: "pointer", hover: "surface-hover",
          label: title + ": " + entry.path, help: entry.path,
          onPress: async function () {
            await host.requestOpen({ sessionId: sessionId, path: entry.path, mode: entry.mode, ...(entry.compareWith ? { compareWith: entry.compareWith } : {}) });
          }
        }, [
          ui.icon("eye", { key: key + "-icon", size: 14 }),
          ui.col({ key: key + "-text", grow: 1, shrink: true, minW: 0, clip: true }, [
            clippedText(key + "-name", name, { size: 12, color: "text-strong" }, STACKED),
            folder ? clippedText(key + "-folder", folder, { size: 11, mono: true, color: "text-weak" }, STACKED) : null
          ])
        ]);
      }))];
    }
  });
}

/** @param {any} host @param {any} role @param {number} index @returns {any} */
function roleRow(host, role, index) {
  var custom = Boolean(role.custom), label = String(role.label || role.id || ""), id = String(role.id || "");
  /** @type {any[]} */
  var trailing = [];
  if (custom) trailing.push(ui.badge({ key: "role-custom-badge-" + index, text: tr(host, "team.customRoles", "Custom roles"), variant: "accent" }));
  if (role.disabled) trailing.push(ui.badge({ key: "role-disabled-badge-" + index, text: tr(host, "team.disabled", "Disabled"), variant: "subtle" }));
  return ui.row({
    key: "role-row-" + index, gap: 8, align: "center", wrap: true, w: "full", minW: 0, clip: true,
    fill: "surface-2", border: "border-weak", radius: 8, pad: 8
  }, [
    ui.icon(custom ? "sparkles" : "brain", { key: "role-icon-" + index, size: 16 }),
    clippedText("role-label-" + index, label, { size: 13, weight: "medium", color: "text-strong", help: label }),
    id && id !== label ? clippedText("role-id-" + index, id, { size: 11, mono: true, color: "text-weak", help: id }) : null,
    trailing.length ? ui.row({ key: "role-badges-" + index, gap: 4, wrap: true, minW: 0 }, trailing) : null
  ]);
}

/** @param {any} host @param {any} [layout] @returns {any} */
function rolesSection(host, layout) {
  var state = host.state || {};
  var serverRoles = Array.isArray(state.roles) ? state.roles : [];
  /** @type {any[]} */
  var roleRows = [];
  /** @type {any[]} */
  var customRows = [];
  var unavailable = !serverRoles.length && Boolean(state.error);
  if (!serverRoles.length && !unavailable) {
    Object.keys(helpers.ROLE_I18N_KEYS).filter(function (id) { return id !== "creative-lab-seat"; }).forEach(function (/** @type {string} */ id, /** @type {number} */ index) {
      var label = tr(host, helpers.ROLE_I18N_KEYS[id], id);
      roleRows.push(ui.row({
        key: "role-fallback-" + id, gap: 8, align: "center", w: "full", minW: 0, clip: true,
        fill: "surface-2", border: "border-weak", radius: 8, pad: 8
      }, [
        ui.icon("brain", { key: "role-icon-fallback-" + index, size: 16 }),
        clippedText("role-label-fallback-" + index, label, { size: 13, weight: "medium", color: "text-strong", help: label }),
        clippedText("role-id-fallback-" + index, id, { size: 11, mono: true, color: "text-weak", help: id })
      ]));
    });
  }
  serverRoles.forEach(function (/** @type {any} */ role, /** @type {number} */ index) {
    if (role && role.custom) customRows.push(roleRow(host, role, index)); else roleRows.push(roleRow(host, role || {}, index));
  });
  var cols = layout && (layout.isCompact || layout.width < 480) ? 1 : 2;
  return teamCards.disclosureCard(host, state, {
    key: "team-roles-col", sectionId: "roles", icon: "brain", title: tr(host, "team.roles", "Agency roles"),
    badgeText: unavailable ? "" : String(roleRows.length + customRows.length),
    renderBody: function () {
      /** @type {any[]} */
      var body = [];
      if (roleRows.length) body.push(teamCards.grid("team-roles-grid", cols, roleRows));
      if (customRows.length) {
        body.push(ui.text(tr(host, "team.customRoles", "Custom roles"), { key: "team-custom-heading", size: 13, weight: "semibold", color: "text-strong", pt: 6 }));
        body.push(teamCards.grid("team-custom-grid", cols, customRows));
      }
      return body;
    }
  });
}

/** Shown outside the collapsed setup section so a failed load stays visible. @param {any} host @param {string} sessionId @returns {any} */
function offlineCard(host, sessionId) {
  var state = host.state || {};
  return teamCards.card("team-offline-card", [
    ui.row({ key: "team-offline-head", gap: 8, align: "center", wrap: true }, [
      ui.icon("warning", { key: "team-offline-icon", size: 16 }),
      ui.text(tr(host, "team.offlineTitle", "Team unavailable"), { key: "team-offline-title", size: 13, weight: "semibold", color: "text-strong" })
    ]),
    ui.text(tr(host, "team.offlineBody", "Could not load roles and team state while offline. Check the server connection and retry."), { key: "team-offline-body", size: 12, color: "text-weak" }),
    ui.text(state.error, { key: "team-offline-detail", size: 12, color: "text-weak" }),
    ui.button({
      key: "team-offline-retry", text: tr(host, "status.retry", "Retry"), icon: "refresh", size: "small", variant: "ghost", loading: Boolean(state.loading),
      onPress: async function () { if (typeof host.refresh === "function") await host.refresh(sessionId); }
    })
  ]);
}

/** @param {any} host @param {string} sessionId @param {any} [layout] @returns {any} */
function effortSelector(host, sessionId, layout) {
  var state = host.state || {};
  /** @type {any} */
  var props = {
    key: "team-effort", value: state.effortMode, showLabels: true,
    items: helpers.EFFORT_MODES.map(function (/** @type {string} */ mode) { return { id: mode, label: tr(host, "effort." + mode, mode) }; }),
    onChange: async function (/** @type {any} */ event) {
      var mode = event && event.value ? String(event.value) : "";
      if (mode && typeof host.setEffortMode === "function") await host.setEffortMode(sessionId, mode);
    }
  };
  if (layout && (layout.isCompact || layout.width < 440)) props.w = "full";
  return teamCards.card("team-effort-col", [
    ui.text(tr(host, "effort.label", "Effort"), { key: "team-effort-label", size: 13, weight: "semibold", color: "text-strong" }),
    ui.segmented(props),
    state.appliedModel
      ? clippedText("team-effort-model", state.appliedModel, { size: 11, mono: true, color: "text-weak", help: state.appliedModel }, STACKED)
      : null
  ]);
}

/** @param {any} host @param {string} sessionId @param {any} [layout] @returns {any} closed by default; the body is only built while open */
function setupSection(host, sessionId, layout) {
  var state = host.state || {};
  var open = Boolean(state.teamSections && state.teamSections.setup);
  var title = tr(host, "team.overview.setupTitle", "Team setup");
  function body() {
    return [
      effortSelector(host, sessionId, layout),
      mcpCard(host, state, layout),
      brandCard(host, state),
      rolesSection(host, layout),
      environmentSection(host, state),
      recentSection(host, sessionId, state)
    ];
  }
  if (typeof ui.collapsible !== "function") {
    return teamCards.disclosureCard(host, state, { key: "team-setup", sectionId: "setup", icon: "sliders", title: title, renderBody: body });
  }
  return ui.collapsible(/** @type {any} */ ({
    key: "team-setup", title: title, icon: "sliders", open: open, w: "full", minW: 0, gap: 8,
    onToggle: function (/** @type {any} */ event) {
      state.teamSections = Object.assign({}, state.teamSections, { setup: Boolean(event && event.open) });
      teamCards.safeFire(host);
    }
  }), open ? body() : []);
}

module.exports = {
  toolHealthSnapshot: toolHealthSnapshot,
  setupSection: setupSection,
  offlineCard: offlineCard
};
