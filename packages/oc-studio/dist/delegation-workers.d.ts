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
}
/** Optional release behavior overriding status or callback. */
export interface WorkerReleaseOptions {
    onWorkerChange?: WorkerChangeHandler;
    status?: string;
    endedAt?: string;
    durationMs?: number;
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
/** Builds a unique worker key so parallel same-role workers never collapse. */
export declare function createWorkerKey(agent: string, childSessionID?: string, callID?: string): string;
/** Records an active delegated worker and remembers its call for `execute.after`. */
export declare function trackDelegatedWorker(effortState: object, event: DelegationCallEventLike, agent: string, childSessionID?: string, optionsOrCallback?: WorkerTrackingOptions | WorkerChangeHandler): string | undefined;
/** Removes the tracked worker for a completed or failed delegated call. */
export declare function releaseDelegatedWorker(effortState: object, event: DelegationCallEventLike, optionsOrCallback?: WorkerReleaseOptions | WorkerChangeHandler): string | undefined;
/** Drops all pending delegation tracker state for a cleared or deleted session. */
export declare function clearDelegationWorkerTracking(effortState: object, sessionID: string): void;
//# sourceMappingURL=delegation-workers.d.ts.map