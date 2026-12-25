"use strict";

// Visual helpers for the modular Assets tab: validated brand color swatches
// and the responsive thumbnail card grid. Pure CommonJS and feature-detected
// so minimal fake-UI hosts keep rendering.

var ui = require("@opencode/ui");
var projectScope = require("../shell/project-scope.js");
var brandColors = require("./brand-colors.js");

var HEX_COLOR_RE = brandColors.HEX_COLOR_RE;
var GRID_PAGE_SIZE = 24;
/** @type {Record<string, [string, string]>} */
var ROLE_FALLBACK = {
  master: ["assets.role.master", "Master"],
  export: ["assets.role.export", "Export"],
  brand: ["assets.role.brand", "Brand"]
};

/**
 * @param {any} host
 * @param {string} key
 * @param {string} fallback
 * @param {any} [args]
 * @returns {string}
 */
function label(host, key, fallback, args) {
  var value = "";
  try {
    if (host && typeof host.t === "function") value = String(args === undefined ? host.t(key) : host.t(key, args));
  } catch (ignored) { value = ""; }
  if (!value || value === key) {
    value = String(fallback !== undefined ? fallback : key);
    if (args && typeof args === "object") {
      value = value.replace(/\{\{(\w+)\}\}/g, function (match, name) {
        return Object.prototype.hasOwnProperty.call(args, name) ? String(args[name]) : match;
      });
    }
  }
  return value;
}

/** @param {any} value @returns {boolean} */
function isValidHexColor(value) {
  return brandColors.isValidHexColor(value);
}

/** @param {string} key @param {string} icon @param {string} name @param {any} onPress @param {boolean} [pressed] @returns {any} */
function cardButton(key, icon, name, onPress, pressed) {
  /** @type {any} */
  var props = {
    key: key,
    icon: icon,
    text: name,
    label: name,
    help: name,
    size: "small",
    variant: pressed ? "primary" : "ghost",
    onPress: onPress
  };
  if (pressed !== undefined) props.pressed = Boolean(pressed);
  return ui.button(props);
}

/** @param {any} host @param {any} summary @returns {any} */
function swatchChips(host, summary) {
  return brandColors.swatchChips(host, summary);
}

/** @param {any} asset @returns {string} */
function cardTitle(asset) {
  var path = String((asset && asset.path) || "");
  return String((asset && (asset.label || asset.title)) || String(path).split(/[\\/]/).pop() || path);
}

/** @param {string} kind @returns {string} */
function assetIcon(kind) {
  return kind === "image" || kind === "master"
    ? "photo"
    : kind === "video"
      ? "outline-video"
      : kind === "audio"
        ? "outline-audio"
        : kind === "web"
          ? "globe"
          : kind === "document"
            ? "file-document"
            : "folder";
}
/** @param {any} asset @returns {number} */
function clampedAspect(asset) {
  var dims = asset && asset.dimensions && typeof asset.dimensions === "object" ? asset.dimensions : {};
  var w = Number((asset && (asset.width || asset.pixelWidth)) || dims.width || 0);
  var h = Number((asset && (asset.height || asset.pixelHeight)) || dims.height || 0);
  if (!(w > 0 && h > 0)) return 1;
  return Math.max(0.45, Math.min(1.5, w / h));
}

/** @param {any} host @param {any} asset @param {any} ops @returns {any} */
function cardThumbnail(host, asset, ops) {
  var path = ops.assetPath(asset);
  var role = ops.roleOf(asset);
  var isMaster = role === "master";
  var companion = ops.companionPathOf(asset);
  var source = isMaster ? (companion ? ops.relativize(host && host.state, companion) : "") : (ops.isImage(asset) ? path : "");
  var handle = source ? ops.thumbHandle(host, source) : null;
  if (handle) {
    return ui.image({
      key: "asset-card-image",
      image: handle,
      label: cardTitle(asset),
      fit: "cover",
      w: "full",
      h: 108,
      radius: 6
    });
  }
  var kind = String((asset && asset.kind) || "");
  var icon = assetIcon(kind);
  var ext = ops.extensionOf(path);
  var tag = ext ? ext.toUpperCase() : String(kind || "file").slice(0, 4).toUpperCase();
  return ui.col({
    key: "asset-card-thumb-fallback",
    w: "full",
    fill: "surface-2",
    border: "border-weak",
    radius: 6,
    h: 72,
    align: "center",
    justify: "center",
    gap: 4
  }, [
    ui.icon(icon, { key: "asset-card-icon", size: 22 }),
    ui.badge({ key: "asset-card-ext", text: tag, variant: "subtle", mono: true })
  ]);
}

