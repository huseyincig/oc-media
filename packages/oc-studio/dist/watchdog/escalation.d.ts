import type { NudgeReason, PendingInterrupt, WatchdogRuntime, WatchdogState } from "./types.js";
export declare function hasSubstantialOutputProgressSinceNudge(state: WatchdogState): boolean;
export declare function triggerNudge(rt: WatchdogRuntime, state: WatchdogState, kind: NudgeReason, detail: string, now: number, silentElapsedMs?: number, loopTool?: string): void;
export declare function clearWarning(rt: WatchdogRuntime, state: WatchdogState, now: number): void;
/** A finished tool, shell or compaction restarts the quiet window; loop warnings stay. */
export declare function healSilentAfterWork(rt: WatchdogRuntime, state: WatchdogState, now: number): void;
export declare function recordInterrupt(rt: WatchdogRuntime, state: WatchdogState, request: PendingInterrupt, now: number): void;
export declare function triggerInterrupt(rt: WatchdogRuntime, state: WatchdogState, kind: "stall" | "loop", detail: string, now: number): void;
//# sourceMappingURL=escalation.d.ts.map