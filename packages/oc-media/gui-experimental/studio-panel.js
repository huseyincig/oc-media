"use strict";

// Studio side panel shell: header, tab bar (Preview / Compare / Assets /
// Team) and the routed session's tab body. Registered from init.js via
// ctx.AddPanel; data loading is triggered on focus and on session routing
// changes there, so renders here stay side-effect free apart from reading
// the shared changed signal version.

var ui = require("@opencode/ui");
var previewTab = require("./preview-tab.js");
var compareTab = require("./compare-tab.js");
var assetsTab = require("./assets-tab.js");
var teamTab = require("./team-tab.js");

/**
 * @param {any} host
 * @returns {string}
 */
function workersBadge(host) {
  var count = host.state.activeWorkers ? host.state.activeWorkers.length : 0;
  return count > 0 ? host.t("worker.active", { count: count }) : "";
}

/**
 * Render the OC-Media Studio panel.
 * @param {any} view render View (Handler/Memo)
 * @param {any} host studio host from studio-host.createHost
 * @param {any} props PanelProps ({ sessionId, directory, active, ... })
 * @returns {any}
 */
function renderStudioPanel(view, host, props) {
  var state = host.state;
  // Subscribe this render to every host.fire() state change.
  host.changed.Version();

  var sessionId = props && props.sessionId ? String(props.sessionId) : "";
  var directory = props && props.directory ? String(props.directory) : "";

  if (!sessionId) {
    return ui.col({ key: "studio-no-session", gap: 8, pad: 12 }, [
      ui.text(host.t("studio.title"), { key: "studio-no-session-title", size: 15, weight: "semibold" }),
      ui.text(host.t("status.noSession"), { key: "studio-no-session-text", size: 13 })
    ]);
  }

  // Renders never switch sessions or trigger loads; panel focus/routing does.
  if (state.sessionId !== sessionId) {
    return ui.col({ key: "studio-pending", gap: 8, pad: 12 }, [
      ui.text(host.t("studio.title"), { key: "studio-pending-title", size: 15, weight: "semibold" }),
      ui.row({ key: "studio-pending-row", gap: 8, align: "center" }, [
        ui.loader({ key: "studio-pending-spinner" }),
        ui.text(host.t("status.loading"), { key: "studio-pending-text", size: 12 })
      ])
    ]);
  }

  /** @type {any[]} */
  var body = [];

  if (state.loading) {
    body.push(ui.row({ key: "studio-loading", gap: 8, align: "center" }, [
      ui.loader({ key: "studio-loading-spinner" }),
      ui.text(host.t("status.loading"), { key: "studio-loading-text", size: 12 })
    ]));
  }
  if (state.error && state.tab !== "assets" && state.tab !== "team") {
    body.push(ui.row({ key: "studio-error-row", gap: 8, align: "center", wrap: true }, [
      ui.text(state.error, { key: "studio-error-text", size: 12, grow: 1 }),
      ui.button({
        key: "studio-retry",
        text: host.t("status.retry"),
        icon: "refresh",
        size: "small",
        variant: "ghost",
        onPress: async function () {
          await host.refresh(sessionId, directory);
        }
      })
    ]));
  }

  if (state.tab === "compare") {
    body.push(compareTab.renderCompare(view, host, sessionId));
  } else if (state.tab === "assets") {
    body.push(assetsTab.renderAssets(view, host, sessionId));
  } else if (state.tab === "team") {
    body.push(teamTab.renderTeam(view, host, sessionId));
  } else {
    body.push(previewTab.renderPreview(view, host, sessionId));
  }

  return ui.col({ key: "studio-root", gap: 10, pad: 8 }, [
    ui.row({ key: "studio-header", gap: 8, align: "center" }, [
      ui.col({ key: "studio-header-col", gap: 2, grow: 1 }, [
        ui.text(host.t("studio.title"), { key: "studio-title", size: 16, weight: "semibold" }),
        ui.text(host.t("studio.subtitle"), { key: "studio-subtitle", size: 12 })
      ]),
      ui.badge({
        key: "studio-effort-badge",
        text: host.t("pill.effort", { mode: host.t("effort." + state.effortMode) }),
        variant: "accent"
      }),
      ui.button({
        key: "studio-refresh",
        text: host.t("status.refresh"),
        icon: "refresh",
        size: "small",
        variant: "ghost",
        loading: Boolean(state.loading),
        onPress: async function () {
          await host.refresh(sessionId, directory);
        }
      })
    ]),
    ui.tabs({
      key: "studio-tabs",
      variant: "pill",
      size: "small",
      value: state.tab,
      items: [
        { id: "preview", label: host.t("tab.preview"), icon: "eye" },
        { id: "compare", label: host.t("tab.compare"), icon: "split" },
        {
          id: "assets",
          label: host.t("tab.assets"),
          icon: "folder",
          badge: state.assets && state.assets.length ? String(state.assets.length) : undefined
        },
        {
          id: "team",
          label: host.t("tab.team"),
          icon: "brain",
          badge: workersBadge(host) || undefined
        }
      ],
      onChange: function (event) {
        if (event && event.value) {
          state.tab = String(event.value);
          host.fire();
        }
      }
    }),
    ui.col({ key: "studio-body", gap: 0 }, body)
  ]);
}

module.exports = { renderStudioPanel: renderStudioPanel };
