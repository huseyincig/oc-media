/** Layer 3: per-turn state creation, reset and termination. */
import type { ClassifiedFailure } from "../failure-classifier.js";
import type { WatchdogOutcome, WatchdogPhase, WatchdogRuntime, WatchdogState } from "./types.js";
export declare function createState(childID: string, parentID: string, rootSessionID: string, agent: string, now: number): WatchdogState;
export declare function resetTurn(rt: WatchdogRuntime, state: WatchdogState, now: number, agent?: string): void;
export declare function finishWorker(rt: WatchdogRuntime, state: WatchdogState, now: number, outcome: WatchdogOutcome, failure?: ClassifiedFailure): void;
export declare function touch(state: WatchdogState, now: number, progress: boolean): void;
export declare function phaseAfterWork(state: WatchdogState): WatchdogPhase;
//# sourceMappingURL=turns.d.ts.map