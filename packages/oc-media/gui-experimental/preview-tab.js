"use strict";

// Preview tab: images via Images.LoadWorkspace + ui.image; videos via a
// Video.Open hardware handle + ui.video (play/pause/restart/stop/rate/mute);
// audio via Audio.PlayFileAsync; urls via Embeds or the Browser pane.
// Reference assets arrive via picker, clipboard, asset drag or OS file drop.

var ui = require("@opencode/ui");
var helpers = require("./rpc-helpers.js");
var mediaCache = require("./media-cache.js");

/** @type {number[]} */
var RATES = [0.5, 1, 1.5, 2];

/**
 * Resolve a memoized image handle: URLs via Images.Load, workspace files
 * via Images.LoadWorkspace. Falls back to the shared cache for test hosts.
 * @param {any} host
 * @param {string} path
 * @returns {any}
 */
function imageHandle(host, path) {
  if (typeof host.imageFor === "function") return host.imageFor(path);
  return mediaCache.imageFor(host.svc, path);
}

/** @param {any} host @param {string} text @param {any} [props] @returns {any} */
function label(host, text, props) {
  var p = props || {};
  return ui.text(text, p);
}

/**
 * @param {any} host
 * @param {string} path
 * @returns {any}
 */
function videoControls(host, path) {
  var state = host.state;
  var id = state.videoId && state.videoSrc === path ? state.videoId : null;
  var playing = false;
  var muted = Boolean(state.videoMuted);
  if (id) {
    try {
      var snapshot = host.svc("Video").State(id);
      if (snapshot) {
        playing = Boolean(snapshot.playing);
        muted = Boolean(snapshot.muted);
      }
    } catch (ignored) { /* handle already released */ }
  }

  /**
   * @param {number} rate
   * @returns {any}
   */
  function rateButton(rate) {
    var selected = Math.abs(Number(state.videoRate) - rate) < 0.01;
    return ui.button({
      key: "rate-" + rate,
      text: String(rate) + "x",
      size: "small",
      variant: selected ? "primary" : "ghost",
      pressed: selected,
      label: host.t("preview.rate") + " " + rate + "x",
      onPress: function () {
        state.videoRate = rate;
        if (id) {
          try { host.svc("Video").SetRate(id, rate); } catch (ignored) { /* released */ }
        }
        host.fire();
      }
    });
  }

  return ui.row({ key: "video-controls", gap: 6, wrap: true, align: "center" }, [
    ui.button({
      key: "video-play",
      text: playing ? host.t("preview.pause") : host.t("preview.play"),
      icon: playing ? "stop" : "eye",
      size: "small",
      variant: "primary",
      disabled: !id,
      onPress: function () {
        if (!id) return;
        try {
          if (playing) host.svc("Video").Pause(id);
          else host.svc("Video").Play(id);
        } catch (ignored) { /* released */ }
        host.fire();
      }
    }),
    ui.button({
      key: "video-restart",
      text: host.t("preview.seekStart"),
      size: "small",
      variant: "ghost",
      disabled: !id,
      onPress: function () {
        if (!id) return;
        try {
          host.svc("Video").Seek(id, 0);
          host.svc("Video").Play(id);
        } catch (ignored) { /* released */ }
        host.fire();
      }
    }),
    ui.button({
      key: "video-stop",
      text: host.t("preview.stop"),
      size: "small",
      variant: "ghost",
      disabled: !id,
      onPress: function () {
        if (!id) return;
        try {
          host.svc("Video").Pause(id);
          host.svc("Video").Seek(id, 0);
        } catch (ignored) { /* released */ }
        host.fire();
      }
    }),
    ui.button({
      key: "video-mute",
      text: muted ? host.t("preview.muted") : host.t("preview.unmuted"),
      size: "small",
      variant: muted ? "primary" : "ghost",
      pressed: muted,
      disabled: !id,
      onPress: function () {
        if (!id) return;
        state.videoMuted = !muted;
        try { host.svc("Video").SetMuted(id, state.videoMuted); } catch (ignored) { /* released */ }
        host.fire();
      }
    }),
    label(host, host.t("preview.rate"), { size: 12 }),
    ui.row({ key: "video-rates", gap: 2 }, RATES.map(rateButton))
  ]);
}

/**
 * @param {any} host
 * @param {string} sessionId
 * @param {string} path
 * @returns {any}
 */
