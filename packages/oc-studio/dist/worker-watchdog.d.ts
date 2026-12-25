import type { WatchdogConfig } from "./config.js";
import type { WorkerUpdatedEvent } from "./rpc-tool-surfaces.js";
import type { ActivityEntryInput, WorkerDetail, WorkerDetailInput } from "./worker-activity.js";
/** Instruction-entry key carrying watchdog recovery guidance to a parent. */
export declare const WATCHDOG_RECOVERY_INSTRUCTION_KEY = "oc-studio-worker-recovery";
/** Minimum interval between non-transition worker detail telemetry pushes. */
export declare const WORKER_DETAIL_EMIT_INTERVAL_MS = 2000;
/** Timeout for one best-effort session metadata lookup. */
export declare const WATCHDOG_LOOKUP_TIMEOUT_MS = 2000;
/** Minimum delay between retries after a transient session lookup failure. */
export declare const WATCHDOG_LOOKUP_RETRY_MS = 5000;
export type WatchdogPhase = "starting" | "thinking" | "streaming" | "tool" | "shell" | "compacting" | "idle";
export type WatchdogHealth = "healthy" | "stalled_warning" | "loop_detected" | "interrupted_stall" | "interrupted_loop";
export interface WorkerWatchdogInstructionsEntryLike {
    put?(input: {
        sessionID: string;
        key: string;
        value: unknown;
    }): Promise<unknown> | unknown;
    remove?(input: {
        sessionID: string;
        key: string;
    }): Promise<unknown> | unknown;
}
export interface WorkerWatchdogSessionLike {
    get?(input: {
        sessionID: string;
    }): Promise<unknown> | unknown;
    prompt?(input: {
        sessionID: string;
        delivery?: "steer" | "queue";
        text: string;
    }): Promise<unknown> | unknown;
    interrupt?(input: {
        sessionID: string;
    }): Promise<unknown> | unknown;
    instructions?: {
        entry?: WorkerWatchdogInstructionsEntryLike;
    };
}
export interface WorkerWatchdogContextLike {
    session?: WorkerWatchdogSessionLike;
}
/** Minimal effort-state surface needed for telemetry updates. */
export interface WorkerWatchdogEffortStateLike {
    getActiveWorkers?(sessionID: string): string[];
    getWorkerDetails?(sessionID: string): WorkerDetail[];
    upsertWorkerDetail?(sessionID: string, detail: WorkerDetailInput): unknown;
    removeWorkerDetail?(sessionID: string, workerId: string, patch?: {
        status?: string;
        health?: string;
        stallReason?: string;
    }): unknown;
    recordActivity?(sessionID: string, entry: ActivityEntryInput): unknown;
}
/** Extended worker update payload emitted by the watchdog. */
export interface WorkerWatchdogUpdateEvent extends WorkerUpdatedEvent {
    phase?: string;
    health?: string;
    stallReason?: string;
    reasoningChars?: number;
    outputChars?: number;
    toolCount?: number;
    lastTool?: string;
    lastEventAt?: string;
}
/** Structured guidance injected into the root session on Stage 2 interrupt. */
export interface WorkerRecoveryInstruction extends Record<string, unknown> {
    kind: "worker-recovery";
    agent: string;
    childAgent: string;
    childSessionID: string;
    reason: string;
    phase: string;
    health: string;
    elapsedSec: number;
    lastEventAgeSec: number;
    reasoningChars: number;
    outputChars: number;
    toolCount: number;
    lastTool: string;
    instruction: string;
}
export interface WorkerWatchdogOptions {
    ctx: WorkerWatchdogContextLike;
    config?: Partial<WatchdogConfig>;
    /** Live config source; takes precedence over `config` and is re-read on events and ticks. */
    getConfig?: () => Partial<WatchdogConfig> | undefined;
    effortState?: WorkerWatchdogEffortStateLike;
    now?: () => number;
    signal?: AbortSignal;
    onWorkerChange?: (event: WorkerWatchdogUpdateEvent) => unknown;
    emitState?: (sessionID: string) => Promise<void> | void;
}
/**
 * AOM-grade smart liveness and loop supervisor for delegated child sessions.
 * It only observes child sessions (never roots or `ses_aut_*` automations),
 * uses streamed progress and loop signals instead of a wall-clock kill cap,
 * and escalates from a single soft steer to a single per-turn verified interrupt.
 */
