"use strict";

// Creative Lab detail view (one seat or the Chair synthesis) and the seat
// status helpers it shares with the grid.

var ui = require("@opencode/ui");
var teamData = require("./team-data.js");
var teamCards = require("./team-cards.js");
var teamSeat = require("./team-seat.js");

/** @param {any} host @param {any} worker @returns {{ label: string, icon: string, color: any, badge: any, finished: boolean, live: string }} */
function seatStatus(host, worker) {
  var telemetry = teamData.telemetryOf(worker);
  var signal = telemetry.signal === "interrupted" || worker.phase !== "completed" ? telemetry.signal : "";
  var look = teamData.phaseAppearance(worker.phase);
  var label = teamCards.tr(host, "team.graph.status." + worker.phase, worker.phase);
  if (signal === "interrupted") label = teamCards.tr(host, "team.worker.interrupted", "Interrupted");
  else if (signal === "loop") label = teamCards.tr(host, "team.worker.loopDetected", "Loop detected");
  else if (signal === "stalled") label = teamCards.tr(host, "team.worker.stalled", "Stalled");
  var finished = worker.phase === "completed" || worker.phase === "failed" || signal === "interrupted";
  var phase = telemetry.phase.toLowerCase();
  var live = "";
  if (!finished && phase && phase !== "idle") {
    live = phase === "tool" && telemetry.lastTool
      ? teamCards.tr(host, "team.worker.tool", "tool: {{tool}}", { tool: telemetry.lastTool })
      : teamCards.tr(host, "team.worker.phase." + phase, telemetry.phase);
  }
  var warn = signal && signal !== "interrupted";
  return {
    label: label, finished: finished, live: live,
    icon: warn ? "warning" : look.icon,
    color: warn ? "status-warning" : look.dot,
    badge: warn ? "warning" : look.badge
  };
}

/** Honest stand-in for a finished seat without a captured result. @param {any} host @returns {string} */
function noResultText(host) {
  return teamCards.tr(host, "team.inspector.result", "Result") + ": " + teamCards.tr(host, "team.inspector.notReported", "Not reported");
}

/** Recorded duration only; never measured up to the last update. @param {any} worker @returns {string} */
function seatDuration(worker) {
  var ms = worker.durationMs > 0 ? worker.durationMs : Date.parse(worker.endedAt) - Date.parse(worker.startedAt);
  return teamData.formatDuration(ms);
}

/** @param {any} host @param {string} sessionId @param {string} path */
function openPath(host, sessionId, path) {
  if (!host || typeof host.requestOpen !== "function") return;
  try {
    var result = host.requestOpen({ sessionId: String(sessionId || ""), path: path, mode: "studio" });
    if (result && typeof result.catch === "function") result.catch(function () { /* open failed */ });
  } catch (ignored) { /* open failed */ }
}

/** @param {any} host @param {string} title @param {any[]} badges @returns {any[]} */
function header(host, title, badges) {
  return [
    ui.row({ key: "team-lab-detail-top", gap: 6, align: "center", wrap: true, w: "full", minW: 0 }, [
      ui.button({
        key: "team-lab-back", text: teamCards.tr(host, "team.lab.back", "Back"), icon: "arrow-left", size: "small", variant: "ghost",
        onPress: function () {
          host.state.labDetailId = "";
          teamCards.safeFire(host);
        }
      })
    ].concat(badges)),
    ui.text(title, { key: "team-lab-detail-title", size: 14, weight: "semibold", color: "text-strong", w: "full", minW: 0 })
  ];
}

/** @param {string} key @param {string} text @param {any} [props] @returns {any} */
function block(key, text, props) {
  return ui.text(text, Object.assign({ key: key, size: 12, color: "text-strong", selectable: true, w: "full", minW: 0 }, props));
}

