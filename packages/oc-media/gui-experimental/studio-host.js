"use strict";

// Stateful studio host: binds the shared state (rpc-helpers.js) to ctx
// services and implements every action the tabs and init.js need —
// session-scoped refresh, effort changes, preview requests, Desktop
// Browser opens, clipboard paste, audio playback and media cleanup.

var helpers = require("./rpc-helpers.js");
var mediaActionsModule = require("./media-actions.js");
var mediaCache = require("./media-cache.js");
var refreshModule = require("./studio-refresh.js");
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
  var rpc = helpers.createRpc(ctx.GetService("Server"), function (sid) {
    return helpers.resolveRpcOptions(svc, state, sid);
  }, t);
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
    mediaCache.release(svc);
  }

  /**
   * Memoized Images handle for an http(s) URL or workspace-relative path.
   * @param {string} path
   * @returns {any}
   */
  function imageFor(path) {
    return mediaCache.imageFor(svc, path);
  }

  /** Release video, stop audio, close embed, free clipboard and cached images. */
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
    releaseClipboardImage();
    releaseImages();
  }

  /** Reset every per-session field so stale data never leaks between sessions. */
  function resetSessionState() {
    cleanupMedia();
    state.sessionId = "";
    state.sessionDirectory = "";
    state.sessionServer = "";
    state.effortMode = "auto";
    state.appliedModel = "";
    state.directorId = "";
    state.resolvedDirectorVariant = "";
    state.configPaths = null;
    state.roles = [];
    state.customRoles = [];
    state.activeWorkers = [];
    state.recentPreviews = [];
    state.assets = [];
    state.workspaceRoot = "";
    state.previewPath = "";
    state.compareA = "";
    state.compareB = "";
    state.compareSplit = 0;
    state.audioPlaying = false;
    state.audioPath = "";
    state.loading = false;
    state.assetsLoading = false;
    state.error = "";
    state.refreshedAt = 0;
    editors.path.SetText("");
    editors.compareA.SetText("");
    editors.compareB.SetText("");
  }

  /**
   * Switching sessions drops all per-session state and media handles so a
   * deliverable from the previous session never leaks into the new one.
   * @param {string} sessionId
   * @param {string} [directory]
   * @param {string} [serverId]
   */
  function ensureSession(sessionId, directory, serverId) {
    var next = String(sessionId || "");
    if (next && next !== state.sessionId) {
      if (refresher) refresher.reset();
      resetSessionState();
      state.sessionId = next;
    }
    if (directory) state.sessionDirectory = String(directory);
    if (serverId) state.sessionServer = String(serverId);
  }

  /** Clear the routed session and every per-session field (draft/home route). */
  function clearSession() {
    if (refresher) refresher.reset();
    resetSessionState();
    state.sessionId = "";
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

  refresher = refreshModule.createRefreshController({
    state: state,
    rpc: rpc,
    svc: svc,
    t: t,
    fire: fire,
    ensureSession: ensureSession
  });
  var refresh = refresher.refresh;
  var refreshAssets = refresher.refreshAssets;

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
      if (state.sessionId !== sid) return;
      toastError(t("toast.effortFailed"), errorText(err, t));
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
      releaseClipboardImage();
      state.clipboardImage = result;
      state.previewPath = "";
      state.tab = "preview";
      fire();
      toastInfo(t("preview.clipboardDone"));
      try { svc("Layout").OpenPanel("studio"); } catch (ignored) { /* already open */ }
    } catch (err) {
      if (state.sessionId !== sid) return;
      toastError(t("preview.clipboardEmpty"), errorText(err, t));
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
        toastError(t("preview.audioStop"), errorText(err, t));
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
      toastError(t("toast.previewFailed"), errorText(err, t));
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
    releaseClipboardImage: releaseClipboardImage,
    releaseImages: releaseImages,
    imageFor: imageFor,
    ensureSession: ensureSession,
    clearSession: clearSession,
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
      if (refresher) refresher.dispose();
      cleanupMedia();
    }
  };
}

module.exports = { createHost: createHost };
