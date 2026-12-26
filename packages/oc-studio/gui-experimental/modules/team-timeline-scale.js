"use strict";

// Pure time math for the shared-axis timeline. Only reported timestamps are
// used; "now" is the last successful refresh, never the render clock.

var IDLE_GAP_MS = 5 * 60 * 1000;
var BREAK_W = 28;
var TICK_MIN_PX = 64;
var CLUSTER_PX = 10;
var MAX_ZOOM = 16;
var TICK_STEPS = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 21600, 43200]
  .map(function (seconds) { return seconds * 1000; });

/**
 * @param {any} span @param {number} now
 * @returns {{ span: any, shape: "solid" | "open" | "marker", start: number, end: number, lastEventTs: number }}
 */
function itemOf(span, now) {
  var start = span.startedTs, end = start, lastEventTs = NaN;
  /** @type {"solid" | "open" | "marker"} */
  var shape = "solid";
  if (Number.isFinite(span.endedTs) && span.endedTs >= start) end = span.endedTs;
  else if (span.running) { shape = "open"; end = Math.max(start, now); }
  else if (span.durationMs > 0) end = start + span.durationMs;
  else {
    shape = "marker";
    if (span.lastEventTs > start) lastEventTs = span.lastEventTs;
  }
  return { span: span, shape: shape, start: start, end: end, lastEventTs: lastEventTs };
}

/**
 * @param {any[]} spans worker spans; those without a start stay out of the axis
 * @param {any[]} events milestones with a real `ts`
 * @param {number} refreshedAt
 */
function buildTimeline(spans, events, refreshedAt) {
  var now = refreshedAt > 0 ? refreshedAt : 0;
  var items = spans.filter(function (span) { return span.timed; }).map(function (span) { return itemOf(span, now); });
  var untimed = spans.filter(function (span) { return !span.timed; });
  /** @type {number[][]} */
  var intervals = items.map(function (item) { return [item.start, Number.isFinite(item.lastEventTs) ? item.lastEventTs : item.end]; })
    .concat(events.map(function (event) { return [event.ts, event.ts]; }));
  if (intervals.length && now > 0) intervals.push([now, now]);
  intervals.sort(function (a, b) { return a[0] - b[0]; });
  /** @type {Array<{ from: number, to: number }>} */
  var segments = [];
  /** @type {Array<{ from: number, to: number, durationMs: number }>} */
  var breaks = [];
  intervals.forEach(function (interval) {
    var last = segments[segments.length - 1];
    if (last && interval[0] - last.to <= IDLE_GAP_MS) { last.to = Math.max(last.to, interval[1]); return; }
    if (last) breaks.push({ from: last.to, to: interval[0], durationMs: interval[0] - last.to });
    segments.push({ from: interval[0], to: interval[1] });
  });
  return {
    items: items, untimed: untimed, segments: segments, breaks: breaks,
    min: segments.length ? segments[0].from : 0,
    max: segments.length ? segments[segments.length - 1].to : 0,
    activeMs: segments.reduce(function (sum, segment) { return sum + segment.to - segment.from; }, 0)
  };
}

/** @param {any} view @returns {{ zoom: number, start: number }} zoom in 1..16, start in 0..1-1/zoom */
function normalizeView(view) {
  var zoom = Number(view && view.zoom);
  zoom = Number.isFinite(zoom) ? Math.max(1, Math.min(MAX_ZOOM, zoom)) : 1;
  var start = Number(view && view.start);
  start = Number.isFinite(start) ? Math.max(0, Math.min(1 - 1 / zoom, start)) : 0;
  return { zoom: zoom, start: start };
}

/** Zoom keeping the window centre. @param {any} view @param {number} factor @returns {{ zoom: number, start: number }} */
function zoomView(view, factor) {
  var from = normalizeView(view);
  var zoom = Math.max(1, Math.min(MAX_ZOOM, from.zoom * factor));
  return normalizeView({ zoom: zoom, start: from.start + 0.5 / from.zoom - 0.5 / zoom });
}

/** Move by half a window. @param {any} view @param {number} direction @returns {{ zoom: number, start: number }} */
function panView(view, direction) {
  var from = normalizeView(view);
  return normalizeView({ zoom: from.zoom, start: from.start + (direction * 0.5) / from.zoom });
}

/**
 * @param {any} model @param {number} trackW @param {any} view
 * @returns {{ x: (ts: number) => number, pxPerMs: number, breakW: number }} x is unclipped, 0 at the window's left edge
 */
function createMapping(model, trackW, view) {
  var normal = normalizeView(view);
  var count = model.breaks.length;
  var breakW = count ? Math.min(BREAK_W, (trackW * 0.5) / count) : 0;
  var pxPerMs = model.activeMs > 0 ? ((trackW - breakW * count) / model.activeMs) * normal.zoom : 0;
  var total = model.activeMs * pxPerMs + breakW * count;
  var offset = normal.zoom > 1 ? (normal.start / (1 - 1 / normal.zoom)) * Math.max(0, total - trackW) : 0;
  return {
    pxPerMs: pxPerMs,
    breakW: breakW,
    x: function (ts) {
      var at = 0;
      for (var i = 0; i < model.segments.length; i += 1) {
        var segment = model.segments[i];
        if (ts <= segment.to) {
          if (ts >= segment.from || i === 0) return at + (ts - segment.from) * pxPerMs - offset;
          var gap = model.breaks[i - 1];
          return at - breakW + (breakW * (ts - gap.from)) / gap.durationMs - offset;
        }
        at += (segment.to - segment.from) * pxPerMs + (i < count ? breakW : 0);
      }
      return at - offset;
    }
  };
}

/** @param {any} model @param {{ x: (ts: number) => number, pxPerMs: number }} map @param {number} trackW @returns {Array<{ x: number, elapsedMs: number }>} */
function ticks(model, map, trackW) {
  /** @type {Array<{ x: number, elapsedMs: number }>} */
  var out = [];
  var step = TICK_STEPS.filter(function (candidate) { return candidate * map.pxPerMs >= TICK_MIN_PX; })[0] || TICK_STEPS[TICK_STEPS.length - 1];
  var previous = -Infinity;
  model.segments.forEach(function (/** @type {any} */ segment) {
    var left = map.x(segment.from);
    var from = left < 0 && map.pxPerMs > 0 ? segment.from - left / map.pxPerMs : segment.from;
    for (var k = Math.ceil((from - model.min) / step); model.min + k * step <= segment.to; k += 1) {
      var x = map.x(model.min + k * step);
      if (x > trackW) break;
      if (x >= -0.5 && x - previous >= TICK_MIN_PX) { out.push({ x: x, elapsedMs: k * step }); previous = x; }
    }
  });
  return out;
}

/** @param {Array<{ x: number, id: string }>} markers @returns {Array<{ x: number, ids: string[] }>} */
function clusterMarkers(markers) {
  /** @type {Array<{ x: number, ids: string[] }>} */
  var out = [];
  markers.slice().sort(function (a, b) { return a.x - b.x; }).forEach(function (marker) {
    var last = out[out.length - 1];
    if (last && marker.x - last.x < CLUSTER_PX) last.ids.push(marker.id);
    else out.push({ x: marker.x, ids: [marker.id] });
  });
  return out;
}

module.exports = {
  MAX_ZOOM: MAX_ZOOM,
  buildTimeline: buildTimeline,
  normalizeView: normalizeView,
  zoomView: zoomView,
  panView: panView,
  createMapping: createMapping,
  ticks: ticks,
  clusterMarkers: clusterMarkers
};
