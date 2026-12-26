import { randomUUID } from "node:crypto";
/** Maximum activity entries retained per session (newest first). */
export const MAX_ACTIVITY_ENTRIES = 100;
/** Maximum worker history records retained per session (newest first). */
export const MAX_WORKER_HISTORY_ENTRIES = 30;
const ACTIVITY_KINDS = new Set([
    "delegation",
    "preview",
    "export",
    "effort",
    "tool",
    "qa",
]);
function nonEmpty(value) {
    return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}
function normalizeDuration(value) {
    return typeof value === "number" && Number.isFinite(value) && value >= 0
        ? Math.round(value)
        : undefined;
}
function normalizeCount(value) {
    return typeof value === "number" && Number.isFinite(value) && value >= 0
        ? Math.round(value)
        : undefined;
}
function durationBetween(startedAt, endedAt) {
    if (!startedAt || !endedAt)
        return undefined;
    const start = Date.parse(startedAt);
    const end = Date.parse(endedAt);
    if (!Number.isFinite(start) || !Number.isFinite(end))
        return undefined;
    return Math.max(0, Math.round(end - start));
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
    const endedAt = nonEmpty(input.endedAt);
    const durationMs = normalizeDuration(input.durationMs);
    const model = nonEmpty(input.model);
    const variant = nonEmpty(input.variant);
    const effort = nonEmpty(input.effort);
    const parentId = nonEmpty(input.parentId);
    const phase = nonEmpty(input.phase);
    const health = nonEmpty(input.health);
    const stallReason = nonEmpty(input.stallReason);
    const reasoningChars = normalizeCount(input.reasoningChars);
    const outputChars = normalizeCount(input.outputChars);
    const toolCount = normalizeCount(input.toolCount);
    const lastTool = nonEmpty(input.lastTool);
    const lastEventAt = nonEmpty(input.lastEventAt);
    const failureClass = nonEmpty(input.failureClass);
    const seatLabel = nonEmpty(input.seatLabel);
    const seatRound = nonEmpty(input.seatRound);
    const seatLens = nonEmpty(input.seatLens);
    const status = nonEmpty(input.status) ?? "running";
    const resultExcerpt = status === "completed" ? nonEmpty(input.resultExcerpt) : undefined;
    return {
        id,
        roleId,
        label: nonEmpty(input.label) ?? roleId,
        status,
        ...(childSessionID ? { childSessionID } : {}),
        ...(startedAt ? { startedAt } : {}),
        ...(taskSummary ? { taskSummary } : {}),
        ...(endedAt ? { endedAt } : {}),
        ...(durationMs !== undefined ? { durationMs } : {}),
        ...(model ? { model } : {}),
        ...(variant ? { variant } : {}),
        ...(effort ? { effort } : {}),
        ...(parentId ? { parentId } : {}),
        ...(phase ? { phase } : {}),
        ...(health ? { health } : {}),
        ...(stallReason ? { stallReason } : {}),
        ...(reasoningChars !== undefined ? { reasoningChars } : {}),
        ...(outputChars !== undefined ? { outputChars } : {}),
        ...(toolCount !== undefined ? { toolCount } : {}),
        ...(lastTool ? { lastTool } : {}),
        ...(lastEventAt ? { lastEventAt } : {}),
        ...(failureClass ? { failureClass } : {}),
        ...(seatLabel ? { seatLabel } : {}),
        ...(seatRound ? { seatRound } : {}),
        ...(seatLens ? { seatLens } : {}),
        ...(resultExcerpt ? { resultExcerpt } : {}),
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
    const workerId = nonEmpty(input.workerId);
    const status = nonEmpty(input.status);
    const failureClass = nonEmpty(input.failureClass);
    return {
        id: nonEmpty(input.id) ?? randomUUID(),
        kind: kind,
        label: nonEmpty(input.label) ?? kind,
        ...(path ? { path } : {}),
        ...(roleId ? { roleId } : {}),
        ...(workerId ? { workerId } : {}),
        ...(status ? { status } : {}),
        ...(failureClass ? { failureClass } : {}),
        timestamp: nonEmpty(input.timestamp) ?? new Date().toISOString(),
    };
}
function mergePatch(base, patch) {
    const merged = { ...base };
    if (patch && typeof patch === "object") {
        for (const [key, value] of Object.entries(patch)) {
            if (value !== undefined)
                merged[key] = value;
        }
    }
    return merged;
}
/**
 * Bounded per-session worker detail, history and activity tracking. Worker
 * details are keyed by worker id; activity and worker history are newest first
 * and capped per session.
 */
export class WorkerActivityTracker {
    details = new Map();
    activity = new Map();
    history = new Map();
    recordHistory(sessionID, detail) {
        const current = this.history.get(sessionID) ?? [];
        const next = [detail, ...current.filter((entry) => entry.id !== detail.id)].slice(0, MAX_WORKER_HISTORY_ENTRIES);
        this.history.set(sessionID, next.map((entry) => ({ ...entry })));
    }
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
        this.recordHistory(sessionID, detail);
        return this.getDetails(sessionID);
    }
    removeDetail(sessionID, workerID, patch) {
        const id = nonEmpty(workerID);
        const session = this.details.get(sessionID);
        const existing = id ? session?.get(id) : undefined;
        if (id && session) {
            session.delete(id);
            if (session.size === 0)
                this.details.delete(sessionID);
        }
        if (id) {
            const past = this.history.get(sessionID)?.find((entry) => entry.id === id);
            if (existing || past) {
                const base = existing ??
                    past ?? {
                    id,
                    roleId: id,
                    label: id,
                    status: "running",
                };
                const merged = mergePatch(base, patch);
                const endedAt = nonEmpty(patch?.endedAt) ?? nonEmpty(base.endedAt) ?? new Date().toISOString();
                const status = nonEmpty(patch?.status) ??
                    (base.status && base.status !== "running" ? base.status : "completed");
                const durationMs = normalizeDuration(patch?.durationMs) ??
                    base.durationMs ??
                    durationBetween(base.startedAt, endedAt);
                const completed = normalizeWorkerDetail({
                    ...merged,
                    id,
                    status,
                    endedAt,
                    ...(durationMs !== undefined ? { durationMs } : {}),
                });
                if (completed)
                    this.recordHistory(sessionID, completed);
            }
        }
        return this.getDetails(sessionID);
    }
    getDetails(sessionID) {
        const session = this.details.get(sessionID);
        return session ? [...session.values()].map((detail) => ({ ...detail })) : [];
    }
    getWorkerHistory(sessionID) {
        return [...(this.history.get(sessionID) ?? [])].map((detail) => ({ ...detail }));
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
        this.history.delete(sessionID);
    }
}
//# sourceMappingURL=worker-activity.js.map