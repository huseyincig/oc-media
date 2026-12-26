"use strict";

// Creative Lab seat helpers. Dependency-free so studio-state.js and every Team
// surface can share them without import cycles.

var CREATIVE_LAB_SEAT_ID = "creative-lab-seat";

/** @param {any} text @param {number} max @returns {string} */
function cap(text, max) {
  var value = typeof text === "string" ? text.trim() : "";
  return value.length > max ? value.slice(0, max - 1) + "…" : value;
}

/** @param {any} t @param {string} key @param {string} fallback @returns {string} */
function tr(t, key, fallback) {
  try {
    var raw = typeof t === "function" ? String(t(key)) : "";
    if (raw && raw !== key) return raw;
  } catch (ignored) { /* fall back to English */ }
  return fallback;
}

/** @param {any} workerOrRoleId @returns {boolean} */
function isSeat(workerOrRoleId) {
  var item = workerOrRoleId;
  if (item && typeof item === "object") item = item.roleId || item.role || item.agent;
  return String(item || "") === CREATIVE_LAB_SEAT_ID;
}

/** @param {any} t @param {any} roleId @returns {string} non-seat ids pass through unchanged */
function roleLabel(t, roleId) {
  return isSeat(roleId) ? tr(t, "role.creativeLabSeat", "Creative Lab Seat") : String(roleId || "");
}

/** @param {any} t @param {any} round @returns {string} */
function roundLabel(t, round) {
  if (round === "ideation") return tr(t, "team.seat.round.ideation", "Ideation");
  if (round === "critique") return tr(t, "team.seat.round.critique", "Critique");
  return "";
}

/** @param {any} raw @returns {{ seatLabel?: string, seatRound?: string, seatLens?: string }} only reported fields */
function normalizeSeatFields(raw) {
  /** @type {{ seatLabel?: string, seatRound?: string, seatLens?: string }} */
  var out = {};
  if (!raw || typeof raw !== "object") return out;
  var label = cap(raw.seatLabel, 40), lens = cap(raw.seatLens, 200);
  if (label) out.seatLabel = label;
  if (raw.seatRound === "ideation" || raw.seatRound === "critique") out.seatRound = raw.seatRound;
  if (lens) out.seatLens = lens;
  return out;
}

/** @param {any} t @param {any} worker @returns {{ label: string, round: string, lens: string }} */
function seatMeta(t, worker) {
  var fields = normalizeSeatFields(worker);
  return {
    label: roleLabel(t, fields.seatLabel || cap(worker && worker.label, 40) || CREATIVE_LAB_SEAT_ID),
    round: roundLabel(t, fields.seatRound),
    lens: fields.seatLens || ""
  };
}

/**
 * Role/round/model badges plus the clipped lens line; empty for production workers.
 * @param {any} ui @param {Function} clippedText @param {any} t @param {any} worker @param {string} key
 * @param {{ role?: boolean, model?: boolean }} show @returns {any[]}
 */
function seatNodes(ui, clippedText, t, worker, key, show) {
  if (!isSeat(worker)) return [];
  var meta = seatMeta(t, worker), model = String(worker.model || "");
  /** @type {any[]} */
  var badges = [];
  if (show.role) badges.push(ui.badge({ key: key + "-seat-role", text: roleLabel(t, CREATIVE_LAB_SEAT_ID), variant: "accent" }));
  if (meta.round) badges.push(ui.badge({ key: key + "-seat-round", text: meta.round, variant: "subtle" }));
  if (show.model && model) badges.push(ui.badge({ key: key + "-seat-model", text: cap(model, 28), label: model, help: model, variant: "subtle", mono: true }));
  var nodes = badges.length ? [ui.row({ key: key + "-seat-badges", gap: 4, align: "center", wrap: true, w: "full", minW: 0, clip: true }, badges)] : [];
  if (meta.lens) {
    var line = tr(t, "team.seat.lens", "Lens") + ": " + meta.lens;
    nodes.push(clippedText(key + "-seat-lens", line, { size: 11, color: "text-weak", help: meta.lens }, { w: "full", grow: 0 }));
  }
  return nodes;
}

module.exports = {
  CREATIVE_LAB_SEAT_ID: CREATIVE_LAB_SEAT_ID,
  isSeat: isSeat,
  roleLabel: roleLabel,
  roundLabel: roundLabel,
  normalizeSeatFields: normalizeSeatFields,
  seatMeta: seatMeta,
  seatNodes: seatNodes
};
