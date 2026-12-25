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
    status?: string;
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