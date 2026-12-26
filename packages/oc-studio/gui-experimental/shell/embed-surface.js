"use strict";

// Tool-surface embed lifecycle, loopback/HTTPS URL guard, Rune theme sync
// payload and active embed frame. Never memoizes `ui.embed`.
function uiLib() { return require("@opencode/ui"); }
var THEME_TOKENS = [
  "bg-base", "surface-1", "surface-2", "border-weak", "border-base", "text-strong",
  "text-base", "text-weak", "accent", "status-success", "status-warning", "status-danger"
];

/** @param {any} host @param {string} key @param {string} fallback @param {any} [args] @returns {string} */
function safeT(host, key, fallback, args) {
  var value = "";
  try { if (host && typeof host.t === "function") value = String(args === undefined ? host.t(key) : host.t(key, args)); } catch (ignored) { value = ""; }
  if (!value || value === key) {
    value = String(fallback !== undefined ? fallback : key);
    if (args && typeof args === "object") {
      value = value.replace(/\{\{(\w+)\}\}/g, function (/** @type {string} */ match, /** @type {string} */ name) {
        return Object.prototype.hasOwnProperty.call(args, name) ? String(args[name]) : match;
      });
    }
  }
  return value;
}

/** @param {any} host @returns {any} */
function stateOf(host) {
  if (!host || typeof host !== "object") return {};
  if (!host.state || typeof host.state !== "object") host.state = {};
  return host.state;
}

/** @param {any} host @param {string} name @returns {any} */
function svcOf(host, name) {
  try { return host && typeof host.svc === "function" ? host.svc(name) : null; } catch (ignored) { return null; }
}

/** @param {any} svc @param {string} name @returns {any} */
function fromSvc(svc, name) {
  try { return typeof svc === "function" ? svc(name) : null; } catch (ignored) { return null; }
}

/** @param {any} host @returns {any} */
function metaStore(host) {
  if (!host || typeof host !== "object") return {};
  if (!host.__toolEmbedMeta || typeof host.__toolEmbedMeta !== "object") host.__toolEmbedMeta = {};
  return host.__toolEmbedMeta;
}

