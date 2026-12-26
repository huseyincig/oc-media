"use strict";

// Worker status donut: pure geometry plus the native canvas and its legend.

var ui = require("@opencode/ui");
var teamCards = require("./team-cards.js");

var SIZE = 120;
var RADIUS = 46;
var STROKE = 12;
var TAU = Math.PI * 2;
var LEGEND_BESIDE = 440;

/** @type {{ id: "attention" | "waiting" | "running" | "completed", color: string, label: string }[]} */
var BUCKETS = [
  { id: "attention", color: "status-danger", label: "Attention" },
  { id: "waiting", color: "status-warning", label: "Waiting" },
  { id: "running", color: "accent", label: "Running" },
  { id: "completed", color: "status-success", label: "Completed" }
];

/** Largest remainder, so the whole percentages still add up to 100. @param {number[]} values @param {number} total @returns {number[]} */
function percentages(values, total) {
  if (!total) return values.map(function () { return 0; });
  var floors = values.map(function (value) { return Math.floor(value * 100 / total); });
  var left = 100 - floors.reduce(function (sum, value) { return sum + value; }, 0);
  values.map(function (value, index) { return { index: index, rest: (value * 100) % total }; })
    .sort(function (a, b) { return b.rest - a.rest || a.index - b.index; })
    .slice(0, left)
    .forEach(function (entry) { floors[entry.index] += 1; });
  return floors;
}

/** @param {string} color @returns {any} */
function ring(color) {
  return { kind: "circle", center: [SIZE / 2, SIZE / 2], radius: RADIUS, stroke: color, strokeWidth: STROKE };
}

/** @param {any} summary from team-data summarizeWorkers @returns {{ total: number, buckets: any[], shapes: any[] }} */
function computeDonutGeometry(summary) {
  var values = BUCKETS.map(function (bucket) { return Math.max(0, Number(summary && summary[bucket.id]) || 0); });
  var total = values.reduce(function (sum, value) { return sum + value; }, 0);
  var percents = percentages(values, total);
  var buckets = BUCKETS.map(function (bucket, index) {
    return { id: bucket.id, color: bucket.color, label: bucket.label, value: values[index], percent: percents[index] };
  });
  var present = buckets.filter(function (bucket) { return bucket.value > 0; });
  if (!present.length) return { total: 0, buckets: buckets, shapes: [ring("border-weak")] };
  // A full turn as an arc has coincident ends, so one bucket is a plain circle.
  if (present.length === 1) return { total: total, buckets: buckets, shapes: [ring(present[0].color)] };
  var cursor = -Math.PI / 2;
  var shapes = present.map(function (bucket) {
    var sweep = TAU * bucket.value / total;
    var gap = Math.min(3 / RADIUS, sweep * 0.25);
    var arc = Object.assign(ring(bucket.color), { kind: "arc", startAngle: cursor + gap / 2, endAngle: cursor + sweep - gap / 2, cap: "butt" });
    cursor += sweep;
    return arc;
  });
  return { total: total, buckets: buckets, shapes: shapes };
}

/** @param {any} host @param {any} bucket @returns {any} */
function legendRow(host, bucket) {
  var key = "team-donut-";
  var percent = bucket.value && !bucket.percent ? "<1%" : bucket.percent + "%";
  return ui.row({ key: key + "legend-" + bucket.id, gap: 6, align: "center", w: "full", minW: 0 }, [
    ui.box({ key: key + "swatch-" + bucket.id, w: 8, h: 8, radius: 4, fill: bucket.color }),
    teamCards.clippedText(key + "label-" + bucket.id, teamCards.tr(host, "team.overview." + bucket.id, bucket.label), { size: 12, color: "text-strong" }),
    ui.text(String(bucket.value), { key: key + "count-" + bucket.id, size: 12, weight: "semibold", mono: true, color: "text-strong", shrink: false }),
    ui.box({ key: key + "percent-box-" + bucket.id, w: 40, shrink: false }, [
      ui.text(percent, { key: key + "percent-" + bucket.id, size: 11, mono: true, color: "text-weak" })
    ])
  ]);
}

/** @param {any} host @param {any} summary @param {any} [layout] @returns {any} */
function renderDonut(host, summary, layout) {
  var geometry = computeDonutGeometry(summary);
  var width = layout ? Number(layout.contentWidth || layout.width) || 0 : 0;
  var beside = width >= LEGEND_BESIDE;
  var total = teamCards.tr(host, "team.overview.total", "Total");
  var spoken = total + " " + geometry.total + (geometry.total
    ? ", " + geometry.buckets.map(function (bucket) { return teamCards.tr(host, "team.overview." + bucket.id, bucket.label) + " " + bucket.value; }).join(", ")
    : "");
  var chart = ui.box({ key: "team-donut-chart", w: SIZE, h: SIZE, shrink: false }, [
    typeof ui.canvas === "function"
      ? ui.canvas(/** @type {any} */ ({ key: "team-donut-canvas", w: SIZE, h: SIZE, viewBox: [SIZE, SIZE], shapes: geometry.shapes, label: spoken }))
      : null,
    ui.col({ key: "team-donut-center", pin: { left: 0, top: 0 }, w: SIZE, h: SIZE, align: "center", justify: "center", gap: 0 }, [
      ui.text(String(geometry.total), { key: "team-donut-total", size: 22, weight: "semibold", mono: true, color: "text-strong" }),
      ui.text(total, { key: "team-donut-caption", size: 11, color: "text-weak" })
    ])
  ]);
  var legend = geometry.total
    ? geometry.buckets.map(function (bucket) { return legendRow(host, bucket); })
    : [ui.text(teamCards.tr(host, "team.graph.empty", "No delegated workers in this session."), { key: "team-donut-empty", size: 12, color: "text-weak", w: "full", minW: 0 })];
  var side = ui.col(beside ? { key: "team-donut-legend", gap: 4, grow: 1, shrink: true, minW: 0, clip: true } : { key: "team-donut-legend", gap: 4, w: "full", minW: 0, clip: true }, legend);
  return beside
    ? ui.row({ key: "team-donut", gap: 14, align: "center", w: "full", minW: 0 }, [chart, side])
    : ui.col({ key: "team-donut", gap: 8, align: "center", w: "full", minW: 0 }, [chart, side]);
}

module.exports = { computeDonutGeometry: computeDonutGeometry, renderDonut: renderDonut };
