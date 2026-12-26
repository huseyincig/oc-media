"use strict";

// Pure geometry for the run graph: world layout, camera and connector paths.

var LAYER_GAP = 56;
var SIBLING_GAP = 12;
var GUTTER = 20;
var TRUNK = 16;
var LAB_LABEL = 18;
var LAB_PAD = 6;
var MIN_FIT = 0.45;
var MAX_FIT = 1.35;
var MAX_ZOOM = 1.6;
var KEEP_VISIBLE = 48;
var MAX_DOTS = 600;

/** @typedef {{ x: number, y: number, w: number, h: number }} Rect */
/** @typedef {{ scale: number, x: number, y: number }} Camera */

/** @param {number} value @param {number} min @param {number} max @returns {number} */
function clamp(value, min, max) { return Math.max(min, Math.min(max, value)); }

/** @param {number} value @returns {number} */
function r1(value) { return Math.round(value * 10) / 10; }

/** @param {Rect[]} rects @returns {Rect} */
function bounds(rects) {
  var x = Math.min.apply(null, rects.map(function (r) { return r.x; }));
  var y = Math.min.apply(null, rects.map(function (r) { return r.y; }));
  return {
    x: x, y: y,
    w: Math.max.apply(null, rects.map(function (r) { return r.x + r.w; })) - x,
    h: Math.max.apply(null, rects.map(function (r) { return r.y + r.h; })) - y
  };
}

/** @param {any[]} nodes @param {Array<{ from: string, to: string }>} edges @returns {Record<string, any[]>} */
function childrenOf(nodes, edges) {
  /** @type {Record<string, any>} */
  var byKey = {};
  nodes.forEach(function (node) { byKey[node.key] = node; });
  /** @type {Record<string, any[]>} */
  var out = {};
  edges.forEach(function (edge) { (out[edge.from] = out[edge.from] || []).push(byKey[edge.to]); });
  return out;
}

/**
 * Narrow panes: Director on top, everyone else in one or two columns in tree order.
 * @param {any[]} nodes @param {Record<string, any[]>} children @param {number} cols @param {number} width
 * @param {Record<string, Rect>} rects @returns {{ cardW: number, cardH: number }}
 */
function placeGrid(nodes, children, cols, width, rects) {
  var cardH = 76;
  var cardW = Math.max(96, Math.floor((width - 32 - (cols === 2 ? GUTTER : TRUNK)) / cols));
  var left = cols === 2 ? 0 : TRUNK;
  rects[nodes[0].key] = { x: cols === 2 ? (cardW + GUTTER) - cardW / 2 - GUTTER / 2 : left, y: 0, w: cardW, h: cardH };
  /** @type {any[]} */
  var order = [];
  (function walk(/** @type {string} */ key) {
    (children[key] || []).forEach(function (node) { order.push(node); walk(node.key); });
  })(nodes[0].key);
  var seats = order.filter(function (node) { return node.kind === "seat"; });
  var y = cardH + LAYER_GAP;
  [order.filter(function (node) { return node.kind !== "seat"; }), seats].forEach(function (group, groupIndex) {
    if (!group.length) return;
    if (groupIndex === 1) y += LAB_LABEL;
    group.forEach(function (node, index) {
      rects[node.key] = { x: left + (index % cols) * (cardW + GUTTER), y: y + Math.floor(index / cols) * (cardH + SIBLING_GAP), w: cardW, h: cardH };
    });
    y += Math.ceil(group.length / cols) * (cardH + SIBLING_GAP);
  });
  return { cardW: cardW, cardH: cardH };
}

/**
 * Wide panes: one column per delegation depth; leaves in order, parents centred on their children.
 * @param {any[]} nodes @param {Record<string, any[]>} children @param {number} width
 * @param {Record<string, Rect>} rects @returns {{ cardW: number, cardH: number }}
 */
function placeLayers(nodes, children, width, rects) {
  var large = width >= 900;
  var cardW = large ? 200 : 168, cardH = large ? 84 : 76;
  var cursor = 0, labStarted = false;
  /** @param {any} node @param {number} depth @returns {number} top of the node */
  function place(node, depth) {
    var kids = children[node.key] || [];
    var y;
    if (!kids.length) {
      if (node.kind === "seat" && !labStarted) { labStarted = true; cursor += LAB_LABEL; }
      y = cursor;
      cursor += cardH + SIBLING_GAP;
    } else {
      var tops = kids.map(function (kid) { return place(kid, depth + 1); });
      y = (tops[0] + tops[tops.length - 1]) / 2;
    }
    rects[node.key] = { x: depth * (cardW + LAYER_GAP), y: y, w: cardW, h: cardH };
    return y;
  }
  place(nodes[0], 0);
  return { cardW: cardW, cardH: cardH };
}

/**
 * @param {any[]} nodes Director first @param {Array<{ from: string, to: string }>} edges
 * @param {number} breakpointWidth content width @param {number} viewWidth
 * @returns {{ mode: "grid" | "layers", cols: number, rects: Record<string, Rect>, lab: Rect | null, box: Rect }}
 */
