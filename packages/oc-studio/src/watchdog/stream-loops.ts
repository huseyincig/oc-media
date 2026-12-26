/** Layer 3: repetition-loop detection over streamed reasoning and text. */
import { appendBoundedTail, detectRepetitionLoop } from "../worker-watchdog-detectors.js";
import type { RepetitionLoopResult } from "../worker-watchdog-detectors.js";
import { detectAlternatingCycle } from "./alternation.js";
import {
  clearWarning,
  hasSubstantialOutputProgressSinceNudge,
  triggerInterrupt,
  triggerNudge,
} from "./escalation.js";
import { maybePublishDetail } from "./telemetry.js";
import {
  CLEAN_TAIL_MAX_CHARS,
  LOOP_CLEAR_MIN_CHARS,
  LOOP_SCAN_INTERVAL_MS,
  LOOP_SCAN_MIN_CHARS,
  TAIL_MAX_CHARS,
} from "./types.js";
import type { WatchdogRuntime, WatchdogState } from "./types.js";

function loopDetail(result: RepetitionLoopResult): string {
  const sample = (result.sample ?? "").trim();
  return sample
    ? `repeated phrase "${sample.slice(0, 80)}" x${result.count}`
    : `repeated pattern x${result.count}`;
}

function isNewLoopActivity(
  result: RepetitionLoopResult,
  previous: RepetitionLoopResult | undefined,
  fullBuffer: string,
  normDelta: string,
): boolean {
  if (!result.detected) return false;
  if (!previous?.detected) return true;
  if (result.count > previous.count) return true;
  if ((result.sample ?? "") !== (previous.sample ?? "")) return true;
  const sample = result.sample ?? "";
  if (sample && normDelta) {
    if (normDelta.includes(sample)) return true;
    if (normDelta.length >= 12 && sample.includes(normDelta)) return true;
  }
  if (sample) {
    const normTail = fullBuffer.toLowerCase().replace(/\s+/g, " ").trim();
    const max = Math.min(sample.length - 1, normTail.length, 64);
    for (let length = max; length >= 8; length -= 1) {
      if (normTail.endsWith(sample.slice(0, length))) return true;
    }
  }
  return false;
}

function isFullPostNudgeBurst(
  rt: WatchdogRuntime,
  result: RepetitionLoopResult,
  previous: RepetitionLoopResult | undefined,
  delta: string,
): boolean {
  if (detectRepetitionLoop(delta, rt.config.maxRepeatedClauses).detected) return true;
  if (previous?.detected && result.detected) {
    return result.count >= previous.count + rt.config.maxRepeatedClauses;
  }
  return false;
}

/** Runs the (costly) repetition scan over the text streamed since the previous one. */
export function scanStream(
  rt: WatchdogRuntime,
  state: WatchdogState,
  kind: "reasoning" | "text",
  latest: string,
  now: number,
  force = false,
): void {
  const scan = kind === "reasoning" ? state.reasoningScan : state.textScan;
  if (scan.chars === 0) return;
  if (!force && scan.chars < LOOP_SCAN_MIN_CHARS && now - scan.at < LOOP_SCAN_INTERVAL_MS) return;
  const delta = scan.pending;
  scan.pending = "";
  scan.chars = 0;
  scan.at = now;
  const previous = kind === "reasoning" ? state.lastReasoningLoop : state.lastTextLoop;
  const buffer = kind === "reasoning" ? state.reasoningTail : state.textTail;
  const result = detectRepetitionLoop(buffer, rt.config.maxRepeatedClauses);
  const normDelta = delta.toLowerCase().replace(/\s+/g, " ").trim();
  const newActivity = isNewLoopActivity(result, previous, buffer, normDelta);
  if (kind === "reasoning") state.lastReasoningLoop = result;
  else state.lastTextLoop = result;
  const loopDetected = result.detected && newActivity;

  if (state.nudgeSentAt === undefined) {
    if (loopDetected) {
      triggerNudge(rt, state, "repetition", loopDetail(result), now);
    }
    return;
  }
  if (state.interrupted || state.interruptInFlight) return;

  if (state.nudgeReason === "silent") {
    if (loopDetected) {
      state.nudgeReason = "repetition";
      state.health = "loop_detected";
      state.status = "stalled";
      state.stallReason = `Repetition loop detected: ${loopDetail(result)}`;
      state.nudgeCleanChars = 0;
      state.nudgeCleanTail = "";
      maybePublishDetail(rt, state, now, true);
      state.postNudgeLoopHits += 1;
      if (state.postNudgeLoopHits >= 2) {
        triggerInterrupt(
          rt,
          state,
          "loop",
          `repetition loop persisted after nudge (${loopDetail(result)})`,
          now,
        );
      }
      return;
    }
    if (hasSubstantialOutputProgressSinceNudge(state)) {
      clearWarning(rt, state, now);
    }
    return;
  }

  if (loopDetected) {
    const detail = loopDetail(result);
    state.health = "loop_detected";
    state.status = "stalled";
    state.stallReason = `Repetition loop detected: ${detail}`;
    state.nudgeCleanChars = 0;
    state.nudgeCleanTail = "";
    maybePublishDetail(rt, state, now, true);
    state.postNudgeLoopHits += 1;
    // A batch spanning many deltas is not a single burst.
    const fullBurst = isFullPostNudgeBurst(
      rt,
      result,
      delta === latest ? previous : undefined,
      latest,
    );
    if (fullBurst || state.postNudgeLoopHits >= 2) {
      triggerInterrupt(
        rt,
        state,
        "loop",
        `repetition loop persisted after nudge (${detail})`,
        now,
      );
    }
    return;
  }

  const deltaLoop = detectRepetitionLoop(delta, rt.config.maxRepeatedClauses).detected;
  if (deltaLoop) {
    state.nudgeCleanChars = 0;
    state.nudgeCleanTail = "";
    return;
  }
  state.nudgeCleanChars += delta.length;
  state.nudgeCleanTail = appendBoundedTail(state.nudgeCleanTail, delta, CLEAN_TAIL_MAX_CHARS);
  // Commentary between calls does not break an alternating tool cycle.
  if (
    state.nudgeReason === "tool_loop" &&
    detectAlternatingCycle(state.toolHistory.entries, rt.config.maxIdenticalToolCalls, rt.config.maxAlternationRepeats)
  ) {
    return;
  }
  if (
    state.nudgeCleanChars >= LOOP_CLEAR_MIN_CHARS &&
    !detectRepetitionLoop(state.nudgeCleanTail, rt.config.maxRepeatedClauses).detected
  ) {
    clearWarning(rt, state, now);
  }
}

export function processStreamOutput(
  rt: WatchdogRuntime,
  state: WatchdogState,
  kind: "reasoning" | "text",
  delta: string,
  now: number,
): void {
  const scan = kind === "reasoning" ? state.reasoningScan : state.textScan;
  scan.pending = appendBoundedTail(scan.pending, delta, TAIL_MAX_CHARS);
  scan.chars += delta.length;
  scanStream(rt, state, kind, delta, now);
}