/** @param {any} host @param {any} asset @param {any} ops @returns {any} */
function visualThumbnail(host, asset, ops) {
  var path = ops.assetPath(asset), role = ops.roleOf(asset), isMaster = role === "master";
  var companion = ops.companionPathOf(asset);
  var source = isMaster ? (companion ? ops.relativize(host && host.state, companion) : "") : (ops.isImage(asset) ? path : "");
  var handle = source ? ops.thumbHandle(host, source) : null;
  var kind = String((asset && asset.kind) || "");
  var aspect = clampedAspect(asset);
  /** @type {any} */
  var frameProps = {
    w: "full", fill: "surface-2", border: "border-weak", radius: 8, h: 148, aspect: aspect, minW: 0, shrink: true, clip: true, align: "center", justify: "center", gap: 4
  };
  if (handle) {
    return ui.box(Object.assign({ key: "asset-visual-frame" }, frameProps), [
      ui.image({ key: "asset-card-image", image: handle, label: cardTitle(asset), fit: "contain", w: "full", h: 148, radius: 6 })
    ]);
  }
  var ext = ops.extensionOf(path);
  var tag = ext ? ext.toUpperCase() : String(kind || "file").slice(0, 4).toUpperCase();
  return ui.col(Object.assign({ key: "asset-card-thumb-fallback" }, frameProps), [
    ui.icon(assetIcon(kind), { key: "asset-card-icon", size: 28 }),
    ui.badge({ key: "asset-card-ext", text: tag, variant: "subtle", mono: true })
  ]);
}

/** @param {any} host @param {any} state @param {any} asset @param {any} ops @returns {any} */
function cardBadges(host, state, asset, ops) {
  var role = String(ops.roleOf(asset) || (asset && asset.assetRole) || "").toLowerCase();
  /** @type {any[]} */
  var badges = [];
  if (role && ROLE_FALLBACK[role]) {
    var entry = ROLE_FALLBACK[role];
    var variant = /** @type {"accent" | "success" | "subtle"} */ (role === "master" ? "accent" : role === "export" ? "success" : "subtle");
    badges.push(ui.badge({ key: "asset-role-badge", text: label(host, entry[0], entry[1]), variant: variant }));
  }
  return badges.concat(markerBadges(host, state || {}, asset, ops));
}

/** Icon, project and compare-slot badges shared by rows and cards. @param {any} host @param {any} state @param {any} asset @param {any} ops @returns {any[]} */
function markerBadges(host, state, asset, ops) {
  /** @type {any[]} */
  var badges = [];
  if (ops.isIcon && ops.isIcon(asset)) badges.push(ui.badge({ key: "asset-icon-badge", text: label(host, "assets.badge.icon", "Icon"), variant: "subtle" }));
  var projectId = String(state.activeProject || "all") === "all" ? projectScope.assetProjectId(asset, state) : "";
  if (projectId) {
    badges.push(ui.badge({
      key: "asset-project-badge",
      text: projectId === "__brand__" ? label(host, "projects.brandShared", "Brand & Shared") : projectId.length > 22 ? projectId.slice(0, 21) + "…" : projectId,
      help: projectId === "__brand__" ? label(host, "projects.brandShared", "Brand & Shared") : projectId,
      variant: "subtle",
      icon: projectId === "__brand__" ? "brain" : "workspace"
    }));
  }
  var path = String((asset && asset.path) || "");
  if (state.compareA === path) badges.push(ui.badge({ key: "asset-a-badge", text: "A", variant: "accent" }));
  if (state.compareB === path) badges.push(ui.badge({ key: "asset-b-badge", text: "B", variant: "accent" }));
  return badges;
}

