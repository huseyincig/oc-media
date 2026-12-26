/** Types, tracker storage and pure helpers behind delegated worker tracking. */
import { randomUUID } from "node:crypto";
export const MAX_FINISHED_CHILDREN = 200;
export const trackers = new WeakMap();
export function trackerFor(state) {
    let tracker = trackers.get(state);
    if (!tracker) {
        tracker = { byCall: new Map(), bySession: new Map(), finished: new Map() };
        trackers.set(state, tracker);
    }
    return tracker;
}
export function callIDOf(event) {
    const candidate = event.id ?? event.callID;
    return typeof candidate === "string" && candidate.trim().length > 0
        ? candidate.trim()
        : undefined;
}
export function roleOf(event) {
    if (typeof event.input !== "object" || event.input === null || Array.isArray(event.input)) {
        return undefined;
    }
    const agent = event.input.agent;
    return typeof agent === "string" && agent.trim().length > 0 ? agent.trim() : undefined;
}
export function childSessionIDOf(event) {
    const direct = typeof event.childSessionID === "string" ? event.childSessionID.trim() : "";
    if (direct.length > 0)
        return direct;
    if (typeof event.input !== "object" || event.input === null || Array.isArray(event.input)) {
        return undefined;
    }
    const record = event.input;
    const fromChild = typeof record.childSessionID === "string" ? record.childSessionID.trim() : "";
    if (fromChild.length > 0)
        return fromChild;
    const fromInput = typeof record.sessionID === "string" ? record.sessionID.trim() : "";
    return fromInput.length > 0 ? fromInput : undefined;
}
export function safeCall(action) {
    if (!action)
        return;
    try {
        const result = action();
        if (result && typeof result.then === "function") {
            void result.catch(() => undefined);
        }
    }
    catch {
        // Worker tracking is observability only; it must never fail the call.
    }
}
export function normalizeTrackingOptions(value) {
    if (typeof value === "function")
        return { onWorkerChange: value };
    return value && typeof value === "object" ? value : {};
}
export function normalizeReleaseOptions(value) {
    if (typeof value === "function")
        return { onWorkerChange: value };
    return value && typeof value === "object" ? value : {};
}
export function notifyWorker(sessionID, workerId, roleId, status, callback) {
    if (typeof callback !== "function")
        return;
    safeCall(() => callback({ sessionID, workerId, roleId, status }));
}
export function taskSummaryOf(input) {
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
export function createWorkerKey(agent, childSessionID, callID) {
    const child = typeof childSessionID === "string" ? childSessionID.trim() : "";
    const call = typeof callID === "string" ? callID.trim() : "";
    const unique = [child, call].filter((part) => part.length > 0).join(":") || randomUUID();
    return `${agent}:${unique}`;
}
export function removeEntry(list, entry) {
    const index = list.indexOf(entry);
    if (index >= 0)
        list.splice(index, 1);
}
export function detailOf(effortState, entry) {
    const state = effortState;
    return state.getWorkerDetails?.(entry.sessionID).find((detail) => detail.id === entry.workerKey);
}
//# sourceMappingURL=delegation-workers-model.js.map