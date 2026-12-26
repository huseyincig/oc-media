"use strict";

// Creative Lab view: the Chair synthesis above a responsive grid of this
// session's seats. state.labDetailId switches to the detail view and
// state.labReturnId marks the card to return to.

var ui = require("@opencode/ui");
var teamCards = require("./team-cards.js");
var teamSeat = require("./team-seat.js");
var detail = require("./team-lab-detail.js");

var SYNTHESIS_ID = "synthesis";

/** @param {number} contentWidth @returns {number} */
function labColumns(contentWidth) {
  if (contentWidth >= 780) return 3;
  return contentWidth >= 440 ? 2 : 1;
}

/** @param {any} host @param {string} id */
function open(host, id) {
  host.state.labReturnId = id;
  host.state.labDetailId = id;
  teamCards.safeFire(host);
}

/** @param {any} host @param {string} id @param {string} label @returns {any} pressable card props */
function pressable(host, id, label) {
  var selected = host.state.labReturnId === id;
  return {
    role: "button", focusable: true, cursor: "pointer", hover: "surface-hover", label: label, gap: 4,
    fill: selected ? "surface-selected" : "surface-2", border: selected ? "border-strong" : "border-weak",
    onPress: function () { open(host, id); }
  };
}

/** @param {string} key @param {string} text @param {any} [props] @returns {any} wrapping text */
function line(key, text, props) {
  return ui.text(text, Object.assign({ key: key, size: 11, color: "text-weak", w: "full", minW: 0 }, props));
}

/** @param {any} host @param {any} decision @returns {any} */
function decisionCard(host, decision) {
  var title = teamCards.tr(host, "team.lab.synthesis", "Chair synthesis");
  /** @type {any[]} */
  var badges = [];
  var updated = teamSeat.formatStamp(decision.updatedAt);
  if (updated) badges.push(ui.badge({ key: "team-lab-decision-date", text: updated, variant: "subtle", icon: "clock", mono: true }));
  if (decision.hasRecommendation) badges.push(ui.badge({ key: "team-lab-decision-recommendation", text: teamCards.tr(host, "team.lab.recommendation", "Recommendation"), variant: "accent" }));
  if (decision.mediaPaths.length) {
    badges.push(ui.badge({ key: "team-lab-decision-media", text: teamCards.tr(host, "team.lab.media", "Related media") + ": " + decision.mediaPaths.length, variant: "subtle" }));
  }
  var children = [
    ui.row({ key: "team-lab-decision-head", gap: 6, align: "center", w: "full", minW: 0 }, [
      ui.icon("sparkles", { key: "team-lab-decision-icon", size: 16 }),
      teamCards.clippedText("team-lab-decision-title", title, { size: 13, weight: "semibold", color: "text-strong" })
    ])
  ];
  if (decision.title) children.push(teamCards.clippedText("team-lab-decision-name", decision.title, { size: 12, color: "text-strong", help: decision.title }, { w: "full", grow: 0 }));
  if (badges.length) children.push(ui.row({ key: "team-lab-decision-badges", gap: 4, wrap: true, w: "full", minW: 0, clip: true }, badges));
  if (decision.excerpt) children.push(line("team-lab-decision-excerpt", teamSeat.clip(decision.excerpt, 240)));
  return teamCards.miniCard("team-lab-decision", children, pressable(host, SYNTHESIS_ID, title));
}

/** @param {any} host @param {any} worker @returns {any} */
function seatCard(host, worker) {
  var key = "team-lab-seat-" + worker.id;
  var meta = teamSeat.seatMeta(host.t, worker);
  var status = detail.seatStatus(host, worker);
  var model = [worker.model, worker.variant].filter(Boolean).join(" · ");
  var duration = status.finished ? detail.seatDuration(worker) : "";
  /** @type {any[]} */
  var badges = [ui.badge({ key: "team-lab-status-" + worker.id, text: status.label, variant: status.badge, icon: status.icon })];
  if (meta.round) badges.push(ui.badge({ key: "team-lab-round-" + worker.id, text: meta.round, variant: "subtle" }));
  if (duration) badges.push(ui.badge({ key: "team-lab-duration-" + worker.id, text: duration, variant: "subtle", icon: "clock", mono: true }));
  var children = [
    ui.row({ key: key + "-head", gap: 6, align: "center", w: "full", minW: 0 }, [
      ui.icon(status.icon, { key: key + "-icon", size: 14, color: status.color }),
      teamCards.clippedText(key + "-title", meta.label, { size: 13, weight: "semibold", color: "text-strong", help: meta.label })
    ]),
    ui.row({ key: key + "-badges", gap: 4, wrap: true, w: "full", minW: 0, clip: true }, badges)
  ];
  if (model) children.push(teamCards.clippedText(key + "-model", model, { size: 10, mono: true, color: "text-weak", help: model }, { w: "full", grow: 0 }));
  if (meta.lens) children.push(teamCards.clippedText(key + "-lens", teamCards.tr(host, "team.seat.lens", "Lens") + ": " + meta.lens, { size: 11, color: "text-weak", help: meta.lens }, { w: "full", grow: 0 }));
  var preview = teamSeat.clip(worker.resultExcerpt, 180) || (status.finished ? detail.noResultText(host) : status.live);
  if (preview) children.push(line("team-lab-preview-" + worker.id, preview, worker.resultExcerpt ? { size: 12, color: "text-strong" } : undefined));
  return teamCards.miniCard(key, children, pressable(host, worker.id, meta.label));
}

