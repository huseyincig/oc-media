"use strict";
// Media actions split out of studio-host.js: Browser pane, previews, audio, reference picking and subagent tabs.
var helpers = require("./rpc-helpers.js");
var tasks = require("./studio-task.js");
var textPreviewStore = require("./text-preview-store.js");
var MAX_TEXT_PREVIEW_BYTES = 64 * 1024;
var MAX_TEXT_PREVIEW_READ_BYTES = 256 * 1024;
var TEXT_PREVIEW_CACHE_LIMIT = textPreviewStore.TEXT_PREVIEW_CACHE_LIMIT, storeTextPreview = textPreviewStore.storeTextPreview;
/** @param {string} value @returns {string} */
function normalizeSlashes(value) { return String(value || "").replace(/\\/g, "/"); }
/** Validate a text preview path before Workspace.ReadFileAsync. @param {string} path @param {any} state @returns {string} */
function textPreviewPathError(path, state) {
  if (helpers.isUrlLike(path)) return "URLs cannot be read as text previews.";
  var norm = normalizeSlashes(path);
  var parts = norm.split("/");
  for (var index = 0; index < parts.length; index += 1) {
    if (parts[index] === "..") return "Path traversal is not allowed for text preview.";
  }
  if (!helpers.isTextPreviewPath(path)) {
    return "Unsupported extension for text preview (allowed: " + Object.keys(helpers.TEXT_PREVIEW_EXTS).join(", ") + ").";
  }
  var isAbs = norm.charAt(0) === "/" || /^[A-Za-z]:\//.test(norm) || norm.indexOf("//") === 0;
  if (isAbs) {
    var root = state && state.workspaceRoot ? normalizeSlashes(String(state.workspaceRoot)).replace(/\/+$/, "") : "";
    if (!root) return "Path is outside the workspace.";
    var candidate = norm;
    var base = root;
    if (/^[A-Za-z]:\//.test(base)) {
      candidate = candidate.toLowerCase();
      base = base.toLowerCase();
    }
    if (candidate !== base && candidate.indexOf(base + "/") !== 0) return "Path is outside the workspace.";
  }
  var assets = state && Array.isArray(state.assets) ? state.assets : [];
  for (var assetIndex = 0; assetIndex < assets.length; assetIndex += 1) {
    var asset = assets[assetIndex];
    if (!asset || typeof asset !== "object") continue;
    if (normalizeSlashes(helpers.assetPathOf(asset)) !== norm) continue;
    if (typeof asset.sizeBytes === "number" && Number.isFinite(asset.sizeBytes) && asset.sizeBytes > MAX_TEXT_PREVIEW_READ_BYTES) {
      return "File too large for text preview";
    }
  }
  return "";
}
/**
 * @param {any} deps { svc, t, state, editors, fire, toastInfo, toastError,
 *   ensureSession, setPreviewPath, rpc, releaseClipboardImage }
 * @returns {any}
 */
