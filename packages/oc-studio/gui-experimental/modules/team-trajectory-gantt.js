"use strict";

// Horizontal shared-axis timeline rows and event details. The time axis stays
// horizontal at every width; narrow panes move the label above its track.

var ui = require("@opencode/ui");
var teamCards = require("./team-cards.js");
var teamSeat = require("./team-seat.js");
var scale = require("./team-timeline-scale.js");

var AXIS_H = 20;
var LABEL_W = 148;
var HIT_W = 24;
var MAX_SHAPES = 2048;
var MAX_ROWS = 80;

/** @param {number} ts @returns {string} local HH:mm:ss */
function formatClock(ts) {
  if (!Number.isFinite(ts)) return "";
  var date = new Date(ts);
  if (!Number.isFinite(date.getTime())) return "";
  return [date.getHours(), date.getMinutes(), date.getSeconds()].map(function (/** @type {number} */ part) { return String(part).padStart(2, "0"); }).join(":");
}

/** @param {any} host @param {any} span @returns {string} */
function spanLabel(host, span) {
  return teamSeat.isSeat(span) ? teamSeat.seatMeta(host.t, span).label : span.label;
}

/** @param {any} host @param {any} item @returns {string} built only from reported data */
function spanText(host, item) {
  var span = item.span;
  var end = item.shape === "open" ? teamCards.tr(host, "team.trajectory.running", "Running")
    : item.shape === "marker" ? teamCards.tr(host, "team.inspector.notReported", "Not reported") : formatClock(item.end);
  var parts = [spanLabel(host, span), span.status, formatClock(item.start) + " → " + end];
  if (teamSeat.isSeat(span)) {
    var meta = teamSeat.seatMeta(host.t, span);
    parts.splice(1, 0, teamSeat.roleLabel(host.t, teamSeat.CREATIVE_LAB_SEAT_ID), meta.round);
  }
  return parts.filter(Boolean).join(" · ");
}

/** @param {any} host @param {any} selection @returns {void} */
function select(host, selection) {
  host.state.teamSelection = selection;
  teamCards.safeFire(host);
}

/** @param {string} key @param {number} left @param {number} top @param {number} w @param {number} h @param {string} label @param {() => void} onPress @returns {any} */
function hitTarget(key, left, top, w, h, label, onPress) {
  return ui.box({
    key: key, pin: { left: left, top: top }, w: w, h: h, radius: 4, focusable: true, role: "button",
    cursor: "pointer", hover: "surface-hover", label: label, help: label, onPress: onPress
  });
}

/**
 * @param {any} model @param {any[]} events visible milestones @param {string} filter
 * @returns {Array<{ id: string, item: any, events: any[] }>}
 */
function buildRows(model, events, filter) {
  /** @type {Array<{ id: string, item: any, events: any[] }>} */
  var rows = model.items.map(function (/** @type {any} */ item) { return { id: item.span.id, item: item, events: [] }; });
  /** @type {Record<string, any>} */
  var byWorker = Object.create(null);
  rows.forEach(function (row) { byWorker[row.item.span.workerId] = row; });
  var session = { id: "session", item: null, events: /** @type {any[]} */ ([]) };
  events.forEach(function (event) { (byWorker[event.workerId] || session).events.push(event); });
  if (session.events.length) rows.push(session);
  if (filter === "events") return rows.filter(function (row) { return row.events.length; });
  if (filter === "attention") {
    return rows.filter(function (row) { return row.events.length || (row.item && row.item.span.attention); });
  }
  return rows;
}

/** Keep the highest-priority entries (lowest rank) in their original order. @param {any[]} list @param {(entry: any) => number} rank @returns {any[]} */
function capList(list, rank) {
  if (list.length <= MAX_ROWS) return list;
  return list.map(function (entry, index) { return { entry: entry, index: index, rank: rank(entry) }; })
    .sort(function (a, b) { return a.rank - b.rank || a.index - b.index; })
    .slice(0, MAX_ROWS)
    .sort(function (a, b) { return a.index - b.index; })
    .map(function (slot) { return slot.entry; });
}

/** @param {any} selection @param {any} span @returns {number} */
function spanRank(selection, span) {
  if (selection.kind === "worker" && selection.id === span.workerId) return 0;
  return span.attention ? 1 : span.running ? 2 : 4;
}

/** @param {any} host @param {string} key @param {number} count @returns {any} */
function overflowNote(host, key, count) {
  return ui.text(teamCards.tr(host, "team.timeline.overflow", "+{{count}} more rows not shown", { count: count }), { key: key, size: 11, color: "text-weak", wrap: true });
}

