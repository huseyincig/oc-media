"use strict";

// Live Editors strip inside Studio: discovered tool surfaces (HyperFrames
// Studio, MakeMyClip Timeline) plus registry tool-surface extensions.

var ui = require("@opencode/ui");
var embedSurface = require("../shell/embed-surface.js");
var redact = require("../shell/studio-registry-redact.js");
var teamCards = require("./team-cards.js");
var safeT = redact.safeT;

var TITLE_MIN_WIDTH = 420;
var BUILT_INS = ["hyperframes", "makemyclip"];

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

/** @param {any} surface @returns {string} */
function shortTitle(surface) {
  return String(surface && (surface.title || surface.id) || "").replace(/\s+(Studio|Timeline)$/i, "");
}

/** @param {any} state @param {any} surface @returns {boolean} */
function isNotLaunchable(state, surface) {
  if (surface.launchable === false) return true;
  // collectToolSurfaces returns normalized copies, so also check the source row.
  var rows = Array.isArray(state.toolSurfaces) ? state.toolSurfaces : [];
  return rows.some(function (/** @type {any} */ row) {
    return Boolean(row && row.id === surface.id && row.launchable === false);
  });
}

/** @param {any} host @param {any} surface @param {boolean} notLaunchable @returns {string} */
function detailNote(host, surface, notLaunchable) {
  var detail = String(surface.detail || "");
  if ((!detail && notLaunchable) || detail.indexOf("No HyperFrames composition") === 0) {
    return safeT(host, "tools.noCompositionDetail", "No HyperFrames composition in this workspace yet. Create a video project or ask Creative Director to build one.");
  }
  return detail;
}

/** @param {any} host @param {any} state @param {boolean} expanded @returns {any} */
function toggleButton(host, state, expanded) {
  var text = expanded ? safeT(host, "tools.collapse", "Collapse") : safeT(host, "tools.expand", "Expand");
  return ui.button({
    key: "tools-bar-toggle", icon: expanded ? "chevron-down" : "chevron-right",
    size: "small", variant: "ghost", pressed: expanded, label: text, help: text,
    onPress: function () {
      state.toolsBarOpen = !expanded;
      if (typeof host.fire === "function") host.fire();
    }
  });
}

/** @param {any} host @param {any} state @param {any} surface @returns {any} */
function collapsedPill(host, state, surface) {
  var id = String(surface.id || "");
  var status = String(surface.status || "available");
  var running = status === "running";
  var dim = status === "unavailable" || status === "stopped";
  var notLaunchable = isNotLaunchable(state, surface);
  var title = shortTitle(surface);
  var label = title + " · " + (notLaunchable && status === "stopped"
    ? safeT(host, "tools.status.noComposition", "No composition")
    : safeT(host, "tools.status." + status, statusFallback(status)));
  return ui.row({
    key: "studio-tools-pill-" + id, gap: 4, align: "center", radius: 8, px: 6, h: 26,
    grow: 1, shrink: true, minW: 0, clip: true, fill: running ? "status-success-bg" : "surface-2",
    border: running ? "status-success" : "border-weak", opacity: dim ? 0.72 : 1,
    focusable: true, role: "button", cursor: "pointer", hover: "surface-hover", label: label, help: label,
    onPress: async function () {
      state.toolsBarOpen = true;
      if (typeof host.fire === "function") host.fire();
      // A dim, non-launchable or busy tool only expands the bar; launching it would just fail or double up.
      if (dim || notLaunchable || (state.toolSurfaceBusy && state.toolSurfaceBusy[id])) return;
      try {
        var result = await openEmbedded(host, surface);
        if (result && result.ok === false && !result.fallback) {
          notifyError(host, safeT(host, "tools.launchFailed", "Could not launch {{tool}}", { tool: title }), String(result.error || ""));
        }
      } catch (ignored) { /* surface open handled by host */ }
    }
  }, [
    ui.box({ key: "studio-tools-pill-dot-" + id, w: 6, h: 6, radius: 3, fill: dotFill(status) }),
    teamCards.clippedText("studio-tools-pill-text-" + id, title, {
      size: 11, weight: running ? "semibold" : "medium", color: dim ? "text-weak" : "text-strong"
    })
  ]);
}