function createMediaActions(deps) {
  var svc = deps.svc;
  var t = deps.t;
  var state = deps.state;
  var editors = deps.editors;
  var fire = deps.fire;
  var toastInfo = deps.toastInfo;
  var toastError = deps.toastError;
  var ensureSession = deps.ensureSession;
  var setPreviewPath = deps.setPreviewPath;
  var rpc = deps.rpc;
  var releaseClipboardImage = typeof deps.releaseClipboardImage === "function" ? deps.releaseClipboardImage : function () {};
  var audioSeq = 0, embedOpenGen = 0;
  /** @type {Map<string, Promise<any>>} */
  var textPreviewPending = new Map();
  /** @param {string} path @param {string} sessionId @returns {Promise<boolean>} */
  async function openInBrowser(path, sessionId) {
    var target = String(path || "");
    if (!target) return false;
    var openGen = ++embedOpenGen;
    var sid = String(sessionId || state.sessionId || "");
    try {
      var live = svc("Contracts").Use("browser");
      var browser = live && live.Get();
      if (browser && browser.canOpen(sid, target)) {
        if (helpers.isUrlLike(target)) browser.open(sid, target);
        else browser.openFile(sid, target);
        return true;
      }
    } catch (ignored) { /* fall through to Browser service */ }
    try {
      var browserSvc = svc("Browser");
      if (browserSvc && browserSvc.Available()) {
        var url = helpers.isUrlLike(target) ? target : browserSvc.NormalizeUrl(target, sid);
        var tab = await browserSvc.OpenAsync({ url: url, sessionId: sid });
        if (tab) return true;
      }
    } catch (ignored) { /* fall through to embeds */ }
    try {
      var embeds = svc("Embeds");
      if (embeds && embeds.Available() && helpers.isUrlLike(target)) {
        var id = await embeds.CreateAsync({ url: target, title: helpers.baseName(target) });
        if (id) {
          if ((sid && state.sessionId !== sid) || openGen !== embedOpenGen) {
            try { embeds.Close(id); } catch (ignored) { /* already closed */ }
            return false;
          }
          if (state.embedId) {
            try { embeds.Close(state.embedId); } catch (ignored) { /* already closed */ }
          }
          state.embedId = id;
          state.embedUrl = target;
          state.tab = "preview";
          fire();
          return true;
        }
      }
    } catch (ignored) { /* reported by caller */ }
    return false;
  }

  /**
   * Ask the server to normalize a preview request, then apply it locally.
   * Non-URL paths fail closed when the server RPC is unreachable; only
   * server-free http(s) URLs may continue without confinement.
   * @param {any} request { sessionId, path, mode, compareWith? }
   * @returns {Promise<any>} normalized result
   */
  async function requestOpen(request) {
    var requestedSid = String(request.sessionId || state.sessionId || "");
    var background = Boolean(request.background);
    if (!background) ensureSession(requestedSid, request.directory, request.serverId);
    var sid = background ? requestedSid : (state.sessionId || requestedSid);
    var path = String(request.path || "");
    var mode = String(request.mode || "studio");
    var compareWith = request.compareWith ? String(request.compareWith) : "";
    var isUrl = helpers.isUrlLike(path);
    var browserUrl = mode === "browser" && isUrl;
    var normalized = path;
    var normalizedCompare = compareWith;
    var rpcFailed = false;
    try {
      var data = await rpc.requestPreview({
        sessionID: sid,
        path: path,
        mode: mode,
        compareWith: compareWith || undefined
      });
      if (!background && state.sessionId !== sid) return { ok: false, normalizedPath: normalized };
      if (data && data.ok === false) {
        var unconfined = !isUrl || Boolean(compareWith && !helpers.isUrlLike(compareWith));
        if (unconfined) {
          var rejectReason = String(data.error || t("toast.previewFailed"));
          if (!background) toastError(t("toast.previewFailed"), rejectReason);
          return {
            ok: false,
            normalizedPath: path,
            ...(background ? { background: true } : {}),
            error: rejectReason
          };
        }
      } else if (data) {
        if (data.normalizedPath && (!browserUrl || helpers.isUrlLike(data.normalizedPath))) {
          normalized = String(data.normalizedPath);
        }
        if (data.compareWithPath) normalizedCompare = String(data.compareWithPath);
      }
    } catch (err) {
      rpcFailed = true;
      if (!background && state.sessionId !== sid) return { ok: false, normalizedPath: normalized };
      var failure = helpers.errorText(err, t);
      var unsafe = !isUrl || Boolean(compareWith && !helpers.isUrlLike(compareWith));
      if (unsafe) {
        if (!background) toastError(t("toast.previewFailed"), failure);
        return {
          ok: false,
          normalizedPath: path,
          compareWithPath: normalizedCompare,
          error: failure,
          ...(background ? { background: true } : {})
        };
      }
      if (!background && !browserUrl) {
        toastInfo(t("toast.serverUnavailableLocal"), failure);
      }
    }
    if (background) {
      return {
        ok: !rpcFailed,
        background: true,
        normalizedPath: normalized,
        compareWithPath: normalizedCompare
      };
    }
    if (mode === "browser") {
      var target = browserUrl ? path : normalized;
      var opened = await openInBrowser(target, sid);
      if (state.sessionId !== sid) return { ok: opened, normalizedPath: target };
      if (!opened) toastError(t("toast.browserFailed"), target);
      return { ok: opened, normalizedPath: target };
    }
    if (state.sessionId !== sid) return { ok: false, normalizedPath: normalized };
    if (mode === "compare") {
      if (state.audioPlaying || state.audioTimer) pauseAudio();
      if (state.videoId) { try { svc("Video").Pause(state.videoId); } catch (ignored) { /* released */ } }
      state.compareA = normalized;
      state.compareB = normalizedCompare || state.compareB || "";
      editors.compareA.SetText(state.compareA);
      editors.compareB.SetText(state.compareB);
      state.tab = "compare";
    } else {
      state.tab = "preview";
      setPreviewPath(normalized);
    }
    try { svc("Layout").OpenPanel("studio"); } catch (ignored) { /* panel may already show */ }
    fire();
    return { ok: true, normalizedPath: normalized, compareWithPath: normalizedCompare };
  }

  /**
   * Read a text file off the UI thread, capped at 64KB and cached in state.
   * @param {string} path
   * @param {any} [options] { force?: boolean }
   * @returns {Promise<any>}
   */
  function readTextPreview(path, options) {
    var target = String(path || "");
    if (!target) return Promise.resolve(null);
    var force = Boolean(options && typeof options === "object" && options.force);
    if (!state.textPreviews || typeof state.textPreviews !== "object") state.textPreviews = {};
    var cacheKey = helpers.workspaceCacheKey(state, target);
    var invalid = textPreviewPathError(target, state);
    if (invalid) {
      var rejected = { path: target, status: "error", ok: false, text: "", truncated: false, error: invalid };
      storeTextPreview(state, cacheKey, rejected);
      if (typeof fire === "function") fire();
      return Promise.resolve(rejected);
    }
    var cached = state.textPreviews[cacheKey];
    var cachedError = Boolean(cached && typeof cached === "object" && cached.status === "error");
    if (!force && !cachedError) {
      if (typeof cached === "string") {
        var wrapped = { path: target, status: "loaded", ok: true, text: cached, truncated: false, error: "" };
        storeTextPreview(state, cacheKey, wrapped);
        return Promise.resolve(wrapped);
      }
      if (cached && cached.status !== "loading") {
        storeTextPreview(state, cacheKey, cached);
        return Promise.resolve(cached);
      }
    }
    var sid = state.sessionId, revision = state.mediaRevision || 0;
    var pendingKey = sid + "|" + revision + "|" + cacheKey;
    var pending = textPreviewPending.get(pendingKey);
    if (pending) return pending;
    storeTextPreview(state, cacheKey, {
      path: target, status: "loading", ok: false, text: "", truncated: false, error: ""
    });
    var promise = Promise.resolve().then(function () {
      var workspace = null;
      try { workspace = svc("Workspace"); } catch (ignored) { workspace = null; }
      if (!workspace || typeof workspace.ReadFileAsync !== "function") {
        return { ok: false, text: "", truncated: false, error: t("toast.previewFailed") };
      }
      return workspace.ReadFileAsync(target, { maxBytes: MAX_TEXT_PREVIEW_READ_BYTES });
    }).then(function (/** @type {any} */ result) {
      var rawText = "";
      var error = "";
      var reportedSize = 0;
      if (typeof result === "string") rawText = result;
      else if (result && typeof result === "object") {
        rawText = typeof result.text === "string" ? result.text : "";
        error = result.error ? String(result.error) : "";
        if (typeof result.sizeBytes === "number" && Number.isFinite(result.sizeBytes)) reportedSize = result.sizeBytes;
        else if (typeof result.bytes === "number" && Number.isFinite(result.bytes)) reportedSize = result.bytes;
      }
      if (!rawText && error) return { ok: false, text: "", truncated: false, error: error };
      if (reportedSize > MAX_TEXT_PREVIEW_READ_BYTES || rawText.length > MAX_TEXT_PREVIEW_READ_BYTES) {
        return { ok: false, text: "", truncated: false, error: "File too large for text preview" };
      }
      var truncated = rawText.length > MAX_TEXT_PREVIEW_BYTES;
      var text = truncated ? rawText.slice(0, MAX_TEXT_PREVIEW_BYTES) : rawText;
      return { ok: true, text: text, truncated: truncated, error: "" };
    }).catch(function (/** @type {any} */ err) {
      return { ok: false, text: "", truncated: false, error: helpers.errorText(err, t) };
    }).then(function (/** @type {any} */ outcome) {
      textPreviewPending.delete(pendingKey);
      var record = {
        path: target,
        status: outcome.ok ? "loaded" : "error",
        ok: Boolean(outcome.ok),
        text: String(outcome.text || ""),
        truncated: Boolean(outcome.truncated),
        error: outcome.error ? String(outcome.error) : ""
      };
      if (state.sessionId === sid && (state.mediaRevision || 0) === revision && helpers.workspaceCacheKey(state, target) === cacheKey) {
        storeTextPreview(state, cacheKey, record);
        if (typeof fire === "function") fire();
      }
      return record;
    });
    textPreviewPending.set(pendingKey, promise);
    return promise;
  }
  /** @returns {void} */
  function cancelAudioPoll() {
    if (state.audioTimer !== null && state.audioTimer !== undefined) tasks.cancel(state.audioTimer);
    state.audioTimer = null;
  }
  /** @returns {boolean} */
  function shouldPollAudio() {
    var platform = "";
    try {
      var app = svc("App");
      if (app && app.Platform !== undefined && app.Platform !== null) platform = String(app.Platform);
    } catch (ignored) { platform = ""; }
    return platform !== "linux";
  }
  /** @returns {boolean} */
  function audioPollAllowed() {
    if (!state.audioPlaying || state.audioPaused) return false;
    return String(state.tab || "preview") === "preview";
  }

  /**
   * @param {string} sid
   * @param {number} seq
   * @param {string} target
   * @returns {void}
   */
  function scheduleAudioPoll(sid, seq, target) {
    cancelAudioPoll();
    if (state.sessionId !== sid || state.audioPath !== target || !state.audioPlaying || audioSeq !== seq) return;
    if (!audioPollAllowed()) return;
    state.audioTimer = tasks.delay(0.25, function () {
      state.audioTimer = null;
      if (state.sessionId !== sid || state.audioPath !== target || !state.audioPlaying || audioSeq !== seq) return;
      if (!audioPollAllowed()) {
        if (String(state.tab || "preview") !== "preview") pauseAudio();
        return;
      }
      try { if (typeof fire === "function") fire(); } catch (ignored) { /* disposed */ }
      scheduleAudioPoll(sid, seq, target);
    });
  }

  /** Pause playback and audio clock polling (used off-tab or panel hidden). @returns {void} */
  function pauseAudio() {
    cancelAudioPoll();
    if (!state.audioPlaying || state.audioPaused) return;
    try {
      var audio = svc("Audio");
      if (audio && typeof audio.Pause === "function") audio.Pause();
    } catch (ignored) { /* unavailable */ }
    state.audioPaused = true;
  }

  /** Resume playback and restart the single host-owned clock poll. @returns {void} */
  function resumeAudio() {
    if (!state.audioPlaying) return;
    try {
      var audio = svc("Audio");
      if (audio && typeof audio.Resume === "function") audio.Resume();
    } catch (ignored) { /* unavailable */ }
    state.audioPaused = false;
    if (shouldPollAudio() && audioPollAllowed()) scheduleAudioPoll(state.sessionId, audioSeq, state.audioPath);
  }

  /** Stop audio playback and cancel any pending clock poll. @returns {void} */
  function stopAudio() {
    cancelAudioPoll();
    audioSeq += 1;
    try { svc("Audio").Stop(); } catch (ignored) { /* nothing playing */ }
    state.audioPlaying = false;
    state.audioPath = "";
    state.audioPaused = false;
  }

  /** Play an audio file to completion, stopping any previous clip first. @param {string} path @returns {Promise<void>} */
  async function playAudioFile(path) {
    var target = String(path || "");
    if (!target) return;
    var sid = state.sessionId;
    stopAudio();
    var seq = audioSeq;
    state.audioPath = target;
    state.audioPlaying = true;
    if (typeof fire === "function") fire();
    if (shouldPollAudio()) scheduleAudioPoll(sid, seq, target);
    try {
      await svc("Audio").PlayFileAsync(target);
    } catch (err) {
      if (state.sessionId === sid && state.audioPath === target && audioSeq === seq) {
        toastError(t("preview.audioStop"), helpers.errorText(err, t));
      }
    } finally {
      if (state.sessionId === sid && state.audioPath === target && audioSeq === seq) {
        cancelAudioPoll();
        state.audioPlaying = false;
        state.audioPath = "";
        if (typeof fire === "function") fire();
      }
    }
  }
  /** @param {string} sessionId @param {string} path @returns {Promise<void>} */
  async function importReference(sessionId, path) {
    if (!path) return;
    await requestOpen({ sessionId: sessionId, path: path, mode: "studio" });
  }
  /** @param {string} sessionId @returns {Promise<void>} */
  async function pickReferenceFile(sessionId) {
    ensureSession(sessionId);
    var sid = state.sessionId;
    try {
      var picked = await svc("Workspace").PickFileAsync({
        title: t("preview.pickFile"),
        multiple: false,
        extensions: [
          "png", "jpg", "jpeg", "gif", "webp", "svg", "mp4", "webm", "mov",
          "mp3", "wav", "ogg", "m4a", "flac", "pdf", "html", "htm"
        ]
      });
      if (state.sessionId !== sid) return;
      if (picked && picked.length) await importReference(sid, picked[0]);
    } catch (err) {
      if (state.sessionId !== sid) return;
      toastError(t("toast.previewFailed"), helpers.errorText(err, t));
    }
  }
  /** @param {string} path @returns {boolean} */
  function openLocalApp(path) {
    try { return Boolean(svc("System").OpenPath(String(path || ""))); } catch (ignored) { return false; }
  }
  /** @param {string} path @returns {void} */
  function revealInExplorer(path) {
    try { svc("System").Reveal(String(path || "")); } catch (ignored) { /* path may be remote */ }
  }
  /** @param {string} sessionId @returns {Promise<void>} */
  async function pasteClipboardImage(sessionId) {
    ensureSession(sessionId);
    var sid = state.sessionId;
    try {
      var sys = svc("System");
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
      if (typeof setPreviewPath === "function") setPreviewPath("");
      state.tab = "preview";
      fire();
      toastInfo(t("preview.clipboardDone"));
      try { svc("Layout").OpenPanel("studio"); } catch (ignored) { /* already open */ }
    } catch (err) {
      if (state.sessionId !== sid) return;
      toastError(t("preview.clipboardEmpty"), helpers.errorText(err, t));
    }
  }
  /** @param {string} childSessionId @returns {string | null} */
  function openSubagentSession(childSessionId) {
    var id = String(childSessionId || "");
    if (!id) return null;
    try {
      var tabs = svc("Tabs");
      if (!tabs || typeof tabs.Open !== "function") return null;
      return tabs.Open({ sessionId: id, focus: true }) || null;
    } catch (ignored) {
      return null;
    }
  }
  return {
    openInBrowser: openInBrowser,
    requestOpen: requestOpen,
    readTextPreview: readTextPreview,
    playAudioFile: playAudioFile,
    stopAudio: stopAudio,
    pauseAudio: pauseAudio,
    resumeAudio: resumeAudio,
    importReference: importReference,
    pickReferenceFile: pickReferenceFile,
    openLocalApp: openLocalApp,
    revealInExplorer: revealInExplorer,
    pasteClipboardImage: pasteClipboardImage,
    openSubagentSession: openSubagentSession
  };
}

module.exports = {
  MAX_TEXT_PREVIEW_BYTES: MAX_TEXT_PREVIEW_BYTES,
  MAX_TEXT_PREVIEW_READ_BYTES: MAX_TEXT_PREVIEW_READ_BYTES,
  TEXT_PREVIEW_CACHE_LIMIT: TEXT_PREVIEW_CACHE_LIMIT,
  createMediaActions: createMediaActions
};
