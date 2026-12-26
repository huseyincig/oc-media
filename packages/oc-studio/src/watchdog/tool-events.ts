/** Layer 4: tool call bookkeeping and tool-loop escalation. */
import { recordToolCall, updateToolCallOutcome } from "../worker-watchdog-detectors.js";
import type { ToolCallEntry, ToolCallLoopResult } from "../worker-watchdog-detectors.js";
import { detectAlternatingCycle } from "./alternation.js";
import type { AlternatingCycle } from "./alternation.js";
import { clearWarning, triggerInterrupt, triggerNudge } from "./escalation.js";
import {
  errorSignatureOf,
  explicitToolName,
  inputHashFor,
  knownToolName,
  toolCallIdOf,
  toolNameFor,
} from "./payload.js";
import { maybePublishDetail } from "./telemetry.js";
import { phaseAfterWork, touch } from "./turns.js";
import { MAX_PENDING_TOOLS } from "./types.js";
import type { PendingTool, WatchdogRuntime, WatchdogState } from "./types.js";

function addActiveToolId(state: WatchdogState, callId: string): void {
  if (state.activeToolIds.has(callId)) return;
  if (state.activeToolIds.size >= MAX_PENDING_TOOLS) {
    const oldest = state.activeToolIds.values().next().value as string | undefined;
    if (oldest !== undefined) {
      state.activeToolIds.delete(oldest);
      for (const [key, pending] of state.pendingTools) {
        if (pending.activeId === oldest) {
          state.pendingTools.delete(key);
          break;
        }
      }
    }
  }
  state.activeToolIds.add(callId);
}

function evictOldestPendingTool(state: WatchdogState): void {
  const firstKey = state.pendingTools.keys().next().value as string | undefined;
  if (firstKey === undefined) return;
  const pending = state.pendingTools.get(firstKey);
  state.pendingTools.delete(firstKey);
  if (pending) state.activeToolIds.delete(pending.activeId);
}

function cycleOf(rt: WatchdogRuntime, state: WatchdogState): AlternatingCycle | undefined {
  const { maxIdenticalToolCalls, maxAlternationRepeats } = rt.config;
  return detectAlternatingCycle(state.toolHistory.entries, maxIdenticalToolCalls, maxAlternationRepeats);
}

function handleToolLoopResult(
  rt: WatchdogRuntime,
  state: WatchdogState,
  result: ToolCallLoopResult,
  tool: string,
  distinctFromPrevious: boolean,
  now: number,
): void {
  const cycle = result.detected ? undefined : cycleOf(rt, state);
  if (result.detected || cycle) {
    const detail = cycle
      ? `alternating tool calls "${cycle.tools[0]}" and "${cycle.tools[1]}" x${cycle.count}`
      : result.kind === "repeated_tool_error"
        ? `repeated tool error "${result.tool ?? tool}" x${result.count}`
        : `identical tool call "${result.tool ?? tool}" x${result.count}`;
    if (state.nudgeSentAt === undefined) {
      if (cycle) {
        // A successful cycle is steered at most once per turn.
        if (!cycle.allFailed && state.steeredAlternatingKey === cycle.key) return;
        state.steeredAlternatingKey = cycle.key;
      }
      triggerNudge(rt, state, "tool_loop", detail, now, undefined, tool);
    } else if (!state.interrupted && !state.interruptInFlight) {
      if (state.nudgeReason === "silent") {
        state.nudgeReason = "tool_loop";
        state.loopTool = tool;
      } else if (state.nudgeReason === "tool_loop" && !state.loopTool) {
        state.loopTool = tool;
      }
      state.health = "loop_detected";
      state.status = "stalled";
      state.stallReason = `Tool loop detected: ${detail}`;
      maybePublishDetail(rt, state, now, true);
      // A cycle of successful calls may be legitimate work, so it is only steered.
      if (cycle && !cycle.allFailed) return;
      state.postNudgeLoopHits += 1;
      if (state.postNudgeLoopHits >= 2) {
        triggerInterrupt(rt, state, "loop", `tool loop persisted after nudge (${detail})`, now);
      }
    }
    return;
  }
  if (state.nudgeSentAt === undefined || state.interrupted || state.interruptInFlight) return;
  if (state.nudgeReason === "tool_loop") {
    if (distinctFromPrevious && tool && tool !== state.loopTool) {
      clearWarning(rt, state, now);
    }
    return;
  }
  if (state.nudgeReason === "repetition") {
    if (distinctFromPrevious && tool) clearWarning(rt, state, now);
  }
  // Silent warnings heal only on substantial output or a real tool completion.
}

