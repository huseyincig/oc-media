/** Layer 0: detects a strict A-B-A-B tool cycle that the streak counters cannot see. */
import type { ToolCallEntry } from "../worker-watchdog-detectors.js";

export interface AlternatingCycle {
  tools: [string, string];
  /** Times each of the two calls repeats inside the window. */
  count: number;
  allFailed: boolean;
  /** Order-independent signature of the two calls. */
  key: string;
}

const MAX_CYCLE_REPEATS = 5;

function sameCall(a: ToolCallEntry, b: ToolCallEntry): boolean {
  return a.tool === b.tool && a.inputHash === b.inputHash;
}

export function detectAlternatingCycle(
  entries: readonly ToolCallEntry[],
  maxIdentical: number,
): AlternatingCycle | undefined {
  const requested = Number.isFinite(maxIdentical) && maxIdentical > 0 ? maxIdentical : 4;
  const count = Math.max(2, Math.min(Math.floor(requested), MAX_CYCLE_REPEATS));
  if (entries.length < count * 2) return undefined;
  const window = entries.slice(-count * 2);
  const first = window[0]!;
  const second = window[1]!;
  if (sameCall(first, second)) return undefined;
  if (!window.every((entry, index) => sameCall(entry, index % 2 === 0 ? first : second))) {
    return undefined;
  }
  return {
    tools: [first.tool, second.tool],
    count,
    allFailed: window.every((entry) => entry.failed),
    key: JSON.stringify([first, second].map((e) => `${e.tool}:${e.inputHash}`).sort()),
  };
}
