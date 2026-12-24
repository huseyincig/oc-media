import { randomUUID } from "node:crypto";
/** Maximum activity entries retained per session (newest first). */
export const MAX_ACTIVITY_ENTRIES = 50;
const ACTIVITY_KINDS = new Set([
    "delegation",
    "preview",
    "export",
    "effort",
]);
function nonEmpty(value) {
    return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}
function normalizeWorkerDetail(input) {
    if (!input || typeof input !== "object")
        return undefined;
    const id = nonEmpty(input.id);
    if (!id)
        return undefined;
    const roleId = nonEmpty(input.roleId) ?? id;
    const childSessionID = nonEmpty(input.childSessionID);
    const startedAt = nonEmpty(input.startedAt);
    const taskSummary = nonEmpty(input.taskSummary);
    return {
        id,
        roleId,
        label: nonEmpty(input.label) ?? roleId,
        status: nonEmpty(input.status) ?? "running",
        ...(childSessionID ? { childSessionID } : {}),
        ...(startedAt ? { startedAt } : {}),
        ...(taskSummary ? { taskSummary } : {}),
    };
}
function normalizeActivity(input) {
    if (!input || typeof input !== "object")
        return undefined;
    const kind = nonEmpty(input.kind);
    if (!kind || !ACTIVITY_KINDS.has(kind))
        return undefined;
    const path = nonEmpty(input.path);
    const roleId = nonEmpty(input.roleId);
    const status = nonEmpty(input.status);
    return {
        id: nonEmpty(input.id) ?? randomUUID(),
        kind: kind,
        label: nonEmpty(input.label) ?? kind,
        ...(path ? { path } : {}),
        ...(roleId ? { roleId } : {}),
        ...(status ? { status } : {}),
        timestamp: nonEmpty(input.timestamp) ?? new Date().toISOString(),
    };
}
/**
 * Bounded per-session worker detail and activity tracking. Worker details are
 * keyed by worker id; activity is newest first and capped at
 * {@link MAX_ACTIVITY_ENTRIES} entries per session.
 */
export class WorkerActivityTracker {
    details = new Map();
    activity = new Map();
    upsertDetail(sessionID, input) {
        const detail = normalizeWorkerDetail(input);
        if (!detail)
            return this.getDetails(sessionID);
        let session = this.details.get(sessionID);
        if (!session) {
            session = new Map();
            this.details.set(sessionID, session);
        }
        session.set(detail.id, detail);
        return this.getDetails(sessionID);
    }
    removeDetail(sessionID, workerID) {
        const id = nonEmpty(workerID);
        const session = this.details.get(sessionID);
        if (id && session) {
            session.delete(id);
            if (session.size === 0)
                this.details.delete(sessionID);
        }
        return this.getDetails(sessionID);
    }
    getDetails(sessionID) {
        const session = this.details.get(sessionID);
        return session ? [...session.values()].map((detail) => ({ ...detail })) : [];
    }
    record(sessionID, input) {
        const entry = normalizeActivity(input);
        if (!entry)
            return this.getActivity(sessionID);
        const next = [entry, ...(this.activity.get(sessionID) ?? [])].slice(0, MAX_ACTIVITY_ENTRIES);
        this.activity.set(sessionID, next);
        return [...next];
    }
    getActivity(sessionID) {
        return [...(this.activity.get(sessionID) ?? [])];
    }
    clearDetails(sessionID) {
        this.details.delete(sessionID);
    }
    clearSession(sessionID) {
        this.details.delete(sessionID);
        this.activity.delete(sessionID);
    }
}
//# sourceMappingURL=worker-activity.js.map