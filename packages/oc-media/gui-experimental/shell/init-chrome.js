"use strict";

// Chrome contributions for OC-Media Studio: composer effort pill, toolbar
// slot, commands, settings page and the oc_media_preview MCP tool. All pieces
// share the studio host state and refresh when state or locale changes.

var ui = require("@opencode/ui");
var helpers = require("../rpc-helpers.js");
var tasks = require("./studio-task.js");
var chromeHelpers = require("./studio-chrome-helpers.js");
/** @type {Record<string, string>} */
var EFFORT_FALLBACK = { auto: "Auto", low: "Low", balanced: "Balanced", deep: "Deep" };
var tr = chromeHelpers.safeT;

/**
 * @param {any} ctx WindowContext
 * @param {any} host studio host from studio-host.createHost
 * @param {{ routedSession?: () => any, routedSessionId?: () => string, openStudio?: (sessionId?: string, directory?: string) => void, toggleStudio?: (sessionId?: string, directory?: string) => void }} callbacks
 * @returns {{ pillContribution: any, slotContribution: any, sidebarContribution: any, titlebarContribution: any, refresh: () => void }}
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

  var slotContribution = ctx.AddSlot({
    id: "studio-toolbar",
    at: "composer.toolbar",
    order: 20,
    render: function (/** @type {any} */ view, /** @type {any} */ props) {
      host.changed.Version();
      var sessionId = routedMatchId(props);
      if (!sessionId) return null;
      var workers = state.activeWorkers ? state.activeWorkers.length : 0;
      return ui.row({ key: "studio-toolbar-row", gap: 6, align: "center" }, [
        ui.badge({
          key: "studio-toolbar-effort",
          text: host.t("pill.effort", { mode: host.t("effort." + state.effortMode) }),
          variant: "accent"
        }),
        workers > 0
          ? ui.badge({
              key: "studio-toolbar-workers",
              text: host.t("pill.workers", { count: workers }),
              variant: "success"
            })
          : null,
        ui.button({
          key: "studio-toolbar-open",
          text: host.t("studio.title"),
          icon: "photo",
          size: "small",
          variant: "ghost",
          onPress: function () {
            openStudio(sessionId);
          }
        })
      ]);
    }
  });

  var sidebarContribution = ctx.AddSlot({
    id: "studio-nav",
    at: "sidebar.section",
    order: 20,
    render: function (/** @type {any} */ view, /** @type {any} */ props) {
      host.changed.Version();
      var routed = routedSession();
      var routedId = routed && routed.id && matchesRoute(routed, props) ? String(routed.id) : "";
      var stateMatches = Boolean(routedId && (!state.sessionId || String(state.sessionId) === routedId));
      var workers = stateMatches && state.activeWorkers ? state.activeWorkers.length : 0;
      var summary = stateMatches && state.brandSummary && typeof state.brandSummary === "object" ? state.brandSummary : null;
      var brandName = summary && summary.brandName ? String(summary.brandName) : "";
      var assetCount = stateMatches ? chromeHelpers.assetTotal(state) : 0;
      var scope = stateMatches ? String(state.activeProject || "all") : "all";
      var parts = [];
      if (!routedId) {
        parts.push(tr(host, "sidebar.selectSession", "Select or start a session to open Studio"));
      } else {
        if (brandName) parts.push(brandName);
        if (scope && scope !== "all") {
          parts.push(scope === "__brand__" ? tr(host, "projects.brandShared", "Brand & Shared") : scope);
        } else if (assetCount > 0) {
          parts.push(tr(host, "sidebar.assetsCount", "{{count}} assets", { count: assetCount }));
        }
        if (!parts.length) parts.push(tr(host, "sidebar.ready", "Studio ready"));
        else if (parts.length === 1 && brandName) parts.push(tr(host, "sidebar.ready", "Studio ready"));
      }
      var effortMode = stateMatches ? String(state.effortMode || "auto") : "auto";
      var badge = !routedId
        ? null
        : workers > 0
          ? ui.badge({
              key: "studio-nav-workers",
              text: tr(host, "pill.workers", "{{count}} workers", { count: workers }),
              variant: "success"
            })
          : ui.badge({
              key: "studio-nav-effort",
              text: tr(host, "effort." + effortMode, EFFORT_FALLBACK[effortMode] || effortMode),
              variant: "accent"
            });
      /** @param {string} tab @returns {void} */
      function jump(tab) {
        var active = routedSession();
        var activeId = active && active.id ? String(active.id) : routedId;
        if (!activeId) return;
        var nextTab = tab || (state.tab ? String(state.tab) : "preview");
        if (String(state.tab || "preview") !== nextTab && nextTab !== "preview" && typeof host.pauseAudio === "function") {
          try { host.pauseAudio(); } catch (ignored) { /* paused */ }
        }
        if (tab) state.tab = tab;
        else if (!state.tab) state.tab = "preview";
        try { if (typeof host.fire === "function") host.fire(); } catch (ignored) { /* disposed */ }
        openStudio(activeId);
      }
      return ui.col({
        key: "studio-nav-card",
        fill: "surface-1",
        border: "border-weak",
        radius: 8,
        pad: 8,
        gap: 6
      }, [
        ui.row({ key: "studio-nav-head", gap: 6, align: "center", wrap: true }, [
          ui.icon("photo", { key: "studio-nav-icon", size: 14 }),
          ui.text(tr(host, "studio.title", "OC-Media Studio"), {
            key: "studio-nav-title", size: 12, weight: "semibold", color: "text-strong", grow: 1, truncate: true
          }),
          badge
        ]),
        ui.text(parts.join(" · "), {
          key: "studio-nav-subtitle", size: 11, color: "text-weak", truncate: true
        }),
        ui.row({ key: "studio-nav-actions", gap: 4, align: "center", wrap: true }, [
          ui.button({
            key: "studio-nav-open",
            text: tr(host, "sidebar.openStudio", "Open Studio"),
            icon: "photo",
            size: "small",
            variant: "primary",
            disabled: !routedId,
            onPress: function () { jump(""); }
          }),
          ui.button({
            key: "studio-nav-assets",
            text: tr(host, "tab.assets", "Assets"),
            icon: "folder",
            size: "small",
            variant: "ghost",
            disabled: !routedId,
            onPress: function () { jump("assets"); }
          }),
          ui.button({
            key: "studio-nav-team",
            text: tr(host, "tab.team", "Team"),
            icon: "brain",
            size: "small",
            variant: "ghost",
            disabled: !routedId,
            onPress: function () { jump("team"); }
          })
        ])
      ]);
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
            title: tr(host, "studio.title", "OC-Media Studio"),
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

  /** Redraw pill, toolbar, sidebar nav and titlebar item whenever shared state or locale changes. */
  function refresh() {
    [pillContribution, slotContribution, sidebarContribution, titlebarContribution].forEach(function (contribution) {
      try {
        if (contribution && typeof contribution.Refresh === "function") contribution.Refresh();
      } catch (ignored) { /* contribution withdrawn on dispose */ }
    });
  }
  if (host.changed && typeof host.changed.Connect === "function") {
    host.changed.Connect(refresh);
  }
  try {
    var i18n = typeof host.svc === "function" ? host.svc("I18n") : null;
    if (i18n && i18n.Changed && typeof i18n.Changed.Connect === "function") {
      i18n.Changed.Connect(refresh);
    }
  } catch (ignored) { /* locale chrome is host-redrawn anyway */ }

  ctx.AddCommand({
    id: "open-studio",
    title: host.t("command.openStudio"),
    description: host.t("command.openStudio.description"),
    group: "OC-Media",
    order: 10,
    slash: { name: "oc-media" },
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
      group: "OC-Media",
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
    group: "OC-Media",
    order: 30,
    requiresSession: true,
    run: async function () {
      var sessionId = routedSessionId();
      if (sessionId) await host.pasteClipboardImage(sessionId);
    }
  });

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
        keywords: "oc-media studio effort auto low balanced deep"
      }
    ],
    render: function (/** @type {any} */ view, /** @type {any} */ props) {
      host.changed.Version();
      var sessionId = routedMatchId(props);
      var matched = Boolean(sessionId);
      return ui.col({ key: "studio-settings", gap: 10 }, [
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
    name: "oc_media_preview",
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
      if (!path) throw new Error("oc_media_preview: path is required");
      var mode = input.mode === "compare" || input.mode === "browser" ? String(input.mode) : "studio";
      var targetSession =
        context && (context.targetSessionId || context.sessionId)
          ? String(context.targetSessionId || context.sessionId)
          : "";
      var routed = routedSessionId();
      var sessionId = targetSession || routed;
      var background = Boolean(targetSession && routed && targetSession !== routed);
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
        message: host.t(textKey, { path: String((result && result.normalizedPath) || path) })
      };
    }
  });

  return {
    pillContribution: pillContribution,
    slotContribution: slotContribution,
    sidebarContribution: sidebarContribution,
    titlebarContribution: titlebarContribution,
    refresh: refresh
  };
}

module.exports = { registerChrome: registerChrome };
