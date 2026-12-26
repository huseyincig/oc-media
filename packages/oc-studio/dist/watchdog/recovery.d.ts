import type { ClassifiedFailure } from "../failure-classifier.js";
import type { WatchdogState, WorkerWatchdogInstructionsEntryLike } from "./types.js";
/** Parallel council seats share one role, so their model keeps their recovery apart. */
export declare function recoveryKey(state: WatchdogState): string;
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
    recordFailure(state: WatchdogState, failure: ClassifiedFailure, now: number, hasFallback?: boolean): void;
    /** Forgets one child, for example when it starts executing again. */
    drop(rootSessionID: string, childSessionID: string): void;
    /** A fresh child with the same recovery key means the earlier guidance was acted on. */
    supersede(rootSessionID: string, key: string): void;
    /** The root turn ended: retract the note but remember who was interrupted. */
    clearRecords(rootSessionID: string): void;
    /** A turn completed, so the retry budget of its recovery key is restored. */
    resetAgent(rootSessionID: string, key: string): void;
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