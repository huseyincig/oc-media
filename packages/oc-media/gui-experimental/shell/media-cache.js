"use strict";

// Dual-tier bounded LRU cache for memoized Images handles. Thumbnails use a
// small downscale budget (maxSize 256, capped at 96 entries); full previews use
// maxSize 2048, capped at 24 entries. The same source may be deduped by the
// host across tiers, so release/eviction never frees a handle still referenced
// by another cached entry.

var helpers = require("./rpc-helpers.js");

/** @type {Record<string, { maxSize: number, cap: number }>} */
var TIERS = {
  thumb: { maxSize: 256, cap: 96 },
  full: { maxSize: 2048, cap: 24 }
};

/** @type {Record<string, Map<string, any>>} */
var caches = {
  thumb: new Map(),
  full: new Map()
};

/** @param {any} tier @returns {string} */
function normalizeTier(tier) {
  return tier === "thumb" ? "thumb" : "full";
}

/** @param {(name: string) => any} svc @returns {any} */
function imagesService(svc) {
  if (typeof svc !== "function") return null;
  try {
    return svc("Images") || null;
  } catch (ignored) {
    return null;
  }
}

/** @param {any} images @param {any} handle */
function releaseHandle(images, handle) {
  if (!images || handle === null || handle === undefined) return;
  try {
    if (typeof images.Release === "function") images.Release(handle);
  } catch (ignored) { /* already released */ }
}

/**
 * True when any cache entry still holds this handle (including other tiers).
 * @param {any} handle
 * @returns {boolean}
 */
function isReferenced(handle) {
  if (handle === null || handle === undefined) return false;
  var names = Object.keys(caches);
  for (var index = 0; index < names.length; index += 1) {
    var map = caches[names[index]];
    var found = false;
    map.forEach(function (/** @type {any} */ cached) {
      if (cached === handle) found = true;
    });
    if (found) return true;
  }
  return false;
}

/**
 * Evict oldest entries in a tier until it fits its cap. A shared handle is
 * left for the other tier to release when that entry leaves the cache.
 * @param {string} tier
 * @param {any} images
 */
function evictOverflow(tier, images) {
  var map = caches[tier];
  var cap = TIERS[tier].cap;
  while (map.size > cap) {
    var oldestKey = map.keys().next().value;
    if (oldestKey === undefined) break;
    var evicted = map.get(oldestKey);
    map.delete(oldestKey);
    if (!isReferenced(evicted)) releaseHandle(images, evicted);
  }
}

/** @param {any} scope @param {string} src @returns {string} */
function cacheKey(scope, src) {
  if (scope === null || scope === undefined) return src;
  var prefix = String(scope).trim();
  return prefix ? prefix + "::" + src : src;
}

/**
 * Load and memoize an image handle for a workspace path or http(s) URL.
 * Legacy `imageFor(svc, path)` maps to the full tier; optional scope
 * namespaces entries by workspace directory.
 * @param {(name: string) => any} svc
 * @param {string} path
 * @param {"thumb" | "full"} [tier]
 * @param {string} [scope]
 * @returns {any}
 */
function imageFor(svc, path, tier, scope) {
  var src = String(path || "");
  if (!src) return null;
  var key = cacheKey(scope, src);
  var which = normalizeTier(tier);
  var map = caches[which];
  if (map.has(key)) {
    var cached = map.get(key);
    if (cached === null || cached === undefined) {
      map.delete(key);
    } else {
      map.delete(key);
      map.set(key, cached);
      return cached;
    }
  }
  var images = imagesService(svc);
  if (!images) return null;
  var options = { maxSize: TIERS[which].maxSize };
  var handle = null;
  try {
    if (helpers.isUrlLike(src)) {
      handle = typeof images.Load === "function" ? images.Load(src, options) : null;
    } else {
      handle = typeof images.LoadWorkspace === "function" ? images.LoadWorkspace(src, options) : null;
    }
  } catch (ignored) {
    handle = null;
  }
  if (handle === null || handle === undefined) return null;
  map.set(key, handle);
  evictOverflow(which, images);
  return handle;
}

/**
 * @param {(name: string) => any} svc
 * @param {string} path
 * @param {string} [scope]
 * @returns {any}
 */
function thumbFor(svc, path, scope) {
  return imageFor(svc, path, "thumb", scope);
}

/**
 * Read the current Images.State for a handle without throwing.
 * @param {(name: string) => any} svc
 * @param {any} handle
 * @returns {any}
 */
function peekState(svc, handle) {
  if (handle === null || handle === undefined) return null;
  var images = imagesService(svc);
  if (!images || typeof images.State !== "function") return null;
  try {
    return images.State(handle) || null;
  } catch (ignored) {
    return null;
  }
}

/**
 * Prefer the full image; while it is loading, show the thumbnail tier instead.
 * Tolerates hosts that dedupe both tiers to the same handle.
 * @param {(name: string) => any} svc
 * @param {string} path
 * @param {string} [scope]
 * @returns {any}
 */
function progressiveImage(svc, path, scope) {
  var full = imageFor(svc, path, "full", scope);
  if (full === null || full === undefined) return full;
  var state = peekState(svc, full);
  if (state && state.status === "loading") {
    var thumb = imageFor(svc, path, "thumb", scope);
    if (thumb !== null && thumb !== undefined) return thumb;
  }
  return full;
}

/**
 * Release memoized handles for one tier (or every tier when omitted) and clear
 * those cache entries. Handles still referenced by another tier stay alive.
 * @param {(name: string) => any} svc
 * @param {"thumb" | "full"} [tier]
 */
function release(svc, tier) {
  var names = tier === "thumb" || tier === "full" ? [tier] : ["full", "thumb"];
  /** @type {any[]} */
  var removed = [];
  names.forEach(function (name) {
    var map = caches[name];
    map.forEach(function (/** @type {any} */ handle) {
      removed.push(handle);
    });
    map.clear();
  });
  if (!removed.length) return;
  var images = imagesService(svc);
  /** @type {any[]} */
  var alreadyReleased = [];
  removed.forEach(function (/** @type {any} */ handle) {
    if (handle === null || handle === undefined) return;
    if (isReferenced(handle)) return;
    if (alreadyReleased.some(function (seen) { return seen === handle; })) return;
    alreadyReleased.push(handle);
    releaseHandle(images, handle);
  });
}

/**
 * Release every memoized image handle and clear both tiers.
 * @param {(name: string) => any} svc
 */
function releaseAll(svc) {
  release(svc);
}

module.exports = {
  TIERS: TIERS,
  imageFor: imageFor,
  thumbFor: thumbFor,
  progressiveImage: progressiveImage,
  peekState: peekState,
  release: release,
  releaseAll: releaseAll
};
