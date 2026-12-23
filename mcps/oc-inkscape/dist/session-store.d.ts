import type { DocumentSession, SnapshotRecord } from "./types.js";
export declare class WorkspacePathError extends Error {
    constructor(message: string);
}
export interface SessionStoreOptions {
    sessionsDir?: string;
    now?: () => Date;
}
export interface CreateSessionOptions {
    title?: string;
    svg: string;
    id?: string;
}
export interface WriteWorkingCopyOptions {
    label?: string;
    snapshot?: boolean;
}
export interface SaveResult {
    path: string;
    relativePath: string;
    sizeBytes: number;
    session: DocumentSession;
}
export interface SafeOutputPathOptions {
    overwrite?: boolean;
    allowExisting?: boolean;
}
export interface RestoreResult {
    session: DocumentSession;
    restoredSnapshot: SnapshotRecord;
    preRestoreSnapshot: SnapshotRecord;
}
/** Resolve a user path inside `workspaceRoot`, blocking traversal and escaping symlinks. */
export declare function resolveWorkspacePath(workspaceRoot: string, targetPath: string): {
    absolutePath: string;
    relativePath: string;
};
/** Canonicalize real parent+basename, rejecting internal git/session paths, symlink targets and unapproved overwrites. */
export declare function resolveSafeOutputPath(workspaceRoot: string, sessionsDir: string, targetPath: string, options?: SafeOutputPathOptions): {
    absolutePath: string;
    relativePath: string;
};
/** Workspace-confined registry for SVG sessions, snapshots, undo/restore and safe saves. */
export declare class SessionStore {
    readonly workspaceRoot: string;
    readonly sessionsDir: string;
    private readonly now;
    private activeSessionId;
    constructor(workspaceRoot: string, options?: SessionStoreOptions);
    private generateSessionId;
    private persistSession;
    private normalizeLoadedSession;
    /** Create a new session with immutable `original.svg` and atomic working copy. */
    createSession(options: CreateSessionOptions): DocumentSession;
    createSession(title: string, svg: string, options?: {
        id?: string;
    }): DocumentSession;
    /** Load a session by id (and remember it as the active convenience session). */
    getSession(sessionId: string): DocumentSession;
    /** List all persisted sessions in deterministic id order. */
    listSessions(): DocumentSession[];
    /** Read the current working SVG text. */
    readWorkingCopy(sessionId: string): string;
    private createSnapshot;
    /** Snapshot the current working copy, then atomically write new SVG content. */
    writeWorkingCopy(sessionId: string, svg: string, options?: WriteWorkingCopyOptions): DocumentSession;
    /** Return snapshots for a session (or the active session when omitted). */
    listSnapshots(sessionId?: string): SnapshotRecord[];
    private requireActiveOr;
    /** Undo by restoring a snapshot after snapshotting current working copy (reversible). */
    undo(sessionId: string, steps?: number): RestoreResult;
    undo(steps?: number): RestoreResult;
    private findSnapshot;
    /** Restore a snapshot after snapshotting current working copy so restore is reversible. */
    restore(sessionId: string, snapshotId: string): RestoreResult;
    restore(snapshotId: string): RestoreResult;
    /** Save the working copy to a workspace-confined path; omitted path uses savedPath or `<id>.svg`. */
    save(sessionId: string, targetPath?: string): SaveResult;
    save(targetPath: string): SaveResult;
}
/** Alias for consumers that prefer the explicit document-session name. */
export { SessionStore as DocumentSessionStore };
//# sourceMappingURL=session-store.d.ts.map