/** @param {any[]} shapes @param {number} x @param {number} cy @param {string} color @param {boolean} filled */
function diamond(shapes, x, cy, color, filled) {
  /** @type {any} */
  var shape = { kind: "polygon", points: [[x, cy - 5], [x + 5, cy], [x, cy + 5], [x - 5, cy]], stroke: color, strokeWidth: 1.5 };
  shape.fill = filled ? color : "surface-1";
  shapes.push(shape);
}

/**
 * Draw one worker span and return its pressable area.
 * @param {any} host @param {any} item @param {any} geo @param {number} top @param {boolean} selected @param {any[]} shapes @returns {any}
 */
function spanNodes(host, item, geo, top, selected, shapes) {
  var x0 = geo.map.x(item.start), x1 = geo.map.x(item.end);
  var far = Number.isFinite(item.lastEventTs) ? geo.map.x(item.lastEventTs) : x1;
  if (far < 0 || x0 > geo.trackW) return null;
  var color = teamCards.phaseAppearance(item.span.phase).edge;
  var cy = top + geo.trackTop + geo.trackH / 2;
  var left = Math.max(0, x0);
  var width = Math.max(4, Math.min(geo.trackW, x1) - left);
  left = Math.min(left, geo.trackW - width);
  if (item.shape === "marker") {
    if (far > x0) shapes.push({ kind: "line", from: [geo.trackX + left, cy], to: [geo.trackX + Math.min(geo.trackW, far), cy], color: color, width: 1.5, dash: [3, 3] });
    shapes.push({ kind: "line", from: [geo.trackX + left + 1, cy - 7], to: [geo.trackX + left + 1, cy + 7], color: color, width: 2 });
  } else {
    /** @type {any} */
    var bar = { kind: "rect", rect: [geo.trackX + left, cy - 6, width, 12], radius: 3, fill: color };
    if (selected) Object.assign(bar, { stroke: "text-strong", strokeWidth: 1.5 });
    shapes.push(bar);
  }
  var hitW = Math.max(HIT_W, width);
  var hitX = Math.max(0, Math.min(geo.trackW - hitW, left + width / 2 - hitW / 2));
  return hitTarget("team-trajectory-event-" + item.span.id, geo.trackX + hitX, geo.trackTop, hitW, geo.trackH, spanText(host, item),
    function () { select(host, { kind: "worker", id: item.span.workerId }); });
}

/** Draw a row's milestones, merging close ones. @param {any} host @param {any[]} events @param {any} geo @param {number} top @param {string} selectedId @param {any[]} shapes @returns {any[]} */
function markerNodes(host, events, geo, top, selectedId, shapes) {
  /** @type {Record<string, any>} */
  var byId = Object.create(null);
  var markers = events.map(function (event) {
    byId[event.id] = event;
    return { x: geo.map.x(event.ts), id: event.id };
  }).filter(function (marker) { return marker.x >= -0.5 && marker.x <= geo.trackW + 0.5; });
  /** @type {any[]} */
  var nodes = [];
  scale.clusterMarkers(markers).forEach(function (cluster) {
    var first = cluster.ids[0];
    var at = cluster.ids.indexOf(selectedId);
    var x = geo.trackX + Math.max(5, Math.min(geo.trackW - 5, cluster.x));
    var failed = cluster.ids.some(function (id) { return byId[id].phase === "failed"; });
    diamond(shapes, x, top + geo.trackTop + geo.trackH / 2, failed ? "status-danger" : "text-weak", at >= 0);
    if (cluster.ids.length > 1) {
      nodes.push(ui.box({ key: "team-trajectory-cluster-" + first, pin: { left: x + 5, top: geo.trackTop }, w: 20, h: 13 }, [
        ui.text(String(cluster.ids.length), { key: "team-trajectory-cluster-count-" + first, size: 10, color: "text-strong" })
      ]));
    }
    var label = cluster.ids.map(function (id) { return formatClock(byId[id].ts) + " " + byId[id].label; }).join(" · ");
    nodes.push(hitTarget("team-trajectory-event-" + first, x - HIT_W / 2, geo.trackTop, HIT_W, geo.trackH, teamCards.capText(label, 200),
      function () { select(host, { kind: "event", id: cluster.ids[(at + 1) % cluster.ids.length] }); }));
  });
  return nodes;
}