/**
 * Render one framed thumbnail card for the Assets grid.
 * @param {any} host
 * @param {string} sessionId
 * @param {any} asset
 * @param {any} ops
 * @returns {any}
 */
function renderAssetCard(host, sessionId, asset, ops) {
  var state = host && host.state ? host.state : {};
  var path = ops.assetPath(asset);
  var title = cardTitle(asset);
  var role = ops.roleOf(asset);
  var badges = cardBadges(host, state, asset, ops);
  var actions = [
    cardButton("asset-preview", "eye", label(host, "assets.preview", "Preview"), async function () {
      await ops.requestOpen(host, sessionId, path, "studio");
    }),
    cardButton("asset-compare-a", "split", label(host, "assets.compareA", "Compare A"), function () {
      ops.setCompare(host, state, "A", asset);
    }, state.compareA === path),
    cardButton("asset-compare-b", "split", label(host, "assets.compareB", "Compare B"), function () {
      ops.setCompare(host, state, "B", asset);
    }, state.compareB === path),
    cardButton("asset-pin", "sidebar", label(host, "assets.pin", "Pin"), function () {
      ops.pinAsset(host, asset);
    }, undefined)
  ];
  var card = ui.col({
    key: "asset-card-" + path,
    w: "full",
    fill: "surface-1",
    border: "border-weak",
    radius: 10,
    pad: 8,
    gap: 6,
    minW: 0,
    shrink: true,
    hover: "surface-hover",
    clip: true,
    role: "group",
    label: title + (role ? " (" + role + ")" : "")
  }, [
    cardThumbnail(host, asset, ops),
    ui.text(title, {
      key: "asset-label",
      size: 12,
      weight: "medium",
      color: "text-strong",
      truncate: true,
      help: path
    }),
    badges.length
      ? ui.row({ key: "asset-card-meta", gap: 4, align: "center", wrap: true }, badges)
      : null,
    ui.row({ key: "asset-card-actions", gap: 2, align: "center", wrap: true }, actions)
  ]);
  return ui.frame({
    key: "asset-card-ctx-" + path,
    w: "full",
    minW: 0,
    gap: 0,
    onContextMenu: function (/** @type {any} */ event) {
      return ops.openAssetMenu(host, sessionId, asset, event);
    }
  }, [
    ui.dragItem({ key: "asset-card-drag-" + path, group: ops.ASSET_GROUP, data: path, label: title }, [card])
  ]);
}

/**
 * Render one framed list row for the Assets virtual list / fallback list.
 * @param {any} host
 * @param {string} sessionId
 * @param {any} asset
 * @param {any} ops
 * @returns {any}
 */