export function handleToolCalled(
  rt: WatchdogRuntime,
  state: WatchdogState,
  data: Record<string, unknown>,
  now: number,
): void {
  state.executionStarted = true;
  const explicitCallId = toolCallIdOf(data);
  // A progress placeholder for this call is not a duplicate.
  if (explicitCallId && state.pendingTools.get(explicitCallId)?.called) {
    touch(state, now, true);
    maybePublishDetail(rt, state, now);
    return;
  }
  const callId = explicitCallId ?? `call-${state.toolCount + 1}`;
  const tool = toolNameFor(data, callId, state);
  const inputHash = inputHashFor(data);
  const previousLast = state.toolHistory.entries[state.toolHistory.entries.length - 1];
  const distinctFromPrevious =
    !previousLast || !tool || previousLast.tool !== tool || previousLast.inputHash !== inputHash;
  let result: ToolCallLoopResult = { detected: false, count: 0 };
  let recorded: ToolCallEntry | undefined;
  if (tool) {
    const rawEntry: ToolCallEntry = { tool, inputHash, failed: false };
    result = recordToolCall(state.toolHistory, rawEntry, rt.config.maxIdenticalToolCalls, 2 * rt.config.maxAlternationRepeats);
    recorded = state.toolHistory.entries[state.toolHistory.entries.length - 1] ?? rawEntry;
  }
  if (state.pendingTools.size >= MAX_PENDING_TOOLS && !state.pendingTools.has(callId)) {
    evictOldestPendingTool(state);
  }
  state.pendingTools.set(callId, {
    ...(recorded ? { entry: recorded } : {}),
    ...(tool ? { tool } : {}),
    inputHash,
    activeId: callId,
    distinctFromPrevious,
    called: true,
  });
  addActiveToolId(state, callId);
  state.toolCount += 1;
  if (tool) state.lastTool = tool;
  state.phase = "tool";
  touch(state, now, true);
  if (tool) {
    handleToolLoopResult(rt, state, result, tool, distinctFromPrevious, now);
  }
  maybePublishDetail(rt, state, now);
}

export function handleToolProgress(
  rt: WatchdogRuntime,
  state: WatchdogState,
  data: Record<string, unknown>,
  now: number,
): void {
  const callId = toolCallIdOf(data);
  const explicit = knownToolName(explicitToolName(data));
  if (callId) {
    if (!state.pendingTools.has(callId)) {
      if (state.pendingTools.size >= MAX_PENDING_TOOLS) {
        evictOldestPendingTool(state);
      }
      state.pendingTools.set(callId, {
        ...(explicit ? { tool: explicit } : {}),
        inputHash: inputHashFor(data),
        activeId: callId,
        distinctFromPrevious: false,
      });
    }
    addActiveToolId(state, callId);
  }
  if (explicit) state.lastTool = explicit;
  state.phase = "tool";
  touch(state, now, true);
  maybePublishDetail(rt, state, now);
}

function takePendingTool(
  state: WatchdogState,
  callId: string | undefined,
  preferredTool: string | undefined,
): { key: string; pending: PendingTool } | undefined {
  if (callId) {
    const pending = state.pendingTools.get(callId);
    if (pending) {
      state.pendingTools.delete(callId);
      return { key: callId, pending };
    }
  }
  if (preferredTool) {
    for (const [key, pending] of state.pendingTools) {
      if (pending.tool === preferredTool) {
        state.pendingTools.delete(key);
        return { key, pending };
      }
    }
    return undefined;
  }
  if (state.pendingTools.size === 1) {
    const [key, pending] = state.pendingTools.entries().next().value as [string, PendingTool];
    state.pendingTools.delete(key);
    return { key, pending };
  }
  return undefined;
}

