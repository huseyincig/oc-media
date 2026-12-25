"use strict";

// Pure session identity helpers, shared by the host and the chrome.

/**
 * Resolve a subagent/child session up its `parentId` chain to the root campaign
 * session so Studio state stays intact when inspecting child agent sessions.
 * @param {any} svc
 * @param {any} sessionOrId
 * @returns {{ id: string, rawId: string, parentId: string, isSubagent: boolean, directory: string, serverId: string } | null}
 */
function resolveAgencySession(svc, sessionOrId) {
  var sessions = null;
  try { sessions = typeof svc === "function" ? svc("Sessions") : null; } catch (ignored) { sessions = null; }
  var current = null;
  var rawId = "";
  if (sessionOrId && typeof sessionOrId === "object") {
    current = sessionOrId;
    rawId = current.id ? String(current.id) : "";
  } else if (typeof sessionOrId === "string" && sessionOrId.trim()) {
    rawId = sessionOrId.trim();
    try { if (sessions && typeof sessions.Get === "function") current = sessions.Get(rawId) || null; } catch (ignored) { current = null; }
    if (!current) {
      try {
        var routed = sessions && typeof sessions.Routed === "function" ? sessions.Routed() : null;
        if (routed && String(routed.id || "") === rawId) current = routed;
      } catch (ignored) { /* unavailable */ }
    }
  } else {
    try { current = sessions && typeof sessions.Routed === "function" ? (sessions.Routed() || null) : null; } catch (ignored) { current = null; }
    rawId = current && current.id ? String(current.id) : "";
  }
  if (!rawId) return null;
  var directory = current && current.directory ? String(current.directory) : "";
  var serverId = current && (current.serverId || current.server) ? String(current.serverId || current.server) : "";
  var firstParent = current && (current.parentId || current.parentID) ? String(current.parentId || current.parentID).trim() : "";
  var rootId = rawId;
  var seen = /** @type {Record<string, boolean>} */ ({});
  seen[rootId] = true;
  var node = current;
  for (var hop = 0; hop < 8; hop += 1) {
    var nextParent = node && (node.parentId || node.parentID) ? String(node.parentId || node.parentID).trim() : "";
    if (!nextParent || seen[nextParent]) break;
    seen[nextParent] = true;
    rootId = nextParent;
    var parentObj = null;
    try { if (sessions && typeof sessions.Get === "function") parentObj = sessions.Get(nextParent) || null; } catch (ignored) { parentObj = null; }
    if (!parentObj) break;
    if (!directory && parentObj.directory) directory = String(parentObj.directory);
    if (!serverId && (parentObj.serverId || parentObj.server)) serverId = String(parentObj.serverId || parentObj.server);
    node = parentObj;
  }
  return { id: rootId, rawId: rawId, parentId: firstParent, isSubagent: Boolean(firstParent), directory: directory, serverId: serverId };
}

module.exports = { resolveAgencySession: resolveAgencySession };
