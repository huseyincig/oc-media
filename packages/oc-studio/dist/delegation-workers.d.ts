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
/**
 * Binds an asynchronously launched child session to its tracked worker instead of
 * releasing it. The worker then lives until the child session itself ends.
 */
export declare function attachDelegatedChild(effortState: object, event: DelegationCallEventLike, childSessionID: string, onWorkerChange?: WorkerChangeHandler): string | undefined;
/** Forgets an earlier terminal status when a (resumed) session starts executing again. */
export declare function noteDelegatedChildStarted(effortState: object, childSessionID: string): void;
/** Releases background workers bound to a child session that ended; returns their parent sessions. */
export declare function releaseBackgroundChild(effortState: object, childSessionID: string, status: string, onWorkerChange?: WorkerChangeHandler): string[];
/**
 * Cleans up a session whose execution ended while keeping workers whose child
 * session is still running. Returns `false` when nothing has to be kept, so the
 * caller can clear the whole session.
 */
export declare function releaseIdleSessionWorkers(effortState: object, sessionID: string, status: string, isChildActive: (childSessionID: string) => boolean): boolean;
/** Drops all pending delegation tracker state for a cleared or deleted session. */
export declare function clearDelegationWorkerTracking(effortState: object, sessionID: string): void;
//# sourceMappingURL=delegation-workers.d.ts.map