export function handleToolSuccess(
  rt: WatchdogRuntime,
  state: WatchdogState,
  data: Record<string, unknown>,
  now: number,
): void {
  const callId = toolCallIdOf(data);
  const preferredTool = knownToolName(explicitToolName(data));
  const taken = takePendingTool(state, callId, preferredTool);
  if (taken) {
    state.activeToolIds.delete(taken.pending.activeId);
    if (!state.lastTool && taken.pending.tool) state.lastTool = taken.pending.tool;
  } else if (callId) {
    state.activeToolIds.delete(callId);
  }
  state.phase = phaseAfterWork(state);
  touch(state, now, true);
  if (state.nudgeSentAt !== undefined && !state.interrupted && !state.interruptInFlight) {
    const pendingTool = taken?.pending.tool;
    if (state.nudgeReason === "silent") {
      clearWarning(rt, state, now);
    } else if (
      state.nudgeReason === "tool_loop" &&
      pendingTool &&
      pendingTool !== state.loopTool &&
      taken?.pending.distinctFromPrevious &&
      !cycleOf(rt, state)
    ) {
      clearWarning(rt, state, now);
    } else if (
      state.nudgeReason === "repetition" &&
      pendingTool &&
      taken?.pending.distinctFromPrevious &&
      !cycleOf(rt, state)
    ) {
      clearWarning(rt, state, now);
    }
  }
  maybePublishDetail(rt, state, now);
}

export function handleToolFailed(
  rt: WatchdogRuntime,
  state: WatchdogState,
  data: Record<string, unknown>,
  now: number,
): void {
  const callId = toolCallIdOf(data);
  const explicitTool = knownToolName(explicitToolName(data));
  const errorSig = errorSignatureOf(data);
  const taken = takePendingTool(state, callId, explicitTool);
  const previousLast = state.toolHistory.entries[state.toolHistory.entries.length - 1];
  let result: ToolCallLoopResult = { detected: false, count: 0 };
  let tool: string | undefined;
  let distinctFromPrevious = false;
  let recordedCall = false;
  if (taken) {
    tool = taken.pending.tool;
    distinctFromPrevious = taken.pending.distinctFromPrevious;
    state.activeToolIds.delete(taken.pending.activeId);
    if (tool && taken.pending.entry) {
      result = updateToolCallOutcome(
        state.toolHistory,
        taken.pending.entry,
        { failed: true, errorSig },
        rt.config.maxIdenticalToolCalls,
      );
      recordedCall = true;
    }
  } else {
    tool = explicitTool ?? toolNameFor(data, callId, state);
    const inputHash = inputHashFor(data);
    distinctFromPrevious =
      !previousLast || !tool || previousLast.tool !== tool || previousLast.inputHash !== inputHash;
    if (tool) {
      const entry: ToolCallEntry = { tool, inputHash, failed: true, errorSig };
      result = recordToolCall(state.toolHistory, entry, rt.config.maxIdenticalToolCalls, 2 * rt.config.maxAlternationRepeats);
      recordedCall = true;
    }
    state.toolCount += 1;
    if (callId) state.activeToolIds.delete(callId);
  }
  if (tool) state.lastTool = tool;
  state.phase = "tool";
  touch(state, now, true);
  if (recordedCall && tool) {
    handleToolLoopResult(rt, state, result, tool, distinctFromPrevious, now);
  }
  if (state.nudgeSentAt !== undefined && !state.interrupted && !state.interruptInFlight) {
    if (state.nudgeReason === "silent") {
      clearWarning(rt, state, now);
    } else if (
      state.nudgeReason === "tool_loop" &&
      tool &&
      tool !== state.loopTool &&
      taken?.pending.distinctFromPrevious &&
      !result.detected &&
      !cycleOf(rt, state)
    ) {
      clearWarning(rt, state, now);
    } else if (
      state.nudgeReason === "repetition" &&
      tool &&
      taken?.pending.distinctFromPrevious &&
      !result.detected &&
      !cycleOf(rt, state)
    ) {
      clearWarning(rt, state, now);
    }
  }
  maybePublishDetail(rt, state, now);
}
