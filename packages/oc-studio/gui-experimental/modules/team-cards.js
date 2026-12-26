"use strict";

// Framed card primitives and shared Team command-center helpers. Keeps
// section styling, worker normalization and translation fallbacks consistent
// across the Team views while staying pure CommonJS (contract 1.23).

var ui = require("@opencode/ui");
var teamSessions = require("./team-sessions.js");

/**
 * @param {string} key
 * @param {any[]} children
 * @param {any} [extra]
 * @returns {any}
 */
function card(key, children, extra) {
  /** @type {any} */
  var props = {
    key: key,
    fill: "surface-1",
    border: "border-weak",
    radius: 10,
    pad: 10,
    gap: 8,
    w: "full",
    minW: 0,
    clip: true
  };
  if (extra && typeof extra === "object") {
    Object.keys(extra).forEach(function (/** @type {string} */ name) { props[name] = extra[name]; });
  }
  return ui.col(props, children);
}

/**
 * @param {string} key
 * @param {any[]} children
 * @param {any} [extra]
 * @returns {any}
 */
function miniCard(key, children, extra) {
  /** @type {any} */
  var props = {
    key: key,
    fill: "surface-2",
    border: "border-weak",
    radius: 8,
    pad: 8,
    w: "full",
    minW: 0,
    clip: true
  };
  if (extra && typeof extra === "object") {
    Object.keys(extra).forEach(function (/** @type {string} */ name) { props[name] = extra[name]; });
  }
  return ui.col(props, children);
}

/**
 * @param {string} key
 * @param {number} cols
 * @param {any[]} children
 * @returns {any}
 */
function grid(key, cols, children) {
  return ui.box({ key: key, cols: cols, gap: 6, w: "full", minW: 0 }, children);
}

/**
 * @param {any} host
 * @param {string} key
 * @param {string} fallback
 * @param {any} [args]
 * @returns {string}
 */
function tr(host, key, fallback, args) {
  var text = fallback !== undefined ? String(fallback) : String(key || "");
  try {
    var raw = host && typeof host.t === "function"
      ? String(args === undefined ? host.t(key) : host.t(key, args))
      : "";
    if (raw && raw !== key) text = raw;
  } catch (ignored) { /* fall back to English */ }
  if (!args || typeof args !== "object") return text;
  return text.replace(/\{\{(\w+)\}\}/g, function (/** @type {string} */ _match, /** @type {string} */ name) {
    return Object.prototype.hasOwnProperty.call(args, name) ? String(args[name]) : "{{" + name + "}}";
  });
}

/** @param {any} host @returns {void} */
function safeFire(host) {
  try { if (host && typeof host.fire === "function") host.fire(); } catch (ignored) { /* disposed host */ }
}

/**
 * Rune overflow rule: a truncating text always sits in its own shrinkable,
 * clipped box, never directly inside a row.
 * @param {string} key @param {string} text @param {any} [textProps] @param {any} [boxProps] @returns {any}
 */
function clippedText(key, text, textProps, boxProps) {
  return ui.box(Object.assign({ key: key + "-box", grow: 1, shrink: true, minW: 0, clip: true }, boxProps), [
    ui.text(text, Object.assign({ key: key, truncate: true }, textProps))
  ]);
}

/** @param {any} text @param {number} max @returns {string} */
function capText(text, max) {
  var value = String(text || "");
  return value.length > max ? value.slice(0, max - 1) + "…" : value;
}

/**
 * Collapsible card. The body is only built while open; the choice is kept in
 * state.teamSections.
 * @param {any} host
 * @param {any} state
 * @param {{ key: string, sectionId: string, icon: string, title: string, badgeText?: string, badgeVariant?: "accent" | "success" | "warning" | "subtle", defaultOpen?: boolean, renderBody: () => any[] }} opts
 * @returns {any}
 */
