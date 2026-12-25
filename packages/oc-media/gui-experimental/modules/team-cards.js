"use strict";

// Framed card primitives for the Team command-center tab. Keeps section
// styling consistent and team-module.js within the module line budget.

var ui = require("@opencode/ui");

/**
 * @param {string} key
 * @param {any[]} children
 * @param {any} [extra]
 * @returns {any}
 */
function card(key, children, extra) {
  /** @type {any} */
  var props = {
    key: key,
    fill: "surface-1",
    border: "border-weak",
    radius: 10,
    pad: 10,
    gap: 8
  };
  if (extra && typeof extra === "object") {
    Object.keys(extra).forEach(function (/** @type {string} */ name) { props[name] = extra[name]; });
  }
  return ui.col(props, children);
}

/**
 * @param {string} key
 * @param {any[]} children
 * @param {any} [extra]
 * @returns {any}
 */
function miniCard(key, children, extra) {
  /** @type {any} */
  var props = {
    key: key,
    fill: "surface-2",
    border: "border-weak",
    radius: 8,
    pad: 8
  };
  if (extra && typeof extra === "object") {
    Object.keys(extra).forEach(function (/** @type {string} */ name) { props[name] = extra[name]; });
  }
  return ui.col(props, children);
}

/**
 * @param {string} key
 * @param {number} cols
 * @param {any[]} children
 * @returns {any}
 */
function grid(key, cols, children) {
  return ui.box({ key: key, cols: cols, gap: 6 }, children);
}

module.exports = { card: card, miniCard: miniCard, grid: grid };
