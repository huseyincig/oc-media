/** Metadata tracked for one delegated worker. */
export interface WorkerDetail {
    id: string;
    roleId: string;
    label: string;
    status: string;
    childSessionID?: string;
    startedAt?: string;
    taskSummary?: string;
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
}
/** Activity kinds shown in the Studio activity feed. */
export type ActivityKind = "delegation" | "preview" | "export" | "effort";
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
export declare const MAX_ACTIVITY_ENTRIES = 50;
/**
 * Bounded per-session worker detail and activity tracking. Worker details are
 * keyed by worker id; activity is newest first and capped at
 * {@link MAX_ACTIVITY_ENTRIES} entries per session.
 */
export declare class WorkerActivityTracker {
    private readonly details;
    private readonly activity;
    upsertDetail(sessionID: string, input: WorkerDetailInput): WorkerDetail[];
    removeDetail(sessionID: string, workerID: string): WorkerDetail[];
    getDetails(sessionID: string): WorkerDetail[];
    record(sessionID: string, input: ActivityEntryInput): ActivityEntry[];
    getActivity(sessionID: string): ActivityEntry[];
    clearDetails(sessionID: string): void;
    clearSession(sessionID: string): void;
}
//# sourceMappingURL=worker-activity.d.ts.map