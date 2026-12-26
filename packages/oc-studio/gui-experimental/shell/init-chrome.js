"use strict";

// Chrome contributions for OC-Studio: composer effort pill, toolbar
// slot, commands, settings page and the oc_studio_preview MCP tool. All pieces
// share the studio host state and refresh when state or locale changes.

var ui = require("@opencode/ui");
var helpers = require("../rpc-helpers.js");
var tasks = require("./studio-task.js");
var chromeHelpers = require("./studio-chrome-helpers.js");
var sessionResolve = require("./session-resolve.js");
var tr = chromeHelpers.safeT;

/**
 * @param {any} ctx WindowContext
 * @param {any} host studio host from studio-host.createHost
 * @param {{ routedSession?: () => any, routedSessionId?: () => string, openStudio?: (sessionId?: string, directory?: string) => void, toggleStudio?: (sessionId?: string, directory?: string) => void, autoOpen?: { enabled: () => boolean, setEnabled: (value: boolean) => void } }} callbacks
 * @returns {{ pillContribution: any, titlebarContribution: any, refresh: () => void, dispose: () => void }}
 */
function registerChrome(ctx, host, callbacks) {
  var cb = callbacks && typeof callbacks === "object" ? callbacks : {};
  var state = host.state;
  var openStudio = typeof cb.openStudio === "function" ? cb.openStudio : function () {};
  var toggleStudio = typeof cb.toggleStudio === "function" ? cb.toggleStudio : openStudio;
  var routedSessionId = typeof cb.routedSessionId === "function"
    ? cb.routedSessionId
    : function () {
        try {
          var routed = typeof cb.routedSession === "function" ? cb.routedSession() : null;
          return routed && routed.id ? String(routed.id) : "";
        } catch (ignored) { return ""; }
      };
  /** @returns {any} routed agency session summary (resolved up parentId for subagents) or null */
  function routedSession() {
    try {
      var raw = null;
      if (typeof cb.routedSession === "function") raw = cb.routedSession() || null;
      else if (typeof cb.routedSessionId === "function") {
        var id = cb.routedSessionId();
        raw = id ? { id: String(id) } : null;
      }
      if (!raw) return null;
      return chromeHelpers.resolveAgencySession(host && host.svc, raw) || raw;
    } catch (ignored) { /* draft route */ }
    return null;
  }
  /** @param {any} routed @param {any} props @returns {boolean} */
  function matchesRoute(routed, props) {
    return chromeHelpers.routesMatch(routed, props);
  }
  /** @param {any} props @returns {string} routed session id only when it matches route + state */
  function routedMatchId(props) {
    var routed = routedSession();
    if (!routed || !routed.id) return "";
    if (!matchesRoute(routed, props)) return "";
    var routedId = String(routed.id);
    var stateSession = String(state.sessionId || "");
    if (stateSession && stateSession !== routedId) return "";
    return routedId;
  }
  /** @returns {boolean} true when the Studio panel is currently visible */
  function isStudioVisible() {
    try {
      var layout = typeof host.svc === "function" ? host.svc("Layout") : null;
      if (layout && typeof layout.PanelState === "function") {
        return layout.PanelState("studio") === "visible";
      }
    } catch (ignored) { /* layout unavailable */ }
    return false;
  }

  var pillContribution = ctx.AddComposerPill({
    id: "effort",
    order: 20,
    show: function (/** @type {any} */ props) {
      // Reading the version re-runs show after every host.fire().
      host.changed.Version();
      var sessionId = routedMatchId(props);
      if (!sessionId) return null;
      var workers = state.activeWorkers ? state.activeWorkers.length : 0;
      /** @type {any[]} */
      var rows = [
        {
          id: "__open-studio",
          label: host.t("pill.openStudio"),
          icon: "photo",
          run: function () {
            openStudio(sessionId);
          }
        }
      ];
      helpers.EFFORT_MODES.forEach(function (mode) {
        var active = state.effortMode === mode;
        rows.push({
          id: mode,
          label: host.t("effort." + mode),
          icon: active ? "check" : "brain",
          detail: active ? host.t("pill.effort", { mode: host.t("effort." + mode) }) : undefined,
          run: function () {
            tasks.spawn(function () {
              return host.setEffortMode(sessionId, mode);
            });
          }
        });
      });
      return {
        label:
          host.t("pill.effort", { mode: host.t("effort." + state.effortMode) }) +
          (workers > 0 ? " · " + host.t("pill.workers", { count: workers }) : ""),
        icon: "brain",
        title: host.t("pill.openStudio"),
        rows: rows
      };
    }
  });

  var titlebarContribution = typeof ctx.AddTitlebarItem === "function"
    ? ctx.AddTitlebarItem({
        id: "studio-toggle",
        alwaysInTitlebar: true,
        show: function () {
          host.changed.Version();
          var routed = routedSession();
          var routedId = routed && routed.id ? String(routed.id) : "";
          var stateMatches = Boolean(routedId && (!state.sessionId || String(state.sessionId) === routedId));
          var workers = stateMatches && state.activeWorkers ? state.activeWorkers.length : 0;
          return {
            label: workers > 0
              ? tr(host, "titlebar.studioWorkers", "Studio · {{count}}", { count: workers })
              : tr(host, "titlebar.studio", "Studio"),
            title: tr(host, "studio.title", "OC-Studio"),
            icon: "photo",
            pressed: Boolean(routedId && isStudioVisible())
          };
        },
        run: function () {
          var routed = routedSession();
          if (!routed || !routed.id) {
            if (typeof host.toastInfo === "function") {
              host.toastInfo(tr(host, "sidebar.selectSession", "Select or start a session to open Studio"));
            }
            return;
          }
          toggleStudio(String(routed.id), routed.directory ? String(routed.directory) : undefined);
        }
      })
    : null;

  var disposed = false;
  /** @type {any[]} */
  var connections = [];

  /** Redraw pill and titlebar item whenever shared state or locale changes. */
  function refresh() {
    if (disposed) return;
    [pillContribution, titlebarContribution].forEach(function (contribution) {
      try {
        if (contribution && typeof contribution.Refresh === "function") contribution.Refresh();
      } catch (ignored) { /* contribution withdrawn on dispose */ }
    });
  }
  if (host.changed && typeof host.changed.Connect === "function") {
    connections.push(host.changed.Connect(refresh));
  }
  try {
    var i18n = typeof host.svc === "function" ? host.svc("I18n") : null;
    if (i18n && i18n.Changed && typeof i18n.Changed.Connect === "function") {
      connections.push(i18n.Changed.Connect(refresh));
    }
  } catch (ignored) { /* locale chrome is host-redrawn anyway */ }

  /** Disconnect chrome signals so a hot reload leaves no stale listeners. */
  function dispose() {
    disposed = true;
    connections.splice(0).forEach(function (/** @type {any} */ connection) {
      try { if (connection && typeof connection.Disconnect === "function") connection.Disconnect(); } catch (ignored) { /* disconnected */ }
    });
  }

  ctx.AddCommand({
    id: "open-studio",
    title: host.t("command.openStudio"),
    description: host.t("command.openStudio.description"),
    group: "OC-Studio",
    order: 10,
    slash: { name: "oc-studio" },
    run: function () {
      openStudio();
    }
  });

  /** @type {Array<[string, string, number]>} [mode, i18n key, order] */
  var effortCommands = [
    ["auto", "command.effortAuto", 20],
    ["low", "command.effortLow", 21],
    ["balanced", "command.effortBalanced", 22],
    ["deep", "command.effortDeep", 23]
  ];
  effortCommands.forEach(function (entry) {
    var mode = entry[0];
    ctx.AddCommand({
      id: "effort-" + mode,
      title: host.t(entry[1]),
      group: "OC-Studio",
      order: entry[2],
      requiresSession: true,
      run: async function () {
        var sessionId = routedSessionId();
        if (sessionId) await host.setEffortMode(sessionId, mode);
      }
    });
  });

  ctx.AddCommand({
    id: "paste-clipboard-image",
    title: host.t("command.pasteImage"),
    description: host.t("command.pasteImage.description"),
    group: "OC-Studio",
    order: 30,
    requiresSession: true,
    run: async function () {
      var sessionId = routedSessionId();
      if (sessionId) await host.pasteClipboardImage(sessionId);
    }
  });

  /** @param {{ enabled: () => boolean, setEnabled: (value: boolean) => void }} preference @returns {any} */
  function autoOpenRow(preference) {
    var title = host.t("settings.row.autoOpen");
    return ui.settingsRow(
      { key: "studio-auto-open-row", id: "studio-auto-open", title: title, description: host.t("settings.row.autoOpen.description") },
      ui.switch({
        key: "studio-auto-open",
        label: title,
        checked: preference.enabled(),
        onChange: function (/** @type {any} */ event) {
          preference.setEnabled(Boolean(event && event.checked));
          host.fire();
        }
      })
    );
  }

  ctx.AddSettingsPage({
    id: "studio",
    title: host.t("settings.title"),
    description: host.t("settings.description"),
    icon: "sliders",
    entries: [
      {
        id: "studio-effort",
        title: host.t("settings.row.effort"),
        description: host.t("settings.description"),
        keywords: "oc-studio studio effort auto low balanced deep"
      },
      {
        id: "studio-auto-open",
        title: host.t("settings.row.autoOpen"),
        description: host.t("settings.row.autoOpen.description"),
        keywords: "oc-studio studio panel sidebar open automatically"
      }
    ],
    render: function (/** @type {any} */ view, /** @type {any} */ props) {
      host.changed.Version();
      var sessionId = routedMatchId(props);
      var matched = Boolean(sessionId);
      return ui.col({ key: "studio-settings", gap: 10 }, [
        cb.autoOpen ? autoOpenRow(cb.autoOpen) : null,
        ui.settingsRow(
          {
            key: "studio-settings-row",
            id: "studio-effort",
            title: host.t("settings.row.effort"),
            description: host.t("settings.description")
          },
          matched
            ? ui.segmented({
                key: "studio-settings-effort",
                value: state.effortMode,
                showLabels: true,
                items: helpers.EFFORT_MODES.map(function (mode) {
                  return { id: mode, label: host.t("effort." + mode) };
                }),
                onChange: async function (event) {
                  var mode = event && event.value ? String(event.value) : "";
                  var id = routedMatchId(props);
                  if (mode && id) await host.setEffortMode(id, mode);
                }
              })
            : ui.text(host.t("status.noSession"), { key: "studio-settings-no-session", size: 12, color: "text-weak" })
        ),
        ui.button({
          key: "studio-settings-open",
          text: host.t("settings.openStudio"),
          icon: "photo",
          size: "small",
          variant: "ghost",
          disabled: !matched,
          onPress: function () {
            openStudio(sessionId || undefined);
          }
        })
      ]);
    }
  });

  ctx.AddMcpTool({
    name: "oc_studio_preview",
    description: host.t("mcp.previewDescription"),
    inputSchema: {
      type: "object",
      properties: {
        path: {
          type: "string",
          description: "Workspace-relative deliverable path, or an http(s) URL."
        },
        mode: {
          type: "string",
          enum: ["studio", "compare", "browser"],
          description: "studio: Preview tab. compare: Split Compare. browser: Desktop Browser pane."
        },
        compareWith: {
          type: "string",
          description: "Second path for compare mode (shown as Version B)."
        }
      },
      required: ["path"],
      additionalProperties: false
    },
    call: async function (/** @type {any} */ args, /** @type {any} */ context) {
      var input = /** @type {any} */ (args || {});
      var path = String(input.path || "").trim();
      if (!path) throw new Error("oc_studio_preview: path is required");
      var mode = input.mode === "compare" || input.mode === "browser" ? String(input.mode) : "studio";
      var targetSession =
        context && (context.targetSessionId || context.sessionId)
          ? String(context.targetSessionId || context.sessionId)
          : "";
      var resolvedTarget = targetSession ? sessionResolve.resolveAgencySession(host.svc, targetSession) : null;
      var effectiveTarget = (resolvedTarget && resolvedTarget.id) || targetSession;
      var routed = routedSessionId();
      var sessionId = effectiveTarget || routed;
      var current = routed || String((host.state && host.state.sessionId) || "");
      var background = Boolean(effectiveTarget && current && effectiveTarget !== current);
      var directory = context && context.directory ? String(context.directory) : undefined;
      var result = await host.requestOpen({
        sessionId: sessionId,
        directory: directory,
        path: path,
        mode: mode,
        compareWith: input.compareWith ? String(input.compareWith) : undefined,
        background: background
      });
      var textKey =
        mode === "browser"
          ? "mcp.openedBrowser"
          : mode === "compare"
            ? "mcp.openedCompare"
            : "mcp.openedStudio";
      return {
        ok: Boolean(result && result.ok),
        path: String((result && result.normalizedPath) || path),
        mode: mode,
        background: background,
        message: host.t(textKey, { path: String((result && result.normalizedPath) || path) })
      };
    }
  });

  return {
    pillContribution: pillContribution,
    titlebarContribution: titlebarContribution,
    refresh: refresh,
    dispose: dispose
  };
}

module.exports = { registerChrome: registerChrome };
