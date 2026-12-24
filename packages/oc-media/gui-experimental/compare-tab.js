"use strict";

// Compare tab: side-by-side Split Compare of two visual deliverables
// (ui.splitPane with a pointer- and keyboard-resizable divider).

var ui = require("@opencode/ui");
var mediaCache = require("./media-cache.js");

/**
 * @param {any} host
 * @param {string} path
 * @returns {any}
 */
function imageHandle(host, path) {
  if (typeof host.imageFor === "function") return host.imageFor(path);
  return mediaCache.imageFor(host.svc, path);
}

/**
 * @param {any} host
 * @param {string} sessionId
 * @param {string} slot "A" or "B"
 * @param {string} path
 * @returns {any}
 */
function paneMedia(host, sessionId, slot, path) {
  if (!path) {
    return ui.text(host.t("compare.empty"), { key: "compare-pane-empty-" + slot, size: 13 });
  }
  var kind = host.classifyPath(path);
  if (kind === "image") {
    var image = imageHandle(host, path);
    if (image) {
      return ui.image({
        key: "compare-image-" + slot,
        image: image,
        label: path,
        fit: "contain",
        preview: true,
        w: "full",
        h: 320,
        radius: 8
      });
    }
  }
  if (kind === "video") {
    // Native src controls match the Preview fallback and support two panes.
    return ui.video({
      key: "compare-video-" + slot,
      src: path,
      w: "full",
      h: 320,
      radius: 8,
      controls: true,
      playing: false,
      muted: true
    });
  }
  if (kind === "audio") {
    return ui.col({ key: "compare-audio-" + slot, gap: 8 }, [
      ui.icon("outline-audio", { size: 20 }),
      ui.button({
        key: "compare-audio-play-" + slot,
        text: host.t("preview.audioPlay"),
        size: "small",
        variant: "ghost",
        onPress: async function () {
          await host.playAudioFile(path);
        }
      })
    ]);
  }
  return ui.text(host.t("preview.unsupported") + " " + path, {
    key: "compare-other-" + slot,
    size: 12
  });
}

/**
 * @param {any} host
 * @param {string} sessionId
 * @param {string} slot "A" or "B"
 * @param {string} path
 * @returns {any}
 */
function pane(host, sessionId, slot, path) {
  var titleKey = slot === "A" ? "compare.a" : "compare.b";
  return ui.col({ key: "compare-pane-" + slot, gap: 8, pad: 8, grow: 1 }, [
    ui.row({ key: "compare-pane-head-" + slot, gap: 6, align: "center" }, [
      ui.badge({ key: "compare-badge-" + slot, text: slot, variant: slot === "A" ? "accent" : "subtle" }),
      ui.text(host.t(titleKey), { key: "compare-title-" + slot, size: 13, weight: "semibold" })
    ]),
    path
      ? ui.text(path, { key: "compare-path-" + slot, size: 12, mono: true, selectable: true, truncate: true })
      : null,
    paneMedia(host, sessionId, slot, path)
  ]);
}

/**
 * Render the Compare tab for a session.
 * @param {any} view render View (Handler/Memo)
 * @param {any} host studio host from studio-host.createHost
 * @param {string} sessionId routed session id
 * @returns {any}
 */