function renderAssetRow(host, sessionId, asset, ops) {
  var state = host && host.state ? host.state : {};
  var path = ops.assetPath(asset);
  var role = ops.roleOf(asset);
  var text = cardTitle(asset);
  /** @type {any[]} */
  var badges = [ui.badge({ key: "asset-kind-badge", text: String((asset && asset.kind) || "file"), variant: "subtle" })];
  if (role && ROLE_FALLBACK[role]) {
    var entry = ROLE_FALLBACK[role];
    badges.push(ui.badge({ key: "asset-role-badge", text: label(host, entry[0], entry[1]), variant: "subtle" }));
  }
  badges = badges.concat(markerBadges(host, state, asset, ops));
  /** @type {any[]} */
  var rowChildren = [
    ops.thumbnailNode(host, asset),
    ui.col({ key: "asset-meta", gap: 2, grow: 1, shrink: true, minW: 0, clip: true }, [
      ui.text(text, { key: "asset-label", size: 13, weight: "medium", truncate: true }),
      ui.text(path, { key: "asset-path", size: 11, mono: true, truncate: true })
    ]),
    ui.row({ key: "asset-badges", gap: 4, align: "center", wrap: true }, badges)
  ];
  var companion = ops.companionPathOf(asset);
  if (companion) {
    var companionRole = role === "master"
      ? label(host, "assets.role.export", "Export")
      : label(host, "assets.role.master", "Master");
    var compBase = String(companion).split(/[\\/]/).pop() || String(companion);
    if (compBase.length > 24) compBase = compBase.slice(0, 23) + "…";
    rowChildren.push(ops.btn("asset-companion", companionRole + ": " + compBase, "link", async function () {
      await ops.requestOpen(host, sessionId, companion, "studio");
    }, {
      help: companion,
      label: label(host, "assets.openCompanion", "Open companion") + ": " + companion
    }));
  }
  /** @type {any[]} */
  var actions = [
    ops.btn("asset-preview", label(host, "assets.preview", "Preview"), "eye", async function () {
      await ops.requestOpen(host, sessionId, path, "studio");
    }),
    ops.btn("asset-compare-a", label(host, "assets.compareA", "Compare A"), "", function () {
      ops.setCompare(host, state, "A", asset);
    }, { pressed: state.compareA === path }),
    ops.btn("asset-compare-b", label(host, "assets.compareB", "Compare B"), "", function () {
      ops.setCompare(host, state, "B", asset);
    }, { pressed: state.compareB === path }),
    ops.btn("asset-pin", label(host, "assets.pin", "Pin"), "sidebar", function () {
      ops.pinAsset(host, asset);
    }, { help: label(host, "assets.pinHelp", "Pin in Tab") }),
    ops.btn("asset-browser", label(host, "assets.browser", "Browser"), "globe", async function () {
      await ops.requestOpen(host, sessionId, path, "browser");
    })
  ];
  if (typeof ui.openInButton === "function" && path) actions.push(ui.openInButton({ key: "asset-openin", path: path }));
  var row = ui.row({
    key: "asset-row",
    gap: 8,
    align: "center",
    wrap: true,
    fill: "surface-1",
    border: "border-weak",
    radius: 8,
    pad: 8,
    hover: "surface-hover",
    w: "full",
    minW: 0,
    clip: true
  }, rowChildren.concat(actions));
  var drag = ui.dragItem({ key: "asset-drag-" + path, group: ops.ASSET_GROUP, data: path, label: text }, [row]);
  return ui.frame({
    key: "asset-ctx-" + path,
    w: "full",
    minW: 0,
    gap: 0,
    onContextMenu: function (/** @type {any} */ event) {
      return ops.openAssetMenu(host, sessionId, asset, event);
    }
  }, [drag]);
}

