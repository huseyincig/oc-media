"use strict";
// Path confinement shared by text previews, inspect targets and the public extension context.
var helpers = require("./rpc-helpers.js");

/** @param {any} state @returns {any[]} */
function rootsOf(state) { return [state && state.workspaceRoot, state && state.sessionDirectory]; }

/**
 * Why a local path may not be opened, or "" when it stays inside `roots` and
 * names no hidden file or folder. Without roots every absolute path is rejected.
 * @param {string} path @param {any[]} roots @returns {string}
 */
function pathError(path, roots) {
  var norm = String(path || "").trim().replace(/\\/g, "/");
  if (/^[A-Za-z]:(?!\/)/.test(norm)) return "Drive-relative paths are not allowed.";
  if (/^(?:~|file:)/i.test(norm)) return "Path is outside the workspace.";
  if (norm.split("/").indexOf("..") >= 0) return "Path traversal is not allowed for text preview.";
  var relative = helpers.relativizeWorkspacePath(norm, roots);
  if (/^(?:\/|[A-Za-z]:)/.test(relative)) return "Path is outside the workspace.";
  var hidden = relative.split("/").some(function (/** @type {string} */ part) { return part !== "." && part.charAt(0) === "."; });
  return hidden ? "Hidden files and folders cannot be previewed." : "";
}

/**
 * The workspace-relative form of a path an extension may use: it must be listed
 * as a session asset or be the active preview/compare path. "" otherwise.
 * @param {any} state @param {any} value @returns {string}
 */
function publicPathOf(state, value) {
  if (typeof value !== "string" || helpers.isUrlLike(value.trim()) || pathError(value, [])) return "";
  var target = helpers.normalizedWorkspacePath(value);
  if (!target || !state) return "";
  var assets = Array.isArray(state.assets) ? state.assets.map(helpers.assetPathOf) : [];
  var listed = assets.concat([state.previewPath, state.compareA, state.compareB]);
  var roots = rootsOf(state);
  return listed.some(function (/** @type {any} */ path) { return helpers.relativizeWorkspacePath(path, roots) === target; }) ? target : "";
}

/**
 * Run every path an inspect target can carry, including `asset:<path>` instance
 * keys, through `accept`. Returns null when any of them is refused.
 * @param {any} target plain data (string or object) @param {(path: any) => string} accept @returns {any}
 */
function confineInspectTarget(target, accept) {
  /** @param {string} text @returns {RegExpExecArray | null} */
  function instanceOf(text) { return /^(asset|worker|tab):([\s\S]*)$/.exec(text.replace(/^[^:]+:(?=(?:asset|worker|tab):)/, "")); }
  if (typeof target === "string") {
    var parsed = instanceOf(target);
    if (parsed && parsed[1] === "worker") return { kind: "worker", workerId: parsed[2] };
    if (parsed && parsed[1] === "tab") return { kind: "tab", extId: parsed[2] };
    var path = accept(parsed ? parsed[2] : target);
    return path ? (parsed ? "asset:" + path : path) : null;
  }
  if (!target || typeof target !== "object" || Array.isArray(target)) return null;
  var pathKeys = ["path", "file", "relativePath"];
  var idKeys = ["kind", "key", "instance", "id", "workerId", "workerID", "sessionId", "extId", "tabId"];
  for (var index = 0; index < pathKeys.length; index += 1) {
    var value = target[pathKeys[index]];
    if (value === undefined || value === null || value === "") continue;
    var accepted = accept(value);
    if (!accepted) return null;
    target[pathKeys[index]] = accepted;
  }
  for (var idIndex = 0; idIndex < idKeys.length; idIndex += 1) {
    var id = target[idKeys[idIndex]];
    if (id && typeof id === "object") return null;
    var match = typeof id === "string" ? instanceOf(id) : null;
    if (!match || match[1] !== "asset") continue;
    var asset = accept(match[2]);
    if (!asset) return null;
    target[idKeys[idIndex]] = "asset:" + asset;
  }
  return target;
}

module.exports = { rootsOf: rootsOf, pathError: pathError, publicPathOf: publicPathOf, confineInspectTarget: confineInspectTarget };
