"use strict";

// Elevated Studio panel chrome: framed header card with brand badge and
// active-work progress, plus the compact Overview KPI strip. Kept in a small
// helper so studio-panel.js stays comfortably within the module line budget.

var ui = require("@opencode/ui");
var projectScope = require("./project-scope.js");

/** @type {Record<string, string>} */
var EFFORT_FALLBACK = { auto: "Auto", low: "Low", balanced: "Balanced", deep: "Deep" };

/**
 * Translate with fallback and simple {{name}} interpolation when a host
 * returns the raw key. Named safeT so locale coverage scans these literals.
 * @param {any} host
 * @param {string} key
 * @param {string} [fallback]
 * @param {any} [args]
 * @returns {string}
 */
function safeT(host, key, fallback, args) {
  var value = "";
  try {
    if (host && typeof host.t === "function") {
      value = String(args === undefined ? host.t(key) : host.t(key, args));
    }
  } catch (ignored) { value = ""; }
  if (!value || value === key) {
    value = String(fallback !== undefined ? fallback : key);
    if (args && typeof args === "object") {
      value = value.replace(/\{\{(\w+)\}\}/g, function (match, name) {
        return Object.prototype.hasOwnProperty.call(args, name) ? String(args[name]) : match;
      });
    }
  }
  return value;
}

/** @param {any} host @param {string} mode @returns {string} */
function effortLabel(host, mode) {
  var name = String(mode || "auto");
  return safeT(host, "effort." + name, EFFORT_FALLBACK[name] || name);
}

/** @param {any} value @returns {string} */
function normalizeScopeKind(value) {
  var kind = String(value || "").trim().toLowerCase();
  return !kind || kind === "all" ? "all" : kind;
}
/** @param {any} value @returns {string} */
function normalizeScopeProject(value) {
  var project = String(value || "").trim();
  return !project || project === "all" ? "all" : project;
}
/**
 * Read the declared total and its query scope. Supports the numeric field
 * plus `assetsTotalScope`, and a tagged object form for callers that carry
 * `{ count, kind, project }` directly.
 * @param {any} state
 * @returns {{ count: number, kind: string, project: string }}
 */
function declaredAssetTotal(state) {
  var raw = state && state.assetsTotalCount;
  var count = 0, kind = "", project = "";
  var scope = state && state.assetsTotalScope && typeof state.assetsTotalScope === "object" ? state.assetsTotalScope : {};
  if (typeof raw === "number" && Number.isFinite(raw)) {
    count = Math.max(0, Math.floor(raw));
    kind = scope.kind;
    project = scope.project;
  } else if (raw && typeof raw === "object") {
    var value = typeof raw.count === "number" ? raw.count : typeof raw.totalCount === "number" ? raw.totalCount : raw.total;
    count = typeof value === "number" && Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
    kind = raw.kind !== undefined ? raw.kind : scope.kind;
    project = raw.project !== undefined ? raw.project : scope.project;
  }
  return { count: count, kind: normalizeScopeKind(kind), project: normalizeScopeProject(project) };
}
/** @param {any} state @returns {number} */
function assetTotal(state) {
  var list = state && Array.isArray(state.assets) ? state.assets : [];
  return Math.max(list.length, declaredAssetTotal(state).count);
}

/** @param {any} state @returns {number} */
function scopedAssetCount(state) {
  var list = state && Array.isArray(state.assets) ? state.assets : [];
  var count = 0;
  list.forEach(function (/** @type {any} */ asset) {
    if (!asset) return;
    if (projectScope.assetInScope(state || {}, asset)) count += 1;
  });
  var declared = declaredAssetTotal(state);
  var project = normalizeScopeProject(state && state.activeProject);
  var unfilteredProjectTotal = declared.kind === "all" && declared.project === project ? declared.count : 0;
  var totals = state && state.assetsProjectTotals && typeof state.assetsProjectTotals === "object" ? state.assetsProjectTotals : null;
  var cached = totals && typeof totals[project] === "number" && Number.isFinite(totals[project])
    ? Math.max(0, Math.floor(totals[project]))
    : 0;
  return Math.max(count, unfilteredProjectTotal, cached);
}

