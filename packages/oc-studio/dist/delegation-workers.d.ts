import { createWorkerKey } from "./delegation-workers-model.js";
import type { DelegationCallEventLike, DelegationWorkerStateLike, WorkerChangeHandler, WorkerReleaseOptions as BaseReleaseOptions, WorkerTrackingOptions } from "./delegation-workers-model.js";
export { createWorkerKey };
export type { DelegationCallEventLike, DelegationWorkerStateLike, WorkerChangeHandler, WorkerTrackingOptions, };
export interface WorkerReleaseOptions extends BaseReleaseOptions {
    /** Kept only when the worker completed. */
    resultExcerpt?: string;
}
/** Records an active delegated worker and remembers its call for `execute.after`. */
export declare function trackDelegatedWorker(effortState: object, event: DelegationCallEventLike, agent: string, childSessionID?: string, optionsOrCallback?: WorkerTrackingOptions | WorkerChangeHandler): string | undefined;
/** Models of this session's pending or running seats in one council round. */
export declare function runningSeatModels(effortState: object, sessionID: string, round: string): string[];
/** True while a pending delegated call is bound to this child session. */
export declare function isChildTracked(effortState: object, childSessionID: string): boolean;
/** True when a pending call or a supervised worker detail binds this child session to `agent`. */
export declare function isTrackedChildOf(effortState: object, childSessionID: string, agent: string): boolean;
/** The effort tier a running delegated child was launched with. */
export declare function delegatedEffortOf(effortState: object, childSessionID: string): string | undefined;
/** The session that launched a running delegated child. */
export declare function delegatingSessionOf(effortState: object, childSessionID: string): string | undefined;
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