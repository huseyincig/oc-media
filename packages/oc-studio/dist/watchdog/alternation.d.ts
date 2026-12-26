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
export declare function detectAlternatingCycle(entries: readonly ToolCallEntry[], maxIdentical: number, maxRepeats: number): AlternatingCycle | undefined;
//# sourceMappingURL=alternation.d.ts.map