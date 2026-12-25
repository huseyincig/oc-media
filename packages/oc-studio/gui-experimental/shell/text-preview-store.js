"use strict";

// Bounded LRU text-preview cache. Keys are workspace-scoped by the caller so
// switching workspaces cannot serve stale text.

var TEXT_PREVIEW_CACHE_LIMIT = 24;

/**
 * Store a text preview record, touching LRU order and evicting oldest entries.
 * @param {any} state
 * @param {string} key
 * @param {any} record
 * @returns {any}
 */
function storeTextPreview(state, key, record) {
  if (!state.textPreviews || typeof state.textPreviews !== "object") state.textPreviews = {};
  var cache = state.textPreviews;
  delete cache[key];
  cache[key] = record;
  var keys = Object.keys(cache);
  while (keys.length > TEXT_PREVIEW_CACHE_LIMIT) {
    var oldest = keys.shift();
    if (oldest !== undefined) delete cache[oldest];
  }
  return record;
}

module.exports = {
  TEXT_PREVIEW_CACHE_LIMIT: TEXT_PREVIEW_CACHE_LIMIT,
  storeTextPreview: storeTextPreview
};