/** @param {any} host @param {any} worker merged seat row @returns {any} */
function renderSeatDetail(host, worker) {
  var meta = teamSeat.seatMeta(host.t, worker);
  var status = seatStatus(host, worker);
  var badges = [ui.badge({ key: "team-lab-detail-status", text: status.label, variant: status.badge, icon: status.icon })];
  if (meta.round) badges.push(ui.badge({ key: "team-lab-detail-round", text: meta.round, variant: "subtle" }));
  var children = header(host, meta.label, badges);
  if (worker.resultExcerpt) children.push(block("team-lab-detail-result", worker.resultExcerpt));
  else children.push(block("team-lab-detail-result", status.finished ? noResultText(host) : status.live || status.label, { color: "text-weak" }));

  var missing = teamCards.tr(host, "team.inspector.notReported", "Not reported");
  /** @param {string} name @param {string} fallback @param {any} value */
  function field(name, fallback, value) {
    var key = "team-lab-detail-" + name;
    children.push(ui.col({ key: key, gap: 1, w: "full", minW: 0, clip: true }, [
      ui.text(teamCards.tr(host, "team.inspector." + name, fallback), { key: key + "-label", size: 10, color: "text-weak" }),
      block(key + "-value", value ? String(value) : missing)
    ]));
  }
  var end = status.finished ? teamSeat.formatStamp(worker.endedAt) || missing : status.label;
  field("lens", "Lens", meta.lens);
  field("model", "Model", worker.model);
  field("variant", "Variant", worker.variant);
  field("effort", "Effort", worker.effort);
  field("range", "Start → End", (teamSeat.formatStamp(worker.startedAt) || missing) + " → " + end);
  field("duration", "Duration", seatDuration(worker));
  field("tools", "Tool calls", worker.toolCount);
  field("lastTool", "Last tool", worker.lastTool);

  /** @type {any[]} */
  var actions = [];
  if (worker.childSessionId) {
    actions.push(ui.button({
      key: "team-lab-detail-session", text: teamCards.tr(host, "team.inspector.openSession", "Open Session"), icon: "branch", size: "small", variant: "ghost",
      onPress: function () { teamCards.openSubagent(host, worker.childSessionId); }
    }));
  }
  if (typeof host.openInspect === "function") {
    actions.push(ui.button({
      key: "team-lab-detail-inspect", text: teamCards.tr(host, "team.inspector.inspect", "Inspect"), icon: "eye", size: "small", variant: "ghost",
      onPress: function () { teamCards.openInspect(host, worker.id, meta.label); }
    }));
  }
  if (actions.length) children.push(ui.row({ key: "team-lab-detail-actions", gap: 4, wrap: true, w: "full", minW: 0 }, actions));
  return teamCards.card("team-lab-col", children);
}

/** @param {any} host @param {string} sessionId @param {any} decision normalized decision @returns {any} */
function renderSynthesisDetail(host, sessionId, decision) {
  /** @type {any[]} */
  var badges = [];
  var updated = teamSeat.formatStamp(decision.updatedAt);
  if (updated) badges.push(ui.badge({ key: "team-lab-detail-updated", text: updated, variant: "subtle", icon: "clock", mono: true }));
  if (decision.hasRecommendation) badges.push(ui.badge({ key: "team-lab-detail-recommendation", text: teamCards.tr(host, "team.lab.recommendation", "Recommendation"), variant: "accent" }));
  var title = decision.title || teamCards.tr(host, "team.lab.synthesis", "Chair synthesis");
  var children = header(host, title, badges);
  if (decision.excerpt) children.push(block("team-lab-detail-excerpt", decision.excerpt));
  if (decision.truncated === true) {
    children.push(block("team-lab-detail-truncated", teamCards.tr(host, "team.lab.truncated", "Excerpt shortened. Open the document to read the rest."), { size: 11, color: "text-weak" }));
  }
  children.push(ui.button({
    key: "team-lab-open-document", text: teamCards.tr(host, "team.lab.openDocument", "Open document"), icon: "file-document", size: "small", variant: "ghost",
    help: decision.path, onPress: function () { openPath(host, sessionId, decision.path); }
  }));
  if (decision.mediaPaths.length) {
    children.push(ui.text(teamCards.tr(host, "team.lab.media", "Related media"), { key: "team-lab-media-label", size: 10, color: "text-weak" }));
    children.push(ui.row({ key: "team-lab-media", gap: 4, wrap: true, w: "full", minW: 0, clip: true }, decision.mediaPaths.map(function (/** @type {string} */ path, /** @type {number} */ index) {
      return ui.button({
        key: "team-lab-media-" + index, text: teamSeat.clip(path.slice(path.lastIndexOf("/") + 1), 28), label: path, help: path,
        icon: "eye", size: "small", variant: "ghost", onPress: function () { openPath(host, sessionId, path); }
      });
    })));
  }
  return teamCards.card("team-lab-col", children);
}

module.exports = {
  seatStatus: seatStatus,
  noResultText: noResultText,
  seatDuration: seatDuration,
  renderSeatDetail: renderSeatDetail,
  renderSynthesisDetail: renderSynthesisDetail
};
