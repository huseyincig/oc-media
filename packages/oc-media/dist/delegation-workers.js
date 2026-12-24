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
/** Builds a unique worker key so parallel same-role workers never collapse. */
export function createWorkerKey(agent, childSessionID, callID) {
    if (childSessionID)
        return childSessionID;
    return `${agent}:${callID ?? randomUUID()}`;
}
/** Records an active delegated worker and remembers its call for `execute.after`. */
export function trackDelegatedWorker(effortState, event, agent, childSessionID) {
    const sessionID = typeof event.sessionID === "string" ? event.sessionID : "";
    if (sessionID.length === 0)
        return undefined;
    const callID = callIDOf(event);
    const workerKey = createWorkerKey(agent, childSessionID, callID);
    const state = effortState;
    try {
        if (typeof state.addWorker === "function") {
            state.addWorker(sessionID, workerKey);
        }
        else if (typeof state.trackWorker === "function") {
            state.trackWorker(sessionID, workerKey);
        }
        else {
            return workerKey;
        }
    }
    catch {
        return undefined;
    }
    const tracker = trackerFor(effortState);
    const entry = { sessionID, workerKey };
    const list = tracker.bySession.get(sessionID) ?? [];
    if (callID) {
        const callKey = `${sessionID}:${callID}`;
        entry.callKey = callKey;
        tracker.byCall.set(callKey, entry);
    }
    list.push(entry);
    tracker.bySession.set(sessionID, list);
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
    let entry;
    if (callID) {
        const callKey = `${sessionID}:${callID}`;
        entry = tracker.byCall.get(callKey);
        if (entry)
            tracker.byCall.delete(callKey);
    }
    else {
        entry = tracker.bySession.get(sessionID)?.shift();
        if (entry?.callKey)
            tracker.byCall.delete(entry.callKey);
    }
    if (!entry)
        return undefined;
    const list = tracker.bySession.get(sessionID);
    if (list) {
        if (callID)
            removeEntry(list, entry);
        if (list.length === 0)
            tracker.bySession.delete(sessionID);
    }
    try {
        const state = effortState;
        if (typeof state.removeWorker === "function") {
            state.removeWorker(entry.sessionID, entry.workerKey);
        }
    }
    catch {
        // Worker tracking is observability only; it must never fail the call.
    }
    return entry.workerKey;
}
//# sourceMappingURL=delegation-workers.js.map