function disclosureCard(host, state, opts) {
  var chosen = state.teamSections ? state.teamSections[opts.sectionId] : undefined;
  var open = typeof chosen === "boolean" ? chosen : Boolean(opts.defaultOpen);
  var key = opts.key;
  var head = ui.row({
    key: key + "-head", role: "button", focusable: true, cursor: "pointer", hover: "surface-hover", radius: 6,
    justify: "between", align: "center", gap: 6, w: "full", minW: 0, label: opts.title,
    onPress: function () {
      var next = Object.assign({}, state.teamSections);
      next[opts.sectionId] = !open;
      state.teamSections = next;
      safeFire(host);
    }
  }, [
    ui.row({ key: key + "-head-main", gap: 6, align: "center", grow: 1, shrink: true, minW: 0 }, [
      ui.icon(open ? "chevron-down" : "chevron-right", { key: key + "-chevron", size: 14, color: "text-weak" }),
      ui.icon(opts.icon, { key: key + "-icon", size: 14 }),
      clippedText(key + "-title", opts.title, { size: 13, weight: "semibold", color: "text-strong" })
    ]),
    opts.badgeText ? ui.badge({ key: key + "-badge", text: opts.badgeText, variant: opts.badgeVariant || "subtle" }) : null
  ]);
  return card(key, [head].concat(open ? opts.renderBody() : []));
}

/**
 * @param {any} value
 * @param {number} min
 * @param {number} max
 * @param {number} fallback
 * @returns {number}
 */
function clampNumber(value, min, max, fallback) {
  var n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) n = fallback;
  return Math.max(min, Math.min(max, n));
}

/**
 * Parse a real ISO/epoch timestamp into epoch ms. Returns NaN when missing.
 * @param {any} value
 * @returns {number}
 */
function parseTimestamp(value) {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) return value;
  var text = typeof value === "string" ? value.trim() : "";
  if (!text) return NaN;
  var parsed = Date.parse(text);
  return typeof parsed === "number" && Number.isFinite(parsed) ? parsed : NaN;
}

/**
 * @param {number} ms
 * @returns {string}
 */
function formatDuration(ms) {
  if (typeof ms !== "number" || !Number.isFinite(ms) || ms <= 0) return "";
  var total = Math.round(ms);
  if (total < 1000) return total + "ms";
  var seconds = total / 1000;
  if (seconds < 60) {
    var rounded = Math.round(seconds * 10) / 10;
    if (rounded < 60) return rounded + "s";
  }
  var mins = Math.floor(seconds / 60);
  var rem = Math.round(seconds - mins * 60);
  if (rem === 60) { mins += 1; rem = 0; }
  if (mins < 60) return mins + "m" + (rem ? " " + rem + "s" : "");
  var hours = Math.floor(mins / 60);
  var remMin = mins - hours * 60;
  return hours + "h" + (remMin ? " " + remMin + "m" : "");
}

/**
 * @param {any} status
 * @param {any} [worker]
 * @returns {"running" | "completed" | "failed" | "idle"}
 */
function workerPhase(status, worker) {
  if (worker && (worker.error || worker.failed === true)) return "failed";
  var lower = String(status || "").toLowerCase();
  if (/error|fail|block|cancel|attention|interrupt|denied|timeout/.test(lower)) return "failed";
  if (/done|complete|pass|success|finish|closed|resolved|\bok\b/.test(lower)) return "completed";
  // A stalled worker is nudged but still running; its warning comes from `health`.
  if (/active|running|working|progress|busy|start|queued|delegat|pending|waiting|review|qa|validat|stalled/.test(lower)) return "running";
  return "idle";
}

/**
 * Semantic appearance for a worker phase across graph nodes and pills.
 * @param {string} phase
 * @returns {any}
 */
function phaseAppearance(phase) {
  if (phase === "running") {
    return { fill: "accent-subtle", border: "accent", dot: "accent", edge: "accent", badge: "accent", icon: "status-active" };
  }
  if (phase === "completed") {
    return { fill: "status-success-bg", border: "status-success", dot: "status-success", edge: "status-success", badge: "success", icon: "circle-check" };
  }
  if (phase === "failed") {
    return { fill: "status-danger-bg", border: "status-danger", dot: "status-danger", edge: "status-danger", badge: "danger", icon: "circle-x" };
  }
  return { fill: "surface-2", border: "border-weak", dot: "icon-weaker", edge: "border-base", badge: "subtle", icon: "clock" };
}

/**
 * Compact value formatter for live worker character counters (12.4k, 1.2M).
 * @param {number} value
 * @returns {string}
 */
function formatCharCount(value) {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return "";
  if (value >= 1000000) return String(Math.round(value / 100000) / 10) + "M";
  if (value >= 1000) return String(Math.round(value / 100) / 10) + "k";
  return String(Math.round(value));
}