/** @param {any} host @param {any[]} seats @param {number} cols @returns {any} */
function seatGrid(host, seats, cols) {
  /** @type {any[][]} */
  var rows = [];
  for (var i = 0; i < seats.length; i += cols) rows.push(seats.slice(i, i + cols));
  /** @param {number} index @returns {any} */
  function renderRow(index) {
    return teamCards.grid("team-lab-row-" + index, cols, (rows[index] || []).map(function (/** @type {any} */ worker) { return seatCard(host, worker); }));
  }
  if (typeof ui.virtualList !== "function") {
    return ui.col({ key: "team-lab-seats", gap: 6, w: "full", minW: 0 }, rows.map(function (/** @type {any[]} */ _row, /** @type {number} */ index) { return renderRow(index); }));
  }
  var returnId = String(host.state.labReturnId || "");
  var returnRow = rows.findIndex(function (row) { return row.some(function (worker) { return worker.id === returnId; }); });
  /** @type {any} */
  var props = {
    key: "team-lab-seats", w: "full", minW: 0, count: rows.length, estimatedRowHeight: 150, scrollY: false, gap: 6,
    version: JSON.stringify([cols, returnId, host.state.refreshedAt, seats.map(function (worker) {
      return [worker.id, worker.status, worker.health, worker.telemetryPhase, worker.lastTool, String(worker.resultExcerpt || "").length];
    })]),
    rowKey: function (/** @type {number} */ index) { var first = (rows[index] || [])[0]; return "team-lab-row-" + (first ? first.id : index); },
    renderRow: renderRow
  };
  if (returnRow >= 0) props.scrollToIndex = returnRow;
  return ui.virtualList(props);
}

/** @param {any} host @param {string} [sessionId] @param {any} [layout] @returns {any} */
function renderLab(host, sessionId, layout) {
  var state = host && host.state ? host.state : {};
  var decision = state.creativeLabDecision || null;
  var seats = teamSeat.orderSeats(teamCards.mergeWorkers(state, host, sessionId));
  var detailId = String(state.labDetailId || "");
  if (detailId === SYNTHESIS_ID && decision) return detail.renderSynthesisDetail(host, String(sessionId || ""), decision);
  var selected = seats.filter(function (worker) { return worker.id === detailId; })[0];
  if (selected) return detail.renderSeatDetail(host, selected);

  /** @type {any[]} */
  var head = [ui.text(teamCards.tr(host, "team.lab.title", "Creative Lab"), { key: "team-lab-title", size: 13, weight: "semibold", color: "text-strong" })];
  if (seats.length) head.push(ui.badge({ key: "team-lab-count", text: String(seats.length), variant: "subtle" }));
  if (state.stale === true) head.push(ui.badge({ key: "team-lab-stale", text: teamCards.tr(host, "team.toolHealth.stale", "Stale"), variant: "warning", icon: "warning" }));
  /** @type {any[]} */
  var children = [ui.row({ key: "team-lab-head", gap: 6, align: "center", wrap: true, w: "full", minW: 0 }, head)];
  var unscoped = !state.activeProject || state.activeProject === "all" || state.activeProject === "__brand__";
  if (decision) children.push(decisionCard(host, decision));
  else if (unscoped && Array.isArray(state.projects) && state.projects.length > 1) {
    children.push(line("team-lab-select-project", teamCards.tr(host, "team.lab.selectProject", "Select a project to see its Creative Lab result.")));
  }
  if (seats.length) {
    var width = layout && typeof layout.contentWidth === "number" ? layout.contentWidth : 0;
    children.push(seatGrid(host, seats, labColumns(width)));
    children.push(line("team-lab-note", teamCards.tr(host, "team.lab.historyNote", "Seats come from this session. The synthesis is read from the project document."), { size: 10 }));
  } else {
    var empty = decision
      ? teamSeat.roleLabel(host.t, teamSeat.CREATIVE_LAB_SEAT_ID) + ": 0"
      : teamCards.tr(host, "team.lab.noResult", "No Creative Lab result yet.");
    children.push(line("team-lab-empty", empty, { size: 12 }));
  }
  return teamCards.card("team-lab-col", children);
}

module.exports = { renderLab: renderLab, labColumns: labColumns };