function computeLayout(nodes, edges, breakpointWidth, viewWidth) {
  /** @type {Record<string, Rect>} */
  var rects = {};
  var children = childrenOf(nodes, edges);
  var layered = breakpointWidth >= 560;
  var cols = breakpointWidth < 300 ? 1 : 2;
  if (layered) placeLayers(nodes, children, breakpointWidth, rects);
  else placeGrid(nodes, children, cols, viewWidth, rects);
  var seats = nodes.filter(function (node) { return node.kind === "seat"; }).map(function (node) { return rects[node.key]; });
  var lab = null;
  if (seats.length) {
    var around = bounds(seats);
    lab = { x: around.x - LAB_PAD, y: around.y - LAB_LABEL, w: around.w + 2 * LAB_PAD, h: around.h + LAB_LABEL + LAB_PAD };
  }
  var all = Object.keys(rects).map(function (key) { return rects[key]; });
  if (lab) all.push(lab);
  if (!layered && cols === 1 && edges.length) all.push({ x: 0, y: rects[nodes[0].key].y, w: 1, h: 1 });
  return { mode: layered ? "layers" : "grid", cols: cols, rects: rects, lab: lab, box: bounds(all) };
}

/** @param {Rect} box @param {number} vw @param {number} vh @returns {Camera} */
function fitCamera(box, vw, vh) {
  var s = clamp(Math.min((vw - 32) / box.w, (vh - 32) / box.h), MIN_FIT, MAX_FIT);
  var ox = box.w * s <= vw - 32 ? (vw - box.w * s) / 2 - box.x * s : 16 - box.x * s;
  var oy = box.h * s <= vh - 32 ? (vh - box.h * s) / 2 - box.y * s : 16 - box.y * s;
  return { scale: s, x: ox, y: oy };
}

/** Keeps at least 48pt of the graph on screen. @param {Camera} camera @param {Rect} box @param {number} vw @param {number} vh @returns {Camera} */
function clampCamera(camera, box, vw, vh) {
  var s = clamp(camera.scale, MIN_FIT, MAX_ZOOM);
  return {
    scale: s,
    x: clamp(camera.x, KEEP_VISIBLE - (box.x + box.w) * s, vw - KEEP_VISIBLE - box.x * s),
    y: clamp(camera.y, KEEP_VISIBLE - (box.y + box.h) * s, vh - KEEP_VISIBLE - box.y * s)
  };
}

/** Zoom around the viewport centre. @param {Camera} camera @param {number} factor @param {number} vw @param {number} vh @returns {Camera} */
function zoomCamera(camera, factor, vw, vh) {
  var s = clamp(camera.scale * factor, MIN_FIT, MAX_ZOOM);
  var ratio = s / camera.scale;
  return { scale: s, x: vw / 2 - (vw / 2 - camera.x) * ratio, y: vh / 2 - (vh / 2 - camera.y) * ratio };
}

/** @param {Rect} rect @param {Camera} camera @returns {Rect} */
function toScreen(rect, camera) {
  var s = camera.scale;
  return { x: r1(camera.x + rect.x * s), y: r1(camera.y + rect.y * s), w: r1(rect.w * s), h: r1(rect.h * s) };
}

/** @param {number[]} points @returns {string} */
function fmt(points) { return points.map(r1).join(" "); }

/**
 * Connector between two screen-space cards. Grid routes stay in the gutter.
 * @param {{ mode: string, cols: number }} layout @param {Rect} from @param {Rect} to
 * @param {boolean} fromRoot @param {Camera} camera @returns {string}
 */
function connectorPath(layout, from, to, fromRoot, camera) {
  var ty = to.y + to.h / 2, fy = from.y + from.h / 2;
  if (layout.mode === "layers") {
    var sx = from.x + from.w, mx = (sx + to.x) / 2;
    return "M " + fmt([sx, fy]) + " C " + fmt([mx, fy, mx, ty, to.x, ty]);
  }
  var s = camera.scale, corner = 10 * s;
  var gutter, px, tx;
  if (layout.cols === 1) {
    gutter = camera.x + 4 * s;
    px = from.x;
    tx = to.x;
  } else {
    var targetLeft = to.x + to.w / 2 < camera.x + (to.w / s + GUTTER / 2) * s;
    tx = targetLeft ? to.x + to.w : to.x;
    gutter = targetLeft ? tx + (GUTTER / 2) * s : tx - (GUTTER / 2) * s;
    if (fromRoot) {
      var bottom = from.y + from.h;
      return "M " + fmt([gutter, bottom]) + " L " + fmt([gutter, Math.max(bottom, ty - corner)]) +
        " C " + fmt([gutter, ty, gutter, ty, tx, ty]);
    }
    px = from.x + from.w / 2 < gutter ? from.x + from.w : from.x;
  }
  var down = ty >= fy ? 1 : -1;
  if (Math.abs(ty - fy) < 2 * corner) return "M " + fmt([px, fy]) + " C " + fmt([gutter, fy, gutter, ty, tx, ty]);
  return "M " + fmt([px, fy]) + " C " + fmt([gutter, fy, gutter, fy, gutter, fy + down * corner]) +
    " L " + fmt([gutter, ty - down * corner]) + " C " + fmt([gutter, ty, gutter, ty, tx, ty]);
}

/** Backdrop dots as a single round-capped path. @param {number} vw @param {number} vh @returns {any} */
function dotGrid(vw, vh) {
  var step = Math.max(24, Math.ceil(Math.sqrt((vw * vh) / MAX_DOTS)) + 2);
  var d = "", count = 0;
  for (var y = step / 2; y < vh && count < MAX_DOTS; y += step) {
    for (var x = step / 2; x < vw && count < MAX_DOTS; x += step, count += 1) d += "M" + Math.round(x) + " " + Math.round(y) + "h0";
  }
  return { kind: "path", d: d, stroke: "border-weak", strokeWidth: 2, cap: "round" };
}

module.exports = {
  computeLayout: computeLayout,
  fitCamera: fitCamera,
  clampCamera: clampCamera,
  zoomCamera: zoomCamera,
  toScreen: toScreen,
  connectorPath: connectorPath,
  dotGrid: dotGrid
};