/**
 * Normalize additive WorkerWatchdog telemetry fields without inventing zeros.
 * @param {any} worker
 * @returns {{ phase: string, health: string, stallReason: string, reasoningChars: number, outputChars: number, toolCount: number, lastTool: string, lastEventAt: string, signal: string, present: boolean }}
 */
function telemetryOf(worker) {
  var item = worker && typeof worker === "object" ? worker : {};
  var phase = typeof item.telemetryPhase === "string"
    ? item.telemetryPhase.trim()
    : (typeof item.phase === "string" && !/^(running|completed|failed)$/.test(item.phase.trim().toLowerCase()) ? item.phase.trim() : "");
  var health = typeof item.health === "string" ? item.health.trim() : "";
  var stallReason = typeof item.stallReason === "string" ? item.stallReason.trim() : "";
  var reasoningChars = typeof item.reasoningChars === "number" && Number.isFinite(item.reasoningChars) && item.reasoningChars > 0 ? item.reasoningChars : 0;
  var outputChars = typeof item.outputChars === "number" && Number.isFinite(item.outputChars) && item.outputChars > 0 ? item.outputChars : 0;
  var toolCount = typeof item.toolCount === "number" && Number.isFinite(item.toolCount) && item.toolCount > 0 ? item.toolCount : 0;
  var lastTool = typeof item.lastTool === "string" ? item.lastTool.trim() : "";
  var lastEventAt = typeof item.lastEventAt === "string"
    ? item.lastEventAt.trim()
    : (typeof item.lastEventAt === "number" && Number.isFinite(item.lastEventAt) && item.lastEventAt > 0 ? String(item.lastEventAt) : "");
  var healthLower = health.toLowerCase();
  var statusLower = String(item.status || item.state || "").toLowerCase();
  var signal = "";
  if (/^interrupted/.test(healthLower) || /^interrupted/.test(statusLower)) signal = "interrupted";
  else if (healthLower === "loop_detected" || statusLower === "loop_detected" || statusLower === "loop") signal = "loop";
  else if (/^stalled/.test(healthLower) || /^stalled/.test(statusLower)) signal = "stalled";
  var present = Boolean(phase || signal || stallReason || reasoningChars > 0 || outputChars > 0 || toolCount > 0 || lastTool || lastEventAt);
  return {
    phase: phase, health: health, stallReason: stallReason,
    reasoningChars: reasoningChars, outputChars: outputChars, toolCount: toolCount,
    lastTool: lastTool, lastEventAt: lastEventAt, signal: signal, present: present
  };
}

/**
 * Compact live status row for a worker card: phase, counters, watchdog health
 * badge and short stall reason. Returns null when no telemetry is present.
 * @param {any} host
 * @param {any} worker
 * @param {number} index
 * @returns {any}
 */
function workerTelemetryRow(host, worker, index) {
  var t = telemetryOf(worker);
  if (!t.present) return null;
  /** @type {any[]} */
  var rows = [];
  /** @type {string[]} */
  var parts = [];
  var phaseLower = t.phase.toLowerCase();
  var toolShown = false;
  if (t.phase && phaseLower !== "idle") {
    if (phaseLower === "tool" && t.lastTool) {
      parts.push(tr(host, "team.worker.tool", "tool: {{tool}}", { tool: t.lastTool }));
      toolShown = true;
    } else {
      parts.push(tr(host, "team.worker.phase." + phaseLower, t.phase));
    }
  }
  if (t.lastTool && !toolShown) parts.push(tr(host, "team.worker.tool", "tool: {{tool}}", { tool: t.lastTool }));
  if (t.toolCount > 0) parts.push(tr(host, "team.worker.tools", "{{count}} tools", { count: t.toolCount }));
  if (t.reasoningChars > 0) parts.push(tr(host, "team.worker.chars", "{{count}} chars", { count: formatCharCount(t.reasoningChars) }));
  if (t.outputChars > 0) parts.push(tr(host, "team.worker.output", "{{count}} output", { count: formatCharCount(t.outputChars) }));
  if (parts.length) {
    var live = parts.join(" · ");
    rows.push(ui.box({ key: "worker-live-box-" + index, shrink: true, minW: 0, clip: true }, [ui.badge({
      key: "worker-live-" + index, text: capText(live, 56), help: live,
      variant: t.signal === "interrupted" ? "danger" : t.signal ? "warning" : "subtle"
    })]));
  }
  if (t.signal) {
    var label = t.signal === "interrupted"
      ? tr(host, "team.worker.interrupted", "Interrupted")
      : t.signal === "loop"
        ? tr(host, "team.worker.loopDetected", "Loop detected")
        : tr(host, "team.worker.stalled", "Stalled");
    rows.push(ui.badge({
      key: "worker-health-" + index, text: label,
      variant: t.signal === "interrupted" ? "danger" : "warning", icon: "warning"
    }));
  }
  if (t.stallReason) {
    var reason = t.stallReason.length > 120 ? t.stallReason.slice(0, 119).trim() + "…" : t.stallReason;
    rows.push(clippedText("worker-stall-reason-" + index, reason, { size: 11, color: "text-weak", selectable: true, help: t.stallReason }, { w: "full", grow: 0 }));
  }
  if (t.lastEventAt) {
    rows.push(clippedText("worker-last-event-" + index, tr(host, "team.worker.lastEvent", "last event {{time}}", { time: t.lastEventAt }),
      { size: 10, mono: true, color: "text-weak", selectable: true }, { w: "full", grow: 0 }));
  }
  if (!rows.length) return null;
  return ui.row({ key: "worker-telemetry-" + index, gap: 4, align: "center", wrap: true, w: "full", minW: 0 }, rows);
}

