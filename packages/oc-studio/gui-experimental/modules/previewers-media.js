"use strict";
// Media previewers: raster/SVG images with a context menu, hardware video
// handles with native transport controls, OS-guarded audio controls and web /
// embed cards. Host APIs are feature-detected so minimal test hosts keep working.
var ui = require("@opencode/ui");
var helpers = require("../rpc-helpers.js");
var mediaCache = require("../shell/media-cache.js");
var tasks = require("../shell/studio-task.js");
/** @type {number[]} */
var RATES = [0.5, 1, 1.5, 2];
/** @type {Record<string, number>} */
var IMAGE_EXTS = { png: 1, webp: 1, jpg: 1, jpeg: 1, gif: 1, svg: 1, avif: 1, bmp: 1, tif: 1, tiff: 1, heic: 1, heif: 1, ico: 1 };
/** @param {any} host @param {string} key @param {string} fallback @param {any} [args] @returns {string} */
function tr(host, key, fallback, args) {
  try { if (host && typeof host.t === "function") { var value = host.t(key, args); if (value !== undefined && value !== null && String(value) && String(value) !== key) return String(value); } } catch (ignored) { /* fallback */ }
  return fallback || String(key || "");
}
/** @param {string} key @param {string} text @param {any} [extra] @param {() => any} [onPress] @returns {any} */
function btn(key, text, extra, onPress) {
  var p = extra || {};
  return ui.button({ key: key, text: text, icon: p.icon, size: p.size || "small", variant: p.variant || "ghost", disabled: p.disabled, pressed: p.pressed, label: p.label, onPress: onPress || p.onPress });
}
/** @param {any} host @param {string} name @returns {any} */
function svcOf(host, name) { try { return host && typeof host.svc === "function" ? host.svc(name) : null; } catch (ignored) { return null; } }
/** @param {any} host @returns {any} */
function stateOf(host) { return host && host.state ? host.state : {}; }
/** @param {any} host @returns {void} */
function fire(host) { try { if (host && typeof host.fire === "function") host.fire(); } catch (ignored) { /* disposed */ } }
/** @param {any} host @param {string} label @param {any} err @returns {void} */
function logError(host, label, err) { try { if (host && typeof host.logError === "function") host.logError("OC-Studio preview: " + label, err); } catch (ignored) { /* best-effort */ } }
/** @param {string} path @returns {string} */
function extensionOf(path) {
  var clean = String(path || "").split(/[?#]/)[0];
  var dot = clean.lastIndexOf(".");
  return dot < 0 || dot === clean.length - 1 ? "" : clean.slice(dot + 1).toLowerCase();
}
/** @param {any} host @param {string} path @returns {boolean} */
function openLocalApp(host, path) {
  var opened = false;
  try {
    if (host && typeof host.openLocalApp === "function") opened = Boolean(host.openLocalApp(path));
    else { var system = svcOf(host, "System"); opened = Boolean(system && typeof system.OpenPath === "function" && system.OpenPath(path)); }
  } catch (ignored) { opened = false; }
  if (!opened && host && typeof host.toastError === "function") { try { host.toastError(tr(host, "toast.previewFailed", "Could not open the preview"), path); } catch (ignored) { /* toast */ } }
  return opened;
}
/** @param {any} value @returns {boolean} */
function looksHost(value) { return Boolean(value && typeof value === "object" && (value.state || typeof value.svc === "function" || typeof value.t === "function" || typeof value.progressiveImage === "function" || typeof value.imageFor === "function")); }
/** @param {any} value @returns {boolean} */
function looksAsset(value) { return typeof value === "string" || Boolean(value && typeof value === "object" && (typeof value.path === "string" || typeof value.kind === "string" || typeof value.file === "string")); }
/** @param {any} value @returns {any} */
function normalizeAsset(value) { if (value && typeof value === "object") return value; var path = String(value || ""); return { path: path, kind: helpers.classifyPath(path), label: helpers.baseName(path) }; }
/** @param {any} a @param {any} b @param {any} c @param {any} d @returns {any} */
function resolveArgs(a, b, c, d) {
  if (looksHost(a)) {
    if (typeof b === "string" && c && typeof c === "object" && looksAsset(c)) return { host: a, asset: normalizeAsset(c), view: d && typeof d === "object" ? d : null, sessionId: b };
    if (!looksAsset(b) && typeof c === "string" && looksAsset(d)) return { host: a, asset: normalizeAsset(d), view: b && typeof b === "object" ? b : null, sessionId: c };
    if (looksAsset(b)) return { host: a, asset: normalizeAsset(b), view: c && typeof c === "object" ? c : null, sessionId: typeof d === "string" ? d : (typeof c === "string" ? c : "") };
    return { host: a, asset: normalizeAsset(b || c), view: c && typeof c === "object" ? c : null, sessionId: typeof d === "string" ? d : "" };
  }
  if (looksHost(b) && !looksAsset(a)) {
    if (typeof c === "string" && looksAsset(d)) return { host: b, asset: normalizeAsset(d), view: a && typeof a === "object" ? a : null, sessionId: c };
    if (looksAsset(c)) return { host: b, asset: normalizeAsset(c), view: a && typeof a === "object" ? a : null, sessionId: typeof d === "string" ? d : "" };
  }
  return { host: b || {}, asset: normalizeAsset(a), view: c && typeof c === "object" ? c : null, sessionId: typeof d === "string" ? d : (typeof c === "string" ? c : "") };
}
/** @param {any} host @param {string} path @returns {any} */
function imageHandle(host, path) {
  var target = String(path || "");
  if (!target) return null;
  try { if (host && typeof host.progressiveImage === "function") { var progressive = host.progressiveImage(target); if (progressive !== null && progressive !== undefined) return progressive; } } catch (ignored) { /* fall through */ }
  try { if (host && typeof host.imageFor === "function") { var full = host.imageFor(target); if (full !== null && full !== undefined) return full; } } catch (ignored) { /* fall through */ }
  try { if (host && typeof host.svc === "function") return mediaCache.imageFor(host.svc, target, "full", helpers.workspaceScopeKey(stateOf(host))); } catch (ignored) { /* unavailable */ }
  return null;
}
/** Schedule Inspect-tab video handle allocation outside render when missing. @param {any} host @param {string} path */
function ensureVideoDeferred(host, path) {
  var state = stateOf(host);
  if (!host || typeof host.ensureVideo !== "function" || !path) return;
  if (state.videoId && (!state.videoSrc || state.videoSrc === path)) return;
  var sid = String(state.sessionId || "");
  var scope = helpers.workspaceScopeKey(state);
  var key = sid + "|" + scope + "|" + path;
  var attempts = host.__videoEnsureAttempted && typeof host.__videoEnsureAttempted === "object" ? host.__videoEnsureAttempted : (host.__videoEnsureAttempted = {});
  if (attempts[key]) return;
  attempts[key] = true;
  tasks.defer(function () {
    var fresh = stateOf(host);
    if (String(fresh.sessionId || "") !== sid || helpers.workspaceScopeKey(fresh) !== scope) return;
    if (fresh.videoId && (!fresh.videoSrc || fresh.videoSrc === path)) return;
    try {
      host.ensureVideo(path);
      if (fresh.videoId && (!fresh.videoSrc || fresh.videoSrc === path)) {
        delete attempts[key];
        fire(host);
      }
    } catch (ignored) { /* allocation failed; keep guard to avoid render loops */ }
  });
}
/** @param {number} seconds @returns {string} */
function formatTime(seconds) {
  var total = Math.floor(typeof seconds === "number" && Number.isFinite(seconds) && seconds > 0 ? seconds : 0);
  return String(Math.floor(total / 60)).padStart(2, "0") + ":" + String(total % 60).padStart(2, "0");
}
/** @param {number} rate @returns {string} */
function rateLabel(rate) { return String(rate) + "x"; }
/** @param {any} host @param {any} spec @returns {Promise<string | null>} */
async function openMenu(host, spec) {
  var menu = svcOf(host, "Menu");
  if (!menu || typeof menu.OpenAsync !== "function") return null;
  try { return await menu.OpenAsync(spec); } catch (err) { logError(host, "menu", err); return null; }
}
/** @param {any} host @param {string} key @param {number} current @param {(rate: number) => void} applyRate @returns {any} */
function speedControl(host, key, current, applyRate) {
  var menu = svcOf(host, "Menu");
  if (menu && typeof menu.OpenAsync === "function") {
    return btn(key, rateLabel(current), { icon: "sliders", label: tr(host, "preview.rate", "Speed") + " " + rateLabel(current) }, async function () {
      /** @type {any} */
      var spec = { anchorKey: key, label: tr(host, "preview.rate", "Speed"), items: RATES.map(function (/** @type {number} */ rate) { return { id: String(rate), title: rateLabel(rate), checked: Math.abs(Number(current) - rate) < 0.01 }; }) };
      var picked = await openMenu(host, spec);
      if (!picked) return;
      var next = parseFloat(String(picked));
      if (Number.isFinite(next) && next > 0) applyRate(next);
    });
  }
  return ui.row({ key: key + "-rates", gap: 2 }, RATES.map(function (/** @type {number} */ rate) {
    var selected = Math.abs(Number(current) - rate) < 0.01;
    return btn(key + "-" + rate, rateLabel(rate), { variant: selected ? "primary" : "ghost", pressed: selected, label: tr(host, "preview.rate", "Speed") + " " + rateLabel(rate) }, function () { applyRate(rate); });
  }));
}
/** @param {any} host @param {string} key @param {number} time @param {number} duration @param {(seconds: number) => void} onSeek @returns {any} */
function seekSlider(host, key, time, duration, onSeek) {
  if (typeof ui.slider !== "function" || !(duration > 0)) return null;
  var value = Math.max(0, Math.min(duration, Number.isFinite(time) ? time : 0));
  return ui.slider({
    key: key, value: value, min: 0, max: duration, step: 0.1, size: "small", grow: 1, label: tr(host, "preview.seek", "Seek"),
    onChange: function (/** @type {any} */ event) { var next = event && typeof event.numberValue === "number" ? event.numberValue : Number(event && event.value); if (Number.isFinite(next)) onSeek(Math.max(0, Math.min(duration, next))); }
  });
}
/** @param {any} asset @returns {boolean} */
function matchesImage(asset) {
  var path = helpers.assetPathOf(asset);
  var ext = extensionOf(path);
  return Boolean(path) && !helpers.isMasterFile(path) && (Boolean(IMAGE_EXTS[ext]) || helpers.assetKindOf(asset) === "image");
}
/** Only actual playable video containers may render through ui.video. @param {any} asset @returns {boolean} */
function matchesVideo(asset) { return helpers.isPlayableVideoPath(helpers.assetPathOf(asset)); }
/** @param {any} asset @returns {boolean} */
function matchesAudio(asset) { return helpers.assetKindOf(asset) === "audio" || helpers.classifyPath(helpers.assetPathOf(asset)) === "audio"; }
/** @param {any} asset @returns {boolean} */
function matchesWeb(asset) { var path = helpers.assetPathOf(asset); return helpers.assetKindOf(asset) === "web" || helpers.isUrlLike(path) || helpers.classifyPath(path) === "web"; }
/** @param {any} host @param {string} path @param {string} sessionId @param {any} event @returns {Promise<void>} */
async function imageContextMenu(host, path, sessionId, event) {
  /** @type {any} */
  var spec = { label: tr(host, "preview.imageMenu", "Image actions"), items: [
    { id: "browser", title: tr(host, "preview.openBrowser", "Open in Browser"), icon: "globe" },
    { id: "local", title: tr(host, "preview.openLocal", "Open in local app"), icon: "monitor" },
    { id: "reveal", title: tr(host, "preview.reveal", "Reveal in Folder"), icon: "folder" },
    { id: "compare", title: tr(host, "preview.compareWith", "Set as Compare B"), icon: "split" },
    { id: "pin", title: tr(host, "preview.pinTab", "Pin in Tab"), icon: "eye" }
  ] };
  if (event && typeof event.x === "number" && typeof event.y === "number") { spec.x = event.x; spec.y = event.y; } else spec.anchorKey = "preview-image-box";
  var picked = await openMenu(host, spec);
  if (!picked) return;
  var state = stateOf(host);
  var sid = sessionId || state.sessionId || "";
  if (picked === "browser") { try { if (host && typeof host.requestOpen === "function") await host.requestOpen({ sessionId: sid, path: path, mode: "browser" }); } catch (err) { logError(host, "open browser", err); } }
  else if (picked === "local") openLocalApp(host, path);
  else if (picked === "reveal") { try { if (host && typeof host.revealInExplorer === "function") host.revealInExplorer(path); } catch (ignored) { /* unavailable */ } }
  else if (picked === "compare") {
    state.compareB = path;
    try { if (host && host.editors && host.editors.compareB) host.editors.compareB.SetText(path); } catch (ignored) { /* editor gone */ }
    state.tab = "compare"; fire(host);
  } else if (picked === "pin") { try { if (host && typeof host.openInspect === "function") host.openInspect({ kind: "asset", path: path }); } catch (ignored) { /* unavailable */ } }
}
/** @param {any} asset @param {any} hostArg @param {any} [view] @param {string} [sessionId] @returns {any} */
function renderImagePreview(asset, hostArg, view, sessionId) {
  var args = resolveArgs(asset, hostArg, view, sessionId);
  var host = args.host;
  var path = helpers.assetPathOf(args.asset);
  if (helpers.isMasterFile(path)) {
    return ui.col({ key: "preview-image-missing", gap: 6 }, [
      ui.text(tr(host, "preview.unsupported", "This file type opens in the local app or browser."), { key: "preview-image-missing-text", size: 12 }),
      ui.text(path, { key: "preview-image-missing-path", size: 12, mono: true, selectable: true, truncate: true })
    ]);
  }
  var handle = imageHandle(host, path);
  if (!handle) {
    return ui.col({ key: "preview-image-missing", gap: 6 }, [
      ui.text(tr(host, "preview.unsupported", "This file type opens in the local app or browser."), { key: "preview-image-missing-text", size: 12 }),
      ui.text(path, { key: "preview-image-missing-path", size: 12, mono: true, selectable: true, truncate: true })
    ]);
  }
  var image = ui.image({ key: "preview-image", image: handle, label: path, fit: "contain", preview: true, w: "full", h: 300, radius: 8 });
  var menu = svcOf(host, "Menu");
  if (!menu || typeof menu.OpenAsync !== "function" || typeof ui.frame !== "function") return image;
  return ui.frame({ key: "preview-image-box", gap: 0, onContextMenu: async function (/** @type {any} */ event) { await imageContextMenu(host, path, args.sessionId, event); } }, [image]);
}
/** @param {any} asset @param {any} hostArg @param {any} [view] @param {string} [sessionId] @returns {any} */
function renderVideoPreview(asset, hostArg, view, sessionId) {
  var args = resolveArgs(asset, hostArg, view, sessionId);
  var host = args.host;
  var state = stateOf(host);
  var path = helpers.assetPathOf(args.asset);
  if (!helpers.isPlayableVideoPath(path)) {
    return ui.col({ key: "preview-video-unsupported", gap: 6 }, [
      ui.text(tr(host, "preview.unsupported", "This file type opens in the local app or browser."), { key: "preview-video-unsupported-text", size: 12 }),
      ui.text(path, { key: "preview-video-unsupported-path", size: 12, mono: true, selectable: true, truncate: true })
    ]);
  }
  var id = state.videoId && (!state.videoSrc || state.videoSrc === path) ? state.videoId : null;
  if (!id) ensureVideoDeferred(host, path);
  var playing = false, muted = Boolean(state.videoMuted), time = 0, duration = 0, rate = Number(state.videoRate) || 1;
  var videoSvc = id ? svcOf(host, "Video") : null;
  if (id) {
    try {
      var snapshot = videoSvc && typeof videoSvc.State === "function" ? videoSvc.State(id) : null;
      if (snapshot) {
        playing = Boolean(snapshot.playing); muted = Boolean(snapshot.muted);
        time = Number(snapshot.time) || 0; duration = Number(snapshot.duration) || 0;
        if (typeof snapshot.rate === "number" && Number.isFinite(snapshot.rate)) rate = snapshot.rate;
      }
    } catch (ignored) { /* handle already released */ }
  }
  var player = id
    ? ui.video({ key: "preview-video", video: id, controls: true, w: "full", h: 300, radius: 8 })
    : ui.video({ key: "preview-video-src", src: path, controls: true, w: "full", h: 300, radius: 8, playing: false, muted: true });
  var controls = [
    btn("video-play", playing ? tr(host, "preview.pause", "Pause") : tr(host, "preview.play", "Play"), { icon: playing ? "stop" : "eye", variant: "primary", disabled: !id }, function () {
      if (!id || !videoSvc) return;
      try { if (playing) videoSvc.Pause(id); else videoSvc.Play(id); } catch (ignored) { /* released */ }
      fire(host);
    }),
    btn("video-restart", tr(host, "preview.seekStart", "Restart"), { icon: "refresh", disabled: !id }, function () {
      if (!id || !videoSvc) return;
      try { videoSvc.Seek(id, 0); videoSvc.Play(id); } catch (ignored) { /* released */ }
      fire(host);
    }),
    btn("video-mute", muted ? tr(host, "preview.muted", "Muted") : tr(host, "preview.unmuted", "Sound on"), { icon: "outline-wave-audio", variant: muted ? "primary" : "ghost", pressed: muted, disabled: !id }, function () {
      if (!id) return;
      state.videoMuted = !muted;
      try { if (videoSvc && typeof videoSvc.SetMuted === "function") videoSvc.SetMuted(id, state.videoMuted); } catch (ignored) { /* released */ }
      fire(host);
    }),
    ui.text(formatTime(time) + " / " + formatTime(duration), { key: "video-clock", size: 12, mono: true, selectable: true }),
    seekSlider(host, "video-seek", time, duration, function (/** @type {number} */ seconds) {
      if (!id) return;
      try { if (videoSvc && typeof videoSvc.Seek === "function") videoSvc.Seek(id, seconds); } catch (ignored) { /* released */ }
      fire(host);
    }),
    speedControl(host, "video-rate", rate, function (/** @type {number} */ next) {
      state.videoRate = next;
      if (id) { try { if (videoSvc && typeof videoSvc.SetRate === "function") videoSvc.SetRate(id, next); } catch (ignored) { /* released */ } }
      fire(host);
    })
  ];
  return ui.col({ key: "preview-video-col", gap: 8 }, [player, ui.row({ key: "video-controls", gap: 6, wrap: true, align: "center" }, controls.filter(function (node) { return Boolean(node); }))]);
}
/** @param {any} host @param {any} audio @param {any} state @param {string} path @returns {Promise<void>} */
async function startAudio(host, audio, state, path) {
  state.audioPaused = false;
  if (host && typeof host.playAudioFile === "function") { await host.playAudioFile(path); return; }
  if (audio && typeof audio.PlayFileAsync === "function") {
    try { state.audioPlaying = true; state.audioPath = path; fire(host); await audio.PlayFileAsync(path); }
    catch (err) { logError(host, "audio play", err); }
    finally { if (state.audioPath === path) { state.audioPlaying = false; state.audioPath = ""; fire(host); } }
  }
}
/** @param {any} host @param {any} audio @param {any} state @returns {void} */
function stopAudioPlayback(host, audio, state) {
  if (host && typeof host.stopAudio === "function") {
    try { host.stopAudio(); } catch (ignored) { /* already stopped */ }
    return;
  }
  if (state && state.audioTimer !== null && state.audioTimer !== undefined) {
    try { tasks.cancel(state.audioTimer); } catch (ignored) { /* already fired */ }
  }
  if (state) state.audioTimer = null;
  try { if (audio && typeof audio.Stop === "function") audio.Stop(); } catch (ignored) { /* idle */ }
  if (state) { state.audioPlaying = false; state.audioPath = ""; state.audioPaused = false; }
}
/** @param {any} asset @param {any} hostArg @param {any} [view] @param {string} [sessionId] @returns {any} */
function renderAudioPreview(asset, hostArg, view, sessionId) {
  var args = resolveArgs(asset, hostArg, view, sessionId);
  var host = args.host;
  var state = stateOf(host);
  var path = helpers.assetPathOf(args.asset);
  var playing = Boolean(state.audioPlaying && state.audioPath === path);
  var app = svcOf(host, "App");
  var platform = "";
  try { if (app && app.Platform) platform = String(app.Platform); } catch (ignored) { platform = ""; }
  var canPause = platform !== "linux";
  var audio = svcOf(host, "Audio");
  var pos = null;
  if (canPause && audio && typeof audio.Position === "function") { try { pos = audio.Position() || null; } catch (ignored) { pos = null; } }
  var rich = Boolean(canPause && pos);
  var controls = [
    ui.icon("outline-audio", { key: "audio-icon", size: 16 }),
    playing
      ? btn("audio-stop", tr(host, "preview.audioStop", "Stop audio"), { icon: "stop", variant: "danger" }, function () {
          stopAudioPlayback(host, audio, state);
          fire(host);
        })
      : btn("audio-play", tr(host, "preview.audioPlay", "Play audio"), { icon: "eye", variant: "primary" }, async function () { await startAudio(host, audio, state, path); })
  ];
  if (rich && playing) {
    controls.push(btn("audio-pause", state.audioPaused ? tr(host, "preview.resume", "Resume") : tr(host, "preview.pause", "Pause"), { icon: "stop" }, function () {
      if (state.audioPaused) {
        if (host && typeof host.resumeAudio === "function") host.resumeAudio();
        else { try { if (audio && typeof audio.Resume === "function") audio.Resume(); } catch (ignored) { /* unavailable */ } state.audioPaused = false; }
      } else {
        if (host && typeof host.pauseAudio === "function") host.pauseAudio();
        else { try { if (audio && typeof audio.Pause === "function") audio.Pause(); } catch (ignored) { /* unavailable */ } state.audioPaused = true; }
      }
      fire(host);
    }));
  }
  if (rich) {
    controls.push(ui.text(formatTime(pos.time) + " / " + formatTime(pos.duration), { key: "audio-clock", size: 12, mono: true, selectable: true }));
    controls.push(seekSlider(host, "audio-seek", Number(pos.time) || 0, Number(pos.duration) || 0, function (/** @type {number} */ seconds) {
      try { if (audio && typeof audio.Seek === "function") audio.Seek(seconds); } catch (ignored) { /* unavailable */ }
      fire(host);
    }));
    var rate = typeof pos.rate === "number" && Number.isFinite(pos.rate) ? pos.rate : 1;
    controls.push(speedControl(host, "audio-rate", rate, function (/** @type {number} */ next) {
      try { if (audio && typeof audio.SetRate === "function") audio.SetRate(next); } catch (ignored) { /* unavailable */ }
      fire(host);
    }));
  }
  if (playing) controls.push(ui.text(tr(host, "preview.audioPlaying", "Playing audio…"), { key: "audio-playing", size: 12 }));
  return ui.col({ key: "preview-audio-col", gap: 8 }, [ui.row({ key: "audio-controls", gap: 6, wrap: true, align: "center" }, controls.filter(function (node) { return Boolean(node); }))]);
}
/** @param {any} asset @param {any} hostArg @param {any} [view] @param {string} [sessionId] @returns {any} */
function renderWebPreview(asset, hostArg, view, sessionId) {
  var args = resolveArgs(asset, hostArg, view, sessionId);
  var host = args.host;
  var state = stateOf(host);
  var path = helpers.assetPathOf(args.asset);
  var sid = args.sessionId || state.sessionId || "";
  var children = [
    ui.row({ key: "web-card-head", gap: 8, align: "center" }, [
      ui.icon("globe", { key: "web-icon", size: 18 }),
      ui.text(tr(host, "preview.webCard", "Web page"), { key: "web-title", size: 13, weight: "semibold" })
    ]),
    ui.text(path, { key: "web-path", size: 12, mono: true, selectable: true, truncate: true }),
    ui.text(tr(host, "preview.externalHint", "Preview this file in the Desktop Browser or open it with the default local app."), { key: "web-hint", size: 12 }),
    ui.row({ key: "web-card-actions", gap: 6, wrap: true }, [
      btn("web-open-browser", tr(host, "preview.openBrowser", "Open in Browser"), { icon: "globe", variant: "primary" }, async function () {
        if (host && typeof host.requestOpen === "function") { try { await host.requestOpen({ sessionId: sid, path: path, mode: "browser" }); } catch (err) { logError(host, "web browser", err); } return; }
        try {
          var browser = svcOf(host, "Browser");
          if (browser && typeof browser.OpenAsync === "function") await browser.OpenAsync({ url: path, sessionId: sid });
          else if (browser && typeof browser.Open === "function") browser.Open(path, sid);
        } catch (err) { logError(host, "web browser", err); }
      }),
      btn("web-open-local", tr(host, "preview.openLocal", "Open in local app"), { icon: "monitor" }, function () { openLocalApp(host, path); })
    ])
  ];
  var embedMatchesTarget = Boolean(state.embedId && state.embedUrl && String(state.embedUrl).trim() === String(path || "").trim());
  if (embedMatchesTarget && typeof ui.embed === "function") {
    children.push(ui.text(tr(host, "preview.embedTitle", "Embedded browser preview"), { key: "embed-title", size: 12, weight: "semibold" }));
    children.push(ui.embed({ key: "preview-embed", embed: state.embedId, w: "full", h: 280, radius: 8 }));
  }
  return ui.col({ key: "preview-web-card", gap: 8 }, children);
}
/** @param {any} registry @returns {void} */
function registerMediaPreviewers(registry) {
  if (!registry || typeof registry.registerPreviewer !== "function") return;
  registry.registerPreviewer({ id: "image", order: 20, matches: matchesImage, render: function (/** @type {any} */ a, /** @type {any} */ h, /** @type {any} */ v, /** @type {any} */ s) { return renderImagePreview(a, h, v, s); } });
  registry.registerPreviewer({ id: "video", order: 30, matches: matchesVideo, render: function (/** @type {any} */ a, /** @type {any} */ h, /** @type {any} */ v, /** @type {any} */ s) { return renderVideoPreview(a, h, v, s); } });
  registry.registerPreviewer({ id: "audio", order: 40, matches: matchesAudio, render: function (/** @type {any} */ a, /** @type {any} */ h, /** @type {any} */ v, /** @type {any} */ s) { return renderAudioPreview(a, h, v, s); } });
  registry.registerPreviewer({ id: "web", order: 50, matches: matchesWeb, render: function (/** @type {any} */ a, /** @type {any} */ h, /** @type {any} */ v, /** @type {any} */ s) { return renderWebPreview(a, h, v, s); } });
}
module.exports = { registerMediaPreviewers: registerMediaPreviewers, renderImagePreview: renderImagePreview, renderVideoPreview: renderVideoPreview, renderAudioPreview: renderAudioPreview, renderWebPreview: renderWebPreview };
