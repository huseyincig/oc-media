/** Layer 2: Stage 1 steer, self-healing and Stage 2 interrupt transitions. */
import { maybePublishDetail, recordWatchdogActivity } from "./telemetry.js";
import {
  MAX_INTERRUPTED_TOMBSTONES,
  MAX_INTERRUPT_ATTEMPTS,
  SILENT_HEAL_MIN_CHARS,
} from "./types.js";
import type {
  NudgeProgressSnap,
  NudgeReason,
  PendingInterrupt,
  WatchdogRuntime,
  WatchdogState,
} from "./types.js";
import { errorText, logWarning, safeCall } from "./util.js";

export function hasSubstantialOutputProgressSinceNudge(state: WatchdogState): boolean {
  const snap = state.nudgeProgressSnap;
  if (!snap) return false;
  const growth =
    Math.max(0, state.reasoningChars - snap.reasoningChars) +
    Math.max(0, state.outputChars - snap.outputChars) +
    Math.max(0, state.toolInputChars - snap.toolInputChars);
  return growth >= SILENT_HEAL_MIN_CHARS;
}

function progressSnapshot(state: WatchdogState): NudgeProgressSnap {
  return {
    reasoningChars: state.reasoningChars,
    outputChars: state.outputChars,
    toolInputChars: state.toolInputChars,
    toolCount: state.toolCount,
    lastProgressAt: state.lastProgressAt,
  };
}

export function triggerNudge(
  rt: WatchdogRuntime,
  state: WatchdogState,
  kind: NudgeReason,
  detail: string,
  now: number,
  silentElapsedMs?: number,
  loopTool?: string,
): void {
  if (
    state.interrupted ||
    state.interruptInFlight ||
    state.nudgeSentAt !== undefined ||
    rt.disposed ||
    !rt.config.enabled
  ) {
    return;
  }
  const elapsedMs = silentElapsedMs ?? Math.max(0, now - state.lastProgressAt);
  const elapsedSec = Math.round(elapsedMs / 1_000);
  state.nudgeSentAt = now;
  state.nudgeProgressAt = state.lastProgressAt;
  state.nudgeReason = kind;
  state.nudgeProgressSnap = progressSnapshot(state);
  state.nudgeCleanChars = 0;
  state.nudgeCleanTail = "";
  state.loopTool = kind === "tool_loop" ? loopTool : undefined;
  if (kind === "silent") state.silentNudgeCount += 1;
  if (kind === "silent") {
    state.health = "stalled_warning";
    state.status = "stalled";
    state.stallReason = `No progress for ${elapsedSec}s while ${state.phase}`;
  } else if (kind === "repetition") {
    state.health = "loop_detected";
    state.status = "stalled";
    state.stallReason = `Repetition loop detected: ${detail}`;
  } else {
    state.health = "loop_detected";
    state.status = "stalled";
    state.stallReason = `Tool loop detected: ${detail}`;
  }
  maybePublishDetail(rt, state, now, true);
  recordWatchdogActivity(
    rt,
    state,
    kind === "silent"
      ? `Watchdog nudge (silent stall): ${state.agent}`
      : `Watchdog nudge (loop detected): ${state.agent}`,
    now,
  );
  const text =
    kind === "silent"
      ? `[OC-Studio Watchdog] No progress detected for ${elapsedSec}s. Immediately execute your next concrete tool call or return your current result/blocker.`
      : `[OC-Studio Watchdog] Repetition/tool loop detected (${detail}). Stop repeating, switch approach immediately, or return a concise blocker.`;
  safeCall(() =>
    rt.ctx.session?.prompt?.({
      sessionID: state.childID,
      delivery: "steer",
      text,
    }),
  );
}

export function clearWarning(rt: WatchdogRuntime, state: WatchdogState, now: number): void {
  if (state.nudgeSentAt === undefined || state.interrupted) return;
  if (state.nudgeReason === "repetition") {
    state.reasoningTail = "";
    state.textTail = "";
    state.lastReasoningLoop = undefined;
    state.lastTextLoop = undefined;
    state.postNudgeLoopHits = 0;
  }
  state.nudgeSentAt = undefined;
  state.nudgeProgressAt = undefined;
  state.nudgeReason = undefined;
  state.nudgeProgressSnap = undefined;
  state.nudgeCleanChars = 0;
  state.nudgeCleanTail = "";
  state.loopTool = undefined;
  state.health = "healthy";
  state.status = "running";
  state.stallReason = undefined;
  if (state.interruptReported) {
    state.interruptReported = false;
    rt.recovery.drop(state.rootSessionID, state.childID);
  }
  maybePublishDetail(rt, state, now, true);
}

