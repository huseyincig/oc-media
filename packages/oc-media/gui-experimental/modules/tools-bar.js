"use strict";

// Live Editors strip inside Studio: discovered tool surfaces (HyperFrames
// Studio, MakeMyClip Timeline) plus registry tool-surface extensions.

var ui = require("@opencode/ui");
var embedSurface = require("../shell/embed-surface.js");
var redact = require("../shell/studio-registry-redact.js");
var safeT = redact.safeT;

/** @param {string} status @returns {string} */
function statusFallback(status) {
  if (status === "running") return "Running";
  if (status === "available") return "Available";
  if (status === "stopped") return "Stopped";
  return "Unavailable";
}

/** @param {string} status @returns {"status-success" | "text-weak" | "border-base"} */
function dotFill(status) {
  if (status === "running") return "status-success";
  if (status === "available" || status === "stopped") return "text-weak";
  return "border-base";
}

/** @param {string} status @returns {"success" | "subtle" | "warning"} */
function badgeVariant(status) {
  if (status === "running") return "success";
  if (status === "available" || status === "stopped") return "subtle";
  return "warning";
}
/** @param {string} status @returns {number} */
function rowOpacity(status) {
  if (status === "unavailable") return 0.55;
  if (status === "stopped") return 0.8;
  return 1;
}

/** @param {any} host @param {string} title @param {string} description */
function notifyError(host, title, description) {
  try { redact.showToast(host, "error", title, description); } catch (ignored) { /* chrome best-effort */ }
}

/** @param {any} host @param {any} surface @returns {Promise<any>} */
async function openEmbedded(host, surface) {
  var id = String(surface.id || "");
  if (typeof host.openToolSurface === "function") return host.openToolSurface(id);
  var embedId = await embedSurface.openToolEmbed(host, surface);
  var state = host.state || {};
  if (embedId) {
    if (typeof host.fire === "function") host.fire();
    return { ok: true, embedId: embedId };
  }
  state.activeToolSurface = id;
  if (typeof host.fire === "function") host.fire();
  return {
    ok: false, fallback: true,
    error: safeT(host, "tools.embedsUnavailable", "Embedded preview is unavailable on this build. Open the editor in a Browser tab instead.")
  };
}

/** @param {any} host @param {any} surface @returns {Promise<boolean>} */
async function openBrowser(host, surface) {
  var id = String(surface.id || "");
  if (typeof host.popToolSurfaceToBrowser === "function") return host.popToolSurfaceToBrowser(id);
  return redact.openToolInBrowserTab(host, surface);
}

/** @param {any} host @param {any} surface @returns {Promise<any>} */
async function sendSelection(host, surface) {
  var id = String(surface.id || "");
  var result = typeof host.readToolSurfaceContext === "function"
    ? await host.readToolSurfaceContext(id)
    : await redact.readToolSurfaceContext(host, id);
  redact.applyToolContext(host, id, result);
  return result;
}

/** @param {any} host @param {any} surface @returns {Promise<any>} */
async function stopRunning(host, surface) {
  var id = String(surface.id || "");
  if (typeof host.stopToolSurface === "function") return host.stopToolSurface(id);
  return redact.stopToolSurface(host, id);
}