function audioControls(host, sessionId, path) {
  var playing = Boolean(host.state.audioPlaying && host.state.audioPath === path);
  /**
   * @param {number} rate
   * @returns {any}
   */
  function rateButton(rate) {
    return ui.button({
      key: "audio-rate-" + rate,
      text: String(rate) + "x",
      size: "small",
      variant: "ghost",
      label: host.t("preview.rate") + " " + rate + "x",
      onPress: function () {
        try { host.svc("Audio").SetRate(rate); } catch (ignored) { /* no active clip */ }
        host.fire();
      }
    });
  }
  return ui.row({ key: "audio-controls", gap: 6, wrap: true, align: "center" }, [
    ui.icon("outline-audio", { size: 16 }),
    playing
      ? ui.button({
          key: "audio-stop",
          text: host.t("preview.audioStop"),
          size: "small",
          variant: "danger",
          onPress: function () {
            try { host.svc("Audio").Stop(); } catch (ignored) { /* idle */ }
            host.state.audioPlaying = false;
            host.fire();
          }
        })
      : ui.button({
          key: "audio-play",
          text: host.t("preview.audioPlay"),
          size: "small",
          variant: "primary",
          onPress: async function () {
            await host.playAudioFile(path);
          }
        }),
    playing ? label(host, host.t("preview.audioPlaying"), { size: 12 }) : null,
    ui.row({ key: "audio-rates", gap: 2 }, RATES.map(rateButton))
  ]);
}

/**
 * @param {any} host
 * @param {string} sessionId
 * @param {string} path
 * @returns {any}
 */
function mediaBody(host, sessionId, path) {
  var kind = host.classifyPath(path);
  if (kind === "image") {
    var image = imageHandle(host, path);
    if (image) {
      return ui.image({
        key: "preview-image",
        image: image,
        label: path,
        fit: "contain",
        preview: true,
        w: "full",
        h: 300,
        radius: 8
      });
    }
  }
  if (kind === "video") {
    var id = host.state.videoId && host.state.videoSrc === path ? host.state.videoId : null;
    if (!id) {
      return ui.video({
        key: "preview-video-src",
        src: path,
        w: "full",
        h: 300,
        radius: 8,
        controls: true,
        playing: false,
        muted: true
      });
    }
    return ui.col({ key: "preview-video-col", gap: 8 }, [
      ui.video({ key: "preview-video", video: id, w: "full", h: 300, radius: 8, controls: true }),
      videoControls(host, path)
    ]);
  }
  if (kind === "audio") {
    return ui.col({ key: "preview-audio-col", gap: 8 }, [
      label(host, path, { size: 12, mono: true, selectable: true }),
      audioControls(host, sessionId, path)
    ]);
  }
  if (kind === "web" || kind === "document" || kind === "image" || helpers.isUrlLike(path)) {
    var isDoc = kind === "document";
    var titleKey = isDoc ? "preview.documentCard" : kind === "image" ? "preview.unsupported" : "preview.webCard";
    return ui.col({ key: "preview-file-card", gap: 8 }, [
      ui.row({ key: "preview-file-head", gap: 8, align: "center" }, [
        ui.icon(isDoc ? "file-document" : "globe", { key: "preview-file-icon", size: 18 }),
        label(host, host.t(titleKey), {
          key: "preview-file-title",
          size: 13,
          weight: "semibold"
        })
      ]),
      label(host, host.t("preview.externalHint"), { key: "preview-file-hint", size: 12 }),
      ui.row({ key: "preview-file-actions", gap: 6, wrap: true }, [
        ui.button({
          key: "preview-file-browser",
          text: host.t("preview.openBrowser"),
          icon: "globe",
          size: "small",
          variant: "primary",
          onPress: async function () {
            if (typeof host.requestOpen === "function") {
              await host.requestOpen({ sessionId: sessionId, path: path, mode: "browser" });
              return;
            }
            try {
              var browser = host.svc("Browser");
              if (browser && typeof browser.OpenAsync === "function") {
                await browser.OpenAsync({ url: path, sessionId: sessionId });
              } else if (browser && typeof browser.Open === "function") {
                browser.Open(path, sessionId);
              }
            } catch (ignored) { /* browser pane unavailable */ }
          }
        }),
        ui.button({
          key: "preview-file-open",
          text: host.t("preview.openFile"),
          icon: "monitor",
          size: "small",
          variant: "ghost",
          onPress: function () {
            var opened = false;
            try {
              opened = typeof host.openLocalApp === "function"
                ? Boolean(host.openLocalApp(path))
                : Boolean(host.svc("System").OpenPath(path));
            } catch (ignored) {
              opened = false;
            }
            if (!opened && typeof host.toastError === "function") {
              host.toastError(host.t("toast.previewFailed"), path);
            }
          }
        })
      ])
    ]);
  }
  return ui.col({ key: "preview-other-col", gap: 8 }, [
    label(host, host.t("preview.unsupported"), { size: 13 }),
    label(host, path, { size: 12, mono: true, selectable: true })
  ]);
}

/**
 * @param {any} host
 * @param {string} sessionId
 * @returns {any[]}
 */
