import type { DocumentSession, RestoreResult, SaveResult, SnapshotRecord } from "./types.js";
export type { RestoreResult, SaveResult } from "./types.js";
export { STALE_TEMP_MAX_AGE_MS } from "./session-files.js";
export { canonicalizeWorkspaceRoot, resolveSafeOutputPath, resolveWorkspacePath, WorkspacePathError, type ResolvedWorkspacePath, type SafeOutputPathOptions, } from "./workspace-paths.js";
export interface SessionStoreOptions {
    sessionsDir?: string;
    now?: () => Date;
}
export interface CreateSessionOptions {
    title?: string;
    id?: string;
    initialBuffer?: Buffer | Uint8Array;
    sourcePath?: string;
}
export interface CreateSessionShortOptions {
    id?: string;
    sourcePath?: string;
}
export interface CommitWorkingFileOptions {
    label?: string;
    snapshot?: boolean;
}
export interface WriteWorkingCopyOptions {
    label?: string;
    snapshot?: boolean;
}
export declare const MAX_SNAPSHOTS = 20;
/** Workspace-confined registry for KRA sessions, binary snapshots, undo/restore and safe saves. */
export declare class SessionStore {
    readonly workspaceRoot: string;
    readonly sessionsDir: string;
    private readonly now;
    private activeSessionId;
    constructor(workspaceRoot: string, options?: SessionStoreOptions);
    private confined;
    private removeSnapshotFile;
    private generateSessionId;
    private persistSession;
    private normalizeLoadedSession;
    private loadSession;
    /** Create a new session with immutable `original.kra` and atomic working copy. */
    createSession(options: CreateSessionOptions): DocumentSession;
    createSession(title: string, initialBuffer?: Buffer | Uint8Array, options?: CreateSessionShortOptions): DocumentSession;
    /** Load a session by id without changing the process-local active convenience session. */
    getSession(sessionId: string): DocumentSession;
    /** List all persisted sessions in deterministic id order without mutating active session state. */
    listSessions(): DocumentSession[];
    /** Read current working KRA bytes (binary-safe). */
    readWorkingCopy(sessionId: string): Buffer;
    /** Read immutable original KRA bytes (binary-safe). */
    readOriginalCopy(sessionId: string): Buffer;
    private createSnapshot;
    private pruneSnapshots;
    private discardSnapshot;
    /** Delete one snapshot record and its file (used to discard unused pre-mutation snapshots). */
    deleteSnapshot(sessionId: string, snapshotId: string): boolean;
    /** Snapshot the current working copy before external tooling mutates it. */
    snapshotWorkingCopy(sessionId: string, label?: string): SnapshotRecord;
    /** Atomically move updated KRA into `working.kra` with optional pre-mutation snapshot. */
    commitWorkingFile(sessionId: string, tempPath: string, options?: CommitWorkingFileOptions): DocumentSession;
    /** Persist updated metadata after an external tool has already written `working.kra` in place. */
    touchSession(sessionId: string): DocumentSession;
    /** Atomically replace `working.kra` with binary bytes, snapshotting first by default. */
    writeWorkingCopy(sessionId: string, content: Buffer | Uint8Array, options?: WriteWorkingCopyOptions): DocumentSession;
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
    /** Save the working KRA copy to a workspace-confined `.kra` path with POSIX relativePath. */
    save(sessionId: string, targetPath?: string): SaveResult;
    save(targetPath: string): SaveResult;
}
/** Alias for consumers that prefer the explicit document-session name. */
export { SessionStore as DocumentSessionStore };
//# sourceMappingURL=session-store.d.ts.map