/**
 * Merge real worker rows from workerDetails, workerHistory and activeWorkers,
 * then reconcile against live Sessions when a host is provided.
 * @param {any} state
 * @param {any} [host]
 * @param {string} [sessionId]
 * @returns {any[]}
 */
function mergeWorkers(state, host, sessionId) {
  /** @type {any[]} */
  var out = [];
  /** @type {Record<string, number>} */
  var seen = {};
  /** @param {any} entry @param {string} source @returns {void} */
  function addRow(entry, source) {
    var item = entry && typeof entry === "object" ? entry : { id: String(entry || ""), label: String(entry || "") };
    var id = String(item.id || item.workerId || item.sessionId || item.roleId || item.role || item.label || "").trim();
    var label = String(item.label || item.name || item.title || id || "").trim();
    if (!id && !label) return;
    var dedupe = id || label;
    if (seen[dedupe]) return;
    seen[dedupe] = 1;
    // Retired watchdog fallback rows; marked seen so a later bare id cannot revive them.
    if (String(item.status || item.state || "").toLowerCase() === "superseded") return;
    var roleId = String(item.roleId || item.role || item.agent || "").trim();
    var status = String(item.status || item.state || "active");
    var startedAt = String(item.startedAt || item.updatedAt || item.lastActivityAt || "");
    var endedAt = String(item.endedAt || item.finishedAt || "");
    var updatedAt = String(item.updatedAt || item.lastActivityAt || item.startedAt || "");
    var durationMs = typeof item.durationMs === "number" && Number.isFinite(item.durationMs) && item.durationMs >= 0
      ? Math.round(item.durationMs) : 0;
    var telemetry = telemetryOf(item);
    var lifecyclePhase = workerPhase(status, item);
    var row = {
      id: id || label,
      label: item.seatLabel || label || id,
      seatLabel: item.seatLabel, seatRound: item.seatRound, seatLens: item.seatLens,
      roleId: roleId,
      role: roleId,
      status: status,
      phase: lifecyclePhase,
      telemetryPhase: telemetry.phase,
      health: telemetry.health,
      stallReason: telemetry.stallReason,
      reasoningChars: telemetry.reasoningChars,
      outputChars: telemetry.outputChars,
      toolCount: telemetry.toolCount,
      lastTool: telemetry.lastTool,
      lastEventAt: telemetry.lastEventAt,
      model: String(item.model || ""),
      variant: String(item.variant || item.modelVariant || ""),
      effort: String(item.effort || item.effortMode || ""),
      task: String(item.taskSummary || item.task || item.description || item.detail || ""),
      childSessionId: String(item.childSessionId || item.childSessionID || item.sessionId || ""),
      startedAt: startedAt,
      endedAt: endedAt,
      updatedAt: updatedAt,
      durationMs: durationMs,
      parentId: String(item.parentId || item.parentID || ""),
      path: String(item.path || item.assetPath || ""),
      source: source,
      raw: item
    };
    out.push(row);
  }
  (Array.isArray(state && state.workerDetails) ? state.workerDetails : []).forEach(function (/** @type {any} */ row) { addRow(row, "details"); });
  (Array.isArray(state && state.workerHistory) ? state.workerHistory : []).forEach(function (/** @type {any} */ row) { addRow(row, "history"); });
  (Array.isArray(state && state.activeWorkers) ? state.activeWorkers : []).forEach(function (/** @type {any} */ row) { addRow(row, "active"); });
  if (host) teamSessions.reconcileWorkers(out, host, state, sessionId);
  return out;
}

