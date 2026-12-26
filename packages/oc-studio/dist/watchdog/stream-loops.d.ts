import type { WatchdogRuntime, WatchdogState } from "./types.js";
/** Runs the (costly) repetition scan over the text streamed since the previous one. */
export declare function scanStream(rt: WatchdogRuntime, state: WatchdogState, kind: "reasoning" | "text", latest: string, now: number, force?: boolean): void;
export declare function processStreamOutput(rt: WatchdogRuntime, state: WatchdogState, kind: "reasoning" | "text", delta: string, now: number): void;
//# sourceMappingURL=stream-loops.d.ts.map