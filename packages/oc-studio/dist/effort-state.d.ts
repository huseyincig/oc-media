import type { EffortMode, EffortTier } from "./config.js";
import type { ActivityEntry, ActivityEntryInput, WorkerDetail, WorkerDetailInput, WorkerDetailPatch } from "./worker-activity.js";
export type { ActivityEntry, ActivityEntryInput, WorkerDetail, WorkerDetailInput, WorkerDetailPatch, } from "./worker-activity.js";
/** Minimal storage surface compatible with the host `ctx.storage` domain. */
export interface StorageLike {
    get(key: string): Promise<unknown>;
    set(key: string, value: unknown): Promise<void>;
    remove(key: string): Promise<void>;
}
/** One recorded preview request, kept in a bounded per-session history. */
export interface RecentPreview {
    path: string;
    mode?: string;
    compareWith?: string;
    requestedAt: string;
}
/** Input accepted when recording a preview: a path or a partial record. */
export type RecentPreviewInput = string | {
    path: string;
    mode?: string;
    compareWith?: string;
    requestedAt?: string | number | Date;
};
/** Maximum previews retained per session. */
export declare const MAX_RECENT_PREVIEWS = 20;
/** Storage key holding the effort mode for a session. */
export declare function effortStorageKey(sessionID: string): string;
/**
 * Per-session effort state backed by host storage, with a synchronous cache,
 * active-worker tracking, and a bounded recent-preview history.
 */
export declare class EffortStateManager {
    private readonly storage;
    private readonly defaultMode;
    private readonly modes;
    private readonly generations;
    private readonly workers;
    private readonly previews;
    private readonly workerActivity;
    constructor(storage?: StorageLike | null, defaultMode?: EffortMode);
    /** The configured fallback mode used when a session has no stored value. */
    getDefaultMode(): EffortMode;
    /** Reads the cached mode synchronously, falling back to the default. */
    getEffortSync(sessionID: string): EffortMode;
    /** Alias for {@link getEffortSync}. */
    getMode(sessionID: string): EffortMode;
    /** Returns the cached explicit per-session mode, or undefined when unset. */
    getExplicitEffortSync(sessionID: string): EffortMode | undefined;
    /**
     * Resolves an explicit per-session mode from cache or storage. Returns
     * undefined when the session has no user-set value, so the configured
     * default mode remains only a fallback instead of an explicit lock.
     */
    private generationOf;
    private bumpGeneration;
    getExplicitEffort(sessionID: string): Promise<EffortMode | undefined>;
    /**
     * Resolves the stored mode from cache or storage. Invalid stored values
     * are ignored and the default mode is returned.
     */
    getEffort(sessionID: string): Promise<EffortMode>;
    /** Alias for {@link getEffort}. */
    getModeAsync(sessionID: string): Promise<EffortMode>;
    /** Primes the synchronous cache without touching storage. */
    setEffortSync(sessionID: string, mode: EffortMode): EffortMode;
    /** Sets and persists an explicit session mode, recording effort activity. */
    setExplicitEffort(sessionID: string, mode: EffortMode): Promise<EffortMode>;
    /**
     * Sets and persists the session mode. The cache is updated even when
     * storage is unavailable or fails, so the session keeps working offline.
     */
    setEffort(sessionID: string, mode: EffortMode): Promise<EffortMode>;
    /** Alias for {@link setEffort}. */
    setMode(sessionID: string, mode: EffortMode): Promise<EffortMode>;
    /**
     * Resolves the effective tier synchronously: an explicit tier lock wins,
     * then the role default, then the configured default mode when it is a
     * tier, and finally `balanced`.
     */
    resolveTier(sessionID: string, roleDefault?: EffortTier | EffortMode): EffortTier;
    /** Async variant of {@link resolveTier} that loads stored state first. */
    resolveTierAsync(sessionID: string, roleDefault?: EffortTier | EffortMode): Promise<EffortTier>;
    /** Marks a worker (for example a delegated subagent session) as active. */
    addWorker(sessionID: string, workerID: string): string[];
    /** Alias for {@link addWorker}. */
    trackWorker(sessionID: string, workerID: string): string[];
    /** Removes a worker; empty sessions are dropped from the map. */
    removeWorker(sessionID: string, workerID: string): string[];
    /** Returns a sorted copy of the active worker ids for a session. */
    getActiveWorkers(sessionID: string): string[];
    /** Returns the number of active workers, optionally for one session. */
    activeWorkerCount(sessionID?: string): number;
    /**
     * Clears all active workers and details for a session, closing any
     * still-running history entry with the given terminal status.
     */
    clearWorkers(sessionID: string, status?: string): void;
    /** Creates or updates a worker detail entry for a session. */
    upsertWorkerDetail(sessionID: string, detail: WorkerDetailInput): WorkerDetail[];
    /** Removes one worker detail entry and returns the remaining details. */
    removeWorkerDetail(sessionID: string, workerID: string, patch?: WorkerDetailPatch): WorkerDetail[];
    /** Returns a copy of the tracked worker details for a session. */
    getWorkerDetails(sessionID: string): WorkerDetail[];
    /** Returns a copy of bounded recent worker history, newest first. */
    getWorkerHistory(sessionID: string): WorkerDetail[];
    /** Records one bounded activity entry for a session (newest first). */
    recordActivity(sessionID: string, entry: ActivityEntryInput): ActivityEntry[];
    /** Returns a copy of the bounded activity feed, newest first. */
    getActivity(sessionID: string): ActivityEntry[];
    /**
     * Records a preview at the front of the session history, de-duplicating by
     * path/mode/compareWith and keeping at most {@link MAX_RECENT_PREVIEWS}.
     */
    addRecentPreview(sessionID: string, preview: RecentPreviewInput): RecentPreview[];
    /** Alias for {@link addRecentPreview}. */
    recordPreview(sessionID: string, preview: RecentPreviewInput): RecentPreview[];
    /** Returns a copy of the bounded recent-preview history, newest first. */
    getRecentPreviews(sessionID: string): RecentPreview[];
    /** Clears the recent-preview history for a session. */
    clearRecentPreviews(sessionID: string): void;
    /** Forgets all in-memory and stored state for a session. */
    clearSession(sessionID: string): Promise<void>;
    /** Returns a snapshot of the session state for RPC handlers. */
    snapshot(sessionID: string): {
        effortMode: EffortMode;
        activeWorkers: string[];
        recentPreviews: RecentPreview[];
    };
}
/** Creates an {@link EffortStateManager} bound to optional host storage. */
export declare function createEffortState(storage?: StorageLike | null, defaultMode?: EffortMode): EffortStateManager;
/** Alias for {@link EffortStateManager}. */
export declare const EffortState: typeof EffortStateManager;
//# sourceMappingURL=effort-state.d.ts.map