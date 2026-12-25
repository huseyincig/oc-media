"use strict";

// Studio side panel shell: responsive header/tab/status layout, dynamic
// registry tabs with seamless legacy fallback, and the panel spec builder.
// Renders stay side-effect free apart from reading the changed signal.

var ui = require("@opencode/ui");
var previewTab = require("../preview-tab.js");
var compareTab = require("../compare-tab.js");
var assetsTab = require("../assets-tab.js");
var teamTab = require("../team-tab.js");
var tasks = require("./studio-task.js");
var projectScope = require("./project-scope.js");
var chrome = require("./studio-chrome-helpers.js");
var embedSurface = require("./embed-surface.js");
var toolsBar = require("../modules/tools-bar.js");

/** @param {any} host @param {string} name @returns {any} */
function serviceOf(host, name) {
  try { return host && typeof host.svc === "function" ? host.svc(name) : null; } catch (ignored) { return null; }
}
/** @param {any} state @param {string} path @returns {boolean} */
function inspectOwnsPath(state, path) {
  if (!path || !state) return false;
  if (state.inspectTarget) {
    var target = state.inspectTarget;
    var targetPath = typeof target === "string" ? target : String(target.path || target.file || "");
    if (targetPath === path) return true;
  }
  var tabs = state.inspectTabs && typeof state.inspectTabs === "object" ? state.inspectTabs : null;
  if (!tabs) return false;
  return Object.keys(tabs).some(function (/** @type {string} */ key) {
    var entry = tabs[key];
    var entryPath = entry && typeof entry === "object" ? String(entry.path || "") : "";
    return entryPath === path || key === path || key === "asset:" + path;
  });
}