function renderCompare(view, host, sessionId) {
  var state = host.state;

  /**
   * Route compare path submissions through the server-backed open request so
   * paths are normalized and confined to the session workspace.
   * @param {string} slot "A" or "B"
   * @param {string} rawText
   * @returns {Promise<void>}
   */
  async function submitComparePath(slot, rawText) {
    var text = String(rawText || "").trim();
    if (!text) {
      if (slot === "A") {
        state.compareA = "";
        host.editors.compareA.SetText("");
      } else {
        state.compareB = "";
        host.editors.compareB.SetText("");
      }
      host.fire();
      return;
    }
    if (slot === "A") {
      var currentB = state.compareB || host.editors.compareB.Text() || "";
      await host.requestOpen({
        sessionId: sessionId,
        path: text,
        mode: "compare",
        ...(currentB ? { compareWith: currentB } : {})
      });
      return;
    }
    var currentA = state.compareA || host.editors.compareA.Text() || "";
    if (currentA) {
      await host.requestOpen({
        sessionId: sessionId,
        path: currentA,
        mode: "compare",
        compareWith: text
      });
      return;
    }
    var result = await host.requestOpen({ sessionId: sessionId, path: text, mode: "compare" });
    if (result && result.ok) {
      state.compareA = "";
      state.compareB = String(result.normalizedPath || "");
      host.editors.compareA.SetText("");
      host.editors.compareB.SetText(state.compareB);
      host.fire();
    }
  }

  var children = [
    ui.text(host.t("compare.title"), { key: "compare-heading", size: 15, weight: "semibold" }),
    ui.row({ key: "compare-editors", gap: 6, wrap: true }, [
      ui.field({
        key: "compare-field-a",
        editor: host.editors.compareA,
        grow: 1,
        placeholder: host.t("compare.a") + " — " + host.t("compare.pathPlaceholder"),
        clearable: Boolean(host.editors.compareA.Text()),
        onSubmit: async function (event) {
          var text = (event && event.text) || host.editors.compareA.Text();
          await submitComparePath("A", text);
        }
      }),
      ui.field({
        key: "compare-field-b",
        editor: host.editors.compareB,
        grow: 1,
        placeholder: host.t("compare.b") + " — " + host.t("compare.pathPlaceholder"),
        clearable: Boolean(host.editors.compareB.Text()),
        onSubmit: async function (event) {
          var text = (event && event.text) || host.editors.compareB.Text();
          await submitComparePath("B", text);
        }
      })
    ]),
    ui.row({ key: "compare-actions", gap: 6, wrap: true }, [
      ui.button({
        key: "compare-set-a",
        text: host.t("compare.a") + " " + host.t("compare.set"),
        size: "small",
        variant: "ghost",
        onPress: async function () {
          await submitComparePath("A", host.editors.compareA.Text());
        }
      }),
      ui.button({
        key: "compare-set-b",
        text: host.t("compare.b") + " " + host.t("compare.set"),
        size: "small",
        variant: "ghost",
        onPress: async function () {
          await submitComparePath("B", host.editors.compareB.Text());
        }
      }),
      ui.button({
        key: "compare-swap",
        text: host.t("compare.swap"),
        icon: "split",
        size: "small",
        variant: "ghost",
        disabled: !state.compareA && !state.compareB,
        onPress: function () {
          var a = state.compareA;
          state.compareA = state.compareB;
          state.compareB = a;
          host.editors.compareA.SetText(state.compareA);
          host.editors.compareB.SetText(state.compareB);
          host.fire();
        }
      }),
      ui.button({
        key: "compare-clear",
        text: host.t("compare.clear"),
        size: "small",
        variant: "ghost",
        disabled: !state.compareA && !state.compareB,
        onPress: function () {
          state.compareA = "";
          state.compareB = "";
          host.editors.compareA.SetText("");
          host.editors.compareB.SetText("");
          host.fire();
        }
      })
    ])
  ];

  if (state.compareA || state.compareB) {
    /** @type {any} */
    var splitProps = {
      key: "compare-split",
      dir: "horizontal",
      minSize: 120,
      onResize: function (/** @type {any} */ event) {
        if (event && typeof event.size === "number") state.compareSplit = event.size;
      }
    };
    if (state.compareSplit > 0) splitProps.size = state.compareSplit;
    children.push(ui.splitPane(splitProps, [
      pane(host, sessionId, "A", state.compareA),
      pane(host, sessionId, "B", state.compareB)
    ]));
  } else {
    children.push(ui.text(host.t("compare.empty"), { key: "compare-empty", size: 13 }));
  }

  return ui.col({ key: "compare-root", gap: 10, pad: 12 }, children);
}

module.exports = { renderCompare: renderCompare };
