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

const TOOL_HISTORY_LIMIT = 10;
const CLAUSE_MIN_CHARS = 36;
const BLOCK_CHARS = 48;
const MIN_DISTINCT_CHARS = 6;
const DEFAULT_TAIL_CHARS = 8192;

interface ToolCallStreakState {
  lastEntry?: ToolCallEntry;
  identicalCount: number;
  errorCount: number;
  previousEntry?: ToolCallEntry;
  previousIdenticalCount: number;
  previousErrorCount: number;
}

const toolCallStates = new WeakMap<object, ToolCallStreakState>();

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeRepeatThreshold(value: number, fallback = 2): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.max(2, Math.floor(value));
}

function normalizeToolThreshold(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 4;
  return Math.max(1, Math.floor(value));
}

function normalizeTool(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function normalizeHash(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/** Normalizes error strings so retry loops with volatile data still compare equal. */
export function normalizeErrorSignature(value: unknown): string {
  if (typeof value !== "string") return "";
  let normalized = value.trim().replace(/\s+/g, " ");
  if (!normalized) return "";
  normalized = normalized.replace(
    /\b\d{4}-\d{2}-\d{2}[t ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:z|[+-]\d{2}:?\d{2})?\b/gi,
    "<timestamp>",
  );
  normalized = normalized.replace(/\b(?:19|20)\d{2}[-/]\d{1,2}[-/]\d{1,2}\b/g, "<date>");
  normalized = normalized.replace(
    /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi,
    "<uuid>",
  );
  normalized = normalized.replace(
    /\b(?:req|request|trace|span|correlation)[-_ ]?id\s*(?:[:=#]\s*|\s+)["']?[a-z0-9][a-z0-9._:-]{2,}["']?/gi,
    "<request-id>",
  );
  normalized = normalized.replace(/\b(?=[0-9a-f]*\d)[0-9a-f]{8,}\b/gi, "<hex-id>");
  normalized = normalized.replace(/\b\d{4,}\b/g, "<number>");
  return normalized.trim().slice(0, 240);
}

function normalizeErrorSig(value: unknown): string {
  return normalizeErrorSignature(value);
}

function normalizeToolEntry(entry: ToolCallEntry): ToolCallEntry {
  const failed = entry?.failed === true;
  const errorSig = failed ? normalizeErrorSig(entry.errorSig) : "";
  return {
    tool: normalizeTool(entry?.tool),
    inputHash: normalizeHash(entry?.inputHash),
    failed,
    ...(failed && errorSig ? { errorSig } : {}),
  };
}

function entriesOf(history: ToolCallHistory | ToolCallEntry[] | Record<string, unknown>): ToolCallEntry[] {
  if (Array.isArray(history)) return history as ToolCallEntry[];
  if (isRecord(history)) {
    if (Array.isArray(history.entries)) return history.entries as ToolCallEntry[];
    if (Array.isArray(history.calls)) {
      history.entries = history.calls;
      return history.calls as ToolCallEntry[];
    }
    if (Array.isArray(history.history)) {
      history.entries = history.history;
      return history.history as ToolCallEntry[];
    }
    history.entries = [];
    return history.entries as ToolCallEntry[];
  }
  return [];
}

function stateKeyOf(history: ToolCallHistory | ToolCallEntry[] | Record<string, unknown>): object {
  return isRecord(history) || Array.isArray(history) ? history : {};
}

function sameCall(a: ToolCallEntry | undefined, b: ToolCallEntry | undefined): boolean {
  return Boolean(a && b && a.tool === b.tool && a.inputHash === b.inputHash);
}

function sameError(a: ToolCallEntry | undefined, b: ToolCallEntry | undefined): boolean {
  return Boolean(
    a &&
      b &&
      a.failed &&
      b.failed &&
      a.tool === b.tool &&
      normalizeErrorSig(a.errorSig) === normalizeErrorSig(b.errorSig),
  );
}

function deriveStreakState(entries: readonly ToolCallEntry[]): ToolCallStreakState {
  if (entries.length === 0) {
    return {
      identicalCount: 0,
      errorCount: 0,
      previousIdenticalCount: 0,
      previousErrorCount: 0,
    };
  }
  const last = entries[entries.length - 1]!;
  let identicalCount = 0;
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    if (sameCall(entries[index], last)) identicalCount += 1;
    else break;
  }
  let errorCount = 0;
  if (last.failed) {
    for (let index = entries.length - 1; index >= 0; index -= 1) {
      if (sameError(entries[index], last)) errorCount += 1;
      else break;
    }
  }
  const previous = entries.length > 1 ? entries[entries.length - 2] : undefined;
  let previousIdenticalCount = 0;
  let previousErrorCount = 0;
  if (previous) {
    for (let index = entries.length - 2; index >= 0; index -= 1) {
      if (sameCall(entries[index], previous)) previousIdenticalCount += 1;
      else break;
    }
    if (previous.failed) {
      for (let index = entries.length - 2; index >= 0; index -= 1) {
        if (sameError(entries[index], previous)) previousErrorCount += 1;
        else break;
      }
    }
  }
  return {
    lastEntry: last,
    identicalCount,
    errorCount,
    previousEntry: previous,
    previousIdenticalCount,
    previousErrorCount,
  };
}

function getState(
  history: ToolCallHistory | ToolCallEntry[] | Record<string, unknown>,
  entries: ToolCallEntry[],
): ToolCallStreakState {
  const key = stateKeyOf(history);
  let state = toolCallStates.get(key);
  if (!state) {
    state = deriveStreakState(entries);
    toolCallStates.set(key, state);
  }
  return state;
}

function resultFromCounts(
  tool: string,
  identicalCount: number,
  errorCount: number,
  maxIdentical: number,
): ToolCallLoopResult {
  if (errorCount >= maxIdentical) {
    return { detected: true, kind: "repeated_tool_error", tool, count: errorCount };
  }
  if (identicalCount >= maxIdentical) {
    return { detected: true, kind: "identical_tool_call", tool, count: identicalCount };
  }
  return { detected: false, count: Math.max(0, identicalCount, errorCount) };
}

/** Creates an empty bounded tool-call history. */
export function createToolCallHistory(): ToolCallHistory {
  return { entries: [] };
}

/**
 * Appends one tool call to the bounded history and reports whether it forms
 * `maxIdentical` consecutive identical calls or repeated identical failures.
 */
export function recordToolCall(
  history: ToolCallHistory | ToolCallEntry[],
  entry: ToolCallEntry,
  maxIdentical: number,
  keep = TOOL_HISTORY_LIMIT,
): ToolCallLoopResult {
  const entries = entriesOf(history as ToolCallHistory | ToolCallEntry[]);
  const key = stateKeyOf(history as ToolCallHistory | ToolCallEntry[]);
  const limit = Math.max(TOOL_HISTORY_LIMIT, keep);
  const previous = getState(history as ToolCallHistory | ToolCallEntry[], entries);
  const normalized = normalizeToolEntry(entry);
  const identicalCount = sameCall(previous.lastEntry, normalized)
    ? previous.identicalCount + 1
    : 1;
  const errorCount = normalized.failed && sameError(previous.lastEntry, normalized)
    ? previous.errorCount + 1
    : normalized.failed
      ? 1
      : 0;
  const previousEntry = previous.lastEntry;
  const previousIdenticalCount = previous.identicalCount;
  const previousErrorCount = previous.errorCount;
  entries.push(normalized);
  if (entries.length > limit) {
    entries.splice(0, entries.length - limit);
  }
  toolCallStates.set(key, {
    lastEntry: normalized,
    identicalCount,
    errorCount,
    previousEntry,
    previousIdenticalCount,
    previousErrorCount,
  });
  return resultFromCounts(normalized.tool, identicalCount, errorCount, normalizeToolThreshold(maxIdentical));
}

/**
 * Updates an already-recorded call (for example when `session.tool.failed`
 * arrives after `session.tool.called`) and re-evaluates its streak.
 */
export function updateToolCallOutcome(
  history: ToolCallHistory | ToolCallEntry[],
  entry: ToolCallEntry,
  outcome: { failed: boolean; errorSig?: string },
  maxIdentical: number,
): ToolCallLoopResult {
  const entries = entriesOf(history as ToolCallHistory | ToolCallEntry[]);
  const key = stateKeyOf(history as ToolCallHistory | ToolCallEntry[]);
  const failed = outcome.failed === true;
  const errorSig = failed ? normalizeErrorSig(outcome.errorSig) : "";
  const applyOutcome = (target: ToolCallEntry): void => {
    target.failed = failed;
    if (failed && errorSig) target.errorSig = errorSig;
    else delete target.errorSig;
  };
  applyOutcome(entry);
  const last = entries[entries.length - 1];
  const stored =
    entries.find((candidate) => candidate === entry) ??
    (sameCall(last, entry) ? last : undefined);
  if (stored && stored !== entry) applyOutcome(stored);

  const state = getState(history as ToolCallHistory | ToolCallEntry[], entries);
  if (stored && stored === last) {
    const previous = entries.length > 1 ? entries[entries.length - 2] : undefined;
    const errorCount = failed
      ? sameError(previous, stored)
        ? (previous === state.previousEntry ? state.previousErrorCount : deriveErrorCountFor(entries, entries.length - 2)) + 1
        : 1
      : 0;
    state.lastEntry = stored;
    state.errorCount = errorCount;
    toolCallStates.set(key, state);
    return resultFromCounts(
      stored.tool,
      state.identicalCount,
      errorCount,
      normalizeToolThreshold(maxIdentical),
    );
  }
  // Out-of-order completion (or a pre-seeded history): recompute from entries.
  const derived = deriveStreakState(entries);
  toolCallStates.set(key, derived);
  return resultFromCounts(
    last?.tool ?? normalizeTool(entry.tool),
    derived.identicalCount,
    derived.errorCount,
    normalizeToolThreshold(maxIdentical),
  );
}

function deriveErrorCountFor(entries: readonly ToolCallEntry[], endIndex: number): number {
  if (endIndex < 0) return 0;
  const last = entries[endIndex];
  if (!last?.failed) return 0;
  let count = 0;
  for (let index = endIndex; index >= 0; index -= 1) {
    if (sameError(entries[index], last)) count += 1;
    else break;
  }
  return count;
}

/**
 * Keeps the most recent `maxChars` characters of a rolling stream tail.
 */
export function appendBoundedTail(current: string, delta: string, maxChars = DEFAULT_TAIL_CHARS): string {
  const limit = Number.isFinite(maxChars) && maxChars > 0 ? Math.floor(maxChars) : DEFAULT_TAIL_CHARS;
  const left = typeof current === "string" ? current : "";
  const right = typeof delta === "string" ? delta : "";
  const combined = left + right;
  if (combined.length <= limit) return combined;
  return combined.slice(combined.length - limit);
}

function normalizeClause(value: string): string {
  return value.toLowerCase().replace(/\s+/g, " ").trim();
}

/** Rejects divider, table-border and whitespace runs, which repeat by nature. */
function hasLexicalContent(value: string): boolean {
  const distinct = new Set<string>();
  for (const match of value.matchAll(/[\p{L}\p{N}]/gu)) {
    distinct.add(match[0]);
    if (distinct.size >= MIN_DISTINCT_CHARS) return true;
  }
  return false;
}

/**
 * Longest periodic run of one 48-character block: occurrences separated by
 * identical text. A shared prefix followed by distinct suffixes (file paths)
 * recurs without ever being periodic.
 */
function longestPeriodicBlockRun(text: string): { count: number; sample?: string } {
  const runs = new Map<string, { at: number; gap: number; count: number }>();
  let count = 0;
  let sample: string | undefined;
  for (let index = 0; index + BLOCK_CHARS <= text.length; index += 1) {
    const block = text.slice(index, index + BLOCK_CHARS);
    const run = runs.get(block);
    if (!run) {
      runs.set(block, { at: index, gap: 0, count: 1 });
    } else {
      const gap = index - run.at;
      const periodic = gap === run.gap && text.slice(run.at - gap, run.at) === text.slice(run.at, index);
      run.count = periodic ? run.count + 1 : 2;
      run.gap = gap;
      run.at = index;
    }
    const current = run?.count ?? 1;
    if (current > count && hasLexicalContent(block)) {
      count = current;
      sample = block;
    }
  }
  return { count, sample };
}

/**
 * Detects genuine reasoning/output spin: either the same normalized clause
 * (>= 36 chars) repeats `minRepeats` times, or a normalized 48-character block
 * recurs periodically `minRepeats` times in the supplied window.
 */
export function detectRepetitionLoop(buffer: string, minRepeats: number): RepetitionLoopResult {
  const text = typeof buffer === "string" ? buffer : "";
  const repeats = normalizeRepeatThreshold(minRepeats);
  if (!text.trim()) return { detected: false, count: 0 };

  let maxCount = 0;
  let clauseSample: string | undefined;
  const clauseCounts = new Map<string, { count: number; sample: string }>();
  // Dots inside a path token do not end a clause.
  for (const rawClause of text.split(/(?<![/\\]\S*)[.!?;]+|[.!?;]+(?=\s|$)|[\r\n。！？]+/)) {
    const clause = normalizeClause(rawClause);
    if (clause.length < CLAUSE_MIN_CHARS || !hasLexicalContent(clause)) continue;
    const existing = clauseCounts.get(clause);
    if (existing) {
      existing.count += 1;
    } else {
      clauseCounts.set(clause, { count: 1, sample: clause });
    }
  }
  for (const entry of clauseCounts.values()) {
    if (entry.count > maxCount) {
      maxCount = entry.count;
      clauseSample = entry.sample;
    }
  }
  const normalized = text.toLowerCase().replace(/\s+/g, " ").trim();
  const { count: blockMaxCount, sample: blockSample } = longestPeriodicBlockRun(normalized);
  const clauseDetected = maxCount >= repeats;
  const blockDetected = blockMaxCount >= repeats;
  if (clauseDetected || blockDetected) {
    if (clauseDetected && (!blockDetected || maxCount >= blockMaxCount)) {
      return {
        detected: true,
        sample: (clauseSample ?? "").slice(0, 200),
        count: maxCount,
      };
    }
    return {
      detected: true,
      sample: (blockSample ?? "").slice(0, 200),
      count: blockMaxCount,
    };
  }
  return { detected: false, count: Math.max(maxCount, blockMaxCount) };
}
