"use strict";

// Assets tab: filterable workspace asset list from the listAssets RPC.
// Every row is a drag source for the Preview drop zone and offers one-click
// Preview / Compare A / Compare B / Browser actions.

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
 * @param {string} kind
 * @returns {string}
 */
function iconForKind(kind) {
  if (kind === "image") return "photo";
  if (kind === "video") return "outline-video";
  if (kind === "audio") return "outline-audio";
  return "folder";
}

/**
 * @param {any} host
 * @param {any} asset
 * @returns {boolean}
 */
function matchesQuery(host, asset) {
  var query = String(host.editors.search.Text() || "").trim().toLowerCase();
  if (!query) return true;
  var haystack = (asset.label + " " + asset.path).toLowerCase();
  return haystack.indexOf(query) >= 0;
}

/**
 * @param {string} filter
 * @param {string} kind
 * @returns {boolean}
 */
function matchesKindFilter(filter, kind) {
  if (!filter || filter === "all") return true;
  if (filter === "other") {
    return kind !== "image" && kind !== "video" && kind !== "audio";
  }
  return kind === filter;
}

/**
 * @param {any} host
 * @param {string} sessionId
 * @param {any} asset
 * @returns {any}
 */
function assetRow(host, sessionId, asset) {
  var state = host.state;
  var thumb = null;
  if (asset.kind === "image") {
    try { thumb = imageHandle(host, asset.path); } catch (ignored) { thumb = null; }
  }
  var leading = thumb
    ? ui.image({ key: "asset-thumb", image: thumb, label: asset.label, fit: "cover", w: 40, h: 40, radius: 6 })
    : ui.icon(iconForKind(asset.kind), { key: "asset-icon", size: 16 });

  /** @type {any[]} */
  var badges = [
    ui.badge({ key: "asset-kind-badge", text: asset.kind, variant: "subtle" })
  ];
  if (state.compareA === asset.path) {
    badges.push(ui.badge({ key: "asset-a-badge", text: "A", variant: "accent" }));
  }
  if (state.compareB === asset.path) {
    badges.push(ui.badge({ key: "asset-b-badge", text: "B", variant: "accent" }));
  }

  var row = ui.row({ key: "asset-row", gap: 8, align: "center", wrap: true }, [
    leading,
    ui.col({ key: "asset-meta", gap: 2, grow: 1 }, [
      ui.text(asset.label, { key: "asset-label", size: 13, weight: "medium", truncate: true }),
      ui.text(asset.path, { key: "asset-path", size: 11, mono: true, truncate: true })
    ]),
    ui.row({ key: "asset-badges", gap: 4 }, badges),
    ui.button({
      key: "asset-preview",
      text: host.t("assets.preview"),
      icon: "eye",
      size: "small",
      variant: "ghost",
      onPress: async function () {
        await host.requestOpen({ sessionId: sessionId, path: asset.path, mode: "studio" });
      }
    }),
    ui.button({
      key: "asset-compare-a",
      text: host.t("assets.compareA"),
      size: "small",
      variant: "ghost",
      pressed: state.compareA === asset.path,
      onPress: function () {
        state.compareA = asset.path;
        host.editors.compareA.SetText(asset.path);
        host.fire();
      }
    }),
    ui.button({
      key: "asset-compare-b",
      text: host.t("assets.compareB"),
      size: "small",
      variant: "ghost",
      pressed: state.compareB === asset.path,
      onPress: function () {
        state.compareB = asset.path;
        host.editors.compareB.SetText(asset.path);
        host.fire();
      }
    }),
    ui.button({
      key: "asset-browser",
      text: host.t("assets.browser"),
      icon: "globe",
      size: "small",
      variant: "ghost",
      onPress: async function () {
        await host.requestOpen({ sessionId: sessionId, path: asset.path, mode: "browser" });
      }
    })
  ]);

  return ui.dragItem(
    { key: "asset-drag-" + asset.path, group: "oc-media-assets", data: asset.path, label: asset.label },
    [row]
  );
}

/**
 * Render the Assets tab for a session.
 * @param {any} view render View (Handler/Memo)
 * @param {any} host studio host from studio-host.createHost
 * @param {string} sessionId routed session id
 * @returns {any}
 */
function renderAssets(view, host, sessionId) {
  var state = host.state;
  // Reading the editor version subscribes this render to typing.
  host.editors.search.Version();
  var query = String(host.editors.search.Text() || "");

  var visible = state.assets.filter(function (/** @type {any} */ asset) {
    if (!matchesKindFilter(state.assetKind, asset.kind)) return false;
    return matchesQuery(host, asset);
  });

  /** @type {any[]} */
  var rows = [ui.text(host.t("assets.title"), { key: "assets-heading", size: 15, weight: "semibold" })];

  if (state.workspaceRoot) {
    rows.push(ui.text(host.t("assets.workspaceRoot") + ": " + state.workspaceRoot, {
      key: "assets-root",
      size: 11,
      mono: true,
      truncate: true,
      selectable: true
    }));
  }

  rows.push(ui.row({ key: "assets-controls", gap: 6, wrap: true, align: "center" }, [
    ui.field({
      key: "assets-search",
      editor: host.editors.search,
      grow: 1,
      placeholder: host.t("assets.searchPlaceholder"),
      icon: "magnifying-glass",
      clearable: Boolean(query),
      onSubmit: function () { host.fire(); }
    }),
    ui.button({
      key: "assets-refresh",
      text: host.t("assets.refresh"),
      icon: "refresh",
      size: "small",
      variant: "ghost",
      loading: Boolean(state.assetsLoading),
      onPress: async function () {
        await host.refreshAssets(sessionId);
      }
    })
  ]));

  rows.push(ui.segmented({
    key: "assets-filter",
    value: state.assetKind,
    showLabels: true,
    items: [
      { id: "all", label: host.t("assets.filter.all"), icon: "folder" },
      { id: "image", label: host.t("assets.filter.image"), icon: "photo" },
      { id: "video", label: host.t("assets.filter.video"), icon: "outline-video" },
      { id: "audio", label: host.t("assets.filter.audio"), icon: "outline-audio" },
      { id: "other", label: host.t("assets.filter.other") }
    ],
    onChange: async function (event) {
      state.assetKind = event && event.value ? String(event.value) : "all";
      host.fire();
      await host.refreshAssets(sessionId);
    }
  }));

  rows.push(ui.row({ key: "assets-count-row", gap: 6, align: "center" }, [
    ui.badge({ key: "assets-count", text: host.t("assets.count", { count: visible.length }), variant: "subtle" }),
    state.assetsLoading ? ui.loader({ key: "assets-loading" }) : null,
    state.error
      ? ui.button({
          key: "assets-retry",
          text: host.t("status.retry"),
          size: "small",
          variant: "ghost",
          onPress: async function () {
            await host.refresh(sessionId);
          }
        })
      : null
  ]));

  if (state.error) {
    rows.push(ui.text(state.error, { key: "assets-error", size: 12 }));
  }

  if (!visible.length) {
    rows.push(ui.text(host.t("assets.empty"), { key: "assets-empty", size: 13 }));
  } else {
    visible.forEach(function (/** @type {any} */ asset, /** @type {number} */ index) {
      rows.push(assetRow(host, sessionId, asset));
      if (index < visible.length - 1) {
        rows.push(ui.divider({ key: "asset-divider-" + index }));
      }
    });
  }

  return ui.col({ key: "assets-root-col", gap: 10, pad: 12 }, rows);
}

module.exports = { renderAssets: renderAssets };