/** Render one rich visual card for the Nyx-style Cards gallery. @param {any} host @param {string} sessionId @param {any} asset @param {any} ops @returns {any} */
function renderAssetVisualCard(host, sessionId, asset, ops) {
  var state = host && host.state ? host.state : {};
  var path = ops.assetPath(asset), title = cardTitle(asset), role = ops.roleOf(asset);
  var badges = cardBadges(host, state, asset, ops);
  var actions = [
    cardButton("asset-preview", "eye", label(host, "assets.preview", "Preview"), async function () { await ops.requestOpen(host, sessionId, path, "studio"); }),
    cardButton("asset-compare-a", "split", label(host, "assets.compareA", "Compare A"), function () { ops.setCompare(host, state, "A", asset); }, state.compareA === path),
    cardButton("asset-compare-b", "split", label(host, "assets.compareB", "Compare B"), function () { ops.setCompare(host, state, "B", asset); }, state.compareB === path),
    cardButton("asset-pin", "sidebar", label(host, "assets.pin", "Pin"), function () { ops.pinAsset(host, asset); }, undefined)
  ];
  /** @type {any[]} */
  var children = [
    visualThumbnail(host, asset, ops),
    ui.text(title, { key: "asset-label", size: 13, weight: "medium", color: "text-strong", truncate: true, help: path }),
    ui.text(path || title, { key: "asset-card-path", size: 11, mono: true, color: "text-weak", truncate: true, selectable: true })
  ];
  if (badges.length) children.push(ui.row({ key: "asset-card-meta", gap: 4, align: "center", wrap: true }, badges));
  var companion = ops.companionPathOf(asset);
  if (companion) {
    var companionRole = role === "master" ? label(host, "assets.role.export", "Export") : label(host, "assets.role.master", "Master");
    var cardCompBase = String(companion).split(/[\\/]/).pop() || String(companion);
    if (cardCompBase.length > 24) cardCompBase = cardCompBase.slice(0, 23) + "…";
    children.push(ops.btn("asset-companion", companionRole + ": " + cardCompBase, "link", async function () {
      await ops.requestOpen(host, sessionId, companion, "studio");
    }, { help: companion, label: label(host, "assets.openCompanion", "Open companion") + ": " + companion }));
  }
  children.push(ui.row({ key: "asset-card-actions", gap: 2, align: "center", wrap: true }, actions));
  var card = ui.col({
    key: "asset-card-" + path, w: "full", fill: "surface-1", border: "border-weak", radius: 10, pad: 10, gap: 6,
    minW: 0, shrink: true, hover: "surface-hover", clip: true, role: "group",
    label: title + (role ? " (" + role + ")" : "")
  }, children);
  return ui.frame({
    key: "asset-card-ctx-" + path, w: "full", minW: 0, gap: 0,
    onContextMenu: function (/** @type {any} */ event) { return ops.openAssetMenu(host, sessionId, asset, event); }
  }, [ui.dragItem({ key: "asset-card-drag-" + path, group: ops.ASSET_GROUP, data: path, label: title }, [card])]);
}
/** Render the Cards gallery: responsive 2/1 columns, or a virtual list past 12 rows. @param {any} host @param {string} sessionId @param {any[]} assets @param {any} layout @param {any} ops @param {string} [versionToken] @returns {any} */
function renderAssetCards(host, sessionId, assets, layout, ops, versionToken) {
  var list = Array.isArray(assets) ? assets : [];
  var width = layout && typeof layout.width === "number" ? layout.width : 0;
  var compact = Boolean(layout && layout.isCompact);
  var cols = compact ? 1 : (width >= 860 ? 2 : 1);
  if (list.length > 12 && typeof ui.virtualList === "function") {
    var version = [String(list.length), cols, String(versionToken || "")].join("|");
    return ui.col({ key: "assets-cards-wrap", w: "full", minW: 0, gap: 8 }, [ui.virtualList({
      key: "assets-cards-vlist", w: "full", minW: 0, count: list.length, estimatedRowHeight: 320, scrollY: false, gap: 8, version: version,
      rowKey: function (/** @type {number} */ index) { return ops.assetPath(list[index]) || "asset-card-" + index; },
      renderRow: function (/** @type {number} */ index) { return list[index] ? renderAssetVisualCard(host, sessionId, list[index], ops) : ui.text("", { key: "asset-card-empty-" + index }); }
    })]);
  }
  return ui.col({ key: "assets-cards-wrap", w: "full", minW: 0, gap: 8 }, [
    ui.box({ key: "assets-cards-grid", w: "full", cols: cols, gap: 8, minW: 0 }, list.map(function (/** @type {any} */ asset) {
      return renderAssetVisualCard(host, sessionId, asset, ops);
    }))
  ]);
}

/**
 * Render the bounded responsive Assets card grid and its show-all/list footer.
 * @param {any} host
 * @param {string} sessionId
 * @param {any[]} assets
 * @param {any} layout
 * @param {any} ops
 * @returns {any}
 */
