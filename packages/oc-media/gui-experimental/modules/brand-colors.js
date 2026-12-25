"use strict";

// Brand color validation mirroring server brand-kit parsing: hex, rgb()/hsl()
// functions and CSS named colors are all accepted for swatch chips.

var ui = require("@opencode/ui");

var HEX_COLOR_RE = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
var FUNCTION_COLOR_RE = /^(?:rgba?|hsla?)\([0-9.,%\s/]+\)$/i;
/** @type {Record<string, boolean>} */
var NAMED_COLORS = {};
"black white red green blue yellow orange purple pink gray grey brown cyan magenta navy teal lime gold silver maroon olive aqua fuchsia"
  .split(" ").forEach(function (/** @type {string} */ name) { NAMED_COLORS[name] = true; });

/** @param {any} value @returns {boolean} */
function isValidHexColor(value) {
  return typeof value === "string" && HEX_COLOR_RE.test(value.trim());
}

/** @param {any} value @returns {boolean} */
function isValidBrandColor(value) {
  if (typeof value !== "string") return false;
  var text = value.trim();
  if (!text || text.length > 40) return false;
  if (HEX_COLOR_RE.test(text) || FUNCTION_COLOR_RE.test(text)) return true;
  return Boolean(NAMED_COLORS[text.toLowerCase()]);
}

/**
 * Render validated brand color swatch chips.
 * @param {any} host
 * @param {any} summary
 * @returns {any}
 */
function swatchChips(host, summary) {
  var raw = summary && Array.isArray(summary.colors) ? summary.colors : [];
  var valid = raw.filter(isValidBrandColor).slice(0, 6);
  if (!valid.length) return null;
  var chips = valid.map(function (/** @type {any} */ color, /** @type {number} */ index) {
    var value = String(color).trim();
    return ui.row({
      key: "brand-color-chip-" + index,
      fill: "surface-2",
      border: "border-weak",
      radius: 6,
      px: 6,
      py: 3,
      gap: 5,
      align: "center"
    }, [
      ui.box({
        key: "brand-color-box-" + index,
        w: 12,
        h: 12,
        radius: 3,
        fill: /** @type {any} */ (value),
        border: "border-weak"
      }),
      ui.badge({ key: "brand-color-" + index, text: value, variant: "subtle", mono: true })
    ]);
  });
  return ui.row({ key: "brand-kit-colors", gap: 5, wrap: true, align: "center" }, chips);
}

module.exports = {
  HEX_COLOR_RE: HEX_COLOR_RE,
  FUNCTION_COLOR_RE: FUNCTION_COLOR_RE,
  NAMED_COLORS: NAMED_COLORS,
  isValidHexColor: isValidHexColor,
  isValidBrandColor: isValidBrandColor,
  swatchChips: swatchChips
};
