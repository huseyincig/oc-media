"use strict";

// Live OpenCode Sessions reconciliation for Team workers, Workflow Graph and
// Gantt timeline. Pure CommonJS, Rune contract 1.23.

var sessionResolve = require("../shell/session-resolve.js");

/** @param {any} host @returns {any} */
function sessionsService(host) {
  try { return host && typeof host.svc === "function" ? host.svc("Sessions") : null; } catch (ignored) { return null; }
}

/** @param {any} sessions @param {string} id @returns {any} */
function sessionGet(sessions, id) {
  if (!sessions || !id || typeof sessions.Get !== "function") return null;
  try {
    var value = sessions.Get(String(id));
    return value && typeof value === "object" ? value : null;
  } catch (ignored) { return null; }
}

/** @param {any} sessions @returns {any} */
function sessionRouted(sessions) {
  if (!sessions || typeof sessions.Routed !== "function") return null;
  try {
    var value = sessions.Routed();
    return value && typeof value === "object" ? value : null;
  } catch (ignored) { return null; }
}

/** @param {any} sessions @returns {any[]} */
function openSessions(sessions) {
  if (!sessions || typeof sessions.Open !== "function") return [];
  /** @type {any} */
  var raw = null;
  try { raw = sessions.Open(); } catch (ignored) { return []; }
  if (!raw) return [];
  if (Array.isArray(raw)) return raw.filter(function (/** @type {any} */ item) { return item && typeof item === "object"; });
  if (typeof raw === "object") {
    if (Array.isArray(raw.sessions)) return raw.sessions.filter(function (/** @type {any} */ item) { return item && typeof item === "object"; });
    if (typeof Symbol !== "undefined" && typeof raw[Symbol.iterator] === "function") {
      try {
        var list = [];
        var iterator = raw[Symbol.iterator]();
        for (var step = iterator.next(); !step.done; step = iterator.next()) {
          if (step.value && typeof step.value === "object") list.push(step.value);
        }
        return list;
      } catch (ignored) { /* fall through to map values */ }
    }
    return Object.keys(raw).map(function (/** @type {string} */ key) { return raw[key]; })
      .filter(function (/** @type {any} */ item) { return item && typeof item === "object"; });
  }
  return [];
}

/** @param {any} session @returns {string} */
function sessionStartedAt(session) {
  if (!session) return "";
  return String(session.startedAt || session.createdAt || "");
}

/**
 * Resolve the active campaign root, its live session record and tri-state busy.
 * @param {any} host
 * @param {string} [sessionId]
 * @param {any} [state]
 * @returns {{ sessions: any, rootId: string, rootSession: any, rootSessionFound: boolean, rootBusy: boolean | null }}
 */
function sessionContext(host, sessionId, state) {
  var sessions = sessionsService(host);
  var candidate = String(sessionId || (state && state.sessionId) || "").trim();
  var resolved = null;
  try { resolved = sessionResolve.resolveAgencySession(host && host.svc, candidate || null); } catch (ignored) { resolved = null; }
  var rootId = resolved && resolved.id ? String(resolved.id) : candidate;
  var rootSession = rootId ? sessionGet(sessions, rootId) : null;
  if (!rootSession) {
    var routed = sessionRouted(sessions);
    if (routed && (!rootId || String(routed.id || "") === rootId)) {
      rootSession = routed;
      if (!rootId && routed.id) rootId = String(routed.id);
    }
  }
  var rootSessionFound = Boolean(rootSession);
  var rootBusy = rootSessionFound && typeof rootSession.busy === "boolean" ? rootSession.busy === true : null;
  return {
    sessions: sessions,
    rootId: rootId,
    rootSession: rootSession,
    rootSessionFound: rootSessionFound,
    rootBusy: rootBusy
  };
}

/** @param {any} worker @returns {boolean} */
function isTerminal(worker) {
  return Boolean(worker.endedAt) ||
    /^(completed|complete|done|success|failed|failure|error|interrupted|cancelled|canceled|superseded)$/i.test(String(worker.status || ""));
}

/** @param {any} worker @returns {number} */
function recency(worker) {
  return Date.parse(String(worker.startedAt || worker.updatedAt || "")) || 0;
}

/**
 * Apply live session busy state to merged workers and append unrepresented
 * child sessions (parentId === campaign root) from Sessions.Open().
 * @param {any[]} workers merged worker rows (mutated + returned)
 * @param {any} host
 * @param {any} [state]
 * @param {string} [sessionId]
 * @returns {any[]}
 */
