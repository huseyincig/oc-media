"use strict";

// Team tab: agency roles (the six canonical specialists plus any custom
// roles reported by the server), live active workers, the resolved
// oc-media.json config paths, and the one-click effort selector shared
// with the composer pill and the Settings page.

var ui = require("@opencode/ui");
var helpers = require("./rpc-helpers.js");

/** @type {string[]} */
var CANONICAL_ROLE_IDS = [
  "creative-director",
  "brand-strategist",
  "copywriter",
  "art-director",
  "motion-designer",
  "brand-guardian"
];

/**
 * @param {any} host
 * @param {string} text
 * @param {boolean} [mono]
 * @param {string} [key]
 * @returns {any}
 */
function configRow(host, text, mono, key) {
  return ui.text(text, {
    key: key || "team-config-value",
    size: 12,
    mono: Boolean(mono),
    selectable: true,
    truncate: true
  });
}

/**
 * One agency role row; canonical labels come localized from normalizeRoles,
 * custom roles carry a badge, and disabled roles surface their config state.
 * @param {any} host
 * @param {any} role
 * @param {number} index
 * @returns {any}
 */
function roleRow(host, role, index) {
  var custom = Boolean(role.custom);
  var label = String(role.label || role.id || "");
  var id = String(role.id || "");
  /** @type {any[]} */
  var trailing = [];
  if (custom) {
    trailing.push(ui.badge({
      key: "role-custom-badge-" + index,
      text: host.t("team.customRoles"),
      variant: "accent"
    }));
  }
  if (role.disabled) {
    trailing.push(ui.badge({
      key: "role-disabled-badge-" + index,
      text: host.t("team.disabled"),
      variant: "subtle"
    }));
  }
  return ui.row({ key: "role-row-" + index, gap: 8, align: "center" }, [
    ui.icon(custom ? "sparkles" : "brain", { key: "role-icon-" + index, size: 16 }),
    ui.text(label, { key: "role-label-" + index, size: 13, weight: "medium" }),
    id && id !== label ? ui.text(id, { key: "role-id-" + index, size: 11, mono: true }) : null,
    trailing.length ? ui.row({ key: "role-badges-" + index, gap: 4 }, trailing) : null
  ]);
}

/**
 * @param {any} host
 * @param {string} sessionId
 * @returns {any}
 */
function effortSelector(host, sessionId) {
  return ui.col({ key: "team-effort-col", gap: 6 }, [
    ui.text(host.t("effort.label"), { key: "team-effort-label", size: 13, weight: "semibold" }),
    ui.segmented({
      key: "team-effort",
      value: host.state.effortMode,
      showLabels: true,
      items: helpers.EFFORT_MODES.map(function (mode) {
        return { id: mode, label: host.t("effort." + mode) };
      }),
      onChange: async function (event) {
        var mode = event && event.value ? String(event.value) : "";
        if (mode) await host.setEffortMode(sessionId, mode);
      }
    }),
    host.state.appliedModel
      ? ui.text(host.state.appliedModel, { key: "team-effort-model", size: 12, mono: true, truncate: true })
      : null
  ]);
}

/**
 * Render the Team tab for a session.
 * @param {any} view render View (Handler/Memo)
 * @param {any} host studio host from studio-host.createHost
 * @param {string} sessionId routed session id
 * @returns {any}
 */
