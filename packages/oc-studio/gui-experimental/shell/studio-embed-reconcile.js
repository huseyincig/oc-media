"use strict";

// Pure state reconciliation for tool embeds whose surface URL changed or
// disappeared. Live embed handles are released through the optional callback.

/**
 * Drop tool embeds whose surface disappeared or changed URL.
 * @param {any} state
 * @param {any} previousSurfaces
 * @param {any} nextSurfaces
 * @param {any} [options]
 * @returns {any[]}
 */
function reconcileStaleToolEmbeds(state, previousSurfaces, nextSurfaces, options) {
  var store = state.toolEmbeds && typeof state.toolEmbeds === "object" ? state.toolEmbeds : {};
  var ids = Object.keys(store);
  if (!ids.length) return [];
  /** @param {any} list @returns {Record<string, string>} */
  function urlMap(list) {
    /** @type {Record<string, string>} */
    var map = {};
    (Array.isArray(list) ? list : []).forEach(function (/** @type {any} */ surface) {
      if (!surface || typeof surface !== "object" || !surface.id) return;
      map[String(surface.id)] = String(surface.url || surface.embedUrl || "").trim();
    });
    return map;
  }
  var prev = urlMap(previousSurfaces), next = urlMap(nextSurfaces);
  var meta = state.toolEmbedMeta && typeof state.toolEmbedMeta === "object" ? state.toolEmbedMeta : (state.toolEmbedMeta = {});
  /** @type {any[]} */
  var stale = [];
  ids.forEach(function (/** @type {string} */ id) {
    var hasNext = Object.prototype.hasOwnProperty.call(next, id);
    var nextUrl = hasNext ? next[id] : "";
    var hasPrev = Object.prototype.hasOwnProperty.call(prev, id);
    var recorded = meta[id] && meta[id].url ? String(meta[id].url) : (hasPrev ? prev[id] : "");
    var changed = !hasNext || !nextUrl || (recorded ? nextUrl !== recorded : (hasPrev && nextUrl !== prev[id]));
    if (!changed) return;
    var embedId = store[id];
    delete store[id];
    delete meta[id];
    if (state.activeToolSurface === id) state.activeToolSurface = "";
    stale.push({ id: id, embedId: embedId });
  });
  if (stale.length && options && typeof options.releaseToolEmbeds === "function") {
    try { options.releaseToolEmbeds(stale); } catch (ignored) { /* released by host later */ }
  }
  return stale;
}

/**
 * Keep surfaces registered by other plugins, which the server never lists:
 * `rows` is the new state, `desired` also covers static registry URLs.
 * @param {any[]} previousSurfaces
 * @param {any[]} serverSurfaces
 * @param {any} definitions registry tool surface definitions
 * @returns {{ rows: any[], desired: any[] }}
 */
function retainRegistrySurfaces(previousSurfaces, serverSurfaces, definitions) {
  var rows = serverSurfaces.slice();
  /** @type {any[]} */
  var urlOnly = [];
  (Array.isArray(definitions) ? definitions : []).forEach(function (/** @type {any} */ def) {
    var id = def && def.id ? String(def.id).trim() : "";
    if (!id || id === "hyperframes" || id === "makemyclip") return;
    /** @param {any} surface @returns {boolean} */
    function sameId(surface) { return Boolean(surface && surface.id === id); }
    if (rows.some(sameId)) return;
    var previous = (previousSurfaces || []).filter(sameId)[0];
    if (previous) rows.push(previous);
    else if (typeof def.url === "string" && def.url.trim()) urlOnly.push({ id: id, url: def.url.trim() });
  });
  return { rows: rows, desired: rows.concat(urlOnly) };
}

module.exports = { reconcileStaleToolEmbeds: reconcileStaleToolEmbeds, retainRegistrySurfaces: retainRegistrySurfaces };
