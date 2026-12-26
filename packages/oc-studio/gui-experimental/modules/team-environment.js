"use strict";

// Team Overview reference cards: glance KPI strip, MCP server grid, Brand Kit,
// and the collapsible Director/Configuration and Recent previews sections.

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

/** @param {string} id @param {string} label @param {string} value @returns {any} */
function kpiCell(id, label, value) {
  return ui.col({ key: "team-kpi-" + id, w: 0, grow: 1, minW: 0, gap: 2, clip: true }, [
    ui.text(label, { key: "team-kpi-" + id + "-label", size: 11, color: "text-weak", truncate: true }),
    ui.text(value, { key: "team-kpi-" + id + "-value", size: 13, weight: "semibold", mono: true, color: "text-strong", truncate: true, help: value })
  ]);
}

/** @param {any} host @param {any} state @param {number} workerCount @returns {any} */
function kpiStrip(host, state, workerCount) {
  var snap = toolHealthSnapshot(state);
  var cells = [kpiCell("workers", tr(host, "team.kpi.workers", "Active"), String(workerCount))];
  if (snap.servers.length) cells.push(kpiCell("mcp", tr(host, "team.kpi.mcp", "MCPs"), snap.connected.length + "/" + snap.servers.length));
  if (state.effortMode) cells.push(kpiCell("effort", tr(host, "effort.label", "Effort"), tr(host, "effort." + state.effortMode, String(state.effortMode))));
  var summary = state.brandSummary;
  if (summary && typeof summary === "object") {
    var ready = brandProfile(summary).ready;
    cells.push(kpiCell("brand", tr(host, "team.kpi.brand", "Brand"), ready ? tr(host, "team.brand.ready", "Ready") : tr(host, "team.brand.missing", "Missing")));
  }
  return ui.row({ key: "team-kpi-strip", w: "full", minW: 0, clip: true, fill: "surface-1", border: "border-weak", radius: 10, px: 10, py: 8, gap: 8 }, cells);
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

module.exports = {
  toolHealthSnapshot: toolHealthSnapshot,
  kpiStrip: kpiStrip,
  mcpCard: mcpCard,
  brandCard: brandCard,
  environmentSection: environmentSection,
  recentSection: recentSection
};