function reconcileWorkers(workers, host, state, sessionId) {
  var ctx = sessionContext(host, sessionId, state);
  var sessions = ctx.sessions;
  if (!sessions) return workers;
  var open = openSessions(sessions);
  /** @type {Record<string, any>} */
  var openById = {};
  open.forEach(function (/** @type {any} */ session) {
    var id = String(session.id || "").trim();
    if (id) openById[id] = session;
  });
  /** @type {Record<string, any>} */
  var existingById = {};
  /** @type {Record<string, any>} */
  var existingByChild = {};
  // A reused child session owns several rows; only its newest unfinished one can be live.
  /** @type {Record<string, any>} */
  var revivable = {};
  workers.forEach(function (/** @type {any} */ worker) {
    var id = String(worker.id || "");
    var childId = String(worker.childSessionId || "");
    if (id) existingById[id] = worker;
    if (childId) existingByChild[childId] = worker;
    var key = childId || id;
    if (!key || isTerminal(worker)) return;
    if (!revivable[key] || recency(worker) > recency(revivable[key])) revivable[key] = worker;
  });
  /** @param {any} worker @param {any} live @returns {void} */
  function markRunning(worker, live) {
    worker.phase = "running";
    worker.status = "running";
    worker.live = true;
    worker.liveRunning = true;
    if (!worker.childSessionId && live && live.id) worker.childSessionId = String(live.id);
    if (!worker.roleId && live && live.agent) { worker.roleId = String(live.agent); worker.role = worker.roleId; }
    if (!worker.model && live && live.model) worker.model = String(live.model);
    if (!worker.variant && live && live.variant) worker.variant = String(live.variant);
    if (!worker.startedAt) { var started = sessionStartedAt(live); if (started) worker.startedAt = started; }
  }
  /** @param {any} worker @param {any} live @returns {void} */
  function markCompleted(worker, live) {
    if (worker.phase === "running" || worker.phase === "active") worker.phase = "completed";
    if (worker.status === "running" || worker.status === "active" || worker.status === "stalled") worker.status = "completed";
    worker.liveRunning = false;
    if (worker.live === true) worker.live = false;
    if (live) {
      if (!worker.startedAt) { var started = sessionStartedAt(live); if (started) worker.startedAt = started; }
      if (!worker.endedAt && (live.endedAt || live.finishedAt)) worker.endedAt = String(live.endedAt || live.finishedAt);
    }
  }
  workers.forEach(function (/** @type {any} */ worker) {
    var childId = String(worker.childSessionId || "");
    if (!childId) return;
    var live = sessionGet(sessions, childId) || openById[childId] || null;
    if (live && live.busy === true) { if (revivable[childId] === worker) markRunning(worker, live); }
    else if (live && live.busy === false) markCompleted(worker, live);
  });
  open.forEach(function (/** @type {any} */ session) {
    var sid = String(session.id || "").trim();
    if (!sid) return;
    var parentId = String(session.parentId || session.parentID || "").trim();
    if (!ctx.rootId || parentId !== ctx.rootId) return;
    var existing = existingByChild[sid] || existingById[sid] || null;
    if (existing) {
      var live = sessionGet(sessions, sid) || session;
      if (live && live.busy === true) { if (revivable[sid]) markRunning(revivable[sid], live); }
      else if (live && live.busy === false) markCompleted(existing, live);
      return;
    }
    var busy = session.busy === true;
    var durationMs = typeof session.durationMs === "number" && Number.isFinite(session.durationMs) && session.durationMs > 0
      ? Math.round(session.durationMs) : 0;
    var finished = Boolean(session.endedAt || session.finishedAt || durationMs > 0);
    var phase = busy ? "running" : (finished ? "completed" : "idle");
    var roleId = String(session.agent || "");
    var startedAt = sessionStartedAt(session);
    /** @type {any} */
    var entry = {
      id: sid,
      label: String(session.title || session.agent || sid),
      roleId: roleId,
      role: roleId,
      status: phase,
      phase: phase,
      model: String(session.model || ""),
      variant: String(session.variant || ""),
      effort: String(session.effort || ""),
      task: String(session.taskSummary || session.task || ""),
      resultExcerpt: "",
      failureClass: "",
      childSessionId: sid,
      startedAt: startedAt,
      endedAt: String(session.endedAt || session.finishedAt || ""),
      updatedAt: String(session.updatedAt || session.lastActivityAt || ""),
      durationMs: durationMs,
      parentId: parentId,
      path: String(session.path || ""),
      source: "live",
      live: busy,
      liveRunning: busy,
      raw: session
    };
    workers.push(entry);
    existingById[sid] = entry;
    existingByChild[sid] = entry;
  });
  return workers;
}

module.exports = {
  sessionsService: sessionsService,
  openSessions: openSessions,
  sessionContext: sessionContext,
  reconcileWorkers: reconcileWorkers
};