/** @param {any} worker @returns {number} */
function durationFor(worker) {
  if (!worker) return 0;
  if (typeof worker.durationMs === "number" && Number.isFinite(worker.durationMs) && worker.durationMs > 0) {
    return Math.round(worker.durationMs);
  }
  var start = parseTimestamp(worker.startedAt);
  var end = parseTimestamp(worker.endedAt || worker.updatedAt);
  if (Number.isFinite(start) && Number.isFinite(end) && end > start) return Math.round(end - start);
  return 0;
}

/** @param {any} host @param {string} childId @returns {any} */
function openSubagent(host, childId) {
  if (!childId) return null;
  if (host && typeof host.openSubagentSession === "function") {
    try { return host.openSubagentSession(childId); } catch (ignored) { /* fall through */ }
  }
  try {
    var tabs = host && typeof host.svc === "function" ? host.svc("Tabs") : null;
    if (tabs && typeof tabs.Open === "function") return tabs.Open({ sessionId: childId, focus: true });
  } catch (ignored) { /* Tabs unavailable */ }
  return null;
}

/** @param {any} host @param {string} workerId @param {string} label @returns {any} */
function openInspect(host, workerId, label) {
  if (!host || typeof host.openInspect !== "function") return null;
  try {
    return host.openInspect({ kind: "worker", workerId: String(workerId || ""), label: String(label || workerId || "") });
  } catch (ignored) { return null; }
}

/** @param {any} state @returns {"overview" | "graph" | "timeline" | "queue"} */
function teamViewOf(state) {
  var value = String(state && state.teamView ? state.teamView : "overview").toLowerCase();
  if (value === "graph" || value === "timeline" || value === "queue") return value;
  return "overview";
}

/**
 * Segmented Overview | Graph | Timeline | Queue switcher stored on state.teamView.
 * @param {any} host @param {any} state @param {any} [layout] @returns {any}
 */
function viewSwitcher(host, state, layout) {
  /** @type {any} */
  var props = {
    key: "team-view-switcher",
    value: teamViewOf(state),
    label: tr(host, "team.view.label", "Team view"),
    showLabels: true,
    items: [
      { id: "overview", label: tr(host, "team.view.overview", "Overview"), icon: "brain" },
      { id: "graph", label: tr(host, "team.view.graph", "Graph"), icon: "branch" },
      { id: "timeline", label: tr(host, "team.view.timeline", "Timeline"), icon: "clock" },
      { id: "queue", label: tr(host, "team.view.queue", "Queue"), icon: "task" }
    ],
    onChange: function (/** @type {any} */ event) {
      var next = event && event.value ? String(event.value).toLowerCase() : "overview";
      state.teamView = next === "graph" || next === "timeline" || next === "queue" ? next : "overview";
      safeFire(host);
    }
  };
  if (layout && (layout.isCompact || layout.width < 440)) {
    props.w = "full";
    // Four labels only fit a narrow sidebar without their icons.
    props.items.forEach(function (/** @type {any} */ item) { delete item.icon; });
  }
  return ui.segmented(props);
}

module.exports = {
  card: card,
  miniCard: miniCard,
  grid: grid,
  clippedText: clippedText,
  capText: capText,
  disclosureCard: disclosureCard,
  tr: tr,
  safeFire: safeFire,
  clampNumber: clampNumber,
  parseTimestamp: parseTimestamp,
  formatDuration: formatDuration,
  workerPhase: workerPhase,
  phaseAppearance: phaseAppearance,
  formatCharCount: formatCharCount,
  telemetryOf: telemetryOf,
  workerTelemetryRow: workerTelemetryRow,
  mergeWorkers: mergeWorkers,
  sessionContext: teamSessions.sessionContext,
  durationFor: durationFor,
  openSubagent: openSubagent,
  openInspect: openInspect,
  teamViewOf: teamViewOf,
  viewSwitcher: viewSwitcher
};
