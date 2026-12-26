import type { ClassifiedFailure } from "../failure-classifier.js";
import type { WatchdogState, WorkerWatchdogInstructionsEntryLike } from "./types.js";
export declare class RecoveryLedger {
    private readonly entryOf;
    private readonly roots;
    private disposed;
    private sequence;
    constructor(entryOf: () => WorkerWatchdogInstructionsEntryLike | undefined);
    /** Orders child turns against interrupts, independently of the clock. */
    stamp(): number;
    recordInterrupt(state: WatchdogState, now: number): void;
    /** Notes a worker the watchdog could not stop; this does not consume a retry. */
    recordUninterruptible(state: WatchdogState, now: number): void;
    /** Notes a failed run that a retry cannot fix; this does not consume a retry. */
    recordFailure(state: WatchdogState, failure: ClassifiedFailure, now: number): void;
    /** Forgets one child, for example when it starts executing again. */
    drop(rootSessionID: string, childSessionID: string): void;
    /** A fresh child of the same agent means the earlier guidance was acted on. */
    supersede(rootSessionID: string, agent: string): void;
    /** The root turn ended: retract the note but remember who was interrupted. */
    clearRecords(rootSessionID: string): void;
    /** An agent completed a turn, so its retry budget is restored. */
    resetAgent(rootSessionID: string, agent: string): void;
    /** The root session is gone. */
    forget(rootSessionID: string): void;
    dispose(): void;
    private rootFor;
    private evictIdleRoot;
    private put;
    private changed;
    /** Writes the newest version; at most one put per root is ever in flight. */
    private flush;
    private remove;
}
//# sourceMappingURL=recovery.d.ts.map