/** Release only Studio-owned media; never wipe Inspect tabs or clipboard handles. @param {any} host */
function releaseStudioMedia(host) {
  var state = host && host.state ? host.state : null;
  if (!state) return;
  if (state.embedId) {
    try {
      var embeds = serviceOf(host, "Embeds");
      if (embeds && typeof embeds.Close === "function") embeds.Close(state.embedId);
    } catch (ignored) { /* already closed */ }
    state.embedId = null;
    state.embedUrl = "";
  }
  if (typeof host.stopAudio === "function") {
    try { host.stopAudio(); } catch (ignored) { /* nothing playing */ }
  } else {
    try {
      var audio = serviceOf(host, "Audio");
      if (audio && typeof audio.Stop === "function") audio.Stop();
    } catch (ignored) { /* nothing playing */ }
    if (state.audioTimer !== null && state.audioTimer !== undefined) {
      if (typeof host.cancelAudioTimer === "function") { try { host.cancelAudioTimer(); } catch (ignored) { /* cancelled */ } }
      else { tasks.cancel(state.audioTimer); }
      state.audioTimer = null;
    }
    state.audioPlaying = false;
    state.audioPath = "";
    state.audioPaused = false;
  }
  if (state.videoId && !inspectOwnsPath(state, state.videoSrc)) {
    if (typeof host.releaseVideo === "function") { try { host.releaseVideo(); } catch (ignored) { /* released */ } }
    else {
      try {
        var video = serviceOf(host, "Video");
        if (video && typeof video.Release === "function") video.Release(state.videoId);
      } catch (ignored) { /* released */ }
      state.videoId = null;
      state.videoSrc = "";
    }
  }
  embedSurface.closeAllToolEmbeds(host);
}
/** Pause or stop Studio-owned audio when leaving the Preview tab. @param {any} host @param {any} state */
function suspendAudioForTab(host, state) {
  if (!state || (!state.audioPlaying && !state.audioTimer && !state.audioPaused)) return;
  if (typeof host.pauseAudio === "function") {
    try { host.pauseAudio(); } catch (ignored) { /* paused */ }
    return;
  }
  if (typeof host.stopAudio === "function") {
    try { host.stopAudio(); } catch (ignored) { /* stopped */ }
    return;
  }
  if (state.audioTimer !== null && state.audioTimer !== undefined) {
    try { tasks.cancel(state.audioTimer); } catch (ignored) { /* cancelled */ }
  }
  state.audioTimer = null;
  try {
    var audio = serviceOf(host, "Audio");
    if (audio && typeof audio.Stop === "function") audio.Stop();
  } catch (ignored) { /* nothing playing */ }
  state.audioPlaying = false;
  state.audioPath = "";
  state.audioPaused = false;
}
/** Pause the shared video handle when leaving the Preview tab. @param {any} host @param {any} state */
function pauseVideoForTab(host, state) {
  if (!state.videoId) return;
  try {
    var video = serviceOf(host, "Video");
    if (video && typeof video.Pause === "function") video.Pause(state.videoId);
  } catch (ignored) { /* released */ }
}
/** @param {any} host @param {string} name @returns {number | string} */
function editorVersion(host, name) {
  var editor = host && host.editors ? host.editors[name] : null;
  if (!editor || typeof editor.Version !== "function") return 0;
  try {
    var value = editor.Version();
    return typeof value === "number" && Number.isFinite(value) ? value : String(value === undefined || value === null ? 0 : value);
  } catch (ignored) { return 0; }
}
/** @param {any} host @param {string} key @param {any} [args] @returns {string} */
function safeT(host, key, args) {
  try {
    if (host && typeof host.t === "function") return String(host.t(key, args));
  } catch (ignored) { /* fall back to key */ }
  return String(key || "");
}
/** @param {any} host @param {string} label @param {any} err */
function logPanelError(host, label, err) {
  try {
    if (host && typeof host.logError === "function") {
      host.logError("OC-Studio panel: " + label + " failed", err);
    }
  } catch (ignored) { /* logging is best-effort */ }
}
/** @param {any} fn @param {any} ctx @returns {any} */
function callOptional(fn, ctx) {
  if (typeof fn !== "function") return undefined;
  try { return fn(ctx); } catch (ignored) { return undefined; }
}
/** @param {any} host @returns {string} */
function workersBadge(host) {
  var state = host && host.state ? host.state : {};
  var count = state.activeWorkers && state.activeWorkers.length ? state.activeWorkers.length : 0;
  return count > 0 ? safeT(host, "worker.active", { count: count }) : "";
}
/** @param {any} host @param {any} state @returns {any[]} */
function legacyTabItems(host, state) {
  return [
    { id: "preview", label: safeT(host, "tab.preview"), icon: "eye" },
    { id: "compare", label: safeT(host, "tab.compare"), icon: "split" },
    {
      id: "assets",
      label: safeT(host, "tab.assets"),
      icon: "folder",
      badge: chrome.assetTotal(state) > 0 ? String(chrome.assetTotal(state)) : undefined
    },
    {
      id: "team",
      label: safeT(host, "tab.team"),
      icon: "brain",
      badge: workersBadge(host) || undefined
    }
  ];
}
/** @param {any} host @param {any} tab @param {any} ctx @param {any} state @returns {any} */
function registryTabItem(host, tab, ctx, state) {
  if (!tab || !tab.id) return null;
  var id = String(tab.id);
  var label = callOptional(tab.label, ctx);
  if (label === undefined) label = callOptional(tab.title, ctx);
  if (label === undefined || label === null || label === "") {
    if (tab.titleKey) label = safeT(host, tab.titleKey);
    else if (tab.labelKey) label = safeT(host, tab.labelKey);
    else if (id === "preview" || id === "compare" || id === "assets" || id === "team") {
      label = safeT(host, "tab." + id);
    } else label = id;
  }
  var icon = typeof tab.icon === "string" && tab.icon ? tab.icon : "";
  if (!icon) {
    if (id === "preview") icon = "eye";
    else if (id === "compare") icon = "split";
    else if (id === "assets") icon = "folder";
    else if (id === "team") icon = "brain";
  }
  var badge = callOptional(tab.badge, ctx);
  if (badge === undefined && typeof tab.badge === "string") badge = tab.badge;
  if (badge === undefined && typeof tab.badge === "number") badge = String(tab.badge);
  if (badge === undefined && id === "assets") {
    var assetTotal = chrome.assetTotal(state);
    badge = assetTotal > 0 ? String(assetTotal) : undefined;
  }
  if (badge === undefined && id === "team") badge = workersBadge(host) || undefined;
  var item = /** @type {any} */ ({ id: id, label: String(label) });
  if (icon) item.icon = icon;
  if (badge !== undefined && badge !== null && badge !== "") item.badge = String(badge);
  if (tab.disabled) item.disabled = true;
  return item;
}
/** @param {any} view @param {any} host @param {string} sessionId @param {string} tabId @param {any} layout @returns {any} */
function legacyTabNode(view, host, sessionId, tabId, layout) {
  if (tabId === "compare") return compareTab.renderCompare(view, host, sessionId, layout);
  if (tabId === "assets") return assetsTab.renderAssets(view, host, sessionId, layout);
  if (tabId === "team") return teamTab.renderTeam(view, host, sessionId, layout);
  if (tabId === "preview") return previewTab.renderPreview(view, host, sessionId, layout);
  return null;
}
/** @param {any} entry @param {any} view @param {any} ctx @param {string} sessionId @param {any} host @param {any} layout @returns {any} */
function renderRegistryTab(entry, view, ctx, sessionId, host, layout) {
  if (!entry || typeof entry.render !== "function") return null;
  try {
    var node = entry.render(view, ctx, sessionId, layout);
    return node === undefined ? null : node;
  } catch (err) {
    logPanelError(host, "tab.render", err);
    return null;
  }
}
/** @param {any} registry @param {any} ctx @param {any} host @returns {any} */
function statusStripNode(registry, ctx, host) {
  if (!registry || typeof registry.statusStrip !== "function") return null;
  var items = [];
  try {
    items = registry.statusStrip(ctx) || [];
  } catch (err) {
    logPanelError(host, "statusStrip", err);
    return null;
  }
  if (!Array.isArray(items) || !items.length) return null;
  var children = /** @type {any[]} */ ([]);
  items.forEach(function (/** @type {any} */ item, /** @type {number} */ index) {
    var text = typeof item === "string" ? item : String((item && (item.text !== undefined ? item.text : item.label)) || "");
    if (!text) return;
    var variant = item && typeof item.variant === "string" ? item.variant : "subtle";
    if (["accent", "success", "warning", "danger", "subtle"].indexOf(variant) < 0) variant = "subtle";
    var id = item && item.id ? String(item.id) : String(index);
    children.push(ui.badge({
      key: "studio-status-" + id + "-" + index,
      text: text,
      variant: variant
    }));
  });
  if (!children.length) return null;
  return ui.row({ key: "studio-status-strip", gap: 4, align: "center", wrap: true, w: "full", minW: 0 }, children);
}
/** @param {string} key @param {number | "full"} viewportH @param {number} pad @param {any[]} children @returns {any} */
function scrolledShell(key, viewportH, pad, children) {
  return ui.col({ key: key, w: "full", h: viewportH, grow: 1, minH: 0, minW: 0, fill: "bg-base" }, [
    ui.col({ key: key + "-scroll", w: "full", grow: 1, minH: 0, minW: 0, scrollY: true }, [
      ui.col({ key: key + "-body", w: "full", minW: 0, shrink: false, gap: 8, pad: pad }, children)
    ])
  ]);
}
/** @param {any} view @param {any} host @param {any} props @param {any} registry @param {any} layout @param {any} state @returns {any} */
function buildStudioPanel(view, host, props, registry, layout, state) {
  var sessionId = layout.sessionId;
  var directory = layout.directory;
  var pad = layout.isCompact ? 6 : (layout.isWide ? 12 : 8);
  var viewportH = layout.height > 0 ? layout.height : "full";
  if (!sessionId) {
    return scrolledShell("studio-no-session", viewportH, layout.isCompact ? 8 : 12, [
      ui.text(safeT(host, "studio.title"), { key: "studio-no-session-title", size: 15, weight: "semibold" }),
      ui.text(safeT(host, "status.noSession"), { key: "studio-no-session-text", size: 13 })
    ]);
  }
  if (state.sessionId !== sessionId) {
    return scrolledShell("studio-pending", viewportH, layout.isCompact ? 8 : 12, [
      ui.text(safeT(host, "studio.title"), { key: "studio-pending-title", size: 15, weight: "semibold" }),
      ui.row({ key: "studio-pending-row", gap: 8, align: "center" }, [
        ui.loader({ key: "studio-pending-spinner" }),
        ui.text(safeT(host, "status.loading"), { key: "studio-pending-text", size: 12 })
      ])
    ]);
  }

  var reg = registry || (host && host.registry) || null;
  var ctx = host;
  var regTabs = /** @type {any[]} */ ([]);
  if (reg && typeof reg.tabsSorted === "function") {
    try { regTabs = reg.tabsSorted(ctx) || []; } catch (err) {
      logPanelError(host, "tabsSorted", err);
      regTabs = [];
    }
  }
  if (!Array.isArray(regTabs)) regTabs = [];
  var hasRegistryTabs = regTabs.length > 0;
  var tabItems = hasRegistryTabs
    ? regTabs.map(function (/** @type {any} */ tab) { return registryTabItem(host, tab, ctx, state); }).filter(Boolean)
    : legacyTabItems(host, state);
  if (!tabItems.length) tabItems = legacyTabItems(host, state);
  var activeId = String(state.tab || "");
  var hasActive = tabItems.some(function (/** @type {any} */ item) { return item.id === activeId; });
  if (!hasActive) activeId = tabItems.length ? String(tabItems[0].id) : "preview";

  var body = [];
  if (state.loading && !(state.refreshedAt > 0)) {
    body.push(ui.row({ key: "studio-loading", gap: 8, align: "center" }, [
      ui.loader({ key: "studio-loading-spinner" }),
      ui.text(safeT(host, "status.loading"), { key: "studio-loading-text", size: 12 })
    ]));
  }
  if (state.error && state.tab !== "assets" && state.tab !== "team") {
    body.push(ui.row({ key: "studio-error-row", gap: 8, align: "center", wrap: true }, [
      ui.text(state.error, { key: "studio-error-text", size: 12, grow: 1 }),
      ui.button({
        key: "studio-retry",
        text: safeT(host, "status.retry"),
        icon: "refresh",
        size: "small",
        variant: "ghost",
        onPress: async function () { await host.refresh(sessionId, directory); }
      })
    ]));
  }
  var activeEntry = null;
  for (var index = 0; index < regTabs.length; index += 1) {
    if (String(regTabs[index].id) === activeId) { activeEntry = regTabs[index]; break; }
  }
  var tabBody = activeEntry ? renderRegistryTab(activeEntry, view, ctx, sessionId, host, layout) : null;
  if (tabBody === null || tabBody === undefined) tabBody = legacyTabNode(view, host, sessionId, activeId, layout);
  if (tabBody === null || tabBody === undefined) {
    tabBody = ui.text(safeT(host, "status.empty"), { key: "studio-tab-empty", size: 12 });
  }
  body.push(tabBody);

  var statusNode = statusStripNode(reg, ctx, host);
  var header = chrome.buildStudioHeader(host, state, layout);
  var tabsProps = /** @type {any} */ ({
    key: "studio-tabs",
    variant: "pill",
    size: "small",
    value: activeId,
    items: tabItems,
    onChange: function (/** @type {any} */ event) {
      if (!event || !event.value) return;
      var nextTab = String(event.value);
      if (String(state.tab || "preview") !== nextTab && nextTab !== "preview") suspendAudioForTab(host, state);
      if (activeId === "preview" && nextTab !== "preview") pauseVideoForTab(host, state);
      state.tab = nextTab;
      if (typeof host.fire === "function") host.fire();
      var chosen = null;
      for (var i = 0; i < regTabs.length; i += 1) {
        if (String(regTabs[i].id) === state.tab) { chosen = regTabs[i]; break; }
      }
      if (chosen && typeof chosen.onSelect === "function") {
        try { chosen.onSelect(ctx); } catch (err) { logPanelError(host, "tab.onSelect", err); }
      }
    }
  });
  if (layout.isCompact || layout.width < 460) tabsProps.w = "full";
  var chromeGap = layout.isCompact ? 6 : 8;
  var rootProps = /** @type {any} */ ({
    key: "studio-root", w: "full", h: viewportH, grow: 1, minH: 0, minW: 0, fill: "bg-base", gap: 0
  });
  var projectBar = projectScope.renderProjectBar(host, state, sessionId, directory, layout);
  var liveToolsBar = toolsBar.renderToolsBar(view, host, sessionId, layout);
  var chromeCol = ui.col(
    { key: "studio-chrome", w: "full", minW: 0, shrink: false, gap: chromeGap, px: pad, pt: pad, pb: chromeGap },
    [header, ui.tabs(tabsProps)]
  );
  var scrollChildren = [projectBar, liveToolsBar, statusNode].concat(body);
  var scrollBody = ui.col(
    { key: "studio-scroll-" + activeId, w: "full", grow: 1, minH: 0, minW: 0, scrollY: true },
    [ui.col({ key: "studio-body", w: "full", minW: 0, shrink: false, gap: chromeGap, px: pad, py: pad }, scrollChildren)]
  );
  return ui.col(rootProps, [chromeCol, ui.divider({ key: "studio-chrome-divider" }), scrollBody]);
}

