"use strict";

// OC-Media Studio — window half (plugin.defineWindow, contract 1.23).
// Zero-build CommonJS: toolbar slot, effort pill, commands, Studio panel,
// oc_media_preview MCP tool, and lifecycle/media-cleanup wiring.

var plugin = require("@opencode/plugin");
var ui = require("@opencode/ui");
var helpers = require("./rpc-helpers.js");
var studioHost = require("./studio-host.js");
var studioPanel = require("./studio-panel.js");
var tasks = require("./studio-task.js");

module.exports = plugin.defineWindow(function (ctx) {
  var host = studioHost.createHost(ctx);
  var state = host.state;
  var disposed = false;

  /** @returns {any} routed session summary, or null on a draft/home route */
  function routedSession() {
    try {
      return host.svc("Sessions").Routed() || null;
    } catch (ignored) {
      return null;
    }
  }

  /** @returns {string} routed session id, or "" on a draft/home route */
  function routedSessionId() {
    var routed = routedSession();
    return routed && routed.id ? String(routed.id) : "";
  }

  /** Refresh server state for the routed session, off the UI thread. */
  function refreshRouted() {
    var routed = routedSession();
    var sessionId = routed && routed.id ? String(routed.id) : "";
    if (!sessionId) return;
    var directory = routed && routed.directory ? String(routed.directory) : "";
    var serverId = routed && routed.serverId ? String(routed.serverId) : "";
    tasks.spawn(function () {
      return host.refresh(sessionId, directory, serverId);
    });
  }

  /**
   * Open the Studio panel in the routed session.
   * @param {string} [sessionId]
   * @param {string} [directory]
   */
  function openStudio(sessionId, directory) {
    var routed = routedSession();
    var id = sessionId || (routed && routed.id ? String(routed.id) : "");
    var dir = directory || (routed && routed.directory ? String(routed.directory) : "");
    var srv = routed && routed.serverId ? String(routed.serverId) : "";
    if (id) {
      host.ensureSession(id, dir, srv);
      tasks.spawn(function () {
        return host.refresh(id, dir, srv);
      });
    }
    try {
      host.svc("Layout").OpenPanel("studio");
    } catch (ignored) { /* no session route yet */ }
  }

  // Carry the visible tab and chosen paths across a --plugin-hot reload.
  ctx.BindHotState(
    function () {
      return {
        tab: state.tab,
        previewPath: state.previewPath,
        compareA: state.compareA,
        compareB: state.compareB,
        compareSplit: state.compareSplit,
        assetKind: state.assetKind
      };
    },
    function (saved) {
      if (!saved || typeof saved !== "object") return;
      if (saved.tab) state.tab = String(saved.tab);
      if (saved.previewPath) {
        var restoredPreview = String(saved.previewPath);
        host.setPreviewPath(restoredPreview);
        if (state.previewPath !== restoredPreview) state.previewPath = restoredPreview;
      }
      if (saved.compareA) state.compareA = String(saved.compareA);
      if (saved.compareB) state.compareB = String(saved.compareB);
      if (saved.assetKind) state.assetKind = String(saved.assetKind);
      if (typeof saved.compareSplit === "number" && Number.isFinite(saved.compareSplit)) {
        state.compareSplit = saved.compareSplit;
      }
      host.editors.path.SetText(state.previewPath);
      host.editors.compareA.SetText(state.compareA);
      host.editors.compareB.SetText(state.compareB);
    }
  );

  var panelContribution = ctx.AddPanel({
    id: "studio",
    title: host.t("studio.title"),
    description: host.t("studio.subtitle"),
    icon: "photo",
    order: 40,
    wide: true,
    width: 440,
    tabTitle: function () {
      var workers = state.activeWorkers ? state.activeWorkers.length : 0;
      return workers > 0
        ? host.t("studio.title") + " (" + host.t("worker.active", { count: workers }) + ")"
        : host.t("studio.title");
    },
    render: function (view, props) {
      return studioPanel.renderStudioPanel(view, host, props);
    },
    onFocus: function (props) {
      var routed = routedSession();
      var sessionId =
        props && props.sessionId ? String(props.sessionId) : routedSessionId();
      var directory =
        (props && props.directory ? String(props.directory) : "") ||
        (routed && routed.directory ? String(routed.directory) : "");
      var serverId = routed && routed.serverId ? String(routed.serverId) : "";
      if (sessionId) {
        host.ensureSession(sessionId, directory, serverId);
        tasks.spawn(function () {
          return host.refresh(sessionId, directory, serverId);
        });
      }
    }
  });

  var pillContribution = ctx.AddComposerPill({
    id: "effort",
    order: 20,
    show: function (props) {
      // Reading the version re-runs show after every host.fire().
      host.changed.Version();
      var sessionId = props && props.sessionId ? String(props.sessionId) : routedSessionId();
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
    render: function (view, props) {
      host.changed.Version();
      var sessionId =
        props && props.sessionId ? String(props.sessionId) : routedSessionId();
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

  // Redraw pill, toolbar and panel whenever shared studio state changes.
  host.changed.Connect(function () {
    [pillContribution, slotContribution, panelContribution].forEach(function (contribution) {
      try {
        if (contribution) contribution.Refresh();
      } catch (ignored) { /* contribution withdrawn on dispose */ }
    });
  });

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
    render: function () {
      host.changed.Version();
      var sessionId = routedSessionId();
      return ui.col({ key: "studio-settings", gap: 10 }, [
        ui.settingsRow(
          {
            key: "studio-settings-row",
            id: "studio-effort",
            title: host.t("settings.row.effort"),
            description: host.t("settings.description")
          },
          ui.segmented({
            key: "studio-settings-effort",
            value: state.effortMode,
            showLabels: true,
            items: helpers.EFFORT_MODES.map(function (mode) {
              return { id: mode, label: host.t("effort." + mode) };
            }),
            onChange: async function (event) {
              var mode = event && event.value ? String(event.value) : "";
              var id = routedSessionId();
              if (mode && id) await host.setEffortMode(id, mode);
            }
          })
        ),
        ui.button({
          key: "studio-settings-open",
          text: host.t("settings.openStudio"),
          icon: "photo",
          size: "small",
          variant: "ghost",
          disabled: !sessionId,
          onPress: function () {
            openStudio();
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
    call: async function (args, context) {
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

  // Session switch: drop per-session media handles, then reload state.
  host.svc("Sessions").RoutedChanged.Connect(function (/** @type {any} */ session) {
    var sessionId = session && session.id ? String(session.id) : "";
    var directory = session && session.directory ? String(session.directory) : "";
    var serverId = session && session.serverId ? String(session.serverId) : "";
    if (sessionId) {
      host.ensureSession(sessionId, directory, serverId);
      tasks.spawn(function () {
        return host.refresh(sessionId, directory, serverId);
      });
    } else {
      if (typeof host.clearSession === "function") {
        host.clearSession();
      } else {
        state.sessionId = "";
        if (typeof host.cleanupMedia === "function") host.cleanupMedia();
      }
      host.fire();
    }
  });

  // Server connection coming up refreshes the routed session; going down
  // surfaces the offline hint in the panel instead of a stale spinner.
  host.svc("Server").Connected.Connect(function (/** @type {boolean} */ connected) {
    if (connected) {
      refreshRouted();
    } else {
      state.error = host.t("status.offline");
      host.fire();
    }
  });

  // Agency server RPC events (rpc.oc-media.*) refresh the routed session.
  host.svc("Server").OnEvent("rpc.oc-media.").Connect(function (/** @type {any} */ event) {
    var sid =
      event && event.data && event.data.sessionID ? String(event.data.sessionID) : "";
    if (sid) {
      var active = routedSessionId();
      if (sid !== active && sid !== state.sessionId) return;
    }
    refreshRouted();
  });

  // Keep the video controls in step with native playback changes.
  try {
    host.svc("Video").Changed.Connect(function (/** @type {any} */ videoId) {
      if (videoId && state.videoId === videoId) host.fire();
    });
  } catch (ignored) { /* Video service is window-half only; fine in tests */ }

  try {
    host.svc("I18n").Changed.Connect(function () {
      [pillContribution, slotContribution, panelContribution].forEach(function (contribution) {
        try {
          if (contribution) contribution.Refresh();
        } catch (ignored) { /* withdrawn */ }
      });
    });
  } catch (ignored) { /* locale chrome is host-redrawn anyway */ }

  // Debounced live asset refresh on workspace file changes; cancel on dispose.
  /** @type {any} */
  var fileChangedConnection = null;
  var assetRefresh = tasks.debounce(0.3, function () {
    if (disposed) return;
    var sid = state.sessionId;
    if (!sid) return;
    tasks.spawn(function () { return host.refreshAssets(sid); });
  });
  try {
    var workspace = host.svc("Workspace");
    if (workspace && workspace.FileChanged && typeof workspace.FileChanged.Connect === "function") {
      fileChangedConnection = workspace.FileChanged.Connect(function () {
        assetRefresh.trigger();
      });
    }
  } catch (ignored) { /* Workspace service unavailable */ }

  // Release media handles and subscriptions as the half goes away.
  /** @type {any} */
  var initialRefreshHandle = null;
  ctx.Disposing.Connect(function () {
    disposed = true;
    if (fileChangedConnection && typeof fileChangedConnection.Disconnect === "function") {
      try { fileChangedConnection.Disconnect(); } catch (ignored) { /* disconnected */ }
    }
    fileChangedConnection = null;
    assetRefresh.cancel();
    if (initialRefreshHandle) {
      tasks.cancel(initialRefreshHandle);
      initialRefreshHandle = null;
    }
    host.dispose();
  });

  // Defer initial load so startup RPC registration races recover via retry.
  initialRefreshHandle = tasks.defer(function () {
    initialRefreshHandle = null;
    if (disposed) return;
    var server = null;
    try { server = host.svc("Server"); } catch (ignored) { server = null; }
    if (server && typeof server.IsLive === "function" && !server.IsLive()) return;
    refreshRouted();
  });
});
