"use strict";
// Creative Lab concept/variant and before/after/diff render pairs for Compare.
var helpers = require("../rpc-helpers.js");
var SIDES = [["before", "after"], ["original", "final"], ["reference", "render"]];
var SIDE_RE = /(^|[-_ .])(before|after|original|final|reference|render|diff|sbs)(?=$|[-_ .])/i;
var CONCEPT_RE = /^(.*?(?:^|[/\-_ ]))(concept|option|variant)(?:[-_ ]([a-z]|\d{1,2})|(\d{1,2}))((?:[/\-_ ].*)?)$/i;
var VISUAL = { image: 1, video: 1 };

/** @param {string[]} paths workspace-relative, already scoped @param {(a: string, b: string) => void} addPair */
function addCreativePairs(paths, addPair) {
  /** @type {Record<string, { tag: string, path: string }[]>} */
  var concepts = {};
  /** @type {Record<string, Record<string, string>>} */
  var renders = {};
  /** @type {Record<string, string>} */
  var plain = {};
  paths.forEach(function (path) {
    var kind = helpers.classifyPath(path);
    if (!Object.prototype.hasOwnProperty.call(VISUAL, kind)) return;
    var bare = path.replace(/\.[^./]+$/, "").toLowerCase();
    var concept = CONCEPT_RE.exec(bare);
    if (concept) {
      var group = kind + "|" + concept[1] + concept[2] + "|" + concept[5];
      (concepts[group] = concepts[group] || []).push({ tag: concept[3] || concept[4], path: path });
    }
    var dir = bare.slice(0, bare.lastIndexOf("/") + 1), name = bare.slice(dir.length);
    var project = helpers.projectOfPath(path);
    var side = SIDE_RE.exec(name);
    var rest = (side ? name.replace(SIDE_RE, "") : name).replace(/^[-_ .]+/, "");
    var key = kind + "|" + (project || dir) + "|" + rest;
    if (!side) { if (!plain[key]) plain[key] = path; return; }
    renders[key] = renders[key] || {};
    if (!renders[key][side[2]]) renders[key][side[2]] = path;
  });
  Object.keys(concepts).forEach(function (key) {
    var list = concepts[key].sort(function (a, b) { return a.tag.localeCompare(b.tag, undefined, { numeric: true }); });
    if (list.length > 1) addPair(list[0].path, list[1].path);
  });
  Object.keys(renders).forEach(function (key) {
    var found = renders[key];
    SIDES.forEach(function (side) { addPair(found[side[0]], found[side[1]]); });
    var output = found.diff || found.sbs;
    if (!output) return;
    var base = plain[key] || found.after || found.final || found.render;
    if (base) addPair(base, output);
    else addPair(found.diff, found.sbs);
  });
}
module.exports = { addCreativePairs: addCreativePairs };