/** @param {any} state @returns {number} */
function specialistCount(state) {
  if (state && Array.isArray(state.workerDetails) && state.workerDetails.length) return state.workerDetails.length;
  return state && Array.isArray(state.activeWorkers) ? state.activeWorkers.length : 0;
}

/**
 * Build the framed Studio header card.
 * @param {any} host
 * @param {any} state
 * @param {any} layout
 * @returns {any}
 */
function buildStudioHeader(host, state, layout) {
  var lay = layout && typeof layout === "object" ? layout : {};
  var st = state && typeof state === "object" ? state : {};
  var summary = st.brandSummary && typeof st.brandSummary === "object" ? st.brandSummary : {};
  var subtitle = lay.isCompact
    ? null
    : ui.text(safeT(host, "studio.subtitle", "Preview deliverables, compare versions, browse assets, steer the agency team."), {
        key: "studio-subtitle", size: 12, color: "text-weak"
      });
  var brandName = summary.brandName ? String(summary.brandName) : "";
  /** @type {any[]} */
  var titleRowChildren = [
    ui.text(safeT(host, "studio.title", "OC-Media Studio"), {
      key: "studio-title",
      size: lay.isCompact ? 14 : 16,
      weight: "semibold",
      color: "text-strong"
    })
  ];
  if (brandName) {
    titleRowChildren.push(ui.badge({ key: "studio-brand-badge", text: brandName, variant: "accent" }));
  }
  var headerProps = /** @type {any} */ ({
    key: "studio-header",
    gap: lay.isCompact ? 6 : 8,
    align: "center",
    wrap: true
  });
  var headChildren = [
    ui.col({ key: "studio-header-col", gap: 2, grow: 1, shrink: true, minW: 0 }, [
      ui.row({ key: "studio-title-row", gap: 6, align: "center", wrap: true }, titleRowChildren)
    ]),
    ui.row({ key: "studio-header-actions", gap: 6, align: "center", wrap: true }, [
      ui.badge({
        key: "studio-effort-badge",
        text: safeT(host, "pill.effort", "Effort: {{mode}}", { mode: effortLabel(host, st.effortMode) }),
        variant: "accent"
      }),
      ui.button({
        key: "studio-refresh",
        text: safeT(host, "status.refresh", "Refresh"),
        icon: "refresh",
        size: "small",
        variant: "ghost",
        loading: Boolean(st.loading),
        onPress: async function () {
          if (host && typeof host.refresh === "function") {
            await host.refresh(String(lay.sessionId || ""), String(lay.directory || ""));
          }
        }
      })
    ])
  ];
  /** @type {any[]} */
  var cardChildren = [ui.row(headerProps, headChildren)];
  if (subtitle) cardChildren.push(subtitle);
  var workers = st.activeWorkers && st.activeWorkers.length ? st.activeWorkers.length : 0;
  if (workers > 0 && typeof ui.progressBar === "function") {
    cardChildren.push(ui.progressBar({
      key: "studio-header-progress",
      indeterminate: true,
      label: safeT(host, "worker.active", "{{count}} active", { count: workers })
    }));
  }
  return ui.col({
    key: "studio-header-card",
    fill: "surface-1",
    border: "border-weak",
    radius: 10,
    pad: 10,
    gap: 6
  }, cardChildren);
}

/** @param {string} key @param {string} label @param {string} value @param {string} fill @returns {any} */
function kpiTile(key, label, value, fill) {
  return ui.col({
    key: "studio-kpi-" + key,
    fill: /** @type {any} */ (fill),
    border: "border-weak",
    radius: 8,
    pad: 6,
    gap: 2
  }, [
    ui.text(label, { key: "studio-kpi-" + key + "-label", size: 10, weight: "medium", color: "text-weak", truncate: true }),
    ui.text(value, { key: "studio-kpi-" + key + "-value", size: 15, weight: "semibold", color: "text-strong", truncate: true })
  ]);
}

