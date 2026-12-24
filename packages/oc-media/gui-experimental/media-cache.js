"use strict";

// Memoized Images handles for preview, compare and asset thumbnails.
// URLs load through Images.Load; workspace-relative files load through
// Images.LoadWorkspace. Handles are released on cleanup or session switch.

var helpers = require("./rpc-helpers.js");

/** @type {Map<string, any>} */
var handles = new Map();

/**
 * Load and memoize an image handle for a workspace path or http(s) URL.
 * @param {(name: string) => any} svc
 * @param {string} path
 * @returns {any}
 */
function imageFor(svc, path) {
  var src = String(path || "");
  if (!src) return null;
  if (handles.has(src)) return handles.get(src);
  if (typeof svc !== "function") return null;
  var images = null;
  try { images = svc("Images"); } catch (ignored) { images = null; }
  if (!images) return null;
  var handle = null;
  try {
    handle = helpers.isUrlLike(src) ? images.Load(src) : images.LoadWorkspace(src);
  } catch (ignored) {
    handle = null;
  }
  if (handle !== null && handle !== undefined) handles.set(src, handle);
  return handle;
}

/**
 * Release every memoized image handle and clear the cache.
 * @param {(name: string) => any} svc
 */
function release(svc) {
  if (!handles.size) return;
  /** @type {any} */
  var images = null;
  try { images = typeof svc === "function" ? svc("Images") : null; } catch (ignored) { images = null; }
  handles.forEach(function (/** @type {any} */ handle) {
    if (!images || handle === null || handle === undefined) return;
    try { images.Release(handle); } catch (ignored) { /* already released */ }
  });
  handles.clear();
}

module.exports = { imageFor: imageFor, release: release };
