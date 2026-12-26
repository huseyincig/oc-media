/** Layer 1: worker key resolution and detail/activity telemetry. */
import { CREATIVE_LAB_SEAT_ID } from "../creative-lab-config.js";
import { bareModelKey } from "../creative-lab-models.js";
import { createWorkerKey } from "../delegation-workers-model.js";
import { WORKER_DETAIL_EMIT_INTERVAL_MS } from "./types.js";
import { iso, safeCall } from "./util.js";
export function recordWatchdogActivity(rt, state, label, now) {
    const workerId = state.workerKey ?? state.fallbackWorkerKey;
    safeCall(() => rt.effortState?.recordActivity?.(state.rootSessionID, {
        kind: "delegation",
        label,
        ...(workerId ? { workerId } : {}),
        roleId: state.agent,
        status: state.health,
        timestamp: iso(now),
    }));
}
export function retireFallbackDetail(rt, state, status = "superseded") {
    const fallback = state.fallbackWorkerKey;
    const root = state.fallbackDetailRootSessionID ?? state.rootSessionID;
    if (!fallback)
        return;
    if (fallback !== state.workerKey) {
        const stall = state.interrupted && state.stallReason
            ? { health: state.health, stallReason: state.stallReason }
            : {};
        const failure = state.failureClass ? { failureClass: state.failureClass } : {};
        safeCall(() => rt.effortState?.removeWorkerDetail?.(root, fallback, { status, ...stall, ...failure }));
    }
    state.fallbackWorkerKey = undefined;
    state.fallbackDetailRootSessionID = undefined;
}
/** Returns undefined while the child cannot be told apart from already tracked workers. */
function resolveWorkerKey(rt, state) {
    const effort = rt.effortState;
    const details = effort?.getWorkerDetails?.(state.rootSessionID) ?? [];
    const active = effort?.getActiveWorkers?.(state.rootSessionID) ?? [];
    let trackerKey;
    if (state.workerKey) {
        const existing = details.find((detail) => detail.id === state.workerKey);
        if (existing && (!existing.childSessionID || existing.childSessionID === state.childID)) {
            trackerKey = existing.id;
        }
        else {
            state.workerKey = undefined;
        }
    }
    if (!trackerKey) {
        const exact = details.find((detail) => detail.childSessionID === state.childID && detail.id !== state.fallbackWorkerKey);
        if (exact) {
            trackerKey = exact.id;
            if ((!state.agent || state.agent === "subagent") && exact.roleId) {
                state.agent = exact.roleId;
            }
        }
    }
    if (!trackerKey) {
        const activeMatch = active.find((id) => id.endsWith(`:${state.childID}`));
        if (activeMatch)
            trackerKey = activeMatch;
    }
    let ambiguous = false;
    if (!trackerKey) {
        const unresolved = details.filter((detail) => !detail.childSessionID && detail.id !== state.fallbackWorkerKey);
        let sameRole = unresolved.filter((detail) => detail.roleId === state.agent);
        // Parallel council seats share one role; the child's model identifies its worker.
        if (sameRole.length > 1 && state.agent === CREATIVE_LAB_SEAT_ID && state.model) {
            const sameModel = sameRole.filter((detail) => bareModelKey(detail.model ?? "") === state.model);
            if (sameModel.length === 1)
                sameRole = sameModel;
        }
        if (sameRole.length === 1) {
            trackerKey = sameRole[0].id;
        }
        else if ((!state.agent || state.agent === "subagent") && unresolved.length === 1) {
            const match = unresolved[0];
            trackerKey = match.id;
            if (match.roleId)
                state.agent = match.roleId;
        }
        else {
            ambiguous =
                sameRole.length > 1 ||
                    ((!state.agent || state.agent === "subagent") && unresolved.length > 1);
        }
    }
    if (trackerKey) {
        if (state.fallbackWorkerKey && state.fallbackWorkerKey !== trackerKey) {
            retireFallbackDetail(rt, state);
        }
        else if (state.fallbackWorkerKey === trackerKey) {
            state.fallbackWorkerKey = undefined;
            state.fallbackDetailRootSessionID = undefined;
        }
        state.workerKey = trackerKey;
        return trackerKey;
    }
    if (ambiguous && !state.fallbackWorkerKey)
        return undefined;
    const fallback = state.fallbackWorkerKey ?? createWorkerKey(state.agent || "subagent", state.childID);
    state.fallbackWorkerKey = fallback;
    state.fallbackDetailRootSessionID = state.rootSessionID;
    return fallback;
}
function buildWorkerDetail(rt, state, workerKey) {
    const existing = rt.effortState
        ?.getWorkerDetails?.(state.rootSessionID)
        ?.find((detail) => detail.id === workerKey);
    const base = existing
        ? { ...existing }
        : {
            id: workerKey,
            roleId: state.agent || "subagent",
            label: state.agent || "subagent",
            startedAt: iso(state.startedAt),
        };
    const next = {
        ...base,
        id: workerKey,
        roleId: base.roleId || state.agent || "subagent",
        label: base.label || state.agent || "subagent",
        status: state.status,
        childSessionID: state.childID,
        startedAt: base.startedAt || iso(state.startedAt),
        phase: state.phase,
        health: state.health,
        reasoningChars: state.reasoningChars,
        outputChars: state.outputChars,
        toolCount: state.toolCount,
        lastEventAt: iso(state.lastEventAt),
    };
    if (state.served) {
        next.model = state.served.model;
        if (state.served.variant)
            next.variant = state.served.variant;
        else
            delete next.variant;
    }
    if (state.lastTool)
        next.lastTool = state.lastTool;
    else
        delete next.lastTool;
    if (state.stallReason)
        next.stallReason = state.stallReason;
    else
        delete next.stallReason;
    if (state.failureClass)
        next.failureClass = state.failureClass;
    else
        delete next.failureClass;
    if (state.resultExcerpt)
        next.resultExcerpt = state.resultExcerpt;
    else
        delete next.resultExcerpt;
    return next;
}
export function emitUpdate(rt, state, workerKey, roleId, transition) {
    const event = {
        sessionID: state.rootSessionID,
        workerId: workerKey,
        roleId,
        status: state.status,
        phase: state.phase,
        health: state.health,
        ...(state.stallReason ? { stallReason: state.stallReason } : {}),
        reasoningChars: state.reasoningChars,
        outputChars: state.outputChars,
        toolCount: state.toolCount,
        ...(state.lastTool ? { lastTool: state.lastTool } : {}),
        lastEventAt: iso(state.lastEventAt),
    };
    safeCall(() => rt.onWorkerChange?.(event));
    if (transition)
        safeCall(() => rt.emitState?.(state.rootSessionID));
}
export function publishDetail(rt, state, transition) {
    const workerKey = resolveWorkerKey(rt, state);
    if (!workerKey)
        return;
    const detail = buildWorkerDetail(rt, state, workerKey);
    if (state.fallbackWorkerKey === workerKey && !state.workerKey) {
        state.fallbackDetailRootSessionID = state.rootSessionID;
    }
    safeCall(() => rt.effortState?.upsertWorkerDetail?.(state.rootSessionID, detail));
    emitUpdate(rt, state, workerKey, String(detail.roleId ?? state.agent ?? "subagent"), transition);
}
export function maybePublishDetail(rt, state, now, force = false) {
    const phaseChanged = state.lastEmittedPhase !== state.phase;
    const healthChanged = state.lastEmittedHealth !== state.health;
    const statusChanged = state.lastEmittedStatus !== state.status;
    const due = now - state.lastDetailEmitAt >= WORKER_DETAIL_EMIT_INTERVAL_MS;
    if (!force && !phaseChanged && !healthChanged && !statusChanged && !due)
        return;
    // `state.updated` triggers a full GUI refresh, so routine telemetry skips it.
    const transition = healthChanged || statusChanged;
    state.lastEmittedPhase = state.phase;
    state.lastEmittedHealth = state.health;
    state.lastEmittedStatus = state.status;
    state.lastDetailEmitAt = now;
    publishDetail(rt, state, transition);
}
//# sourceMappingURL=telemetry.js.map