/**
 * Build the compact Studio Overview KPI strip.
 * @param {any} host
 * @param {any} state
 * @param {any} layout
 * @returns {any}
 */
function buildStudioKpis(host, state, layout) {
  var st = state && typeof state === "object" ? state : {};
  var compact = Boolean(layout && layout.isCompact);
  var assets = scopedAssetCount(st);
  var projects = Array.isArray(st.projects) ? st.projects.length : 0;
  var specialists = specialistCount(st);
  return ui.box({ key: "studio-kpi-strip", cols: compact ? 2 : 4, gap: 6 }, [
    kpiTile("assets", safeT(host, "kpi.assets", "Assets"), String(assets), "surface-2"),
    kpiTile("projects", safeT(host, "kpi.projects", "Projects"), String(projects), "surface-2"),
    kpiTile(
      "specialists",
      safeT(host, "kpi.specialists", "Active specialists"),
      String(specialists),
      specialists > 0 ? "status-success-bg" : "surface-2"
    ),
    kpiTile("effort", safeT(host, "kpi.effort", "Effort"), effortLabel(host, st.effortMode), "surface-2")
  ]);
}

/**
 * Normalize local server identifiers so host slot props (`"sidecar"` / `"sidecar:local"`)
 * match `Sessions.Routed().serverId` (`"local"`).
 * @param {any} value
 * @returns {string}
 */
function normalizeServerKey(value) {
  var raw = String(value !== undefined && value !== null ? value : "").trim().toLowerCase();
  if (!raw) return "";
  if (raw === "local" || raw === "sidecar" || raw === "sidecar:local") return "local";
  return raw;
}

/**
 * Normalize workspace directories across Windows/POSIX separators and trailing slashes.
 * @param {any} value
 * @returns {string}
 */
function normalizeDirectory(value) {
  var raw = String(value !== undefined && value !== null ? value : "").trim();
  if (!raw) return "";
  var normalized = raw.replace(/\\/g, "/");
  while (normalized.length > 1 && normalized.endsWith("/") && !/^[a-zA-Z]:\/$/.test(normalized)) {
    normalized = normalized.slice(0, -1);
  }
  if (/^[a-zA-Z]:\//.test(normalized)) normalized = normalized.toLowerCase();
  return normalized;
}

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

/**
 * Check whether slot/pill props match the routed session (tolerant of local/sidecar aliases,
 * path separator differences, and child-to-root subagent session identity).
 * @param {any} routed
 * @param {any} props
 * @returns {boolean}
 */
function routesMatch(routed, props) {
  if (!routed || !props || typeof props !== "object") return Boolean(routed);
  var propSession = props.sessionId !== undefined && props.sessionId !== null ? String(props.sessionId) : "";
  if (propSession) {
    var matchesId = (routed.id && propSession === String(routed.id)) ||
      (routed.rawId && propSession === String(routed.rawId)) ||
      (routed.parentId && propSession === String(routed.parentId));
    if (!matchesId) return false;
  }
  var server = normalizeServerKey(props.server);
  var routedServer = normalizeServerKey(routed.serverId || routed.server);
  if (server && routedServer && server !== routedServer) return false;
  var directory = normalizeDirectory(props.directory);
  var routedDirectory = normalizeDirectory(routed.directory);
  if (directory && routedDirectory && directory !== routedDirectory) return false;
  return true;
}

module.exports = {
  safeT: safeT,
  effortLabel: effortLabel,
  assetTotal: assetTotal,
  scopedAssetCount: scopedAssetCount,
  specialistCount: specialistCount,
  normalizeServerKey: normalizeServerKey,
  normalizeDirectory: normalizeDirectory,
  resolveAgencySession: resolveAgencySession,
  routesMatch: routesMatch,
  buildStudioHeader: buildStudioHeader,
  buildStudioKpis: buildStudioKpis
};
