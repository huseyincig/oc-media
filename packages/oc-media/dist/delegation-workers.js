import { randomUUID } from "node:crypto";
const trackers = new WeakMap();
function trackerFor(state) {
    let tracker = trackers.get(state);
    if (!tracker) {
        tracker = { byCall: new Map(), bySession: new Map() };
        trackers.set(state, tracker);
    }
    return tracker;
}
function callIDOf(event) {
    const candidate = event.id ?? event.callID;
    return typeof candidate === "string" && candidate.trim().length > 0
        ? candidate.trim()
        : undefined;
}
function roleOf(event) {
    if (typeof event.input !== "object" || event.input === null || Array.isArray(event.input)) {
        return undefined;
    }
    const agent = event.input.agent;
    return typeof agent === "string" && agent.trim().length > 0 ? agent.trim() : undefined;
}
function safeCall(action) {
    if (!action)
        return;
    try {
        action();
    }
    catch {
        // Worker tracking is observability only; it must never fail the call.
    }
}
function taskSummaryOf(input) {
    if (typeof input !== "object" || input === null || Array.isArray(input))
        return undefined;
    const record = input;
    for (const key of ["description", "task", "prompt"]) {
        const value = record[key];
        if (typeof value === "string" && value.trim().length > 0) {
            return value.trim().slice(0, 200);
        }
    }
    return undefined;
}
/** Builds a unique worker key so parallel same-role workers never collapse. */
export function createWorkerKey(agent, _childSessionID, callID) {
    const unique = typeof callID === "string" && callID.trim().length > 0
        ? callID.trim()
        : randomUUID();
    return `${agent}:${unique}`;
}
/** Records an active delegated worker and remembers its call for `execute.after`. */
export function trackDelegatedWorker(effortState, event, agent, childSessionID) {
    const sessionID = typeof event.sessionID === "string" ? event.sessionID : "";
    if (sessionID.length === 0)
        return undefined;
    const callID = callIDOf(event);
    const workerKey = createWorkerKey(agent, childSessionID, callID);
    const state = effortState;
    const startedAt = new Date().toISOString();
    let tracked = false;
    try {
        if (typeof state.addWorker === "function") {
            state.addWorker(sessionID, workerKey);
            tracked = true;
        }
        else if (typeof state.trackWorker === "function") {
            state.trackWorker(sessionID, workerKey);
            tracked = true;
        }
    }
    catch {
        return undefined;
    }
    const hasDetailHooks = typeof state.upsertWorkerDetail === "function" ||
        typeof state.recordActivity === "function";
    if (!tracked && !hasDetailHooks)
        return workerKey;
    const tracker = trackerFor(effortState);
    const entry = {
        sessionID,
        workerKey,
        agent,
        startedAt,
        ...(childSessionID ? { childSessionID } : {}),
    };
    const list = tracker.bySession.get(sessionID) ?? [];
    if (callID) {
        const callKey = `${sessionID}:${callID}`;
        entry.callKey = callKey;
        tracker.byCall.set(callKey, entry);
    }
    list.push(entry);
    tracker.bySession.set(sessionID, list);
    const taskSummary = taskSummaryOf(event.input);
    safeCall(typeof state.upsertWorkerDetail === "function"
        ? () => state.upsertWorkerDetail(sessionID, {
            id: workerKey,
            roleId: agent,
            label: agent,
            status: "running",
            ...(childSessionID ? { childSessionID } : {}),
            startedAt,
            ...(taskSummary ? { taskSummary } : {}),
        })
        : undefined);
    safeCall(typeof state.recordActivity === "function"
        ? () => state.recordActivity(sessionID, {
            kind: "delegation",
            label: `Delegated to ${agent}`,
            roleId: agent,
            status: "running",
            timestamp: startedAt,
        })
        : undefined);
    return workerKey;
}
function removeEntry(list, entry) {
    const index = list.indexOf(entry);
    if (index >= 0)
        list.splice(index, 1);
}
/** Removes the tracked worker for a completed or failed delegated call. */
export function releaseDelegatedWorker(effortState, event) {
    const sessionID = typeof event.sessionID === "string" ? event.sessionID : "";
    if (sessionID.length === 0)
        return undefined;
    const tracker = trackers.get(effortState);
    if (!tracker)
        return undefined;
    const callID = callIDOf(event);
    const sessionList = tracker.bySession.get(sessionID);
    let entry;
    if (callID) {
        const callKey = `${sessionID}:${callID}`;
        entry = tracker.byCall.get(callKey);
        if (entry)
            tracker.byCall.delete(callKey);
    }
    else if (sessionList && sessionList.length > 0) {
        const role = roleOf(event);
        entry = role
            ? sessionList.find((candidate) => candidate.agent === role)
            : sessionList[0];
        if (entry?.callKey)
            tracker.byCall.delete(entry.callKey);
    }
    if (!entry)
        return undefined;
    if (sessionList) {
        removeEntry(sessionList, entry);
        if (sessionList.length === 0)
            tracker.bySession.delete(sessionID);
    }
    const state = effortState;
    safeCall(typeof state.removeWorker === "function"
        ? () => state.removeWorker(entry.sessionID, entry.workerKey)
        : undefined);
    safeCall(typeof state.removeWorkerDetail === "function"
        ? () => state.removeWorkerDetail(entry.sessionID, entry.workerKey)
        : undefined);
    const failed = event.status === "error";
    safeCall(typeof state.recordActivity === "function"
        ? () => state.recordActivity(entry.sessionID, {
            kind: "delegation",
            label: `${failed ? "Delegation failed" : "Delegation completed"}: ${entry.agent}`,
            roleId: entry.agent,
            status: failed ? "failed" : "completed",
            timestamp: new Date().toISOString(),
        })
        : undefined);
    return entry.workerKey;
}
//# sourceMappingURL=delegation-workers.js.map