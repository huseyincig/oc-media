"use strict";

// Pure state normalizers shared by studio-refresh.js and studio-host.js.
// Keeping these transformations separate keeps the stateful host small and
// makes recent-preview records and asset rows consistent across refresh paths.

var helpers = require("./rpc-helpers.js");

/**
 * Normalize recent-preview rows into `{ path, mode?, compareWith? }` objects
 * so the Team tab can reopen compare or studio previews accurately.
 * @param {any} rows
 * @returns {any[]}
 */
function normalizeRecentPreviews(rows) {
  if (!Array.isArray(rows)) return [];
  /** @type {any[]} */
  var result = [];
  rows.forEach(function (/** @type {any} */ row) {
    if (typeof row === "string") {
      var text = row.trim();
      if (text) result.push({ path: text });
      return;
    }
    if (!row || typeof row !== "object") return;
    var path = helpers.assetPathOf(row);
    if (!path) return;
    /** @type {any} */
    var entry = { path: path };
    if (row.mode) entry.mode = String(row.mode);
    if (row.compareWith) entry.compareWith = String(row.compareWith);
    result.push(entry);
  });
  return result;
}

/**
 * Normalize server asset rows for the Assets tab.
 * @param {any} rows
 * @returns {any[]}
 */
function normalizeAssetRows(rows) {
  if (!Array.isArray(rows)) return [];
  return rows.map(function (/** @type {any} */ asset) {
    var r = asset && typeof asset === "object" ? asset : {};
    return {
      path: helpers.assetPathOf(asset),
      kind: helpers.assetKindOf(asset),
      label: helpers.assetLabelOf(asset),
      absolutePath: typeof r.absolutePath === "string" ? r.absolutePath : "",
      sizeBytes: typeof r.sizeBytes === "number" ? r.sizeBytes : 0,
      modifiedAt: typeof r.modifiedAt === "string" ? r.modifiedAt : "",
      raw: asset
    };
  }).filter(function (/** @type {any} */ a) { return a.path; });
}

/**
 * Apply a getState payload onto the shared studio state. Omitted
 * appliedModel/resolvedDirectorVariant values reset instead of keeping a
 * stale variant from a previous effort mode.
 * @param {any} state
 * @param {any} data
 * @param {number} now
 * @param {(key: string, args?: any) => string} translate
 */
function applyServerState(state, data, now, translate) {
  if (data.effortMode) state.effortMode = String(data.effortMode);
  state.appliedModel = data.appliedModel ? String(data.appliedModel) : "";
  if (data.directorId) state.directorId = String(data.directorId);
  state.resolvedDirectorVariant = data.resolvedDirectorVariant
    ? String(data.resolvedDirectorVariant)
    : "";
  if (data.configPaths) state.configPaths = data.configPaths;
  state.roles = helpers.normalizeRoles(data.roles, translate);
  state.customRoles = state.roles.filter(function (/** @type {any} */ r) { return r.custom; });
  state.activeWorkers = helpers.normalizeWorkers(data.activeWorkers);
  state.recentPreviews = normalizeRecentPreviews(data.recentPreviews);
  state.refreshedAt = now;
}

module.exports = {
  normalizeRecentPreviews: normalizeRecentPreviews,
  normalizeAssetRows: normalizeAssetRows,
  applyServerState: applyServerState
};