/** Gridlines, idle breaks, tick and break labels. @param {any} host @param {any} model @param {any} geo @param {number} height @param {any[]} shapes @returns {any[]} */
function axisNodes(host, model, geo, height, shapes) {
  /** @type {any[]} */
  var nodes = [];
  /** @type {number[]} */
  var taken = [];
  model.breaks.forEach(function (/** @type {any} */ gap, /** @type {number} */ index) {
    var from = geo.map.x(gap.from);
    if (from + geo.map.breakW < 0 || from > geo.trackW) return;
    var left = Math.max(0, from);
    shapes.push({ kind: "rect", rect: [geo.trackX + left, AXIS_H, Math.min(geo.trackW - left, geo.map.breakW), height - AXIS_H], fill: "surface-2" });
    var labelX = Math.max(0, Math.min(geo.trackW - 56, from + geo.map.breakW / 2 - 28));
    if (taken.some(function (x) { return Math.abs(x - labelX) < 58; })) return;
    taken.push(labelX);
    var text = teamCards.tr(host, "team.timeline.idleBreak", "{{duration}} idle", { duration: teamCards.formatDuration(gap.durationMs) });
    nodes.push(ui.box({ key: "team-trajectory-break-" + index, pin: { left: geo.trackX + labelX, top: 3 }, w: 56, h: 14, clip: true }, [
      ui.text(text, { key: "team-trajectory-break-text-" + index, size: 10, color: "text-weak", truncate: true })
    ]));
  });
  scale.ticks(model, geo.map, geo.trackW).forEach(function (tick, index) {
    var x = geo.trackX + tick.x;
    shapes.push({ kind: "line", from: [x, AXIS_H - 4], to: [x, height], color: "border-weak", width: 1 });
    if (tick.x > geo.trackW - 34 || taken.some(function (at) { return tick.x + 40 > at && tick.x < at + 58; })) return;
    nodes.push(ui.box({ key: "team-trajectory-tick-" + index, pin: { left: x + 2, top: 3 }, w: 44, h: 14, clip: true }, [
      ui.text(teamCards.formatDuration(tick.elapsedMs) || "0s", { key: "team-trajectory-tick-text-" + index, size: 10, mono: true, color: "text-weak" })
    ]));
  });
  return nodes;
}

/**
 * @param {any} host @param {any} model @param {Array<{ id: string, item: any, events: any[] }>} allRows
 * @param {{ width: number, wide: boolean, view: any, showSpans: boolean }} options @returns {any}
 */
function chart(host, model, allRows, options) {
  var picked = host.state.teamSelection || {};
  var rows = capList(allRows, function (row) {
    if (!row.item) return 0;
    var rank = spanRank(picked, row.item.span);
    return rank === 4 && row.events.length ? 3 : rank;
  });
  var width = options.width, wide = options.wide;
  var labelW = wide ? LABEL_W : 0;
  var geo = {
    trackX: labelW + 1, trackW: width - labelW - 2,
    trackTop: wide ? 0 : 16, trackH: wide ? 32 : 22,
    map: scale.createMapping(model, width - labelW - 2, options.view)
  };
  var rowH = geo.trackTop + geo.trackH;
  var height = AXIS_H + rows.length * rowH;
  var selection = host.state.teamSelection || {};
  /** @type {any[]} */
  var shapes = [];
  var axis = axisNodes(host, model, geo, height, shapes);
  var rowNodes = rows.map(function (row, index) {
    var top = AXIS_H + index * rowH;
    shapes.push({ kind: "line", from: [0, top], to: [width, top], color: "border-weak", width: 1 });
    var label = row.item ? spanLabel(host, row.item.span) : teamCards.tr(host, "team.overview.thisSession", "This session");
    /** @type {any[]} */
    var children = [ui.box({
      key: "team-trajectory-label-" + row.id, pin: { left: 0, top: 0 }, w: wide ? LABEL_W - 6 : width, h: wide ? rowH : 16,
      minW: 0, clip: true, justify: "center"
    }, [ui.text(label, { key: "team-trajectory-label-text-" + row.id, size: 11, color: "text-strong", truncate: true, help: label })])];
    if (row.item && options.showSpans) {
      var selected = selection.kind === "worker" && selection.id === row.item.span.workerId;
      children.push(spanNodes(host, row.item, geo, top, selected, shapes));
    }
    children.push.apply(children, markerNodes(host, row.events, geo, top, selection.kind === "event" ? selection.id : "", shapes));
    return ui.box({ key: "team-trajectory-row-" + row.id, pin: { left: 0, top: top }, w: width, h: rowH }, children);
  });
  var canvas = typeof ui.canvas === "function" ? ui.canvas(/** @type {any} */ ({
    key: "team-trajectory-canvas", pin: { left: 0, top: 0 }, w: width, h: height, viewBox: [width, height],
    shapes: shapes.slice(0, MAX_SHAPES), label: teamCards.tr(host, "team.timeline.axis", "Shared time axis")
  })) : null;
  var timeline = ui.box({ key: "team-trajectory-timeline", w: "full", h: height, minW: 0, clip: true }, [canvas].concat(rowNodes, axis));
  if (allRows.length === rows.length) return timeline;
  return ui.col({ key: "team-trajectory-bounded", gap: 4, w: "full", minW: 0 }, [timeline, overflowNote(host, "team-trajectory-overflow", allRows.length - rows.length)]);
}

