/** Pure liveness and loop-detection helpers for the Worker Watchdog. */
/** Result of analyzing a rolling reasoning/text tail for repetition loops. */
export interface RepetitionLoopResult {
    detected: boolean;
    sample?: string;
    count: number;
}
/** One recorded tool call used for loop/error-streak detection. */
export interface ToolCallEntry {
    tool: string;
    inputHash: string;
    failed: boolean;
    errorSig?: string;
}
/** Bounded tool-call history (best-effort; callers may pass a bare array too). */
export interface ToolCallHistory {
    entries: ToolCallEntry[];
}
/** Result of evaluating consecutive identical calls or repeated tool errors. */
export interface ToolCallLoopResult {
    detected: boolean;
    kind?: "identical_tool_call" | "repeated_tool_error";
    tool?: string;
    count: number;
}
/** Normalizes error strings so retry loops with volatile data still compare equal. */
export declare function normalizeErrorSignature(value: unknown): string;
/** Creates an empty bounded tool-call history. */
export declare function createToolCallHistory(): ToolCallHistory;
/**
 * Appends one tool call to the bounded history and reports whether it forms
 * `maxIdentical` consecutive identical calls or repeated identical failures.
 */
export declare function recordToolCall(history: ToolCallHistory | ToolCallEntry[], entry: ToolCallEntry, maxIdentical: number, keep?: number): ToolCallLoopResult;
/**
 * Updates an already-recorded call (for example when `session.tool.failed`
 * arrives after `session.tool.called`) and re-evaluates its streak.
 */
export declare function updateToolCallOutcome(history: ToolCallHistory | ToolCallEntry[], entry: ToolCallEntry, outcome: {
    failed: boolean;
    errorSig?: string;
}, maxIdentical: number): ToolCallLoopResult;
/**
 * Keeps the most recent `maxChars` characters of a rolling stream tail.
 */
export declare function appendBoundedTail(current: string, delta: string, maxChars?: number): string;
/**
 * Detects genuine reasoning/output spin: either the same normalized clause
 * (>= 36 chars) repeats `minRepeats` times, or a normalized 48-character block
 * recurs periodically `minRepeats` times in the supplied window.
 */
export declare function detectRepetitionLoop(buffer: string, minRepeats: number): RepetitionLoopResult;
//# sourceMappingURL=worker-watchdog-detectors.d.ts.map