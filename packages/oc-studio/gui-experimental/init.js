"use strict";

// OC-Studio — window half (plugin.defineWindow, contract 1.23).
// Wires the modular studio host, built-in tabs, Studio + Inspect panels,
// chrome (pill/toolbar/commands/settings/MCP) and lifecycle subscriptions.

var plugin = require("@opencode/plugin");
var studioHost = require("./studio-host.js");
var studioPanel = require("./studio-panel.js");
var initChrome = require("./shell/init-chrome.js");
var chromeHelpers = require("./shell/studio-chrome-helpers.js");
var studioAutoOpen = require("./shell/studio-auto-open.js");
var previewModule = require("./modules/preview-module.js");
var compareModule = require("./modules/compare-module.js");
var assetsModule = require("./modules/assets-module.js");
var teamModule = require("./modules/team-module.js");
var instanceTabs = require("./modules/instance-tabs.js");
var teamSessions = require("./modules/team-sessions.js");
var tasks = require("./studio-task.js");

module.exports = plugin.defineWindow(function (ctx) {
  var host = studioHost.createHost(ctx);
  var state = host.state;
  var disposed = false;
  /** @type {any[]} */
  var connections = [];

  /** Connect a host signal whose listener is inert and released after dispose. @param {any} signal @param {Function} handler */
  function listen(signal, handler) {
    connections.push(signal.Connect(function () {
      if (!disposed) handler.apply(null, arguments);
    }));
  }

  /** @returns {any} the session this window shows, unresolved: panel tabs belong to it */
  function shownSession() {
    try { return host.svc("Sessions").Routed() || null; } catch (ignored) { return null; }
  }
  /** @returns {any} routed session summary (resolved to root campaign session for subagents), or null on a draft/home route */
  function routedSession() {
    try {
      var raw = shownSession();
      if (!raw) return null;
      return chromeHelpers.resolveAgencySession(host.svc, raw) || raw;
    } catch (ignored) { return null; }
  }
  /** @returns {string} routed root session id, or "" on a draft/home route */
  function routedSessionId() {
    var routed = routedSession();
    return routed && routed.id ? String(routed.id) : "";
  }
  /** @param {any} sessionOrId @returns {any} */
  function resolveSession(sessionOrId) {
    return chromeHelpers.resolveAgencySession(host.svc, sessionOrId);
  }
  var autoOpen = studioAutoOpen.createAutoOpen({ svc: host.svc, resolveSession: resolveSession });
  /** A closed Studio tab stays closed in that session. @param {any} [props] */
  function dismissStudio(props) {
    var shown = shownSession();
    autoOpen.dismiss((props && props.sessionId) || (shown && shown.id));
  }
  /** @param {any} payload @returns {{ id: string, parentId: string, raw: any } | null} */
  function sessionChangeRef(payload) {
    if (typeof payload === "string") return payload.trim() ? { id: payload.trim(), parentId: "", raw: null } : null;
    if (!payload || typeof payload !== "object") return null;
    var base = payload.session && typeof payload.session === "object" ? payload.session : payload;
    var id = String(base.id || base.sessionId || base.sessionID || payload.sessionId || payload.sessionID || "").trim();
    var parentId = String(base.parentId || base.parentID || payload.parentId || payload.parentID || "").trim();
    return id || parentId ? { id: id, parentId: parentId, raw: base } : null;
  }
  /** @param {any} payload @returns {boolean} */
  function sessionChangeMatchesRoot(payload) {
    var ref = sessionChangeRef(payload);
    if (!ref) return false;
    var root = routedSession();
    var rootId = root && root.id ? String(root.id) : String(state.sessionId || "");
    if (!rootId) return false;
    var sessions = null;
    try { sessions = host.svc("Sessions"); } catch (ignored) { sessions = null; }
    var live = null;
    if (ref.id && sessions && typeof sessions.Get === "function") {
      try { live = sessions.Get(ref.id) || null; } catch (ignored) { live = null; }
    }
    if (!live && ref.id && sessions) {
      var open = teamSessions.openSessions(sessions);
      for (var index = 0; index < open.length; index += 1) {
        if (String(open[index].id || "") === ref.id) { live = open[index]; break; }
      }
    }
    var parentId = ref.parentId || (live && (live.parentId || live.parentID) ? String(live.parentId || live.parentID) : "");
    if (ref.id && ref.id === rootId) return true;
    if (parentId && parentId === rootId) return true;
    if (ref.id) {
      var resolved = resolveSession(live || ref.id);
      if (resolved && resolved.id && String(resolved.id) === rootId) return true;
      if (resolved && resolved.parentId && String(resolved.parentId) === rootId) return true;
    }
    return false;
  }
  /** Refresh server state for the routed session, off the UI thread. @param {{ silent?: boolean, includeAssets?: boolean }} [options] */
  function refreshRouted(options) {
    var routed = routedSession();
    var sessionId = routed && routed.id ? String(routed.id) : "";
    if (!sessionId) return;
    var directory = routed && routed.directory ? String(routed.directory) : "";
    var serverId = routed && routed.serverId ? String(routed.serverId) : "";
    tasks.spawn(function () { return host.refresh(sessionId, directory, serverId, options); });
  }
  /** Compact signature of root + child busy state to avoid RPC spam on streaming token deltas. @returns {string} */
  function liveSessionSignature() {
    var root = routedSession();
    var rootId = root && root.id ? String(root.id) : String(state.sessionId || "");
    if (!rootId) return "";
    var sctx = teamSessions.sessionContext(host, rootId, state);
    var rootBusy = sctx.rootBusy === true ? "1" : (sctx.rootBusy === false ? "0" : "?");
    var open = teamSessions.openSessions(sctx.sessions);
    var childPart = open
      .filter(function (/** @type {any} */ s) {
        return String(s.parentId || s.parentID || "").trim() === rootId;
      })
      .map(function (/** @type {any} */ s) {
        return String(s.id || "") + ":" + (s.busy === true ? "1" : "0");
      })
      .sort()
      .join(",");
    return rootId + "|" + rootBusy + "|" + childPart;
  }

  /**
   * Open the Studio panel in the routed session.
   * @param {string} [sessionId]
   * @param {string} [directory]
   */
  function openStudio(sessionId, directory) {
    var routed = routedSession();
    var resolved = sessionId ? resolveSession(sessionId) : null;
    var id = (resolved && resolved.id) || sessionId || (routed && routed.id ? String(routed.id) : "");
    var dir = directory || (resolved && resolved.directory) || (routed && routed.directory ? String(routed.directory) : "");
    var srv = (resolved && resolved.serverId) || (routed && routed.serverId ? String(routed.serverId) : "");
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
  /**
   * Toggle the Studio panel in the routed session (used by the persistent titlebar button).
   * @param {string} [sessionId]
   * @param {string} [directory]
   */
  function toggleStudio(sessionId, directory) {
    try {
      var layout = host.svc("Layout");
      if (layout && typeof layout.PanelState === "function" && layout.PanelState("studio") === "visible") {
        if (typeof layout.HidePanel === "function") layout.HidePanel("studio");
        else if (typeof layout.TogglePanel === "function") layout.TogglePanel("studio");
        host.fire();
        return;
      }
    } catch (ignored) { /* fallback to openStudio */ }
    openStudio(sessionId, directory);
  }

  // Register the four built-in modular tabs, previewers and asset actions.
  previewModule.registerPreviewModule(host.registry, host);
  compareModule.registerCompareModule(host.registry, host);
  assetsModule.registerAssetsModule(host.registry, host);
  teamModule.registerTeamModule(host.registry, host);

  // Route openInspect through instance tabs while keeping the host's
  // inspectOpen/inspectTarget/selection state and Layout.OpenPanel fallback.
  var baseOpenInspect = typeof host.openInspect === "function" ? host.openInspect : null;
  /** @param {any} target @returns {any} */
  function openInspectTarget(target) {
    var normalized = target;
    if (baseOpenInspect) {
      try { normalized = baseOpenInspect(target); } catch (ignored) { normalized = null; }
      if (!normalized) return null;
    }
    if (typeof instanceTabs.openInspectInstance === "function") {
      try {
        var key = instanceTabs.openInspectInstance(host, normalized);
        if (baseOpenInspect && normalized && typeof normalized === "object" && state.inspectTabs) {
          var legacyKey = String(
            normalized.key || normalized.path || normalized.workerId ||
            (normalized.kind === "worker" && normalized.id ? normalized.id : "") ||
            normalized.id || normalized.kind || ""
          );
          if (legacyKey && legacyKey !== key && Object.prototype.hasOwnProperty.call(state.inspectTabs, legacyKey)) {
            delete state.inspectTabs[legacyKey];
          }
        }
      } catch (ignored) { /* inspect panel stays optional */ }
    }
    return normalized;
  }
  host.openInspect = openInspectTarget;

  // Carry the visible tab, chosen paths and view preferences across reloads.
  ctx.BindHotState(
    function () {
      return {
        tab: state.tab, previewPath: state.previewPath, compareA: state.compareA, compareB: state.compareB,
        compareSplit: state.compareSplit, compareRatio: state.compareRatio,
        compareMode: state.compareMode, compareCurtainRatio: state.compareCurtainRatio,
        compareZoom: state.compareZoom, compareSafeZone: state.compareSafeZone,
        assetFolder: state.assetFolder, assetKind: state.assetKind,
        dismissedSessions: autoOpen.dismissed(),
        team: typeof host.teamSnapshot === "function" ? host.teamSnapshot() : null
      };
    },
    function (saved) {
      if (!saved || typeof saved !== "object") return;
      if (Array.isArray(saved.dismissedSessions)) saved.dismissedSessions.forEach(autoOpen.dismiss);
      if (saved.tab) state.tab = String(saved.tab);
      if (saved.previewPath) {
        var restoredPreview = String(saved.previewPath);
        if (typeof host.setPreviewPath === "function") host.setPreviewPath(restoredPreview);
      }
      if (saved.compareA) state.compareA = String(saved.compareA);
      if (saved.compareB) state.compareB = String(saved.compareB);
      if (saved.assetKind) state.assetKind = String(saved.assetKind);
      if (typeof saved.compareSplit === "number" && Number.isFinite(saved.compareSplit)) state.compareSplit = saved.compareSplit;
      if (typeof saved.compareRatio === "number" && Number.isFinite(saved.compareRatio)) state.compareRatio = saved.compareRatio;
      if (saved.compareMode) state.compareMode = String(saved.compareMode);
      if (typeof saved.compareCurtainRatio === "number" && Number.isFinite(saved.compareCurtainRatio)) state.compareCurtainRatio = state.compareCurtain = saved.compareCurtainRatio;
      if (saved.compareZoom) state.compareZoom = String(saved.compareZoom);
      if (saved.compareSafeZone) state.compareSafeZone = String(saved.compareSafeZone);
      if (saved.assetFolder) state.assetFolder = String(saved.assetFolder);
      host.editors.path.SetText(state.previewPath);
      host.editors.compareA.SetText(state.compareA);
      host.editors.compareB.SetText(state.compareB);
      if (typeof host.holdTeamSnapshot === "function") host.holdTeamSnapshot(saved.team);
    }
  );

  /** @param {any} [props] */
  function onFocusRefresh(props) {
    var routed = routedSession();
    var resolved = props && props.sessionId ? resolveSession(props.sessionId) : null;
    var sessionId = (resolved && resolved.id) || (props && props.sessionId ? String(props.sessionId) : routedSessionId());
    var directory = (props && props.directory ? String(props.directory) : "") ||
      (resolved && resolved.directory ? resolved.directory : "") ||
      (routed && routed.directory ? String(routed.directory) : "");
    var serverId = (resolved && resolved.serverId ? resolved.serverId : "") ||
      (routed && routed.serverId ? String(routed.serverId) : "");
    if (!sessionId) return;
    var sameLoadedSession = state.sessionId === sessionId && state.refreshedAt > 0;
    host.ensureSession(sessionId, directory, serverId);
    if (sameLoadedSession) {
      var now = 0;
      try { now = host.svc("System").Now(); } catch (ignored) { now = Date.now(); }
      if (!state.stale && now - state.refreshedAt < 5000) return;
      tasks.spawn(function () { return host.refresh(sessionId, directory, serverId, { silent: true, includeAssets: true }); });
      return;
    }
    tasks.spawn(function () { return host.refresh(sessionId, directory, serverId); });
  }

  var studioSpec = typeof studioPanel.buildStudioPanelSpec === "function"
    ? studioPanel.buildStudioPanelSpec(host, host.registry, {
        routedSession: routedSession, routedSessionId: routedSessionId,
        onFocusRefresh: onFocusRefresh, onFocus: onFocusRefresh, onClose: dismissStudio
      })
    : {
        id: "studio", title: host.t("studio.title"), description: host.t("studio.subtitle"),
        icon: "photo", order: 40, wide: true, width: 440,
        mobile: { title: host.t("studio.title"), kind: "drawer", order: 40, icon: "photo" },
        render: function (/** @type {any} */ view, /** @type {any} */ props) {
          return studioPanel.renderStudioPanel(view, host, props, host.registry);
        },
        onFocus: onFocusRefresh,
        onClose: function (/** @type {any} */ props) {
          dismissStudio(props);
          try { if (typeof host.closeInspect === "function") host.closeInspect(); } catch (ignored) { /* closed */ }
          try { if (typeof host.cleanupMedia === "function") host.cleanupMedia(); } catch (ignored) { /* cleaned */ }
        }
      };
  var inspectSpec = typeof instanceTabs.buildInspectPanelSpec === "function"
    ? instanceTabs.buildInspectPanelSpec(host, host.registry, { routedSession: routedSession, routedSessionId: routedSessionId })
    : null;
  var studioContribution = ctx.AddPanel(studioSpec);
  var inspectContribution = inspectSpec ? ctx.AddPanel(inspectSpec) : null;

  /** Redraw both panel contributions after shared state changes. */
  function refreshPanels() {
    [studioContribution, inspectContribution].forEach(function (contribution) {
      try { if (contribution && typeof contribution.Refresh === "function") contribution.Refresh(); }
      catch (ignored) { /* contribution withdrawn on dispose */ }
    });
  }
  if (host.changed && typeof host.changed.Connect === "function") listen(host.changed, refreshPanels);
  var chrome = initChrome.registerChrome(ctx, host, {
    routedSession: routedSession,
    routedSessionId: routedSessionId,
    openStudio: openStudio,
    toggleStudio: toggleStudio,
    autoOpen: autoOpen
  });

  // Session switch: preserve parent campaign state when inspecting a subagent session;
  // only drop per-session media handles when switching to a different root session.
  listen(host.svc("Sessions").RoutedChanged, function (/** @type {any} */ session) {
    var resolved = session ? resolveSession(session) : null;
    var sessionId = (resolved && resolved.id) || (session && session.id ? String(session.id) : "");
    var directory = (resolved && resolved.directory) || (session && session.directory ? String(session.directory) : "");
    var serverId = (resolved && resolved.serverId) || (session && session.serverId ? String(session.serverId) : "");
    if (sessionId) {
      host.ensureSession(sessionId, directory, serverId);
      if (chrome && typeof chrome.refresh === "function") chrome.refresh();
      autoOpen.maybeAutoOpen(session);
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
      if (chrome && typeof chrome.refresh === "function") chrome.refresh();
    }
  });

  // Server connection coming up refreshes the routed session; going down
  // surfaces the offline hint in the panel instead of a stale spinner.
  listen(host.svc("Server").Connected, function (/** @type {boolean} */ connected) {
    if (connected) {
      if (chrome && typeof chrome.refresh === "function") chrome.refresh();
      refreshPanels();
      autoOpen.maybeAutoOpen(shownSession());
      refreshRouted();
    } else {
      state.error = host.t("status.offline");
      host.fire();
    }
  });

  // Agency server RPC events (rpc.oc-studio.*) coalesce into one silent routed
  // refresh; worker/toolSurface heartbeats skip redundant asset disk scans.
  /** @type {any} */
  var rpcEventConnection = null;
  var rpcEventIncludeAssets = false;
  var rpcEventRefresh = tasks.debounce(0.15, function () {
    if (disposed) return;
    var includeAssets = rpcEventIncludeAssets;
    rpcEventIncludeAssets = false;
    refreshRouted({ silent: true, includeAssets: includeAssets });
  });
  rpcEventConnection = host.svc("Server").OnEvent("rpc.oc-studio.").Connect(function (/** @type {any} */ event) {
    var data = event && event.data && typeof event.data === "object" ? event.data : {};
    var sid = String(data.sessionID || data.sessionId || (event && event.sessionID) || "").trim();
    // Empty/omitted sessionID is a workspace-wide broadcast (e.g. toolSurface.updated)
    // and must refresh the active/routed session.
    if (sid) {
      var eventResolved = resolveSession(sid);
      var eventRoot = (eventResolved && eventResolved.id) || sid;
      var active = routedSessionId();
      if (eventRoot !== active && sid !== active && eventRoot !== String(state.sessionId || "") && sid !== String(state.sessionId || "")) return;
    }
    var eventType = String((event && (event.type || event.name)) || "");
    if (eventType.indexOf("worker.updated") < 0 && eventType.indexOf("toolSurface.updated") < 0) {
      rpcEventIncludeAssets = true;
    }
    rpcEventRefresh.trigger();
  });

  // Live session busy flips (director or subagent start/finish) redraw Studio
  // immediately without spinning the refresh button or spamming RPC on token deltas.
  /** @type {any} */
  var sessionChangedConnection = null;
  var lastSessionSignature = "";
  var sessionChangedFire = tasks.debounce(0.06, function () {
    if (disposed) return;
    var nextSignature = liveSessionSignature();
    var busyChanged = nextSignature !== lastSessionSignature;
    lastSessionSignature = nextSignature;
    host.fire();
    if (busyChanged || !(state.refreshedAt > 0)) {
      refreshRouted({ silent: true, includeAssets: false });
    }
  });
  try {
    var sessionsSvc = host.svc("Sessions");
    if (sessionsSvc && sessionsSvc.Changed && typeof sessionsSvc.Changed.Connect === "function") {
      sessionChangedConnection = sessionsSvc.Changed.Connect(function (/** @type {any} */ payload) {
        if (disposed) return;
        if (!sessionChangeMatchesRoot(payload)) return;
        sessionChangedFire.trigger();
      });
    }
  } catch (ignored) { /* Sessions service unavailable */ }

  // Keep the video controls in step with native playback changes.
  try {
    listen(host.svc("Video").Changed, function (/** @type {any} */ videoId) {
      if (videoId && state.videoId === videoId) host.fire();
    });
  } catch (ignored) { /* Video service is window-half only; fine in tests */ }

  try {
    listen(host.svc("I18n").Changed, function () {
      refreshPanels();
    });
  } catch (ignored) { /* locale chrome is host-redrawn anyway */ }

  // Debounced live asset refresh on workspace file changes; cancel on dispose.
  /** @type {any} */
  var fileChangedConnection = null;
  var assetRefresh = tasks.debounce(0.4, function () {
    if (disposed) return;
    // A file rewritten under the same name must not keep its old pixels or text.
    if (typeof host.releaseImages === "function") host.releaseImages();
    state.textPreviews = {};
    state.mediaRevision = (state.mediaRevision || 0) + 1;
    host.fire();
    var sid = state.sessionId;
    if (!sid) return;
    // A new file may be what a waiting tool surface needs, so re-read server state too.
    var awaitingLaunchable = (state.toolSurfaces || []).some(function (/** @type {any} */ surface) {
      return Boolean(surface && surface.launchable === false && surface.status !== "running");
    });
    if (awaitingLaunchable && routedSessionId()) {
      refreshRouted({ silent: true, includeAssets: true });
      return;
    }
    tasks.spawn(function () { return host.refreshAssets(sid, { silent: true }); });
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
    connections.splice(0).forEach(function (/** @type {any} */ connection) {
      try { if (connection && typeof connection.Disconnect === "function") connection.Disconnect(); } catch (ignored) { /* disconnected */ }
    });
    if (chrome && typeof chrome.dispose === "function") chrome.dispose();
    if (fileChangedConnection && typeof fileChangedConnection.Disconnect === "function") {
      try { fileChangedConnection.Disconnect(); } catch (ignored) { /* disconnected */ }
    }
    fileChangedConnection = null;
    if (rpcEventConnection && typeof rpcEventConnection.Disconnect === "function") {
      try { rpcEventConnection.Disconnect(); } catch (ignored) { /* disconnected */ }
    }
    rpcEventConnection = null;
    rpcEventRefresh.cancel();
    if (sessionChangedConnection && typeof sessionChangedConnection.Disconnect === "function") {
      try { sessionChangedConnection.Disconnect(); } catch (ignored) { /* disconnected */ }
    }
    sessionChangedConnection = null;
    sessionChangedFire.cancel();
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
    autoOpen.maybeAutoOpen(shownSession());
    var server = null;
    try { server = host.svc("Server"); } catch (ignored) { server = null; }
    if (server && typeof server.IsLive === "function" && !server.IsLive()) return;
    refreshRouted();
  });
});
