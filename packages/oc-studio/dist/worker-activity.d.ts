/** Metadata tracked for one delegated worker. */
export interface WorkerDetail {
    id: string;
    roleId: string;
    label: string;
    status: string;
    childSessionID?: string;
    startedAt?: string;
    taskSummary?: string;
    endedAt?: string;
    durationMs?: number;
    model?: string;
    variant?: string;
    effort?: string;
    parentId?: string;
    /** Current worker execution phase observed by the watchdog. */
    phase?: string;
    /** Watchdog health state for the worker. */
    health?: string;
    /** Human-readable watchdog stall/loop reason when not healthy. */
    stallReason?: string;
    /** Cumulative streamed reasoning characters for the current turn. */
    reasoningChars?: number;
    /** Cumulative streamed output characters for the current turn. */
    outputChars?: number;
    /** Tool calls observed in the current turn. */
    toolCount?: number;
    /** Most recently invoked tool name. */
    lastTool?: string;
    /** ISO timestamp of the worker's latest observed session event. */
    lastEventAt?: string;
    /** Why a failed run failed. */
    failureClass?: string;
    /** Council seat presentation fields. */
    seatLabel?: string;
    seatRound?: string;
    seatLens?: string;
    /** Public excerpt of a completed worker's reply. */
    resultExcerpt?: string;
}
/** Input accepted when upserting a worker detail; required fields default safely. */
export interface WorkerDetailInput {
    id: string;
    roleId?: string;
    label?: string;
    status?: string;
    childSessionID?: string;
    startedAt?: string;
    taskSummary?: string;
    endedAt?: string;
    durationMs?: number;
    model?: string;
    variant?: string;
    effort?: string;
    parentId?: string;
    phase?: string;
    health?: string;
    stallReason?: string;
    reasoningChars?: number;
    outputChars?: number;
    toolCount?: number;
    lastTool?: string;
    lastEventAt?: string;
    failureClass?: string;
    seatLabel?: string;
    seatRound?: string;
    seatLens?: string;
    resultExcerpt?: string;
}
/** Patch applied when completing/releasing a worker detail. */
export type WorkerDetailPatch = Partial<Omit<WorkerDetailInput, "id">>;
/** Activity kinds shown in the Studio activity feed. */
export type ActivityKind = "delegation" | "preview" | "export" | "effort" | "tool" | "qa";
/** One activity record for a session. */
export interface ActivityEntry {
    id: string;
    kind: ActivityKind;
    label: string;
    path?: string;
    roleId?: string;
    workerId?: string;
    status?: string;
    failureClass?: string;
    timestamp: string;
}
/** Activity input; `id` and `timestamp` are generated when omitted. */
export type ActivityEntryInput = Omit<ActivityEntry, "id" | "timestamp"> & {
    id?: string;
    timestamp?: string;
};
/** Maximum activity entries retained per session (newest first). */
export declare const MAX_ACTIVITY_ENTRIES = 100;
/** Maximum worker history records retained per session (newest first). */
export declare const MAX_WORKER_HISTORY_ENTRIES = 30;
/**
 * Bounded per-session worker detail, history and activity tracking. Worker
 * details are keyed by worker id; activity and worker history are newest first
 * and capped per session.
 */
export declare class WorkerActivityTracker {
    private readonly details;
    private readonly activity;
    private readonly history;
    private recordHistory;
    upsertDetail(sessionID: string, input: WorkerDetailInput): WorkerDetail[];
    removeDetail(sessionID: string, workerID: string, patch?: WorkerDetailPatch): WorkerDetail[];
    getDetails(sessionID: string): WorkerDetail[];
    getWorkerHistory(sessionID: string): WorkerDetail[];
    record(sessionID: string, input: ActivityEntryInput): ActivityEntry[];
    getActivity(sessionID: string): ActivityEntry[];
    clearDetails(sessionID: string): void;
    clearSession(sessionID: string): void;
}
//# sourceMappingURL=worker-activity.d.ts.map