/**
 * Render the OC-Studio panel.
 * @param {any} view render View (Handler/Memo)
 * @param {any} host studio host from studio-host.createHost
 * @param {any} props PanelProps ({ sessionId, directory, width, height, ... })
 * @param {any} [registry] optional studio extension registry
 * @returns {any}
 */
function renderStudioPanel(view, host, props, registry) {
  var state = host && host.state ? host.state : {};
  var changed = host && host.changed ? host.changed : null;
  var changedVersion = changed && typeof changed.Version === "function" ? changed.Version() : 0;
  var rawSessionId = props && props.sessionId ? String(props.sessionId) : "";
  var agency = rawSessionId ? chrome.resolveAgencySession(host && host.svc, rawSessionId) : null;
  var sessionId = agency && agency.id ? agency.id : rawSessionId;
  var directory = (props && props.directory ? String(props.directory) : "") || (agency && agency.directory ? agency.directory : "");
  var width = props && typeof props.width === "number" && Number.isFinite(props.width) ? props.width : 440;
  var height = props && typeof props.height === "number" && Number.isFinite(props.height) ? props.height : 0;
  var pane = props && props.pane !== undefined && props.pane !== null ? props.pane : undefined;
  var locale = props && props.locale
    ? String(props.locale)
    : (typeof host.locale === "string" ? host.locale : (typeof state.locale === "string" ? state.locale : ""));
  var dark = Boolean(view && view.dark);
  var layout = {
    sessionId: sessionId,
    directory: directory,
    width: width,
    height: height,
    pane: pane,
    isWide: width >= 560,
    isCompact: Boolean(props && props.compact) || width < 380
  };
  function build() {
    return buildStudioPanel(view, host, props, registry, layout, state);
  }
  // Breadboard invariant: never wrap a live `ui.embed` (tool surface or legacy preview) in view.Memo.
  if (!state.activeToolSurface && !state.embedId && view && typeof view.Memo === "function") {
    var version = String(changedVersion) + "|" + sessionId + "|" + String(state.tab || "") +
      "|" + String(width) + "|" + String(height) + "|" + locale + "|" + String(dark) +
      "|" + String(pane || "") + "|" + String(editorVersion(host, "search")) +
      "|" + String(editorVersion(host, "path")) + "|" + String(editorVersion(host, "compareA")) +
      "|" + String(editorVersion(host, "compareB")) +
      "|" + String(state.activeProject || "all") +
      "|" + String(Array.isArray(state.projects) ? state.projects.length : 0);
    try {
      var memoized = view.Memo("studio-panel", version, build);
      if (memoized !== undefined) return memoized;
    } catch (ignored) { /* fall back to direct render */ }
  }
  return build();
}