/** Workers the axis cannot place. @param {any} host @param {any[]} spans @returns {any} */
function untimedSection(host, spans) {
  var picked = host.state.teamSelection || {};
  var shown = capList(spans, function (span) { return spanRank(picked, span); });
  var rows = shown.map(function (span) {
    var label = spanLabel(host, span);
    return ui.row({
      key: "team-trajectory-untimed-" + span.id, gap: 6, align: "center", w: "full", minW: 0, pad: 4, radius: 6,
      focusable: true, role: "button", cursor: "pointer", hover: "surface-hover", label: label + " · " + span.status,
      onPress: function () { select(host, { kind: "worker", id: span.workerId }); }
    }, [
      teamCards.clippedText("team-trajectory-untimed-label-" + span.id, label, { size: 11, color: "text-strong", help: label }),
      ui.badge({ key: "team-trajectory-untimed-status-" + span.id, text: teamCards.capText(span.status, 16), variant: teamCards.phaseAppearance(span.phase).badge })
    ]);
  });
  var title = ui.text(teamCards.tr(host, "team.timeline.noStart", "Start not reported"), { key: "team-trajectory-untimed-title", size: 11, weight: "semibold", color: "text-weak" });
  if (shown.length < spans.length) rows.push(overflowNote(host, "team-trajectory-untimed-overflow", spans.length - shown.length));
  return ui.col({ key: "team-trajectory-untimed", gap: 2, w: "full", minW: 0 }, [title].concat(rows));
}

/** @param {any} host @param {string} sessionId @param {any} event @returns {any} */
function detailCard(host, sessionId, event) {
  /** @type {any[]} */
  var children = [
    ui.text(teamCards.tr(host, "team.trajectory.detailTitle", "Event details"), { key: "team-trajectory-detail-title", size: 12, weight: "semibold", color: "text-strong" }),
    ui.text(event.label, { key: "team-trajectory-detail-label", size: 12, color: "text-strong", wrap: true, w: "full", minW: 0 }),
    ui.text(formatClock(event.ts), { key: "team-trajectory-detail-time", size: 11, mono: true, color: "text-weak" })
  ];
  if (event.detail) children.push(ui.text(event.detail, { key: "team-trajectory-detail-note", size: 11, color: "text-weak", wrap: true, w: "full", minW: 0 }));
  if (event.path) {
    children.push(teamCards.clippedText("team-trajectory-detail-path", event.path, { size: 11, mono: true, color: "text-weak", selectable: true, help: event.path }, { w: "full", grow: 0 }));
  }
  /** @type {any[]} */
  var actions = [];
  if (event.path) {
    actions.push(ui.button({
      key: "team-trajectory-detail-open", text: teamCards.tr(host, "team.trajectory.openPreview", "Open in Preview"), icon: "eye", size: "small", variant: "ghost",
      onPress: async function () {
        if (typeof host.requestOpen !== "function") return;
        try { await host.requestOpen({ sessionId: String(sessionId || host.state.sessionId || ""), path: event.path, mode: "studio" }); } catch (ignored) { /* open failed */ }
      }
    }));
  }
  if (event.workerId) {
    actions.push(ui.button({
      key: "team-trajectory-detail-inspect", text: teamCards.tr(host, "team.trajectory.inspectWorker", "Inspect worker"), icon: "brain", size: "small", variant: "ghost",
      onPress: function () { teamCards.openInspect(host, event.workerId, event.label); }
    }));
  }
  actions.push(ui.button({
    key: "team-trajectory-detail-clear", text: teamCards.tr(host, "team.trajectory.clear", "Clear"), icon: "close", size: "small", variant: "ghost",
    onPress: function () { select(host, null); }
  }));
  children.push(ui.row({ key: "team-trajectory-detail-actions", gap: 4, wrap: true, w: "full", minW: 0 }, actions));
  return teamCards.card("team-trajectory-detail", children, { fill: "surface-2", pad: 8, gap: 5 });
}

module.exports = {
  formatClock: formatClock,
  buildRows: buildRows,
  chart: chart,
  untimedSection: untimedSection,
  detailCard: detailCard
};
