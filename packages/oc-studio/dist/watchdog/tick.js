/** Layer 4: the periodic liveness check. */
import { detectAlternatingCycle } from "./alternation.js";
import { clearWarning, hasSubstantialOutputProgressSinceNudge, triggerInterrupt, triggerNudge, } from "./escalation.js";
import { scanStream } from "./stream-loops.js";
import { secondsSince } from "./util.js";
export function runLivenessCheck(rt, current) {
    for (const state of [...rt.workers.values()]) {
        if (!state.active || state.interrupted || state.interruptInFlight)
            continue;
        scanStream(rt, state, "reasoning", "", current);
        scanStream(rt, state, "text", "", current);
        if (state.interrupted || state.interruptInFlight)
            continue;
        if (state.phase === "starting" && !state.executionStarted)
            continue;
        const activeWork = state.activeToolIds.size > 0 || state.activeShellIds.size > 0 || state.compacting;
        const multiplier = activeWork ? rt.config.activeToolMultiplier : 1;
        if (state.nudgeSentAt === undefined) {
            const effectiveSilentWarnMs = rt.config.silentWarnMs * multiplier;
            if (current - state.lastProgressAt >= effectiveSilentWarnMs) {
                const elapsedMs = Math.max(0, current - state.lastProgressAt);
                if (!activeWork && state.silentNudgeCount >= 2) {
                    triggerInterrupt(rt, state, "stall", `repeated silent stall after ${state.silentNudgeCount} nudges`, current);
                }
                else {
                    triggerNudge(rt, state, "silent", `no progress for ${secondsSince(current, state.lastProgressAt)}s while ${state.phase}`, current, elapsedMs);
                }
            }
            continue;
        }
        // Never Stage-2 interrupt active long-running tools, shells or compaction.
        if (activeWork)
            continue;
        if (state.nudgeReason === "silent" && hasSubstantialOutputProgressSinceNudge(state)) {
            clearWarning(rt, state, current);
            continue;
        }
        // A successful alternating cycle is steer-only; if it then goes quiet,
        // drop the loop warning so ordinary silent-stall handling takes over.
        if (state.nudgeReason === "tool_loop") {
            const cycle = detectAlternatingCycle(state.toolHistory.entries, rt.config.maxIdenticalToolCalls, rt.config.maxAlternationRepeats);
            if (cycle && !cycle.allFailed) {
                if (current - state.lastProgressAt >= rt.config.silentWarnMs) {
                    clearWarning(rt, state, current);
                }
                continue;
            }
        }
        if (state.nudgeReason !== "silent" && hasSubstantialOutputProgressSinceNudge(state)) {
            continue;
        }
        if (current - state.nudgeSentAt < rt.config.graceAfterNudgeMs)
            continue;
        triggerInterrupt(rt, state, "stall", `silent freeze persisted ${secondsSince(current, state.nudgeSentAt)}s after nudge with no substantial progress`, current);
    }
}
//# sourceMappingURL=tick.js.map