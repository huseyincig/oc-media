"use strict";

// Auto-open policy for the Studio panel: the saved on/off preference, the
// sessions the user closed it in, and guards that never take over from another
// open panel or from the conversation on a narrow window.

var DISMISSED_LIMIT = 100;

/**
 * @param {{ svc: (name: string) => any, resolveSession: (session: any) => any }} deps
 */
function createAutoOpen(deps) {
  var memory = true;
  /** @type {string[]} oldest first */
  var dismissedMemory = [];
  /** @type {any} */
  var preference = null;
  /** @type {any} */
  var dismissedStore = null;
  try {
    var store = deps.svc("Store");
    if (store && typeof store.Value === "function") {
      preference = store.Value("autoOpenStudio", true);
      dismissedStore = store.Value("autoOpenDismissed", []);
    }
  } catch (ignored) { /* no Store: both last for this window only */ }

  /** @returns {boolean} */
  function enabled() {
    try { if (preference) return preference.Get() !== false; } catch (ignored) { /* fall back to memory */ }
    return memory;
  }

  /** @param {boolean} value */
  function setEnabled(value) {
    memory = Boolean(value);
    try { if (preference) preference.Set(memory); } catch (ignored) { /* kept in memory */ }
  }

  /** Read through to the store, which every window shares. @returns {string[]} */
  function dismissed() {
    try {
      var saved = dismissedStore ? dismissedStore.Get() : null;
      if (Array.isArray(saved)) dismissedMemory = saved.slice();
    } catch (ignored) { /* keep the in-memory list */ }
    return dismissedMemory.slice();
  }

  /** @param {any} sessionId */
  function dismiss(sessionId) {
    if (!sessionId) return;
    var id = String(sessionId);
    var next = dismissed().filter(function (/** @type {string} */ entry) { return entry !== id; });
    next.push(id);
    dismissedMemory = next.slice(-DISMISSED_LIMIT);
    try { if (dismissedStore) dismissedStore.Set(dismissedMemory.slice()); } catch (ignored) { dismissedStore = null; }
  }

  /** @param {any} session routed session summary @returns {boolean} true when Studio was opened */
  function maybeAutoOpen(session) {
    var sessionId = session && session.id ? String(session.id) : "";
    if (!sessionId || !enabled()) return false;
    var closed = dismissed();
    var root = deps.resolveSession(session);
    if (closed.indexOf(sessionId) >= 0 || (root && root.id && closed.indexOf(String(root.id)) >= 0)) return false;
    try {
      var layout = deps.svc("Layout");
      if (!layout || typeof layout.OpenPanel !== "function" || typeof layout.PanelState !== "function") return false;
      // Opening would switch a narrow window away from the conversation.
      if (typeof layout.Narrow === "function" && layout.Narrow()) return false;
      if (layout.PanelState("studio", sessionId) !== "closed") return false;
      if (typeof layout.StoredPanels === "function") {
        var stored = layout.StoredPanels(sessionId);
        if (!stored || stored.length !== 0) return false;
      }
      layout.OpenPanel("studio", { sessionId: sessionId });
      return true;
    } catch (ignored) { return false; }
  }

  return { enabled: enabled, setEnabled: setEnabled, dismiss: dismiss, dismissed: dismissed, maybeAutoOpen: maybeAutoOpen };
}

module.exports = { createAutoOpen: createAutoOpen };
