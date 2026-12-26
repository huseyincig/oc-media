"use strict";

// Pure helpers for the server's QA proof annotation on qa-report.json asset rows.

var HASH_STATUSES = ["verified", "stale", "unverified", "unavailable"];
var FILE_STATUSES = ["match", "changed", "missing", "unchecked"];

/** @param {any} value @returns {string} */
function safePath(value) {
  if (typeof value !== "string" || !value.trim() || /[\u0000-\u001f\u007f]/.test(value)) return "";
  var path = value.replace(/\\/g, "/");
  return path.split("/").indexOf("..") >= 0 ? "" : path;
}

/** @param {any} value @returns {{ hashStatus: string, stale: boolean, files: { path: string, hashStatus: string }[] } | null} */
function normalizeQa(value) {
  if (!value || typeof value !== "object" || HASH_STATUSES.indexOf(value.hashStatus) < 0) return null;
  /** @type {{ path: string, hashStatus: string }[]} */
  var files = [];
  (Array.isArray(value.files) ? value.files : []).forEach(function (/** @type {any} */ file) {
    var path = file ? safePath(file.path) : "";
    if (path && FILE_STATUSES.indexOf(file.hashStatus) >= 0) files.push({ path: path, hashStatus: file.hashStatus });
  });
  return { hashStatus: value.hashStatus, stale: value.stale === true, files: files };
}

/** @param {string} path @returns {string} */
function projectRoot(path) {
  var found = /^projects\/[^/]+\//.exec(path);
  return found ? found[0] : "";
}

/**
 * Report entries may be workspace-, project- or report-directory-relative.
 * @param {any} entry
 * @param {string} selected workspace-relative path
 * @param {string} reportPath workspace-relative report path
 * @returns {boolean}
 */
function matchesPath(entry, selected, reportPath) {
  var path = safePath(entry).replace(/^(\.\/)+/, "");
  var bases = ["", projectRoot(reportPath), reportPath.slice(0, reportPath.lastIndexOf("/") + 1)];
  return Boolean(path) && bases.some(function (base) { return base + path === selected; });
}

/**
 * Whether a report's `checked` list includes the selected file. A legacy bare
 * file name counts only when no other listed file in that project shares it.
 * @param {any[]} checked
 * @param {string} selected
 * @param {string} reportPath
 * @param {string[]} listed workspace-relative asset paths
 * @returns {boolean}
 */
function coversPath(checked, selected, reportPath, listed) {
  var name = selected.slice(selected.lastIndexOf("/") + 1);
  var unique = !listed.some(function (path) {
    return path !== selected && projectRoot(path) === projectRoot(selected) && path.slice(path.lastIndexOf("/") + 1) === name;
  });
  return checked.some(function (entry) { return matchesPath(entry, selected, reportPath) || (unique && entry === name); });
}

/**
 * A selected file is judged by its own entry and never inherits the aggregate.
 * @param {any} qa
 * @param {string} selected workspace-relative preview path, or ""
 * @param {string} reportPath workspace-relative report path
 * @returns {"" | "verified" | "stale" | "unverified"} "" when there is no annotation
 */
function proofStatus(qa, selected, reportPath) {
  if (!qa) return "";
  if (selected && selected !== reportPath && qa.files.length) {
    var own = qa.files.filter(function (/** @type {any} */ file) { return matchesPath(file.path, selected, reportPath); })[0];
    if (!own || own.hashStatus === "unchecked") return "unverified";
    return own.hashStatus === "match" ? "verified" : "stale";
  }
  if (qa.stale || qa.hashStatus === "stale") return "stale";
  return qa.hashStatus === "verified" ? "verified" : "unverified";
}

module.exports = { normalizeQa: normalizeQa, coversPath: coversPath, proofStatus: proofStatus };
