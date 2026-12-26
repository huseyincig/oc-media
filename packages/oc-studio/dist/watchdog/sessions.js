/** Layer 2: session metadata, missing-parent lookups and root resolution. */
import { maybePublishDetail, retireFallbackDetail } from "./telemetry.js";
import { MAX_LOOKUP_QUEUE, MAX_PARENT_HOPS, MAX_SESSION_META, TERMINAL_EXECUTION_EVENTS, WATCHDOG_LOOKUP_RETRY_MS, WATCHDOG_LOOKUP_TIMEOUT_MS, } from "./types.js";
import { isRecord, nonEmpty } from "./util.js";
export function rememberMeta(rt, sessionID, meta) {
    if (!rt.sessionMeta.has(sessionID) && rt.sessionMeta.size >= MAX_SESSION_META) {
        for (const key of rt.sessionMeta.keys()) {
            if (!rt.workers.has(key)) {
                rt.sessionMeta.delete(key);
                break;
            }
        }
        if (rt.sessionMeta.size >= MAX_SESSION_META) {
            const first = rt.sessionMeta.keys().next().value;
            if (first !== undefined)
                rt.sessionMeta.delete(first);
        }
    }
    rt.sessionMeta.set(sessionID, meta);
}
export function queuePendingLookupEvent(rt, sessionID, event) {
    let queue = rt.pendingLookupEvents.get(sessionID);
    if (!queue) {
        queue = [];
        rt.pendingLookupEvents.set(sessionID, queue);
    }
    queue.push(event);
    if (queue.length > MAX_LOOKUP_QUEUE) {
        queue.splice(0, queue.length - MAX_LOOKUP_QUEUE);
    }
}
async function lookupSession(rt, sessionID) {
    const getter = rt.ctx.session?.get;
    if (typeof getter !== "function")
        return { definitive: false };
    let timer;
    try {
        const raw = await Promise.race([
            Promise.resolve().then(() => getter.call(rt.ctx.session, { sessionID })),
            new Promise((resolve) => {
                timer = setTimeout(() => resolve(undefined), WATCHDOG_LOOKUP_TIMEOUT_MS);
                timer.unref?.();
            }),
        ]);
        if (!isRecord(raw))
            return { definitive: false };
        const nested = isRecord(raw.data) ? raw.data : undefined;
        const parentID = nonEmpty(raw.parentID) ??
            nonEmpty(raw.parentId) ??
            nonEmpty(nested?.parentID) ??
            nonEmpty(nested?.parentId);
        const agent = nonEmpty(raw.agent) ??
            nonEmpty(raw.agentID) ??
            nonEmpty(nested?.agent) ??
            nonEmpty(nested?.agentID);
        return {
            definitive: true,
            ...(parentID ? { parentID } : {}),
            ...(agent ? { agent } : {}),
        };
    }
    catch {
        return { definitive: false };
    }
    finally {
        if (timer !== undefined)
            clearTimeout(timer);
    }
}
export function scheduleMissingLookup(rt, sessionID, now) {
    if (rt.lookupInFlight.has(sessionID))
        return;
    const failedAt = rt.lookupFailedAt.get(sessionID);
    if (failedAt !== undefined && now - failedAt < WATCHDOG_LOOKUP_RETRY_MS)
        return;
    rt.lookupInFlight.add(sessionID);
    void (async () => {
        try {
            const result = await lookupSession(rt, sessionID);
            if (rt.disposed || !rt.config.enabled) {
                rt.pendingLookupEvents.delete(sessionID);
                return;
            }
            if (!result.definitive) {
                rt.lookupFailedAt.set(sessionID, rt.now());
                rt.pendingLookupEvents.delete(sessionID);
                return;
            }
            rt.lookupFailedAt.delete(sessionID);
            // Events seen while the lookup was pending may have settled this session already.
            const known = rt.sessionMeta.get(sessionID);
            if (rt.workers.has(sessionID) || known?.deleted || known?.ended || known?.child === false) {
                rt.pendingLookupEvents.delete(sessionID);
                return;
            }
            if (!result.parentID) {
                rememberMeta(rt, sessionID, { child: false });
                rt.pendingLookupEvents.delete(sessionID);
                return;
            }
            if (result.parentID.startsWith("ses_aut_")) {
                rt.pendingLookupEvents.delete(sessionID);
                return;
            }
            const queued = rt.pendingLookupEvents.get(sessionID) ?? [];
            rt.pendingLookupEvents.delete(sessionID);
            // Only what followed the last terminal event belongs to a live turn.
            let lastTerminal = -1;
            queued.forEach((queuedEvent, index) => {
                if (isRecord(queuedEvent) && TERMINAL_EXECUTION_EVENTS.has(String(queuedEvent.type))) {
                    lastTerminal = index;
                }
            });
            rememberMeta(rt, sessionID, {
                child: true,
                parentID: result.parentID,
                agent: result.agent,
                ended: lastTerminal >= 0,
            });
            for (const queuedEvent of queued.slice(lastTerminal + 1)) {
                if (rt.disposed || !rt.config.enabled)
                    break;
                rt.ingest(queuedEvent);
            }
        }
        finally {
            rt.lookupInFlight.delete(sessionID);
        }
    })();
}
export function resolveRootChainSync(rt, parentID) {
    let current = parentID;
    const seen = new Set();
    for (let hops = 0; hops < MAX_PARENT_HOPS; hops += 1) {
        if (!current || current.startsWith("ses_aut_") || seen.has(current)) {
            return { root: current };
        }
        const meta = rt.sessionMeta.get(current);
        if (!meta)
            return { root: current, unresolved: current };
        if (!meta.child || !meta.parentID)
            return { root: current };
        seen.add(current);
        current = meta.parentID;
    }
    return { root: current };
}
function moveWorkerRoot(rt, state, rootSessionID) {
    if (state.rootSessionID === rootSessionID)
        return;
    if (state.fallbackWorkerKey)
        retireFallbackDetail(rt, state);
    state.rootSessionID = rootSessionID;
    state.workerKey = undefined;
    state.lastEmittedPhase = undefined;
    state.lastEmittedHealth = undefined;
    state.lastEmittedStatus = undefined;
    state.lastDetailEmitAt = Number.NEGATIVE_INFINITY;
    maybePublishDetail(rt, state, rt.now(), true);
}
export function kickRootResolution(rt, childSessionID, unresolvedAncestor) {
    if (rt.rootResolutionInFlight.has(childSessionID))
        return;
    rt.rootResolutionInFlight.add(childSessionID);
    void (async () => {
        try {
            let current = unresolvedAncestor;
            let root = "";
            const seen = new Set();
            for (let hops = 0; hops < MAX_PARENT_HOPS && current; hops += 1) {
                if (current.startsWith("ses_aut_") || seen.has(current)) {
                    root = current;
                    break;
                }
                seen.add(current);
                const meta = rt.sessionMeta.get(current);
                if (meta) {
                    if (!meta.child || !meta.parentID) {
                        root = current;
                        break;
                    }
                    current = meta.parentID;
                    continue;
                }
                const result = await lookupSession(rt, current);
                if (rt.disposed || !rt.config.enabled)
                    return;
                if (!result.definitive) {
                    root = current;
                    break;
                }
                if (!result.parentID || result.parentID.startsWith("ses_aut_")) {
                    rememberMeta(rt, current, { child: false });
                    root = current;
                    break;
                }
                rememberMeta(rt, current, {
                    child: true,
                    parentID: result.parentID,
                    agent: result.agent,
                    ended: false,
                });
                current = result.parentID;
            }
            if (!root)
                root = current;
            const state = rt.workers.get(childSessionID);
            if (state && state.active && root && root !== state.rootSessionID) {
                moveWorkerRoot(rt, state, root);
            }
        }
        finally {
            rt.rootResolutionInFlight.delete(childSessionID);
        }
    })();
}
//# sourceMappingURL=sessions.js.map