/** @param {any} host @param {any} state @param {any} surface @param {string} activeId @param {any} layout @returns {any} */
function renderSurfaceRow(host, state, surface, activeId, layout) {
  var id = String(surface.id || "");
  var status = String(surface.status || "available");
  var busy = Boolean(state.toolSurfaceBusy && state.toolSurfaceBusy[id]);
  var dim = status === "unavailable";
  var title = String(surface.title || id);
  var url = String(surface.url || "");
  var urlAllowed = embedSurface.isAllowedToolUrl(url);
  var children = /** @type {any[]} */ ([
    ui.box({
      key: "tool-dot-" + id, w: 7, h: 7, radius: 4,
      fill: dotFill(status), opacity: dim ? 0.5 : 1
    }),
    ui.text(title, {
      key: "tool-title-" + id, size: 12, weight: "semibold",
      color: dim ? "text-weak" : "text-strong", grow: 1, shrink: true, minW: 0
    }),
    ui.badge({
      key: "tool-status-" + id,
      text: safeT(host, "tools.status." + status, statusFallback(status)),
      variant: badgeVariant(status)
    })
  ]);
  if (urlAllowed) {
    children.push(ui.badge({
      key: "tool-url-" + id, text: embedSurface.shortToolUrl(url), variant: "subtle", mono: true
    }));
  }
  var actions = /** @type {any[]} */ ([
    ui.button({
      key: "tool-open-" + id,
      text: safeT(host, "tools.openEmbedded", "Open Embedded"),
      icon: "monitor", size: "small",
      variant: activeId === id ? "primary" : "ghost",
      disabled: busy || dim, loading: busy,
      onPress: async function () {
        var result = await openEmbedded(host, surface);
        if (result && result.ok === false && !result.fallback) {
          notifyError(host, safeT(host, "tools.launchFailed", "Could not launch {{tool}}", { tool: title }), String(result.error || ""));
        }
      }
    }),
    ui.button({
      key: "tool-browser-" + id,
      text: safeT(host, "tools.browserTab", "Browser Tab"),
      icon: "globe", size: "small", variant: "ghost",
      disabled: busy || dim,
      onPress: async function () {
        var ok = await openBrowser(host, surface);
        if (!ok) {
          var detail = host && host.__lastToolSurfaceError ? String(host.__lastToolSurfaceError) : "";
          notifyError(host, safeT(host, "tools.browserFailed", "Could not open {{tool}} in a browser tab", { tool: title }), detail);
        }
      }
    })
  ]);
  if (redact.hasCapability(surface, "selection")) {
    actions.push(ui.button({
      key: "tool-selection-" + id,
      text: safeT(host, "tools.sendSelection", "Send Selection"),
      icon: "select-element", size: "small", variant: "ghost",
      disabled: busy || dim,
      onPress: async function () { await sendSelection(host, surface); }
    }));
  }
  if (status === "running") {
    actions.push(ui.button({
      key: "tool-stop-" + id,
      text: safeT(host, "tools.stop", "Stop"),
      icon: "stop", size: "small", variant: "ghost",
      disabled: busy,
      onPress: async function () {
        var result = await stopRunning(host, surface);
        if (result && result.ok === false) {
          notifyError(host, safeT(host, "tools.stopFailed", "Could not stop {{tool}}", { tool: title }), String(result.error || ""));
        }
      }
    }));
  }
  return ui.col({
    key: "tool-row-" + id,
    opacity: rowOpacity(status),
    fill: activeId === id ? "surface-selected" : "surface-2",
    border: "border-weak", radius: 8, pad: 8, gap: 6
  }, [
    ui.row({ key: "tool-row-head-" + id, gap: 6, align: "center", minW: 0 }, children),
    ui.row({ key: "tool-row-actions-" + id, gap: 6, align: "center", wrap: true, minW: 0 }, actions)
  ]);
}

/**
 * Render the compact Live Editors strip; returns null when no surfaces exist.
 * Accepts (view, host, sessionId, layout) and (view, host, layout).
 * @param {any} view @param {any} host @param {any} [sessionId] @param {any} [layout] @returns {any}
 */
function renderToolsBar(view, host, sessionId, layout) {
  if (view && typeof view === "object" && view.state && (!host || typeof host !== "object" || !host.state)) {
    layout = host && typeof host === "object" ? host : (sessionId && typeof sessionId === "object" ? sessionId : layout);
    host = view; view = null; sessionId = "";
  } else if (host && typeof host === "object" && host.state && sessionId && typeof sessionId === "object" && !layout) {
    layout = sessionId; sessionId = "";
  }
  if (!host || typeof host !== "object" || !host.state) return null;
  var state = host.state;
  var surfaces = redact.collectToolSurfaces(host);
  if (!surfaces.length) return null;
  var layoutObj = layout && typeof layout === "object" ? layout : {};
  var activeId = String(state.activeToolSurface || "");
  var activeSurface = null;
  for (var i = 0; i < surfaces.length; i += 1) {
    if (surfaces[i].id === activeId) { activeSurface = surfaces[i]; break; }
  }
  var header = /** @type {any[]} */ ([
    ui.icon("extensions", { key: "studio-tools-icon", size: 14, color: "text-weak" }),
    ui.text(safeT(host, "tools.liveEditors", "Live Editors"), {
      key: "studio-tools-title", size: 12, weight: "semibold", color: "text-strong"
    }),
    ui.badge({ key: "studio-tools-count", text: String(surfaces.length), variant: "subtle" })
  ]);
  if (state.stale) {
    header.push(ui.badge({
      key: "studio-tools-stale",
      text: safeT(host, "tools.staleBadge", "Stale"), variant: "warning"
    }));
  }
  var children = /** @type {any[]} */ ([
    ui.row({ key: "studio-tools-head", gap: 6, align: "center", wrap: true }, header)
  ]);
  surfaces.forEach(function (/** @type {any} */ surface) {
    children.push(renderSurfaceRow(host, state, surface, activeId, layoutObj));
  });
  if (activeSurface) {
    var activeNode = embedSurface.renderActiveToolEmbed(host, activeSurface, layoutObj);
    if (activeNode) children.push(activeNode);
  }
  return ui.col({
    key: "studio-tools-bar",
    fill: "surface-1", border: "border-weak", radius: 10,
    pad: layoutObj.isCompact ? 6 : 8, gap: 6
  }, children);
}

module.exports = { renderToolsBar: renderToolsBar };