/**
 * Build the panel spec registered with ctx.AddPanel.
 * @param {any} host
 * @param {any} registry
 * @param {any} [callbacks]
 * @returns {any}
 */
function buildStudioPanelSpec(host, registry, callbacks) {
  var cb = callbacks && typeof callbacks === "object" ? callbacks : {};
  var title = typeof cb.title === "string" && cb.title ? cb.title : safeT(host, "studio.title");
  var description = typeof cb.description === "string" && cb.description
    ? cb.description
    : safeT(host, "studio.subtitle");
  var mobile = /** @type {any} */ ({
    title: typeof cb.mobileTitle === "string" && cb.mobileTitle ? cb.mobileTitle : title,
    kind: "drawer",
    order: 40,
    icon: "photo"
  });
  if (cb.mobile && typeof cb.mobile === "object") {
    Object.keys(cb.mobile).forEach(function (key) { mobile[key] = cb.mobile[key]; });
  }
  /** @param {string} sessionId @returns {string} */
  function tabTitle(sessionId) {
    if (typeof cb.tabTitle === "function") return cb.tabTitle(sessionId);
    var state = host && host.state ? host.state : {};
    var workers = state.activeWorkers && state.activeWorkers.length ? state.activeWorkers.length : 0;
    return workers > 0
      ? safeT(host, "studio.title") + " (" + safeT(host, "worker.active", { count: workers }) + ")"
      : safeT(host, "studio.title");
  }
  /** @param {any} view @param {any} props @returns {any} */
  function render(view, props) {
    return renderStudioPanel(view, host, props, registry);
  }
  /** @param {any} props @returns {any} */
  function onFocus(props) {
    if (typeof cb.onFocus === "function") return cb.onFocus(props);
    return undefined;
  }
  /** @param {any} props @returns {any} */
  function onClose(props) {
    try { releaseStudioMedia(host); } catch (ignored) { /* released */ }
    try { if (host && typeof host.releaseImages === "function") host.releaseImages(); } catch (ignored) { /* caches released */ }
    try { if (host && typeof host.closeInspect === "function") host.closeInspect(); } catch (ignored) { /* closed */ }
    if (typeof cb.onClose === "function") return cb.onClose(props);
    return undefined;
  }
  return {
    id: typeof cb.id === "string" && cb.id ? cb.id : "studio",
    title: title,
    description: description,
    icon: typeof cb.icon === "string" && cb.icon ? cb.icon : "photo",
    order: typeof cb.order === "number" ? cb.order : 40,
    wide: cb.wide !== undefined ? Boolean(cb.wide) : true,
    width: typeof cb.width === "number" ? cb.width : 440,
    mobile: mobile,
    tabTitle: tabTitle,
    render: render,
    onFocus: onFocus,
    onClose: onClose
  };
}

module.exports = {
  renderStudioPanel: renderStudioPanel,
  buildStudioPanelSpec: buildStudioPanelSpec
};
