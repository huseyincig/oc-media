"use strict";

// Stateful studio host: binds the shared state (rpc-helpers.js) to ctx
// services and implements every action the tabs and init.js need —
// session-scoped refresh, effort changes, preview requests, Desktop
// Browser opens, clipboard paste, audio playback and media cleanup.

var helpers = require("./rpc-helpers.js");
var mediaActionsModule = require("./media-actions.js");
var EFFORT_MODES = helpers.EFFORT_MODES;
var classifyPath = helpers.classifyPath;
var assetPathOf = helpers.assetPathOf;
var assetKindOf = helpers.assetKindOf;
var assetLabelOf = helpers.assetLabelOf;
var errorText = helpers.errorText;

/**
 * @param {any} ctx WindowContext from plugin.defineWindow
 * @returns {any} studio host shared by init.js and the panel tabs
 */
function createHost(ctx) {
  var changed = ctx.CreateSignal();
  var state = helpers.createInitialState();
  var rpc = helpers.createRpc(ctx.GetService("Server"), function (sid) {
    return helpers.resolveRpcOptions(svc, state, sid);
  });
  var editors = {
    search: ctx.CreateEditor(""),
    path: ctx.CreateEditor(""),
    compareA: ctx.CreateEditor(""),
    compareB: ctx.CreateEditor("")
  };
  /** @type {Record<string, number>} */
  var SERVER_ASSET_KINDS = { image: 1, video: 1, audio: 1, web: 1, document: 1 };
  var refreshRunning = false;
  var refreshQueued = false;
  var refreshPromise = Promise.resolve();
  var assetsRunning = false;
  var assetsQueued = false;
  var assetsRequested = 0;
  var assetsPromise = Promise.resolve();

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

  /** Release video, stop audio, close embed, free clipboard image. */
  function cleanupMedia() {
    releaseVideo();
    try { svc("Audio").Stop(); } catch (ignored) { /* nothing playing */ }
    state.audioPlaying = false;
    state.audioPath = "";
    if (state.embedId) {
      try { svc("Embeds").Close(state.embedId); } catch (ignored) { /* already closed */ }
      state.embedId = null;
      state.embedUrl = "";
    }
    if (state.clipboardImage && state.clipboardImage.image) {
      try { svc("Images").Release(state.clipboardImage.image); } catch (ignored) { /* freed */ }
      state.clipboardImage = null;
    }
  }

  /**
   * Switching sessions drops per-session media handles so a video from the
   * previous session never plays into the new one.
   * @param {string} sessionId
   * @param {string} [directory]
   * @param {string} [serverId]
   */
  function ensureSession(sessionId, directory, serverId) {
    var next = String(sessionId || "");
    if (next && next !== state.sessionId) {
      cleanupMedia();
      state.sessionId = next;
      state.sessionDirectory = "";
      state.sessionServer = "";
      state.loading = false;
      state.assetsLoading = false;
      state.previewPath = "";
      state.compareA = "";
      state.compareB = "";
      editors.path.SetText("");
      editors.compareA.SetText("");
      editors.compareB.SetText("");
      state.error = "";
    }
    if (directory) state.sessionDirectory = String(directory);
    if (serverId) state.sessionServer = String(serverId);
  }

  /**
   * Open (or reuse) a hardware-accelerated Video handle for a video path.
   * Must be called from an event/task, never from a render.
   * @param {string} path
   * @returns {any}
   */
  function ensureVideo(path) {
    if (classifyPath(path) !== "video") return null;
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
      try { svc("Audio").Stop(); } catch (ignored) { /* nothing playing */ }
      state.audioPlaying = false;
      state.audioPath = "";
      if (state.videoSrc && state.videoSrc !== next) releaseVideo();
      state.previewPath = next;
      if (next) editors.path.SetText(next);
      if (classifyPath(next) === "video") ensureVideo(next);
    }
    fire();
  }

  /**
   * One coalesced refresh pass. Any call made while this loop is running
   * marks the dirty flag so the latest session/filter reloads next.
   * @returns {Promise<void>}
   */
  async function runRefresh() {
    try {
      while (refreshQueued) {
        refreshQueued = false;
        var sid = state.sessionId;
        state.loading = true;
        state.error = "";
        fire();
        try {
          var data = await rpc.getState(sid);
          if (state.sessionId !== sid) continue;
          if (data && typeof data === "object") {
            if (data.effortMode) state.effortMode = String(data.effortMode);
            if (data.appliedModel) state.appliedModel = String(data.appliedModel);
            if (data.directorId) state.directorId = String(data.directorId);
            if (data.resolvedDirectorVariant) {
              state.resolvedDirectorVariant = String(data.resolvedDirectorVariant);
            }
            if (data.configPaths) state.configPaths = data.configPaths;
            state.roles = helpers.normalizeRoles(data.roles, t);
            state.customRoles = state.roles.filter(function (/** @type {any} */ r) { return r.custom; });
            state.activeWorkers = helpers.normalizeWorkers(data.activeWorkers);
            if (Array.isArray(data.recentPreviews)) {
              state.recentPreviews = data.recentPreviews.map(function (/** @type {any} */ p) {
                return typeof p === "string" ? p : assetPathOf(p);
              }).filter(Boolean);
            }
            state.refreshedAt = svc("System").Now();
          }
          await refreshAssets(sid);
        } catch (err) {
          if (state.sessionId === sid) state.error = errorText(err);
        } finally {
          if (state.sessionId === sid) {
            state.loading = false;
            fire();
          }
        }
      }
    } finally {
      refreshRunning = false;
    }
  }

  /**
   * Load getState + assets for a session. Safe to call repeatedly; calls
   * made while a refresh is in flight coalesce into a follow-up pass.
   * @param {string} sessionId
   * @param {string} [directory]
   * @param {string} [serverId]
   * @returns {Promise<void>}
   */
  function refresh(sessionId, directory, serverId) {
    ensureSession(sessionId, directory, serverId);
    if (!state.sessionId) return Promise.resolve();
    refreshQueued = true;
    if (!refreshRunning) {
      refreshRunning = true;
      refreshPromise = runRefresh();
    }
    return refreshPromise;
  }

  /**
   * One coalesced assets pass, guarded by session and request generation so
   * an older response never overwrites a newer session or filter result.
   * @returns {Promise<void>}
   */
  async function runRefreshAssets() {
    try {
      while (assetsQueued) {
        assetsQueued = false;
        var sid = state.sessionId;
        var seq = assetsRequested;
        state.assetsLoading = true;
        fire();
        try {
          /** @type {any} */
          var input = { sessionID: sid, limit: 100 };
          if (SERVER_ASSET_KINDS[state.assetKind]) input.kind = state.assetKind;
          var data = await rpc.listAssets(input);
          if (state.sessionId !== sid || seq !== assetsRequested) continue;
          if (data && typeof data === "object") {
            if (data.workspaceRoot) state.workspaceRoot = String(data.workspaceRoot);
            var rows = Array.isArray(data.assets) ? data.assets : [];
            state.assets = rows.map(function (/** @type {any} */ asset) {
              var r = asset && typeof asset === "object" ? asset : {};
              return {
                path: assetPathOf(asset),
                kind: assetKindOf(asset),
                label: assetLabelOf(asset),
                absolutePath: typeof r.absolutePath === "string" ? r.absolutePath : "",
                sizeBytes: typeof r.sizeBytes === "number" ? r.sizeBytes : 0,
                modifiedAt: typeof r.modifiedAt === "string" ? r.modifiedAt : "",
                raw: asset
              };
            }).filter(function (/** @type {any} */ a) { return a.path; });
          }
        } catch (err) {
          if (state.sessionId === sid && seq === assetsRequested) {
            state.error = errorText(err);
          }
        } finally {
          if (state.sessionId === sid && seq === assetsRequested) {
            state.assetsLoading = false;
            fire();
          }
        }
      }
    } finally {
      assetsRunning = false;
    }
  }

  /**
   * @param {string} sessionId
   * @returns {Promise<void>}
   */
  function refreshAssets(sessionId) {
    ensureSession(sessionId);
    if (!state.sessionId) return Promise.resolve();
    assetsQueued = true;
    assetsRequested += 1;
    if (!assetsRunning) {
      assetsRunning = true;
      assetsPromise = runRefreshAssets();
    }
    return assetsPromise;
  }

  /**
   * @param {string} sessionId
   * @param {string} mode one of EFFORT_MODES
   * @returns {Promise<void>}
   */
  async function setEffortMode(sessionId, mode) {
    ensureSession(sessionId);
    var sid = state.sessionId;
    if (!sid || EFFORT_MODES.indexOf(mode) < 0) return;
    try {
      var data = await rpc.setEffort(sid, mode);
      if (state.sessionId !== sid) return;
      if (data && data.effortMode) state.effortMode = String(data.effortMode);
      else state.effortMode = mode;
      if (data && data.appliedModel) state.appliedModel = String(data.appliedModel);
      fire();
      if (data && data.warning) toastInfo(t("effort.warning"), String(data.warning));
      else toastInfo(t("effort.changed", { mode: t("effort." + mode) }));
    } catch (err) {
      if (state.sessionId !== sid) return;
      toastError(t("toast.effortFailed"), errorText(err));
    }
  }

  // Browser-pane opens and server-normalized preview requests (media-actions.js).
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
    rpc: rpc
  });
  var openInBrowser = media.openInBrowser;
  var requestOpen = media.requestOpen;

  /**
   * Read a clipboard image into the Images store (System.ClipboardImageAsync
   * in contract 1.23) and show it in the Preview tab.
   * @param {string} sessionId
   * @returns {Promise<void>}
   */
  async function pasteClipboardImage(sessionId) {
    ensureSession(sessionId);
    var sid = state.sessionId;
    try {
      var sys = svc("System");
      // Contract 1.23 names this ClipboardImageAsync; tolerate the older alias.
      var read = sys.ClipboardImageAsync || sys.ReadClipboardImageAsync;
      var result = read ? await read.call(sys) : null;
      if (state.sessionId !== sid) {
        if (result && result.image) {
          try { svc("Images").Release(result.image); } catch (ignored) { /* freed */ }
        }
        return;
      }
      if (!result || !result.image) {
        toastInfo(t("preview.clipboardEmpty"));
        return;
      }
      state.clipboardImage = result;
      state.previewPath = "";
      state.tab = "preview";
      fire();
      toastInfo(t("preview.clipboardDone"));
      try { svc("Layout").OpenPanel("studio"); } catch (ignored) { /* already open */ }
    } catch (err) {
      if (state.sessionId !== sid) return;
      toastError(t("preview.clipboardEmpty"), errorText(err));
    }
  }

  /**
   * Play an audio file to completion (PlayFileAsync resolves at the end
   * or when Stop() is pressed).
   * @param {string} path
   * @returns {Promise<void>}
   */
  async function playAudioFile(path) {
    var target = String(path || "");
    if (!target) return;
    var sid = state.sessionId;
    state.audioPath = target;
    state.audioPlaying = true;
    fire();
    try {
      await svc("Audio").PlayFileAsync(target);
    } catch (err) {
      if (state.sessionId === sid && state.audioPath === target) {
        toastError(t("preview.audioStop"), errorText(err));
      }
    } finally {
      if (state.sessionId === sid && state.audioPath === target) {
        state.audioPlaying = false;
        state.audioPath = "";
        fire();
      }
    }
  }

  /**
   * Open a picked/dropped reference file in the Preview tab.
   * @param {string} sessionId
   * @param {string} path
   * @returns {Promise<void>}
   */
  async function importReference(sessionId, path) {
    if (!path) return;
    await requestOpen({ sessionId: sessionId, path: path, mode: "studio" });
  }

  /**
   * Native file picker for client reference assets.
   * @param {string} sessionId
   * @returns {Promise<void>}
   */
  async function pickReferenceFile(sessionId) {
    ensureSession(sessionId);
    var sid = state.sessionId;
    try {
      var picked = await svc("Workspace").PickFileAsync({
        title: t("preview.pickFile"),
        multiple: false,
        extensions: ["png", "jpg", "jpeg", "gif", "webp", "svg", "mp4", "webm", "mov", "mp3", "wav", "ogg", "m4a", "flac", "pdf", "html", "htm"]
      });
      if (state.sessionId !== sid) return;
      if (picked && picked.length) await importReference(sid, picked[0]);
    } catch (err) {
      if (state.sessionId !== sid) return;
      toastError(t("toast.previewFailed"), errorText(err));
    }
  }

  /**
   * Open a file with the OS default application (the Explorer/Finder
   * reveal is the separate revealInExplorer action).
   * @param {string} path
   * @returns {boolean}
   */
  function openLocalApp(path) {
    try {
      return Boolean(svc("System").OpenPath(String(path || "")));
    } catch (ignored) {
      return false;
    }
  }

  /**
   * @param {string} path
   */
  function revealInExplorer(path) {
    try {
      svc("System").Reveal(String(path || ""));
    } catch (ignored) { /* path may be remote */ }
  }

  return {
    ctx: ctx,
    changed: changed,
    state: state,
    rpc: rpc,
    editors: editors,
    svc: svc,
    t: t,
    fire: fire,
    toastError: toastError,
    toastInfo: toastInfo,
    cleanupMedia: cleanupMedia,
    releaseVideo: releaseVideo,
    ensureSession: ensureSession,
    ensureVideo: ensureVideo,
    setPreviewPath: setPreviewPath,
    refresh: refresh,
    refreshAssets: refreshAssets,
    setEffortMode: setEffortMode,
    openInBrowser: openInBrowser,
    requestOpen: requestOpen,
    pasteClipboardImage: pasteClipboardImage,
    playAudioFile: playAudioFile,
    importReference: importReference,
    pickReferenceFile: pickReferenceFile,
    openLocalApp: openLocalApp,
    revealInExplorer: revealInExplorer,
    classifyPath: classifyPath,
    dispose: function () {
      cleanupMedia();
    }
  };
}

module.exports = { createHost: createHost };
