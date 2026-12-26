import type { WatchdogRuntime, WatchdogState } from "./types.js";
export declare function handleToolCalled(rt: WatchdogRuntime, state: WatchdogState, data: Record<string, unknown>, now: number): void;
export declare function handleToolProgress(rt: WatchdogRuntime, state: WatchdogState, data: Record<string, unknown>, now: number): void;
export declare function handleToolSuccess(rt: WatchdogRuntime, state: WatchdogState, data: Record<string, unknown>, now: number): void;
export declare function handleToolFailed(rt: WatchdogRuntime, state: WatchdogState, data: Record<string, unknown>, now: number): void;
//# sourceMappingURL=tool-events.d.ts.map