export declare class WorkerWatchdog {
    private currentConfig;
    private configSource;
    private readonly getConfig;
    private suspended;
    private readonly ctx;
    private readonly effortState;
    private readonly now;
    private readonly onWorkerChange;
    private readonly emitState;
    private readonly workers;
    private readonly sessionMeta;
    private readonly recoveryParents;
    private readonly recoveryEpochs;
    private readonly lookupInFlight;
    private readonly lookupFailedAt;
    private readonly pendingLookupEvents;
    private readonly rootResolutionInFlight;
    private readonly pendingRecoveryPuts;
    private timer;
    private readonly signal;
    private readonly abortHandler;
    private disposed;
    constructor(options: WorkerWatchdogOptions);
    get config(): WatchdogConfig;
    private startTimer;
    private refreshConfig;
    /** Pauses stall ticks while the event stream is disconnected. */
    suspend(): void;
    /** Resumes stall ticks and restarts every progress window after a reconnect. */
    resume(now?: number): void;
    /** Stops the periodic timer and releases all in-memory state. Idempotent. */
    dispose(): void;
    /**
     * Synchronous-fast-path event ingestion. Never awaits host RPCs; missing
     * session lookups run asynchronously and are deduplicated per session.
     */
    handleEvent(event: unknown): Promise<void>;
    /** True while a supervised child session is still executing. */
    isChildActive(sessionID: string): boolean;
    /**
     * Runs one periodic liveness check with an optional explicit clock value.
     * Never blocks on host RPCs; all side effects are invoked best-effort.
     */
    check(now?: number): void;
    /** Alias for {@link check}. */
    tick(now?: number): void;
    private handleEventSync;
    private queuePendingLookupEvent;
    private scheduleMissingLookup;
    private lookupSession;
    private resolveRootChainSync;
    private kickRootResolution;
    private moveWorkerRoot;
    private bumpRecoveryEpoch;
    private rememberMeta;
    private createState;
    private resetTurn;
    private finishWorker;
    private dispatch;
    private touch;
    private phaseAfterWork;
    private addActiveToolId;
    private evictOldestPendingTool;
    private handleToolCalled;
    private takePendingTool;
    private handleToolSuccess;
    private handleToolFailed;
    private handleToolLoopResult;
    private processStreamOutput;
    /** Runs the (costly) repetition scan over the text streamed since the previous one. */
    private scanStream;
    private loopDetail;
    private isNewLoopActivity;
    private isFullPostNudgeBurst;
    private hasSubstantialOutputProgressSinceNudge;
    /** A finished tool, shell or compaction restarts the quiet window; loop warnings stay. */
    private healSilentAfterWork;
    private triggerNudge;
    private clearWarning;
    private triggerInterrupt;
    /** Applies an interrupt() outcome unless the turn it targeted is already over. */
    private completeInterrupt;
    private recordInterrupt;
    private markInterrupted;
    private announceInterrupt;
    private recordWatchdogActivity;
    private retireFallbackDetail;
    /** Returns undefined while the child cannot be told apart from already tracked workers. */
    private resolveWorkerKey;
    private buildWorkerDetail;
    private maybePublishDetail;
    private publishDetail;
    private emitUpdate;
    private putRecoveryInstruction;
    private removeRecoveryInstruction;
}
/** Factory helper for the Worker Watchdog. */
export declare function createWorkerWatchdog(options: WorkerWatchdogOptions): WorkerWatchdog;
//# sourceMappingURL=worker-watchdog.d.ts.map