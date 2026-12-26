import { resultExcerptOf } from "../result-excerpt.js";
import { createToolCallHistory } from "../worker-watchdog-detectors.js";
import { recordInterrupt } from "./escalation.js";
import { emitUpdate, publishDetail, retireFallbackDetail } from "./telemetry.js";
import { safeCall } from "./util.js";
function newLoopScan() {
    return { pending: "", chars: 0, at: Number.NEGATIVE_INFINITY };
}
export function createState(childID, parentID, rootSessionID, agent, now) {
    return {
        childID,
        parentID,
        rootSessionID,
        agent: agent || "subagent",
        phase: "starting",
        status: "running",
        health: "healthy",
        startedAt: now,
        lastEventAt: now,
        lastProgressAt: now,
        executionStarted: false,
        reasoningChars: 0,
        outputChars: 0,
        toolInputChars: 0,
        reasoningScan: newLoopScan(),
        textScan: newLoopScan(),
        toolCount: 0,
        activeToolIds: new Set(),
        activeShellIds: new Set(),
        compacting: false,
        reasoningTail: "",
        textTail: "",
        finalText: "",
        toolHistory: createToolCallHistory(),
        pendingTools: new Map(),
        toolNames: new Map(),
        nudgeCleanChars: 0,
        nudgeCleanTail: "",
        silentNudgeCount: 0,
        turnGeneration: 0,
        birth: 0,
        interrupted: false,
        interruptInFlight: false,
        interruptAttempts: 0,
        interruptReported: false,
        postNudgeLoopHits: 0,
        lastDetailEmitAt: Number.NEGATIVE_INFINITY,
        active: true,
    };
}
export function resetTurn(rt, state, now, agent) {
    if (agent && agent.trim())
        state.agent = agent.trim();
    state.phase = "starting";
    state.status = "running";
    state.health = "healthy";
    state.stallReason = undefined;
    state.startedAt = now;
    state.lastEventAt = now;
    state.lastProgressAt = now;
    // A first start keeps the stamp from creation; a later turn is a new attempt.
    if (state.executionStarted)
        state.birth = rt.recovery.stamp();
    state.executionStarted = true;
    state.reasoningChars = 0;
    state.outputChars = 0;
    state.toolInputChars = 0;
    state.reasoningScan = newLoopScan();
    state.textScan = newLoopScan();
    state.toolCount = 0;
    state.lastTool = undefined;
    state.activeToolIds.clear();
    state.activeShellIds.clear();
    state.compacting = false;
    state.reasoningTail = "";
    state.textTail = "";
    state.finalText = "";
    state.resultExcerpt = undefined;
    state.toolHistory = createToolCallHistory();
    state.pendingTools.clear();
    state.toolNames.clear();
    state.nudgeSentAt = undefined;
    state.nudgeProgressAt = undefined;
    state.nudgeReason = undefined;
    state.nudgeProgressSnap = undefined;
    state.nudgeCleanChars = 0;
    state.nudgeCleanTail = "";
    state.loopTool = undefined;
    state.silentNudgeCount = 0;
    state.turnGeneration += 1;
    state.steeredAlternatingKey = undefined;
    state.pendingInterrupt = undefined;
    state.interrupted = false;
    state.interruptInFlight = false;
    state.interruptAttempts = 0;
    state.interruptReported = false;
    state.postNudgeLoopHits = 0;
    state.lastReasoningLoop = undefined;
    state.lastTextLoop = undefined;
    state.lastDetailEmitAt = Number.NEGATIVE_INFINITY;
    state.lastEmittedPhase = undefined;
    state.lastEmittedHealth = undefined;
    state.lastEmittedStatus = undefined;
    state.active = true;
    state.failureClass = undefined;
    if (state.fallbackWorkerKey)
        retireFallbackDetail(rt, state);
}
export function finishWorker(rt, state, now, outcome, failure) {
    // The terminal event can arrive before our own interrupt() call settles.
    const own = outcome === "interrupted" && !state.interrupted ? state.pendingInterrupt : undefined;
    if (own)
        recordInterrupt(rt, state, own, now);
    // A worker that ended on its own no longer needs the "could not interrupt" note.
    if (state.interruptReported && !state.interrupted) {
        rt.recovery.drop(state.rootSessionID, state.childID);
    }
    state.pendingInterrupt = undefined;
    state.interruptInFlight = false;
    if (outcome === "completed" && !state.interrupted) {
        rt.recovery.resetAgent(state.rootSessionID, state.agent);
        rt.interruptedChildren.delete(state.childID);
    }
    state.failureClass = failure?.failureClass;
    state.status = state.interrupted ? "interrupted" : outcome;
    state.resultExcerpt =
        state.status === "completed" ? resultExcerptOf(state.finalText) : undefined;
    state.finalText = "";
    state.active = false;
    state.phase = "idle";
    state.lastEventAt = now;
    state.lastProgressAt = now;
    state.activeToolIds.clear();
    state.activeShellIds.clear();
    state.compacting = false;
    const key = state.workerKey;
    const details = rt.effortState?.getWorkerDetails?.(state.rootSessionID);
    // Before the recovery note, so a parent acting on it already sees the cooldown.
    if (outcome === "failed" && (failure?.failureClass === "model-deprecated" || failure?.failureClass === "rate-limit")) {
        const { failureClass } = failure;
        // The last step wins over the launch choice: it may already have been the fallback.
        const ran = state.served?.model ?? state.model ?? details?.find((detail) => detail.id === key)?.model;
        safeCall(() => rt.onPrimaryFailure?.({ agent: state.agent, ran, failureClass }));
    }
    // An interrupt note already covers this child and owns the retry budget.
    if (failure?.userActionable && !state.interrupted) {
        let hasFallback = false;
        safeCall(() => {
            hasFallback = rt.getRoleHasFallback?.(state.agent) === true;
        });
        rt.recovery.recordFailure(state, failure, now, hasFallback);
    }
    // Never re-create a detail that `execute.after` already released.
    const publish = key && (!details || details.some((detail) => detail.id === key));
    if (publish)
        publishDetail(rt, state, true);
    else if (key && (state.interrupted || (failure && failure.failureClass !== "task"))) {
        // Released already: annotate its history entry without reviving the detail.
        safeCall(() => rt.effortState?.removeWorkerDetail?.(state.rootSessionID, key, {
            status: state.status,
            health: state.health,
            stallReason: state.stallReason,
            failureClass: state.failureClass,
        }));
        if (failure && failure.failureClass !== "task") {
            safeCall(() => rt.effortState?.recordActivity?.(state.rootSessionID, {
                kind: "delegation",
                label: `${state.agent} failed: ${failure.summary}`,
                roleId: state.agent,
                workerId: key,
                status: "failed",
                failureClass: failure.failureClass,
            }));
        }
    }
    const fallback = state.fallbackWorkerKey;
    retireFallbackDetail(rt, state, state.status);
    // A fallback-only worker must not be re-resolved here: it could claim a sibling's detail.
    const ended = key ?? fallback;
    if (!publish && ended) {
        emitUpdate(rt, state, ended, state.agent, true);
        safeCall(() => rt.emitState?.(state.rootSessionID));
    }
}
export function touch(state, now, progress) {
    state.lastEventAt = now;
    if (progress)
        state.lastProgressAt = now;
}
export function phaseAfterWork(state) {
    if (state.compacting)
        return "compacting";
    if (state.activeShellIds.size > 0)
        return "shell";
    if (state.activeToolIds.size > 0)
        return "tool";
    return "thinking";
}
//# sourceMappingURL=turns.js.map