function renderTeam(view, host, sessionId) {
  var state = host.state;
  var config = state.configPaths || {};
  var none = host.t("team.configNone");
  var serverRoles = Array.isArray(state.roles) ? state.roles : [];
  /** @type {string[]} */
  var loadedPaths = Array.isArray(config.loaded)
    ? config.loaded.map(String).filter(Boolean)
    : typeof config.loaded === "string" && config.loaded
      ? [config.loaded]
      : [];

  /** @type {any[]} */
  var roleRows = [];
  /** @type {any[]} */
  var customRows = [];
  var rolesUnavailable = !serverRoles.length && Boolean(state.error);
  if (rolesUnavailable) {
    roleRows.push(ui.col({ key: "team-offline-card", gap: 8, pad: 10 }, [
      ui.row({ key: "team-offline-head", gap: 8, align: "center" }, [
        ui.icon("warning", { key: "team-offline-icon", size: 16 }),
        ui.text(host.t("team.offlineTitle"), { key: "team-offline-title", size: 13, weight: "semibold" })
      ]),
      ui.text(host.t("team.offlineBody"), { key: "team-offline-body", size: 12 }),
      ui.text(state.error, { key: "team-offline-detail", size: 12 }),
      ui.button({
        key: "team-offline-retry",
        text: host.t("status.retry"),
        icon: "refresh",
        size: "small",
        variant: "ghost",
        loading: Boolean(state.loading),
        onPress: async function () {
          await host.refresh(sessionId);
        }
      })
    ]));
  } else if (!serverRoles.length) {
    CANONICAL_ROLE_IDS.forEach(function (id, index) {
      var key = helpers.ROLE_I18N_KEYS[id];
      roleRows.push(ui.row({ key: "role-fallback-" + id, gap: 8, align: "center" }, [
        ui.icon("brain", { key: "role-icon-fallback-" + index, size: 16 }),
        ui.text(key ? host.t(key) : id, { key: "role-label-fallback-" + index, size: 13, weight: "medium" }),
        ui.text(id, { key: "role-id-fallback-" + index, size: 11, mono: true })
      ]));
    });
  } else {
    serverRoles.forEach(function (/** @type {any} */ role, /** @type {number} */ index) {
      if (role && role.custom) customRows.push(roleRow(host, role, index));
      else roleRows.push(roleRow(host, role || {}, index));
    });
  }

  /** @type {any[]} */
  var workerRows = [];
  var workers = Array.isArray(state.activeWorkers) ? state.activeWorkers : [];
  if (!workers.length) {
    workerRows.push(ui.text(host.t("team.noWorkers"), { key: "workers-empty", size: 13 }));
  } else {
    workers.forEach(function (/** @type {any} */ worker, /** @type {number} */ index) {
      var active = String(worker.status || "active").toLowerCase() === "active";
      workerRows.push(ui.row({ key: "worker-" + index, gap: 8, align: "center" }, [
        ui.icon(active ? "status-active" : "status", { key: "worker-icon-" + index, size: 16 }),
        ui.text(String(worker.label || worker.id || ""), { key: "worker-label-" + index, size: 13, grow: 1 }),
        ui.badge({
          key: "worker-status-" + index,
          text: String(worker.status || "active"),
          variant: active ? "success" : "subtle"
        })
      ]));
    });
  }

  /** @type {any[]} */
  var recentRows = [];
  var recent = Array.isArray(state.recentPreviews) ? state.recentPreviews : [];
  recent.slice(0, 8).forEach(function (/** @type {any} */ entry, /** @type {number} */ index) {
    var item = typeof entry === "string" ? { path: entry } : (entry || {});
    var path = String(item.path || "");
    if (!path) return;
    var mode = item.mode ? String(item.mode) : "studio";
    var compareWith = item.compareWith ? String(item.compareWith) : undefined;
    recentRows.push(ui.button({
      key: "recent-" + index,
      text: path,
      icon: "eye",
      size: "small",
      variant: "ghost",
      label: host.t("team.recentPreviews") + ": " + path,
      onPress: async function () {
        await host.requestOpen({
          sessionId: sessionId,
          path: path,
          mode: mode,
          ...(compareWith ? { compareWith: compareWith } : {})
        });
      }
    }));
  });

  return ui.col({ key: "team-root", gap: 14, pad: 12 }, [
    ui.text(host.t("team.title"), { key: "team-heading", size: 15, weight: "semibold" }),
    effortSelector(host, sessionId),
    ui.divider({ key: "team-divider-1" }),
    ui.col({ key: "team-director-col", gap: 4 }, [
      ui.row({ key: "team-director-row", gap: 8, align: "center" }, [
        ui.icon("brain", { key: "team-director-icon", size: 16 }),
        ui.text(host.t("team.director"), { key: "team-director-label", size: 13, weight: "semibold" }),
        state.directorId
          ? ui.text(state.directorId, { key: "team-director-id", size: 11, mono: true })
          : null
      ]),
      ui.text(
        host.t("team.directorVariant") + ": " + (state.resolvedDirectorVariant || none),
        { key: "team-director-variant", size: 12, selectable: true }
      ),
      ui.text(
        host.t("team.directorId") + ": " + (state.directorId || none),
        { key: "team-director-id-text", size: 12, mono: true, selectable: true, truncate: true }
      )
    ]),
    ui.col({ key: "team-config-col", gap: 4 }, [
      ui.text(host.t("team.configLoaded"), { key: "team-config-heading", size: 13, weight: "semibold" }),
      ui.row({ key: "team-config-global-row", gap: 6 }, [
        ui.text(host.t("team.configGlobal") + ":", { key: "team-config-global-label", size: 12 }),
        configRow(host, config.global || none, true, "team-config-global-value")
      ]),
      ui.row({ key: "team-config-project-row", gap: 6 }, [
        ui.text(host.t("team.configProject") + ":", { key: "team-config-project-label", size: 12 }),
        configRow(host, config.project || none, true, "team-config-project-value")
      ]),
      ui.col({ key: "team-config-loaded-row", gap: 3 }, [
        ui.text(host.t("team.configLoaded") + ":", { key: "team-config-loaded-label", size: 12 }),
        loadedPaths.length
          ? ui.col({ key: "team-config-loaded-list", gap: 2 }, loadedPaths.map(function (path, index) {
              return configRow(host, path, true, "team-config-loaded-path-" + index);
            }))
          : configRow(host, none, true, "team-config-loaded-none")
      ])
    ]),
    ui.col({ key: "team-workers-col", gap: 6 }, [
      ui.row({ key: "team-workers-head", gap: 8, align: "center" }, [
        ui.text(host.t("team.activeWorkers"), { key: "team-workers-label", size: 13, weight: "semibold" }),
        ui.badge({
          key: "team-workers-count",
          text: host.t("worker.active", { count: workers.length }),
          variant: workers.length ? "success" : "subtle"
        }),
        ui.button({
          key: "team-refresh",
          text: host.t("status.refresh"),
          icon: "refresh",
          size: "small",
          variant: "ghost",
          loading: Boolean(state.loading),
          onPress: async function () {
            await host.refresh(sessionId);
          }
        })
      ])
    ].concat(workerRows)),
    ui.col({ key: "team-roles-col", gap: 6 }, [
      ui.text(host.t("team.roles"), { key: "team-roles-heading", size: 13, weight: "semibold" })
    ].concat(roleRows).concat(customRows.length ? [
      ui.text(host.t("team.customRoles"), { key: "team-custom-heading", size: 13, weight: "semibold", pt: 6 })
    ].concat(customRows) : [])),
    recentRows.length
      ? ui.col({ key: "team-recent-col", gap: 6 }, [
          ui.text(host.t("team.recentPreviews"), { key: "team-recent-heading", size: 13, weight: "semibold" }),
          ui.row({ key: "team-recent-row", gap: 6, wrap: true }, recentRows)
        ])
      : null,
    state.error && !rolesUnavailable
      ? ui.text(state.error, { key: "team-error", size: 12 })
      : null
  ]);
}

module.exports = { renderTeam: renderTeam };