/** Surfaces, once per warning, that a stuck worker cannot be stopped. */
function reportInterruptProblem(
  rt: WatchdogRuntime,
  state: WatchdogState,
  why: string,
  now: number,
): void {
  if (state.interruptReported) return;
  state.interruptReported = true;
  logWarning(`cannot interrupt ${state.childID}: ${why}`);
  // A stall escalated without a nudge still needs a warning that progress can clear.
  if (state.nudgeSentAt === undefined) {
    state.nudgeSentAt = now;
    state.nudgeReason = "silent";
    state.nudgeProgressSnap = progressSnapshot(state);
  }
  const previous = state.stallReason ?? "worker stalled or looped";
  if (state.health === "healthy") state.health = "stalled_warning";
  state.status = "stalled";
  state.stallReason = `Watchdog could not interrupt this worker (${why}); stop it manually. ${previous}`;
  maybePublishDetail(rt, state, now, true);
  recordWatchdogActivity(
    rt,
    state,
    `Watchdog could not interrupt ${state.agent}: ${why}`,
    now,
  );
  rt.recovery.recordUninterruptible(state, now);
}

/** A finished tool, shell or compaction restarts the quiet window; loop warnings stay. */
export function healSilentAfterWork(
  rt: WatchdogRuntime,
  state: WatchdogState,
  now: number,
): void {
  if (state.nudgeReason === "silent" && !state.interruptInFlight) clearWarning(rt, state, now);
}

function markInterrupted(state: WatchdogState, { kind, detail }: PendingInterrupt): void {
  state.interrupted = true;
  state.health = kind === "stall" ? "interrupted_stall" : "interrupted_loop";
  state.status = "interrupted";
  state.stallReason =
    kind === "stall"
      ? `Silent stall persisted after nudge (${detail})`
      : `Persistent loop after nudge (${detail})`;
}

function announceInterrupt(rt: WatchdogRuntime, state: WatchdogState, now: number): void {
  recordWatchdogActivity(
    rt,
    state,
    `Watchdog interrupted ${state.agent}: ${state.stallReason}`,
    now,
  );
  rt.recovery.recordInterrupt(state, now);
  const tombstones = rt.interruptedChildren;
  tombstones.delete(state.childID);
  tombstones.add(state.childID);
  if (tombstones.size > MAX_INTERRUPTED_TOMBSTONES) {
    tombstones.delete(tombstones.values().next().value!);
  }
}

export function recordInterrupt(
  rt: WatchdogRuntime,
  state: WatchdogState,
  request: PendingInterrupt,
  now: number,
): void {
  markInterrupted(state, request);
  announceInterrupt(rt, state, now);
}

/** Applies an interrupt() outcome unless the turn it targeted is already over. */
function completeInterrupt(
  rt: WatchdogRuntime,
  state: WatchdogState,
  generation: number,
  request: PendingInterrupt,
  now: number,
  failure?: { error: unknown },
): void {
  if (
    rt.disposed ||
    !rt.config.enabled ||
    rt.workers.get(state.childID) !== state ||
    !state.active ||
    state.turnGeneration !== generation
  ) {
    return;
  }
  state.interruptInFlight = false;
  state.pendingInterrupt = undefined;
  if (failure) {
    logWarning(`session.interrupt failed for ${state.childID}: ${errorText(failure.error)}`);
    if (state.interruptAttempts >= MAX_INTERRUPT_ATTEMPTS) {
      reportInterruptProblem(rt, state, `${state.interruptAttempts} attempts failed`, now);
    }
    return;
  }
  markInterrupted(state, request);
  maybePublishDetail(rt, state, now, true);
  announceInterrupt(rt, state, now);
}

export function triggerInterrupt(
  rt: WatchdogRuntime,
  state: WatchdogState,
  kind: "stall" | "loop",
  detail: string,
  now: number,
): void {
  if (state.interrupted || state.interruptInFlight || rt.disposed || !rt.config.enabled) return;
  const interrupt = rt.ctx.session?.interrupt;
  if (typeof interrupt !== "function") {
    reportInterruptProblem(rt, state, "session.interrupt is unavailable", now);
    return;
  }
  if (state.interruptAttempts >= MAX_INTERRUPT_ATTEMPTS) {
    reportInterruptProblem(rt, state, `${state.interruptAttempts} attempts failed`, now);
    return;
  }
  state.interruptInFlight = true;
  state.interruptAttempts += 1;
  const request: PendingInterrupt = { kind, detail };
  const generation = state.turnGeneration;
  state.pendingInterrupt = request;
  let result: unknown;
  try {
    result = interrupt.call(rt.ctx.session, { sessionID: state.childID });
  } catch (error) {
    completeInterrupt(rt, state, generation, request, now, { error });
    return;
  }
  if (result && typeof (result as Promise<unknown>).then === "function") {
    void Promise.resolve(result).then(
      () => {
        completeInterrupt(rt, state, generation, request, now);
      },
      (error: unknown) => {
        completeInterrupt(rt, state, generation, request, now, { error });
      },
    );
  } else {
    completeInterrupt(rt, state, generation, request, now);
  }
}