function actionRow(host, sessionId) {
  var state = host.state;
  var path = state.previewPath;
  if (!path) return [];
  return [
    ui.divider({ key: "preview-actions-divider" }),
    ui.row({ key: "preview-actions", gap: 6, wrap: true }, [
      ui.button({
        key: "preview-browser",
        text: host.t("preview.openBrowser"),
        icon: "globe",
        size: "small",
        variant: "ghost",
        onPress: async function () {
          await host.requestOpen({ sessionId: sessionId, path: path, mode: "browser" });
        }
      }),
      ui.button({
        key: "preview-local",
        text: host.t("preview.openLocal"),
        icon: "monitor",
        size: "small",
        variant: "ghost",
        onPress: function () {
          if (!host.openLocalApp(path)) host.toastError(host.t("toast.previewFailed"), path);
        }
      }),
      ui.button({
        key: "preview-reveal",
        text: host.t("preview.reveal"),
        icon: "folder",
        size: "small",
        variant: "ghost",
        onPress: function () {
          host.revealInExplorer(path);
        }
      }),
      ui.button({
        key: "preview-compare-b",
        text: host.t("preview.compareWith"),
        icon: "split",
        size: "small",
        variant: "ghost",
        onPress: function () {
          state.compareB = path;
          host.editors.compareB.SetText(path);
          state.tab = "compare";
          host.fire();
        }
      })
    ])
  ];
}

/**
 * Render the Preview tab for a session.
 * @param {any} view render View (Handler/Memo)
 * @param {any} host studio host from studio-host.createHost
 * @param {string} sessionId routed session id
 * @returns {any}
 */
function renderPreview(view, host, sessionId) {
  var state = host.state;
  var path = state.previewPath;
  var body = [];

  if (state.clipboardImage && state.clipboardImage.image && !path) {
    body.push(ui.image({
      key: "clipboard-image",
      image: state.clipboardImage.image,
      label: host.t("preview.clipboardCaption", {
        width: state.clipboardImage.width,
        height: state.clipboardImage.height
      }),
      fit: "contain",
      preview: true,
      w: "full",
      h: 300,
      radius: 8
    }));
    body.push(label(host, host.t("preview.clipboardCaption", {
      width: state.clipboardImage.width,
      height: state.clipboardImage.height
    }), { size: 12 }));
  } else if (path) {
    body.push(label(host, path, { key: "preview-path", size: 12, mono: true, selectable: true, truncate: true }));
    body.push(mediaBody(host, sessionId, path));
  } else {
    body.push(label(host, host.t("preview.empty"), { key: "preview-empty", size: 13 }));
  }

  if (state.embedId) {
    body.push(label(host, host.t("preview.embedTitle"), { key: "embed-title", size: 12, weight: "semibold" }));
    body.push(ui.embed({ key: "preview-embed", embed: state.embedId, w: "full", h: 280, radius: 8 }));
  }

  var content = ui.col({ key: "preview-content", gap: 10, pad: 12 }, [
    ui.row({ key: "preview-path-row", gap: 6 }, [
      ui.field({
        key: "preview-path-field",
        editor: host.editors.path,
        grow: 1,
        placeholder: host.t("preview.pathPlaceholder"),
        icon: "folder",
        clearable: Boolean(host.editors.path.Text()),
        onSubmit: async function (event) {
          var text = (event && event.text) || host.editors.path.Text();
          if (text) await host.requestOpen({ sessionId: sessionId, path: text, mode: "studio" });
        }
      }),
      ui.button({
        key: "preview-open-path",
        text: host.t("preview.openPath"),
        size: "small",
        variant: "primary",
        onPress: async function () {
          var text = host.editors.path.Text();
          if (text) await host.requestOpen({ sessionId: sessionId, path: text, mode: "studio" });
        }
      })
    ]),
    ui.row({ key: "preview-import-row", gap: 6, wrap: true }, [
      ui.button({
        key: "preview-pick",
        text: host.t("preview.pickFile"),
        icon: "plus",
        size: "small",
        variant: "ghost",
        onPress: async function () {
          await host.pickReferenceFile(sessionId);
        }
      }),
      ui.button({
        key: "preview-paste",
        text: host.t("preview.pasteImage"),
        icon: "copy",
        size: "small",
        variant: "ghost",
        onPress: async function () {
          await host.pasteClipboardImage(sessionId);
        }
      })
    ]),
    ui.dropZone({
      key: "preview-dropzone",
      group: "oc-media-assets",
      onDrop: async function (event) {
        var dropped = event && event.data ? String(event.data) : "";
        if (dropped) await host.importReference(sessionId, dropped);
      }
    }, [
      ui.box({ key: "preview-dropzone-box", pad: 8, gap: 8 }, body.concat(actionRow(host, sessionId)))
    ]),
    label(host, host.t("preview.dropHint"), { key: "preview-drop-hint", size: 12 })
  ]);

  return ui.frame({
    key: "preview-frame",
    gap: 0,
    onFileDrop: async function (event) {
      var paths = event && event.paths ? event.paths : [];
      if (paths.length) await host.importReference(sessionId, String(paths[0]));
    }
  }, [content]);
}

module.exports = { renderPreview: renderPreview };
