import type { WorkerUpdatedEvent } from "./rpc-tool-surfaces.js";
import type { ActivityEntryInput, WorkerDetailInput, WorkerDetailPatch } from "./worker-activity.js";
/** Optional callback receiving worker lifecycle changes (best-effort). */
export type WorkerChangeHandler = (event: WorkerUpdatedEvent) => unknown;
/** Optional metadata captured when a delegated worker starts. */
export interface WorkerTrackingOptions {
    onWorkerChange?: WorkerChangeHandler;
    model?: string;
    variant?: string;
    effort?: string;
    parentId?: string;
    seatLabel?: string;
    seatRound?: string;
    seatLens?: string;
}
/** Optional release behavior overriding status or callback. */
export interface WorkerReleaseOptions {
    onWorkerChange?: WorkerChangeHandler;
    status?: string;
    endedAt?: string;
    durationMs?: number;
    failureClass?: string;
    errorSummary?: string;
}
/** Minimal effort-state surface needed for active delegated worker tracking. */
export interface DelegationWorkerStateLike {
    addWorker?(sessionID: string, workerID: string): unknown;
    trackWorker?(sessionID: string, workerID: string): unknown;
    removeWorker?(sessionID: string, workerID: string): unknown;
    upsertWorkerDetail?(sessionID: string, detail: WorkerDetailInput): unknown;
    removeWorkerDetail?(sessionID: string, workerID: string, patch?: WorkerDetailPatch): unknown;
    recordActivity?(sessionID: string, entry: ActivityEntryInput): unknown;
}
/** Structural view of an event that starts or ends a delegated tool call. */
export interface DelegationCallEventLike {
    sessionID: string;
    id?: string;
    callID?: string;
    childSessionID?: string;
    status?: string;
    input?: unknown;
    onWorkerChange?: WorkerChangeHandler;
}
export interface PendingWorker {
    sessionID: string;
    workerKey: string;
    callKey?: string;
    agent: string;
    childSessionID?: string;
    startedAt: string;
    /** Set when the host launched the child asynchronously; its own terminal event releases it. */
    background?: boolean;
    model?: string;
    effort?: string;
    seatRound?: string;
}
export interface WorkerTracker {
    byCall: Map<string, PendingWorker>;
    bySession: Map<string, PendingWorker[]>;
    /** Recently ended sessions, so a child that ends before `execute.after` is not left running. */
    finished: Map<string, string>;
}
export declare const MAX_FINISHED_CHILDREN = 200;
export declare const trackers: WeakMap<object, WorkerTracker>;
export declare function trackerFor(state: object): WorkerTracker;
export declare function callIDOf(event: DelegationCallEventLike): string | undefined;
export declare function roleOf(event: DelegationCallEventLike): string | undefined;
export declare function childSessionIDOf(event: DelegationCallEventLike): string | undefined;
export declare function safeCall(action: (() => unknown) | undefined): void;
export declare function normalizeTrackingOptions(value: WorkerTrackingOptions | WorkerChangeHandler | undefined): WorkerTrackingOptions;
export declare function normalizeReleaseOptions(value: WorkerReleaseOptions | WorkerChangeHandler | undefined): WorkerReleaseOptions;
export declare function notifyWorker(sessionID: string, workerId: string, roleId: string, status: string, callback: WorkerChangeHandler | undefined): void;
export declare function taskSummaryOf(input: unknown): string | undefined;
/** Builds a unique worker key so parallel same-role workers never collapse. */
export declare function createWorkerKey(agent: string, childSessionID?: string, callID?: string): string;
export declare function removeEntry(list: PendingWorker[], entry: PendingWorker): void;
export declare function detailOf(effortState: object, entry: PendingWorker): WorkerDetailInput | undefined;
//# sourceMappingURL=delegation-workers-model.d.ts.map