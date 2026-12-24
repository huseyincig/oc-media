import type { ActivityEntryInput, WorkerDetailInput } from "./worker-activity.js";
/** Minimal effort-state surface needed for active delegated worker tracking. */
export interface DelegationWorkerStateLike {
    addWorker?(sessionID: string, workerID: string): unknown;
    trackWorker?(sessionID: string, workerID: string): unknown;
    removeWorker?(sessionID: string, workerID: string): unknown;
    upsertWorkerDetail?(sessionID: string, detail: WorkerDetailInput): unknown;
    removeWorkerDetail?(sessionID: string, workerID: string): unknown;
    recordActivity?(sessionID: string, entry: ActivityEntryInput): unknown;
}
/** Structural view of an event that starts or ends a delegated tool call. */
export interface DelegationCallEventLike {
    sessionID: string;
    id?: string;
    callID?: string;
    status?: string;
    input?: unknown;
}
/** Builds a unique worker key so parallel same-role workers never collapse. */
export declare function createWorkerKey(agent: string, _childSessionID?: string, callID?: string): string;
/** Records an active delegated worker and remembers its call for `execute.after`. */
export declare function trackDelegatedWorker(effortState: object, event: DelegationCallEventLike, agent: string, childSessionID?: string): string | undefined;
/** Removes the tracked worker for a completed or failed delegated call. */
export declare function releaseDelegatedWorker(effortState: object, event: DelegationCallEventLike): string | undefined;
//# sourceMappingURL=delegation-workers.d.ts.map