/** @param {string} url @returns {boolean} */
function isAllowedToolUrl(url) {
  if (typeof url !== "string") return false;
  var text = url.trim();
  if (!text || text !== url || /[\s\x00-\x1f\x7f]/.test(text)) return false;
  var https = /^https:\/\/([^/?#]*)(?:[/?#]|$)/i.exec(text);
  if (https) {
    var authority = https[1];
    if (!authority || authority.indexOf("@") >= 0) return false;
    var parts = authority.split(":");
    if (parts.length > 2) return false;
    var host = parts[0];
    var isIpv6 = /^\[[0-9A-Fa-f:.]+\]$/.test(host);
    if (!host || (!isIpv6 && !/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*$/.test(host))) return false;
    if (parts.length === 2) {
      if (!/^\d{1,5}$/.test(parts[1])) return false;
      var port = Number(parts[1]);
      if (port < 1 || port > 65535) return false;
    }
    return true;
  }
  var loop = /^http:\/\/(127\.0\.0\.1|localhost):(\d{1,5})(?:[/?#]|$)/i.exec(text);
  if (!loop) return false;
  var lp = Number(loop[2]);
  return lp >= 1 && lp <= 65535;
}

/** @param {string} url @returns {string} */
function shortToolUrl(url) {
  var text = String(url || "");
  var loop = /^http:\/\/(127\.0\.0\.1|localhost):(\d{1,5})(?:[/?#]|$)/i.exec(text);
  if (loop) return "http://" + loop[1] + ":" + loop[2];
  var https = /^https:\/\/([^/?#]+)/i.exec(text);
  return https ? "https://" + https[1] : text;
}

/** @param {any} svc @returns {boolean} */
function resolveRuneThemeDark(svc) {
  var theme = fromSvc(svc, "Theme");
  if (!theme) return false;
  try { if (typeof theme.IsDark === "function") return Boolean(theme.IsDark()); } catch (ignored) { /* next */ }
  try {
    if (typeof theme.Current === "function") {
      var current = theme.Current();
      return Boolean(current && String(current.scheme || "") === "dark");
    }
  } catch (ignored) { /* default light */ }
  return false;
}

/** @param {any} svc @returns {Record<string, string>} */
function resolveRuneThemeVars(svc) {
  var vars = /** @type {Record<string, string>} */ ({});
  var theme = fromSvc(svc, "Theme");
  if (!theme || typeof theme.Resolve !== "function") return vars;
  THEME_TOKENS.forEach(function (/** @type {string} */ token) {
    try {
      var value = theme.Resolve(token);
      if (typeof value === "string" && value.trim()) vars[token] = value;
    } catch (ignored) { /* missing token */ }
  });
  return vars;
}

/** @param {any} svc @param {string} embedId @returns {boolean} */
function syncEmbedTheme(svc, embedId) {
  if (!embedId) return false;
  var embeds = fromSvc(svc, "Embeds");
  if (!embeds || typeof embeds.PostMessage !== "function") return false;
  var payload = { type: "oc-studio:theme", dark: resolveRuneThemeDark(svc), vars: resolveRuneThemeVars(svc) };
  try { return embeds.PostMessage(embedId, payload) !== false; } catch (ignored) { return false; }
}

/** @param {any} host @param {string} surfaceId @param {string} embedId */
function attachThemeSync(host, surfaceId, embedId) {
  var info = metaStore(host)[surfaceId];
  if (!info || info.themeConn) return;
  var theme = svcOf(host, "Theme");
  if (!theme || !theme.Changed || typeof theme.Changed.Connect !== "function") return;
  try {
    info.themeConn = theme.Changed.Connect(function () {
      var state = stateOf(host);
      if (!state.toolEmbeds || state.toolEmbeds[surfaceId] !== embedId) return;
      syncEmbedTheme(function (/** @type {string} */ name) { return svcOf(host, name); }, embedId);
    });
  } catch (ignored) { /* live sync optional */ }
}

/** @param {any} host @returns {Record<string, any>} */
function pendingOpens(host) {
  if (!host.__toolEmbedPending || typeof host.__toolEmbedPending !== "object") host.__toolEmbedPending = {};
  return host.__toolEmbedPending;
}
/** @param {any} host @returns {Record<string, number>} */
function openGens(host) {
  if (!host.__toolEmbedGens || typeof host.__toolEmbedGens !== "object") host.__toolEmbedGens = {};
  return host.__toolEmbedGens;
}
/** @param {any} host @returns {number} */
function embedEpoch(host) {
  return typeof host.__toolEmbedEpoch === "number" && Number.isFinite(host.__toolEmbedEpoch) ? host.__toolEmbedEpoch : 0;
}
/** @param {any} host @param {string} surfaceId @returns {void} */
function invalidateSurfaceOpen(host, surfaceId) {
  var gens = openGens(host);
  gens[surfaceId] = (gens[surfaceId] || 0) + 1;
  delete pendingOpens(host)[surfaceId];
}

/** @param {any} host @param {string} surfaceId @param {string} [embedId] @returns {boolean} */
function releaseToolEmbed(host, surfaceId, embedId) {
  var id = String(surfaceId || "").trim();
  if (!id) return false;
  invalidateSurfaceOpen(host, id);
  var state = stateOf(host);
  var meta = metaStore(host);
  var info = meta[id];
  if (info && info.themeConn && typeof info.themeConn.Disconnect === "function") {
    try { info.themeConn.Disconnect(); } catch (ignored) { /* disconnected */ }
  }
  delete meta[id];
  if (state.toolEmbedMeta && typeof state.toolEmbedMeta === "object") delete state.toolEmbedMeta[id];
  var store = state.toolEmbeds && typeof state.toolEmbeds === "object" ? state.toolEmbeds : null;
  var targetId = embedId !== undefined && embedId !== null && embedId !== ""
    ? String(embedId)
    : (store && store[id] ? String(store[id]) : "");
  if (store && Object.prototype.hasOwnProperty.call(store, id)) delete store[id];
  if (state.activeToolSurface === id) state.activeToolSurface = "";
  if (targetId) {
    try {
      var embeds = svcOf(host, "Embeds");
      if (embeds && typeof embeds.Close === "function") embeds.Close(targetId);
    } catch (ignored) { /* already closed */ }
    return true;
  }
  return false;
}

/** @param {any} host @param {string} surfaceId @returns {boolean} */
function closeToolEmbed(host, surfaceId) {
  var id = String(surfaceId || "").trim();
  if (!id) return false;
  var state = stateOf(host);
  var store = state.toolEmbeds && typeof state.toolEmbeds === "object" ? state.toolEmbeds : (state.toolEmbeds = {});
  var embedId = store[id];
  releaseToolEmbed(host, id, embedId);
  return Boolean(embedId);
}

/** @param {any} host @returns {void} */
function closeAllToolEmbeds(host) {
  host.__toolEmbedEpoch = embedEpoch(host) + 1;
  var pending = pendingOpens(host);
  Object.keys(pending).forEach(function (/** @type {string} */ id) { invalidateSurfaceOpen(host, id); });
  var state = stateOf(host);
  var store = state.toolEmbeds && typeof state.toolEmbeds === "object" ? state.toolEmbeds : {};
  Object.keys(store).forEach(function (/** @type {string} */ id) { closeToolEmbed(host, id); });
  var meta = metaStore(host);
  Object.keys(meta).forEach(function (/** @type {string} */ id) {
    var info = meta[id];
    if (info && info.themeConn && typeof info.themeConn.Disconnect === "function") {
      try { info.themeConn.Disconnect(); } catch (ignored) { /* disconnected */ }
    }
    delete meta[id];
  });
  state.toolEmbeds = {};
  state.toolEmbedMeta = {};
  state.activeToolSurface = "";
}

/** @param {any} host @param {any} surface @returns {Promise<string | null>} */
function openToolEmbed(host, surface) {
  if (!host || !surface || typeof surface !== "object") return Promise.resolve(null);
  var surfaceId = String(surface.id || "").trim();
  var url = String(surface.url || surface.embedUrl || "").trim();
  if (!surfaceId || !isAllowedToolUrl(url)) return Promise.resolve(null);
  var embeds = svcOf(host, "Embeds");
  if (!embeds || typeof embeds.Available !== "function" || !embeds.Available() || typeof embeds.CreateAsync !== "function") return Promise.resolve(null);
  var state = stateOf(host);
  var store = state.toolEmbeds && typeof state.toolEmbeds === "object" ? state.toolEmbeds : (state.toolEmbeds = {});
  var meta = metaStore(host);
  var existing = store[surfaceId];
  var info = meta[surfaceId];
  var sid = String(state.sessionId || "");
  if (existing) {
    if (info && info.url === url && info.sessionId === sid) {
      state.activeToolSurface = surfaceId;
      attachThemeSync(host, surfaceId, existing);
      syncEmbedTheme(function (/** @type {string} */ name) { return svcOf(host, name); }, existing);
      return Promise.resolve(existing);
    }
    closeToolEmbed(host, surfaceId);
  }
  var gens = openGens(host);
  var pending = pendingOpens(host);
  var inFlight = pending[surfaceId];
  if (inFlight && inFlight.url === url && inFlight.sessionId === sid && inFlight.gen === gens[surfaceId]) {
    return inFlight.promise;
  }
  var myGen = (gens[surfaceId] || 0) + 1;
  gens[surfaceId] = myGen;
  var epoch = embedEpoch(host);
  var title = String(surface.title || surface.label || surfaceId);
  var record = /** @type {any} */ ({ url: url, sessionId: sid, gen: myGen, promise: null });
  function cleanup() {
    if (pendingOpens(host)[surfaceId] === record) delete pendingOpens(host)[surfaceId];
  }
  var promise = (async function () {
    var created;
    try { created = await embeds.CreateAsync({ url: url, title: title }); } catch (ignored) { return null; }
    if (!created || typeof created !== "string") return null;
    var fresh = stateOf(host);
    var stale = String(fresh.sessionId || "") !== sid ||
      openGens(host)[surfaceId] !== myGen ||
      embedEpoch(host) !== epoch ||
      pendingOpens(host)[surfaceId] !== record;
    if (stale) {
      try { if (typeof embeds.Close === "function") embeds.Close(created); } catch (ignored) { /* closed */ }
      return null;
    }
    var freshStore = fresh.toolEmbeds && typeof fresh.toolEmbeds === "object" ? fresh.toolEmbeds : (fresh.toolEmbeds = {});
    freshStore[surfaceId] = created;
    var freshMeta = fresh.toolEmbedMeta && typeof fresh.toolEmbedMeta === "object" ? fresh.toolEmbedMeta : (fresh.toolEmbedMeta = {});
    freshMeta[surfaceId] = { url: url, title: title, sessionId: sid };
    metaStore(host)[surfaceId] = { url: url, title: title, sessionId: sid, themeConn: null };
    fresh.activeToolSurface = surfaceId;
    attachThemeSync(host, surfaceId, created);
    syncEmbedTheme(function (/** @type {string} */ name) { return svcOf(host, name); }, created);
    return created;
  })();
  promise.then(cleanup, cleanup);
  record.promise = promise;
  pending[surfaceId] = record;
  return promise;
}

/** @param {any} host @param {string} surfaceId @param {string} message @param {any} surface @returns {any} */
function renderFallback(host, surfaceId, message, surface) {
  var ui = uiLib(), title = surface ? String(surface.title || surface.id) : surfaceId;
  var url = surface ? String(surface.url || "") : "";
  var target = surface && surface.url ? surface : { id: surfaceId, title: title, url: url };
  var state = stateOf(host);
  var actions = /** @type {any[]} */ ([]);
  if (isAllowedToolUrl(url)) {
    actions.push(ui.button({
      key: "tool-embed-fallback-browser-" + surfaceId,
      text: safeT(host, "tools.openBrowserTab", "Open in Browser Tab"),
      icon: "globe", size: "small", variant: "primary",
      onPress: async function () {
        var ok = typeof host.popToolSurfaceToBrowser === "function"
          ? await host.popToolSurfaceToBrowser(surfaceId)
          : await require("./studio-registry-redact.js").openToolInBrowserTab(host, target);
        if (!ok) require("./studio-registry-redact.js").showToast(host, "error", safeT(host, "tools.browserFailed", "Could not open {{tool}} in a browser tab", { tool: title }), "");
      }
    }));
  }
  if (state.activeToolSurface === surfaceId) {
    actions.push(ui.button({
      key: "tool-embed-fallback-close-" + surfaceId,
      text: safeT(host, "tools.close", "Close"), icon: "close", size: "small", variant: "ghost",
      onPress: function () { closeToolEmbed(host, surfaceId); if (typeof host.fire === "function") host.fire(); }
    }));
  }
  return ui.col({ key: "tool-embed-fallback-" + surfaceId, fill: "surface-2", border: "border-weak", radius: 8, pad: 8, gap: 6 }, [
    ui.row({ key: "tool-embed-fallback-head-" + surfaceId, gap: 6, align: "center", wrap: true }, [
      ui.icon("warning", { key: "tool-embed-fallback-icon-" + surfaceId, size: 14, color: "status-warning" }),
      ui.text(title, { key: "tool-embed-fallback-title-" + surfaceId, size: 12, weight: "semibold", color: "text-strong" }),
      ui.badge({ key: "tool-embed-fallback-status-" + surfaceId, text: safeT(host, "tools.status.unavailable", "Unavailable"), variant: "warning" })
    ]),
    ui.text(message, { key: "tool-embed-fallback-message-" + surfaceId, size: 11, color: "text-weak", wrap: true }),
    ui.row({ key: "tool-embed-fallback-actions-" + surfaceId, gap: 6, align: "center", wrap: true }, actions)
  ]);
}

/** @param {string} status @returns {"success" | "subtle" | "warning"} */
function statusVariant(status) { return status === "running" ? "success" : (status === "available" || status === "stopped") ? "subtle" : "warning"; }
/** @param {string} status @returns {string} */
function statusFallback(status) { return status === "running" ? "Running" : status === "available" ? "Available" : status === "stopped" ? "Stopped" : "Unavailable"; }

/**
 * Render the active tool embed frame above an un-memoized `ui.embed`.
 * @param {any} host @param {any} surface @param {any} layout @returns {any}
 */
function renderActiveToolEmbed(host, surface, layout) {
  if (!surface || typeof surface !== "object") return null;
  var ui = uiLib(), state = stateOf(host);
  var surfaceId = String(surface.id || "").trim();
  if (!surfaceId) return null;
  var url = String(surface.url || surface.embedUrl || "").trim();
  var title = String(surface.title || surface.label || surfaceId);
  if (!isAllowedToolUrl(url)) {
    return renderFallback(host, surfaceId, safeT(host, "tools.invalidUrl", "This tool URL is not allowed. Only HTTPS or loopback http://localhost / http://127.0.0.1 URLs can open."), surface);
  }
  var embeds = svcOf(host, "Embeds");
  var available = Boolean(embeds && typeof embeds.Available === "function" && embeds.Available());
  var embedId = state.toolEmbeds && state.toolEmbeds[surfaceId] ? String(state.toolEmbeds[surfaceId]) : "";
  var recorded = state.toolEmbedMeta && state.toolEmbedMeta[surfaceId] ? state.toolEmbedMeta[surfaceId] : null;
  var staleUrl = Boolean(recorded && recorded.url && String(recorded.url) !== url);
  if (!available || !embedId || staleUrl) {
    return renderFallback(host, surfaceId, safeT(host, "tools.embedsUnavailable", "Embedded preview is unavailable on this build. Open the editor in a Browser tab instead."), surface);
  }
  var status = String(surface.status || "available");
  var toolbar = /** @type {any[]} */ ([
    ui.box({ key: "tool-embed-title-" + surfaceId + "-box", grow: 1, shrink: true, minW: 0, clip: true }, [
      ui.text(title, { key: "tool-embed-title-" + surfaceId, size: 12, weight: "semibold", color: "text-strong", truncate: true, help: title })
    ]),
    ui.badge({ key: "tool-embed-status-" + surfaceId, text: safeT(host, "tools.status." + status, statusFallback(status)), variant: statusVariant(status) }),
    ui.badge({ key: "tool-embed-url-" + surfaceId, text: shortToolUrl(url), variant: "subtle", mono: true }),
    ui.button({
      key: "tool-embed-reload-" + surfaceId, text: safeT(host, "tools.reload", "Reload"), icon: "refresh", size: "small", variant: "ghost",
      onPress: function () { try { if (typeof embeds.Reload === "function") embeds.Reload(embedId); } catch (ignored) { /* reload optional */ } }
    })
  ]);
  if (require("./studio-registry-redact.js").hasCapability(surface, "selection")) {
    toolbar.push(ui.button({
      key: "tool-embed-selection-" + surfaceId, text: safeT(host, "tools.sendSelection", "Send Selection"), icon: "select-element", size: "small", variant: "ghost",
      onPress: async function () { await require("./studio-registry-redact.js").sendToolSelection(host, surfaceId); }
    }));
  }
  toolbar.push(ui.button({
    key: "tool-embed-browser-" + surfaceId, text: safeT(host, "tools.browserTab", "Browser Tab"), icon: "globe", size: "small", variant: "ghost",
    onPress: async function () {
      var ok = typeof host.popToolSurfaceToBrowser === "function"
        ? await host.popToolSurfaceToBrowser(surfaceId)
        : await require("./studio-registry-redact.js").popToolSurfaceToBrowser(host, surfaceId);
      if (!ok) require("./studio-registry-redact.js").showToast(host, "error", safeT(host, "tools.browserFailed", "Could not open {{tool}} in a browser tab", { tool: title }), "");
    }
  }));
  toolbar.push(ui.button({
    key: "tool-embed-stop-" + surfaceId, text: safeT(host, "tools.stop", "Stop"), icon: "stop", size: "small", variant: "ghost",
    onPress: async function () {
      var helper = require("./studio-registry-redact.js");
      var result = typeof host.stopToolSurface === "function" ? await host.stopToolSurface(surfaceId) : await helper.stopToolSurface(host, surfaceId);
      if (result && result.ok === false) helper.showToast(host, "error", safeT(host, "tools.stopFailed", "Could not stop {{tool}}", { tool: title }), String(result.error || ""));
    }
  }));
  toolbar.push(ui.button({
    key: "tool-embed-close-" + surfaceId, text: safeT(host, "tools.close", "Close"), icon: "close", size: "small", variant: "ghost",
    onPress: function () { closeToolEmbed(host, surfaceId); if (typeof host.fire === "function") host.fire(); }
  }));
  var height = layout && typeof layout.height === "number" && layout.height > 0 ? Math.max(200, Math.min(520, Math.floor(layout.height * 0.55))) : 320;
  return ui.col({
    key: "tool-embed-frame-" + surfaceId, fill: "surface-1", border: "border-weak", radius: 10,
    pad: layout && layout.isCompact ? 6 : 8, gap: 6
  }, [
    ui.row({ key: "tool-embed-toolbar-" + surfaceId, gap: 6, align: "center", wrap: true }, toolbar),
    ui.embed({ key: "tool-embed-" + surfaceId, embed: embedId, w: "full", h: height })
  ]);
}

/**
 * Close embeds whose tool surface vanished or whose URL changed since opening.
 * @param {any} host @param {any} surfaces
 * @returns {string[]} released surface ids
 */
function reconcileToolEmbeds(host, surfaces) {
  var state = stateOf(host);
  var store = state.toolEmbeds && typeof state.toolEmbeds === "object" ? state.toolEmbeds : {};
  /** @type {Record<string, string>} */
  var nextById = {};
  (Array.isArray(surfaces) ? surfaces : []).forEach(function (/** @type {any} */ surface) {
    if (!surface || typeof surface !== "object") return;
    var id = String(surface.id || "").trim();
    if (id) nextById[id] = String(surface.url || surface.embedUrl || "").trim();
  });
  var meta = metaStore(host);
  var released = /** @type {string[]} */ ([]);
  Object.keys(store).forEach(function (/** @type {string} */ id) {
    var desired = Object.prototype.hasOwnProperty.call(nextById, id) ? nextById[id] : "";
    var stateMeta = state.toolEmbedMeta && state.toolEmbedMeta[id] ? state.toolEmbedMeta[id] : null;
    var hostMeta = meta[id] || null;
    var recorded = stateMeta && stateMeta.url ? String(stateMeta.url) : (hostMeta && hostMeta.url ? String(hostMeta.url) : "");
    var stale = !desired || (Boolean(recorded) && recorded !== desired);
    if (!stale) return;
    var embedId = store[id];
    if (releaseToolEmbed(host, id, embedId)) released.push(id);
  });
  return released;
}

module.exports = {
  THEME_TOKENS: THEME_TOKENS,
  isAllowedToolUrl: isAllowedToolUrl,
  shortToolUrl: shortToolUrl,
  resolveRuneThemeDark: resolveRuneThemeDark,
  resolveRuneThemeVars: resolveRuneThemeVars,
  syncEmbedTheme: syncEmbedTheme,
  openToolEmbed: openToolEmbed,
  closeToolEmbed: closeToolEmbed,
  releaseToolEmbed: releaseToolEmbed,
  closeAllToolEmbeds: closeAllToolEmbeds,
  reconcileToolEmbeds: reconcileToolEmbeds,
  renderActiveToolEmbed: renderActiveToolEmbed
};
