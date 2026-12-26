"use strict";

// Stateful studio host: binds the shared state (rpc-helpers.js) to ctx
// services and implements every action the tabs and init.js need. The host
// exposes a clean facade plus the studio extension registry.

var helpers = require("./rpc-helpers.js");
var mediaActionsModule = require("./media-actions.js");
var mediaCache = require("./media-cache.js");
var refreshModule = require("./studio-refresh.js");
var registryModule = require("./studio-registry.js");
var embedSurfaceModule = require("./embed-surface.js");
var sessionReset = require("./studio-session-reset.js");
var toolSurfaces = require("./studio-registry-redact.js");
var tasks = require("./studio-task.js");
var sessionResolve = require("./session-resolve.js");
var workspacePath = require("./workspace-path.js");
var teamUi = require("./team-ui-state.js");
var teamData = require("../modules/team-data.js");
var EFFORT_MODES = helpers.EFFORT_MODES;
var classifyPath = helpers.classifyPath;
var errorText = helpers.errorText;

/**
 * @param {any} ctx WindowContext from plugin.defineWindow
 * @returns {any} studio host shared by init.js and the panel tabs
 */
function createHost(ctx) {
  var changed = ctx.CreateSignal();
  var state = helpers.createInitialState();
  teamUi.resetTeamUiState(state);
  var teamHot = teamUi.createHotTeamState(state);
  /** @type {any} */
  var refresher = null;
  var editors = {
    search: ctx.CreateEditor(""),
    path: ctx.CreateEditor(""),
    compareA: ctx.CreateEditor(""),
    compareB: ctx.CreateEditor("")
  };

  /** @param {string} name @returns {any} */
  function svc(name) {
    return ctx.GetService(name);
  }

  /** @param {string} key @param {any} [args] @returns {string} */
  function t(key, args) {
    return svc("I18n").T(key, args);
  }

  /** Redraw every surface that read changed.Version() in its render. */
  function fire() {
    changed.Fire();
  }

  /** @param {string} message @param {any} error */
  function logError(message, error) {
    try {
      var consoleSvc = svc("Console");
      if (consoleSvc && typeof consoleSvc.Error === "function") {
        consoleSvc.Error(String(message || "OC-Studio error"), error);
      }
    } catch (ignored) { /* Console service is best-effort. */ }
  }

  var registry = registryModule.createStudioRegistry(function () {
    try { changed.Fire(); } catch (ignored) { /* disposed host */ }
  });

  var rpc = helpers.createRpc(ctx.GetService("Server"), function (sid) {
    return helpers.resolveRpcOptions(svc, state, sid);
  }, t);

  /**
   * @param {string} title
   * @param {string} [description]
   */
  function toastError(title, description) {
    try {
      svc("Toast").Error(title, description);
    } catch (ignored) { /* Toast is best-effort chrome. */ }
  }

  /**
   * @param {string} title
   * @param {string} [description]
   */
  function toastInfo(title, description) {
    try {
      svc("Toast").Info(title, description);
    } catch (ignored) { /* Toast is best-effort chrome. */ }
  }

  /** Release only the hardware video handle. */
  function releaseVideo() {
    if (state.videoId) {
      try { svc("Video").Release(state.videoId); } catch (ignored) { /* already gone */ }
      state.videoId = null;
      state.videoSrc = "";
    }
  }

  /** Release the clipboard image handle, if one is stored. */
  function releaseClipboardImage() {
    if (state.clipboardImage && state.clipboardImage.image) {
      try { svc("Images").Release(state.clipboardImage.image); } catch (ignored) { /* freed */ }
    }
    state.clipboardImage = null;
  }

  /** Release every memoized preview, compare and thumbnail image handle. */
  function releaseImages() {
    mediaCache.releaseAll(svc);
    try { require("../modules/compare-curtain.js").releaseSafeZoneCache(svc); } catch (ignored) { /* headless host or already freed */ }
  }

  /** @returns {string} */
  function mediaScope() { return helpers.workspaceScopeKey(state); }

  /** @param {string} path @returns {any} */
  function imageFor(path) {
    return mediaCache.imageFor(svc, path, "full", mediaScope());
  }

  /** @param {string} path @returns {any} */
  function thumbFor(path) {
    return mediaCache.thumbFor(svc, path, mediaScope());
  }

  /** @param {string} path @returns {any} */
  function progressiveImage(path) {
    return mediaCache.progressiveImage(svc, path, mediaScope());
  }

  /** Release video, stop audio, close embed, free clipboard and cached images. */
  function cleanupMedia() {
    releaseVideo();
    if (media && typeof media.stopAudio === "function") {
      media.stopAudio();
    } else {
      try { svc("Audio").Stop(); } catch (ignored) { /* nothing playing */ }
      if (state.audioTimer !== null && state.audioTimer !== undefined) {
        try { tasks.cancel(state.audioTimer); } catch (ignored) { /* already cancelled */ }
        state.audioTimer = null;
      }
      state.audioPlaying = false;
      state.audioPath = "";
    }
    if (state.embedId) {
      try { svc("Embeds").Close(state.embedId); } catch (ignored) { /* already closed */ }
      state.embedId = null;
      state.embedUrl = "";
    }
    releaseClipboardImage();
    releaseImages();
    embedSurfaceModule.closeAllToolEmbeds(host);
    host.__videoEnsureAttempted = {};
    host.__inspectVideoEnsure = {};
  }

  /** Reset every per-session field so stale data never leaks between sessions. */
  function resetSessionState() {
    cleanupMedia();
    sessionReset.resetSessionFields(state, editors);
  }

  /**
   * Key the session on sessionId + workspace directory + server so switching
   * workspaces resets per-session media handles and cached preview data.
   * @param {string} sessionId
   * @param {string} [directory]
   * @param {string} [serverId]
   */
  function ensureSession(sessionId, directory, serverId) {
    var next = String(sessionId || "");
    if (!next) return;
    var agency = sessionResolve.resolveAgencySession(svc, next);
    if (agency && agency.id !== next) {
      // A subagent panel/call must keep the root campaign identity, not the child's.
      next = agency.id;
      var root = sessionResolve.resolveAgencySession(svc, next) || agency;
      var loaded = next === state.sessionId;
      directory = loaded && state.sessionDirectory ? "" : (root.directory || directory);
      serverId = loaded && state.sessionServer ? "" : (root.serverId || serverId);
    }
    var sameSession = next === state.sessionId;
    var nextDirectory = directory ? String(directory) : (sameSession ? state.sessionDirectory : "");
    var nextServer = serverId ? String(serverId) : (sameSession ? state.sessionServer : "");
    if (next !== state.sessionId || nextDirectory !== state.sessionDirectory || nextServer !== state.sessionServer) {
      if (refresher) refresher.reset();
      resetSessionState();
      state.sessionId = next;
      state.sessionDirectory = nextDirectory;
      state.sessionServer = nextServer;
    }
    teamHot.apply();
  }

  /** Clear the routed session and every per-session field (draft/home route). */
  function clearSession() {
    if (refresher) refresher.reset();
    resetSessionState();
    state.sessionId = "";
  }

  /**
   * Open (or reuse) a hardware-accelerated Video handle for a video path.
   * @param {string} path
   * @returns {any}
   */
  function ensureVideo(path) {
    if (!helpers.isPlayableVideoPath(path)) return null;
    if (state.videoId && state.videoSrc === path) return state.videoId;
    releaseVideo();
    var id = null;
    try {
      id = svc("Video").Open(path, { playing: false, muted: state.videoMuted, loop: false });
    } catch (ignored) {
      id = null;
    }
    state.videoId = id;
    state.videoSrc = id ? path : "";
    state.videoRate = 1;
    return id;
  }

  /**
   * @param {string} path
   */
  function setPreviewPath(path) {
    var next = String(path || "");
    if (next !== state.previewPath) {
      if (media && typeof media.stopAudio === "function") {
        media.stopAudio();
      } else {
        try { svc("Audio").Stop(); } catch (ignored) { /* nothing playing */ }
        state.audioPlaying = false;
        state.audioPath = "";
      }
      if (state.videoSrc && state.videoSrc !== next) releaseVideo();
      // The browser-fallback embed only belongs to the URL it was opened for.
      if (state.embedId && state.embedUrl !== next) {
        try { svc("Embeds").Close(state.embedId); } catch (ignored) { /* already closed */ }
        state.embedId = null;
        state.embedUrl = "";
      }
      state.previewPath = next;
      if (next) editors.path.SetText(next);
      if (helpers.isPlayableVideoPath(next)) ensureVideo(next);
    }
    fire();
  }

  /** @type {any} */
  var prunedRows = null;
  function fireRefreshed() {
    // Only a successful getState assigns new worker rows, so a vanished item is really gone.
    if (state.refreshedAt > 0 && !state.stale && state.workerDetails !== prunedRows) {
      prunedRows = state.workerDetails;
      teamUi.pruneTeamUiState(state, teamData.mergeWorkers(state, host));
    }
    fire();
  }

  refresher = refreshModule.createRefreshController({
    state: state,
    rpc: rpc,
    svc: svc,
    t: t,
    fire: fireRefreshed,
    ensureSession: ensureSession,
    registrySurfaces: function () { return registry.toolSurfacesFor(host); },
    releaseToolEmbeds: function (/** @type {any[]} */ rows) {
      (rows || []).forEach(function (/** @type {any} */ row) {
        embedSurfaceModule.releaseToolEmbed(host, row && row.id, row && row.embedId);
      });
    }
  });
  var refresh = refresher.refresh;
  var refreshAssets = refresher.refreshAssets;

  /** @param {string} path @returns {any} */
  function stateAssetFor(path) {
    var roots = [state.workspaceRoot, state.sessionDirectory];
    var target = helpers.relativizeWorkspacePath(path, roots);
    if (!target || !Array.isArray(state.assets)) return null;
    for (var i = 0; i < state.assets.length; i += 1) {
      var asset = state.assets[i];
      if (helpers.relativizeWorkspacePath(helpers.assetPathOf(asset), roots) === target) return asset;
    }
    return null;
  }
  /** @param {string} path @returns {string} */
  function relativeStatePath(path) {
    return helpers.relativizeWorkspacePath(path, [state.workspaceRoot, state.sessionDirectory]);
  }

  /**
   * Switch the active project scope for Studio surfaces, drop out-of-scope
   * Preview/Compare selections and reload assets filtered to that scope.
   * @param {string} projectId "all", "__brand__" or a discovered project id
   * @param {string} [sessionId]
   * @param {string} [directory]
   * @returns {Promise<void>}
   */
  function setActiveProject(projectId, sessionId, directory) {
    var next = String(projectId || "all").trim() || "all";
    if (sessionId) ensureSession(sessionId, directory);
    var projectChanged = next !== String(state.activeProject || "all");
    state.activeProject = next;
    if (projectChanged) {
      state.assetsTruncated = false;
      teamUi.resetProjectTeamUiState(state);
      try { embedSurfaceModule.closeAllToolEmbeds(host); } catch (ignored) { /* no embeds */ }
    }
    if (next !== "all") {
      sessionReset.dropOutOfScopeSelections(state, editors, function (path) {
        return helpers.pathInProjectScope(next, relativeStatePath(path));
      }, setPreviewPath);
    }
    var sid = String(sessionId || state.sessionId || "");
    fire();
    // The Creative Lab decision is per project; assets are reloaded below.
    if (projectChanged && sid && state.refreshedAt > 0) refresh(sid, "", "", { silent: true, includeAssets: false });
    var options = { project: next === "all" ? undefined : next };
    try {
      return Promise.resolve(refreshAssets(sid, options)).then(function () { /* refreshed */ }, function () { /* best effort */ });
    } catch (ignored) {
      return Promise.resolve();
    }
  }

  var effortRequest = 0;

  /**
   * @param {string} sessionId
   * @param {string} mode one of EFFORT_MODES
   * @returns {Promise<void>}
   */
  async function setEffortMode(sessionId, mode) {
    ensureSession(sessionId);
    var sid = state.sessionId;
    if (!sid || EFFORT_MODES.indexOf(mode) < 0) return;
    var request = ++effortRequest;
    try {
      var data = await rpc.setEffort(sid, mode);
      if (state.sessionId !== sid || request !== effortRequest) return;
      if (data && data.effortMode) state.effortMode = String(data.effortMode);
      else state.effortMode = mode;
      state.appliedModel = data && data.appliedModel ? String(data.appliedModel) : "";
      if (mode === "auto") {
        state.resolvedDirectorVariant = "";
      } else if (data && data.resolvedDirectorVariant) {
        state.resolvedDirectorVariant = String(data.resolvedDirectorVariant);
      }
      fire();
      if (data && data.warning) toastInfo(t("effort.warning"), String(data.warning));
      else toastInfo(t("effort.changed", { mode: t("effort." + mode) }));
    } catch (err) {
      if (state.sessionId !== sid || request !== effortRequest) return;
      toastError(t("toast.effortFailed"), errorText(err, t));
    }
  }

  var media = mediaActionsModule.createMediaActions({
    svc: svc,
    t: t,
    state: state,
    editors: editors,
    fire: fire,
    toastInfo: toastInfo,
    toastError: toastError,
    ensureSession: ensureSession,
    setPreviewPath: setPreviewPath,
    rpc: rpc,
    releaseClipboardImage: releaseClipboardImage
  });

  /**
   * Show the inspector for an asset/worker target and remember its tab.
   * @param {any} target
   * @returns {any}
   */
  function openInspect(target) {
    if (!target) return null;
    var roots = workspacePath.rootsOf(state);
    var confined = workspacePath.confineInspectTarget(registryModule.clonePlain(target), function (path) {
      return typeof path === "string" && (helpers.isUrlLike(path) || !workspacePath.pathError(path, roots)) ? path : "";
    });
    var normalized = typeof confined === "string" ? { kind: "asset", path: confined } : confined;
    if (!normalized) return null;
    state.inspectOpen = true;
    state.inspectTarget = normalized;
    if (!state.inspectTabs || typeof state.inspectTabs !== "object") state.inspectTabs = {};
    var key = String(
      normalized.key || normalized.path || normalized.workerId ||
      (normalized.kind === "worker" && normalized.id ? normalized.id : "") ||
      normalized.id || normalized.kind || ""
    );
    if (key && !state.inspectTabs[key]) state.inspectTabs[key] = "details";
    if (normalized.path) state.selectedAssetPath = String(normalized.path);
    if (normalized.kind === "worker" && normalized.id) state.selectedWorkerId = String(normalized.id);
    else if (normalized.workerId) state.selectedWorkerId = String(normalized.workerId);
    if (normalized.path && helpers.isPlayableVideoPath(String(normalized.path))) ensureVideo(String(normalized.path));
    fire();
    return normalized;
  }

  /** Hide the active inspector. */
  function closeInspect() {
    if (!state.inspectOpen && state.inspectTarget === null) return;
    state.inspectOpen = false;
    state.inspectTarget = null;
    fire();
  }

  /** @returns {any} plain cloned state snapshot */
  function getSnapshot() {
    return registryModule.clonePlain(state);
  }

  var host = /** @type {any} */ ({
    ctx: ctx,
    registry: registry,
    changed: changed,
    state: state,
    rpc: rpc,
    editors: editors,
    svc: svc,
    t: t,
    fire: fire,
    logError: logError,
    toastError: toastError,
    toastInfo: toastInfo,
    cleanupMedia: cleanupMedia,
    releaseVideo: releaseVideo,
    releaseClipboardImage: releaseClipboardImage,
    releaseImages: releaseImages,
    imageFor: imageFor,
    thumbFor: thumbFor,
    progressiveImage: progressiveImage,
    ensureSession: ensureSession,
    clearSession: clearSession,
    ensureVideo: ensureVideo,
    setPreviewPath: setPreviewPath,
    setActiveProject: setActiveProject,
    refresh: refresh,
    refreshAssets: refreshAssets,
    setEffortMode: setEffortMode,
    openInBrowser: media.openInBrowser,
    requestOpen: media.requestOpen,
    readTextPreview: media.readTextPreview,
    openSubagentSession: media.openSubagentSession,
    openInspect: openInspect,
    closeInspect: closeInspect,
    getSnapshot: getSnapshot,
    teamSnapshot: teamHot.snapshot,
    holdTeamSnapshot: teamHot.hold,
    pasteClipboardImage: media.pasteClipboardImage,
    playAudioFile: media.playAudioFile,
    stopAudio: media.stopAudio,
    pauseAudio: media.pauseAudio,
    resumeAudio: media.resumeAudio,
    importReference: media.importReference,
    pickReferenceFile: media.pickReferenceFile,
    openLocalApp: media.openLocalApp,
    revealInExplorer: media.revealInExplorer,
    launchToolSurface: function (/** @type {string} */ toolId, /** @type {any} */ options) { return toolSurfaces.launchToolSurface(host, toolId, options); },
    stopToolSurface: function (/** @type {string} */ toolId) { return toolSurfaces.stopToolSurface(host, toolId); },
    openToolSurface: function (/** @type {string} */ toolId, /** @type {any} */ options) { return toolSurfaces.openToolSurface(host, toolId, options); },
    closeToolSurface: function (/** @type {string} */ toolId) { return toolSurfaces.closeToolSurface(host, toolId); },
    readToolSurfaceContext: function (/** @type {string} */ toolId) { return toolSurfaces.readToolSurfaceContext(host, toolId); },
    popToolSurfaceToBrowser: function (/** @type {string} */ toolId) { return toolSurfaces.popToolSurfaceToBrowser(host, toolId); },
    classifyPath: classifyPath,
    dispose: function () {
      if (contractHandle) {
        try { contractHandle.withdraw(); } catch (ignored) { /* already withdrawn */ }
      }
      if (refresher) refresher.dispose();
      cleanupMedia();
    }
  });
  var contractHandle = registryModule.provideStudioContract(ctx, host, registry);
  host.studioContract = contractHandle;
  return host;
}

module.exports = { createHost: createHost };