/**
 * One non-wrapping row that keeps the two built-in editors one press away.
 * @param {any} host @param {any} state @param {any[]} surfaces @param {any} layout @returns {any}
 */
function collapsedStrip(host, state, surfaces, layout) {
  var builtIns = surfaces.filter(function (/** @type {any} */ surface) { return BUILT_INS.indexOf(surface.id) >= 0; });
  var pills = builtIns.length ? builtIns : surfaces.slice(0, 2);
  var extras = surfaces.filter(function (/** @type {any} */ surface) { return pills.indexOf(surface) < 0; });
  var strip = /** @type {any[]} */ ([
    ui.icon("extensions", { key: "studio-tools-icon", size: 13, color: "text-weak" })
  ]);
  if (Number(layout.width) >= TITLE_MIN_WIDTH) {
    strip.push(ui.text(safeT(host, "tools.liveEditors", "Live Editors"), {
      key: "studio-tools-title", size: 12, weight: "semibold", color: "text-strong", shrink: false
    }));
  }
  if (state.stale) {
    var stale = safeT(host, "tools.staleBadge", "Stale");
    strip.push(ui.icon("warning", { key: "studio-tools-stale", size: 13, color: "status-warning", label: stale, help: stale }));
  }
  strip.push(ui.row({ key: "studio-tools-pills", gap: 4, align: "center", grow: 1, shrink: true, minW: 0, clip: true }, pills.map(function (/** @type {any} */ surface) {
    return collapsedPill(host, state, surface);
  })));
  if (extras.length) {
    var names = extras.map(function (/** @type {any} */ surface) { return String(surface.title || surface.id); }).join(", ");
    strip.push(ui.badge({ key: "studio-tools-more", text: "+" + extras.length, help: names, label: names, variant: "subtle" }));
  }
  strip.push(toggleButton(host, state, false));
  return ui.row({
    key: "studio-tools-bar", fill: "surface-1", border: "border-weak", radius: 10,
    px: 6, py: 4, gap: 6, align: "center", w: "full", minW: 0, clip: true
  }, strip);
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
  var notLaunchable = isNotLaunchable(state, surface);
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
      text: notLaunchable && status === "stopped"
        ? safeT(host, "tools.status.noComposition", "No composition")
        : safeT(host, "tools.status." + status, statusFallback(status)),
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
      disabled: busy || dim || notLaunchable, loading: busy,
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
      disabled: busy || dim || notLaunchable,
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
      disabled: busy || dim || notLaunchable,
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
  var body = /** @type {any[]} */ ([
    ui.row({ key: "tool-row-head-" + id, gap: 6, align: "center", wrap: true, w: "full", minW: 0 }, children)
  ]);
  var note = status !== "running" ? detailNote(host, surface, notLaunchable) : "";
  if (note) body.push(ui.text(note, { key: "tool-detail-" + id, size: 11, color: "text-weak", w: "full", minW: 0 }));
  body.push(ui.row({ key: "tool-row-actions-" + id, gap: 6, align: "center", wrap: true, minW: 0 }, actions));
  return ui.col({
    key: "tool-row-" + id,
    opacity: rowOpacity(status),
    fill: activeId === id ? "surface-selected" : "surface-2",
    border: "border-weak", radius: 8, pad: 8, gap: 6, w: "full", minW: 0, clip: true
  }, body);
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
    if (surfaces[i].id === activeId) activeSurface = surfaces[i];
  }
  // Only a press sets toolsBarOpen, so an explicit collapse beats an open embed.
  var expanded = state.toolsBarOpen === true || (state.toolsBarOpen === undefined && Boolean(activeSurface));
  if (!expanded) return collapsedStrip(host, state, surfaces, layoutObj);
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
    ui.row({ key: "studio-tools-head", justify: "between", gap: 6, align: "center", wrap: true, w: "full", minW: 0 }, [
      ui.row({ key: "studio-tools-head-title", gap: 6, align: "center", wrap: true, shrink: true, minW: 0 }, header),
      toggleButton(host, state, true)
    ])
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
    pad: layoutObj.isCompact ? 6 : 8, gap: 6, w: "full", minW: 0, clip: true
  }, children);
}

module.exports = { renderToolsBar: renderToolsBar };