function renderAssetGrid(host, sessionId, assets, layout, ops) {
  var state = host && host.state ? host.state : {};
  var list = Array.isArray(assets) ? assets : [];
  var width = layout && typeof layout.width === "number" ? layout.width : 0;
  var compact = Boolean(layout && layout.isCompact);
  var collections = (compact || (width > 0 && width < 520)) ? 1 : (layout && layout.isWide && (width === 0 || width >= 860) ? 3 : 2);
  var total = Math.max(list.length, typeof ops.assetTotal === "number" ? ops.assetTotal : 0);
  var gridLimit = Math.max(GRID_PAGE_SIZE, Number(state.assetGridLimit) || GRID_PAGE_SIZE);
  var useVirtual = state.assetShowAll && list.length > GRID_PAGE_SIZE && typeof ui.virtualList === "function";
  var shownCount = state.assetShowAll ? (useVirtual ? list.length : Math.min(list.length, gridLimit)) : Math.min(list.length, GRID_PAGE_SIZE);
  /** @type {any[]} */
  var gridChildren = [];
  if (useVirtual) {
    /** @type {any[][]} */
    var rows = [];
    for (var i = 0; i < list.length; i += collections) rows.push(list.slice(i, i + collections));
    var version = [String(list.length), collections, String(ops.gridVersion || ""), list.map(ops.assetPath).join("|")].join("|");
    gridChildren.push(ui.virtualList({
      key: "assets-grid-vlist", w: "full", minW: 0, count: rows.length, estimatedRowHeight: 250, scrollY: false, gap: 8, version: version,
      rowKey: function (/** @type {number} */ index) { return (rows[index] && ops.assetPath(rows[index][0])) || "assets-grid-row-" + index; },
      renderRow: function (/** @type {number} */ index) {
        var row = rows[index] || [];
        return ui.box({ key: "assets-grid-row-" + index, w: "full", minW: 0, cols: collections, gap: 8 }, row.map(function (/** @type {any} */ asset) {
          return renderAssetCard(host, sessionId, asset, ops);
        }));
      }
    }));
  } else {
    var shown = list.slice(0, shownCount);
    var cards = shown.map(function (/** @type {any} */ asset) {
      return renderAssetCard(host, sessionId, asset, ops);
    });
    gridChildren.push(ui.box({ key: "assets-grid", w: "full", minW: 0, cols: collections, gap: 8 }, cards));
  }
  /** @type {any[]} */
  var children = gridChildren;
  if (list.length > GRID_PAGE_SIZE || total > list.length) {
    /** @type {any[]} */
    var footer = [
      ui.text(label(host, "assets.showingFirst", "Showing first {{shown}} of {{total}} assets", {
        shown: shownCount,
        total: total
      }), { key: "assets-grid-count", size: 11, color: "text-weak", truncate: true, grow: 1 })
    ];
    if (!state.assetShowAll) {
      footer.push(ops.btn("assets-grid-show-all", label(host, "assets.showAll", "Show all"), "expand", function () {
        state.assetShowAll = true;
        state.assetGridLimit = GRID_PAGE_SIZE;
        ops.safeFire(host);
      }));
    } else if (!useVirtual && shownCount < list.length) {
      footer.push(ops.btn("assets-grid-show-more", label(host, "assets.showAll", "Show all"), "expand", function () {
        state.assetGridLimit = gridLimit + GRID_PAGE_SIZE;
        ops.safeFire(host);
      }));
    }
    footer.push(ops.btn("assets-grid-list-switch", label(host, "assets.switchToList", "List view"), "bullet-list", function () {
      state.assetView = "list";
      ops.safeFire(host);
    }));
    children.push(ui.row({ key: "assets-grid-footer", w: "full", minW: 0, gap: 6, align: "center", wrap: true }, footer));
  }
  return ui.col({ key: "assets-grid-wrap", w: "full", minW: 0, gap: 8 }, children);
}

module.exports = {
  HEX_COLOR_RE: HEX_COLOR_RE,
  GRID_PAGE_SIZE: GRID_PAGE_SIZE,
  isValidHexColor: isValidHexColor,
  isValidBrandColor: brandColors.isValidBrandColor,
  swatchChips: swatchChips,
  renderAssetCard: renderAssetCard,
  renderAssetVisualCard: renderAssetVisualCard,
  renderAssetCards: renderAssetCards,
  renderAssetRow: renderAssetRow,
  renderAssetGrid: renderAssetGrid
};
