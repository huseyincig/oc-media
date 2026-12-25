/** Workspace-confined binary XCF session registry with reversible snapshots and safe saves. */
import { randomBytes } from "node:crypto";
import {
  chmodSync, closeSync, existsSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync,
  renameSync, unlinkSync, writeFileSync, type Stats,
} from "node:fs";
import path from "node:path";
import process from "node:process";
import type { DocumentSession, RestoreResult, SaveResult, SnapshotRecord } from "./types.js";
import { canonicalizeWorkspaceRoot, resolveSafeOutputPath, resolveWorkspacePath, WorkspacePathError } from "./session-paths.js";
import { lstatConfined } from "./session-guard.js";

export type { RestoreResult, SaveResult } from "./types.js";
export { WorkspacePathError, canonicalizeWorkspaceRoot, resolveSafeOutputPath, resolveWorkspacePath } from "./session-paths.js";
export type { ResolvedWorkspacePath, SafeOutputPathOptions } from "./session-paths.js";
export interface SessionStoreOptions { sessionsDir?: string; now?: () => Date; }
export interface CreateSessionOptions { title?: string; id?: string; initialBuffer?: Buffer | Uint8Array; sourcePath?: string; }
export interface CreateSessionShortOptions { id?: string; sourcePath?: string; }
export interface CommitWorkingFileOptions { label?: string; snapshot?: boolean; }
const SESSION_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
export const MAX_SNAPSHOTS = 20;
export const STALE_TEMP_MAX_AGE_MS = 5 * 60_000;
const SNAPSHOT_FILE_RE = /^\d{4,}\.xcf$/;

function validateSessionId(sessionId: string): string {
  if (typeof sessionId !== "string" || !SESSION_ID_RE.test(sessionId)) throw new Error(`Invalid session id: ${String(sessionId)}`);
  return sessionId;
}
function sweepStaleTempFiles(directory: string, depth = 0, nowMs = Date.now()): void {
  if (depth > 8) return;
  let entries;
  try { entries = readdirSync(directory, { withFileTypes: true }); } catch { return; }
  for (const entry of entries) {
    const candidate = path.join(directory, entry.name);
    if (entry.isDirectory()) { sweepStaleTempFiles(candidate, depth + 1, nowMs); continue; }
    if (entry.isFile() && entry.name.toLowerCase().endsWith(".tmp")) {
      try {
        const info = lstatSync(candidate);
        if (nowMs - info.mtimeMs < STALE_TEMP_MAX_AGE_MS) continue;
        unlinkSync(candidate);
      } catch { /* best effort cleanup */ }
    }
  }
}
function atomicWriteBufferSync(filePath: string, content: Buffer): void {
  const directory = path.dirname(filePath);
  mkdirSync(directory, { recursive: true });
  const tempPath = path.join(directory, `.${path.basename(filePath)}.${process.pid}.${randomBytes(16).toString("hex")}.tmp`);
  let created = false, fd: number | undefined;
  try {
    fd = openSync(tempPath, "wx", 0o600);
    created = true;
    writeFileSync(fd, content);
    closeSync(fd); fd = undefined;
    renameSync(tempPath, filePath);
  } catch (error) {
    if (fd !== undefined) { try { closeSync(fd); } catch { /* descriptor may already be closed */ } }
    if (created) { try { unlinkSync(tempPath); } catch { /* temp may not exist */ } }
    throw error;
  }
}
function writeImmutableBufferSync(filePath: string, content: Buffer): void {
  mkdirSync(path.dirname(filePath), { recursive: true });
  writeFileSync(filePath, content, { flag: "wx", mode: 0o400 });
  try { chmodSync(filePath, 0o400); } catch { /* best effort on Windows */ }
}
function toPosixRelative(relativePath: string): string { return relativePath.split(path.sep).join("/"); }
function slugify(value: string): string {
  return value.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 32) || "session";
}

/** Workspace-confined registry for XCF sessions, binary snapshots, undo/restore and safe saves. */
export class SessionStore {
  readonly workspaceRoot: string;
  readonly sessionsDir: string;
  private readonly now: () => Date;
  private activeSessionId: string | null = null;
  constructor(workspaceRoot: string, options: SessionStoreOptions = {}) {
    if (typeof workspaceRoot !== "string" || workspaceRoot.trim().length === 0) {
      throw new Error("SessionStore requires a non-empty workspace root.");
    }
    mkdirSync(path.resolve(workspaceRoot), { recursive: true });
    this.workspaceRoot = canonicalizeWorkspaceRoot(workspaceRoot);
    // Kept lexical so that later symlink checks see the links themselves rather than their targets.
    this.sessionsDir = resolveWorkspacePath(this.workspaceRoot, options.sessionsDir ?? ".oc-gimp/sessions").absolutePath;
    this.now = options.now ?? (() => new Date());
    try {
      if (this.confined(this.sessionsDir, "directory")) sweepStaleTempFiles(this.sessionsDir);
    } catch { /* unsafe session storage is rejected by the operation that uses it */ }
  }
  private confined(target: string, kind: "file" | "directory"): boolean {
    const relative = path.relative(this.sessionsDir, target);
    const within = relative.startsWith("..") || path.isAbsolute(relative) ? undefined : this.sessionsDir;
    return lstatConfined(this.workspaceRoot, target, kind, within);
  }
  private removeSnapshotFile(session: DocumentSession, fileName: string): void {
    if (!SNAPSHOT_FILE_RE.test(fileName)) return;
    const target = path.join(session.snapshotsDir, fileName);
    try { if (this.confined(target, "file")) unlinkSync(target); } catch { /* best effort; unsafe paths are kept */ }
  }
  private generateSessionId(title: string): string {
    const base = slugify(title);
    for (let attempt = 0; attempt < 20; attempt += 1) {
      const candidate = `${base}-${randomBytes(4).toString("hex")}`;
      if (!existsSync(path.join(this.sessionsDir, candidate))) return candidate;
    }
    return `${base}-${Date.now().toString(36)}`;
  }
  private persistSession(session: DocumentSession): void {
    this.confined(session.sessionDir, "directory");
    this.confined(path.join(session.sessionDir, "session.json"), "file");
    atomicWriteBufferSync(path.join(session.sessionDir, "session.json"), Buffer.from(`${JSON.stringify(session, null, 2)}\n`));
  }
  private normalizeLoadedSession(sessionId: string, raw: string): DocumentSession {
    const parsed = JSON.parse(raw) as Partial<DocumentSession>;
    const sessionDir = path.join(this.sessionsDir, sessionId), snapshotsDir = path.join(sessionDir, "snapshots");
    const snapshots: SnapshotRecord[] = Array.isArray(parsed.snapshots)
      ? parsed.snapshots.filter((s): s is SnapshotRecord => Boolean(s) && typeof s.id === "string" && typeof s.fileName === "string" && SNAPSHOT_FILE_RE.test(s.fileName))
        .map((s) => ({ ...s, path: path.join(snapshotsDir, s.fileName) })).sort((a, b) => a.number - b.number)
      : [];
    this.confined(path.join(sessionDir, "original.xcf"), "file");
    this.confined(path.join(sessionDir, "working.xcf"), "file");
    this.confined(snapshotsDir, "directory");
    for (const snapshot of snapshots) this.confined(snapshot.path, "file");
    let savedPath: string | null = null;
    if (typeof parsed.savedPath === "string" && parsed.savedPath.trim()) {
      try {
        const resolved = resolveSafeOutputPath(this.workspaceRoot, this.sessionsDir, parsed.savedPath, { allowExisting: true });
        if (resolved.absolutePath.toLowerCase().endsWith(".xcf")) savedPath = toPosixRelative(resolved.relativePath);
      } catch { savedPath = null; }
    }
    let sourcePath: string | null = null;
    if (typeof parsed.sourcePath === "string" && parsed.sourcePath.trim()) {
      try { sourcePath = toPosixRelative(resolveWorkspacePath(this.workspaceRoot, parsed.sourcePath).relativePath); } catch { sourcePath = null; }
    }
    const nowIso = this.now().toISOString();
    return {
      id: sessionId, title: typeof parsed.title === "string" ? parsed.title : "Untitled",
      workspaceRoot: this.workspaceRoot, sessionDir, originalPath: path.join(sessionDir, "original.xcf"),
      workingPath: path.join(sessionDir, "working.xcf"), snapshotsDir, sourcePath, savedPath,
      createdAt: typeof parsed.createdAt === "string" ? parsed.createdAt : nowIso,
      updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : nowIso,
      snapshotCount: snapshots.length, snapshots,
    };
  }

  /** Create a new session with immutable `original.xcf` and atomic working copy. */
  createSession(options: CreateSessionOptions): DocumentSession;
  createSession(title: string, initialBuffer?: Buffer | Uint8Array, options?: CreateSessionShortOptions): DocumentSession;
  createSession(
    input: CreateSessionOptions | string, bufferArg?: Buffer | Uint8Array, extra?: CreateSessionShortOptions,
  ): DocumentSession {
    const options: CreateSessionOptions = typeof input === "string"
      ? { title: input, ...(bufferArg !== undefined ? { initialBuffer: bufferArg } : {}), ...(extra ?? {}) } : input;
    if (!options || typeof options !== "object") throw new Error("createSession requires an options object or title.");
    let sourcePath: string | null = null, sourceAbsolute: string | undefined;
    if (options.sourcePath !== undefined) {
      const resolved = resolveWorkspacePath(this.workspaceRoot, options.sourcePath);
      sourcePath = toPosixRelative(resolved.relativePath); sourceAbsolute = resolved.absolutePath;
    }
    let initial: Buffer;
    if (options.initialBuffer !== undefined) {
      if (!(options.initialBuffer instanceof Uint8Array)) throw new Error("createSession `initialBuffer` must be a Buffer.");
      initial = Buffer.from(options.initialBuffer);
    } else if (sourceAbsolute !== undefined) {
      if (!lstatSync(sourceAbsolute).isFile()) throw new Error(`Source path is not a regular file: ${options.sourcePath}`);
      initial = readFileSync(sourceAbsolute);
    } else { initial = Buffer.alloc(0); }
    const title = (typeof options.title === "string" && options.title.trim()) || "Untitled";
    const id = options.id ? validateSessionId(options.id) : this.generateSessionId(title);
    const sessionDir = path.join(this.sessionsDir, id);
    this.confined(this.sessionsDir, "directory");
    this.confined(sessionDir, "directory");
    if (existsSync(sessionDir)) throw new Error(`Session already exists: ${id}`);
    mkdirSync(path.join(sessionDir, "snapshots"), { recursive: true });
    const originalPath = path.join(sessionDir, "original.xcf"), workingPath = path.join(sessionDir, "working.xcf");
    writeImmutableBufferSync(originalPath, initial);
    atomicWriteBufferSync(workingPath, initial);
    const timestamp = this.now().toISOString();
    const session: DocumentSession = {
      id, title, workspaceRoot: this.workspaceRoot, sessionDir, originalPath, workingPath,
      snapshotsDir: path.join(sessionDir, "snapshots"), sourcePath, savedPath: null,
      createdAt: timestamp, updatedAt: timestamp, snapshotCount: 0, snapshots: [],
    };
    this.persistSession(session);
    this.activeSessionId = id;
    return session;
  }
  /** Load a session by id without mutating the active convenience session. */
  getSession(sessionId: string): DocumentSession {
    validateSessionId(sessionId);
    const sessionDir = path.join(this.sessionsDir, sessionId), metadataPath = path.join(sessionDir, "session.json");
    if (!this.confined(sessionDir, "directory") || !this.confined(metadataPath, "file")) throw new Error(`Session not found: ${sessionId}`);
    return this.normalizeLoadedSession(sessionId, readFileSync(metadataPath, "utf8"));
  }
  /** List all persisted sessions in deterministic id order. */
  listSessions(): DocumentSession[] {
    if (!this.confined(this.sessionsDir, "directory")) return [];
    return readdirSync(this.sessionsDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort()
      .map((id) => { try { return this.getSession(id); } catch { return null; } })
      .filter((session): session is DocumentSession => session !== null);
  }
  /** Read current working XCF bytes (binary-safe). */
  readWorkingCopy(sessionId: string): Buffer { return readFileSync(this.getSession(sessionId).workingPath); }
  /** Read immutable original XCF bytes (binary-safe). */
  readOriginalCopy(sessionId: string): Buffer { return readFileSync(this.getSession(sessionId).originalPath); }

  private createSnapshot(session: DocumentSession, label: string): SnapshotRecord {
    this.confined(session.workingPath, "file");
    const content = readFileSync(session.workingPath);
    this.confined(session.snapshotsDir, "directory");
    mkdirSync(session.snapshotsDir, { recursive: true });
    let number = session.snapshots.reduce((max, snapshot) => Math.max(max, snapshot.number), 0) + 1;
    let id = String(number).padStart(4, "0"), fileName = `${id}.xcf`, snapshotPath = path.join(session.snapshotsDir, fileName);
    while (existsSync(snapshotPath)) {
      number += 1; id = String(number).padStart(4, "0"); fileName = `${id}.xcf`; snapshotPath = path.join(session.snapshotsDir, fileName);
    }
    writeImmutableBufferSync(snapshotPath, content);
    const record: SnapshotRecord = { id, number, fileName, path: snapshotPath, label, createdAt: this.now().toISOString(), sizeBytes: content.length };
    session.snapshots.push(record);
    session.snapshots.sort((a, b) => a.number - b.number);
    session.snapshotCount = session.snapshots.length;
    this.pruneSnapshots(session);
    return record;
  }
  private pruneSnapshots(session: DocumentSession): void {
    while (session.snapshots.length > MAX_SNAPSHOTS) {
      const oldest = session.snapshots.shift();
      if (!oldest) break;
      this.removeSnapshotFile(session, oldest.fileName);
    }
    session.snapshotCount = session.snapshots.length;
  }
  private discardSnapshot(session: DocumentSession, snapshot: SnapshotRecord): void {
    const index = session.snapshots.findIndex((item) => item.id === snapshot.id);
    if (index >= 0) session.snapshots.splice(index, 1);
    session.snapshotCount = session.snapshots.length;
    this.removeSnapshotFile(session, snapshot.fileName);
  }
  /** Delete one snapshot record and its file (used to discard unused pre-mutation snapshots). */
  deleteSnapshot(sessionId: string, snapshotId: string): boolean {
    const session = this.getSession(sessionId);
    const match = session.snapshots.find((snapshot) => snapshot.id === snapshotId);
    if (!match) return false;
    this.discardSnapshot(session, match);
    session.updatedAt = this.now().toISOString();
    this.persistSession(session);
    return true;
  }
  /** Snapshot the current working copy before external tooling mutates it. */
  snapshotWorkingCopy(sessionId: string, label = "snapshot"): SnapshotRecord {
    const session = this.getSession(sessionId);
    const record = this.createSnapshot(session, typeof label === "string" && label.trim() ? label : "snapshot");
    session.updatedAt = this.now().toISOString();
    this.persistSession(session);
    return record;
  }
  /** Atomically move updated XCF into `working.xcf` with optional pre-mutation snapshot. */
  commitWorkingFile(sessionId: string, tempPath: string, options: CommitWorkingFileOptions = {}): DocumentSession {
    if (typeof tempPath !== "string" || tempPath.length === 0) throw new Error("commitWorkingFile requires a non-empty tempPath.");
    const session = this.getSession(sessionId), resolved = resolveWorkspacePath(this.workspaceRoot, tempPath);
    const tempAbsolute = resolved.absolutePath;
    let info: Stats;
    try { info = lstatSync(tempAbsolute); } catch { throw new Error(`Updated working file not found: ${tempPath}`); }
    if (!info.isFile()) throw new WorkspacePathError(`Updated working file is not a regular file: ${tempPath}`);
    if (tempAbsolute === session.originalPath) throw new WorkspacePathError("Refusing to commit original.xcf as the working file.");
    const createdSnapshot = options.snapshot !== false ? this.createSnapshot(session, options.label ?? "pre-mutation") : undefined;
    try {
      try { renameSync(tempAbsolute, session.workingPath); } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EXDEV") throw error;
        atomicWriteBufferSync(session.workingPath, readFileSync(tempAbsolute));
        try { unlinkSync(tempAbsolute); } catch { /* source may already be gone */ }
      }
      session.updatedAt = this.now().toISOString(); this.persistSession(session);
      return session;
    } catch (error) {
      if (createdSnapshot) this.discardSnapshot(session, createdSnapshot);
      throw error;
    }
  }
  /** Return snapshots for a session (or the active session when omitted). */
  listSnapshots(sessionId?: string): SnapshotRecord[] {
    const id = sessionId ?? this.activeSessionId;
    if (!id) throw new Error("listSnapshots requires a session id when no session is active.");
    return this.getSession(id).snapshots.map((snapshot) => ({ ...snapshot }));
  }
  private requireActiveOr(sessionId?: string): string {
    const id = sessionId ?? this.activeSessionId;
    if (!id) throw new Error("No active session; provide a session id.");
    return id;
  }
  /** Undo by restoring a snapshot after snapshotting current working copy (reversible). */
  undo(sessionId: string, steps?: number): RestoreResult;
  undo(steps?: number): RestoreResult;
  undo(sessionIdOrSteps: string | number = 1, maybeSteps = 1): RestoreResult {
    let sessionId: string, steps: number;
    if (typeof sessionIdOrSteps === "number") { sessionId = this.requireActiveOr(undefined); steps = sessionIdOrSteps; }
    else { sessionId = validateSessionId(sessionIdOrSteps); steps = maybeSteps; }
    if (!Number.isInteger(steps) || steps < 1) throw new Error("undo steps must be a positive integer.");
    const session = this.getSession(sessionId), snapshots = [...session.snapshots].sort((a, b) => a.number - b.number);
    if (snapshots.length === 0) throw new Error("No snapshots available to undo.");
    if (steps > snapshots.length) throw new Error(`Cannot undo ${steps} step(s): only ${snapshots.length} snapshot(s) available.`);
    const target = snapshots[snapshots.length - steps], targetPath = path.join(session.snapshotsDir, path.basename(target.fileName));
    if (!existsSync(targetPath)) throw new Error(`Snapshot file missing: ${targetPath}`);
    const targetContent = readFileSync(targetPath);
    const preRestoreSnapshot = this.createSnapshot(session, "pre-undo");
    atomicWriteBufferSync(session.workingPath, targetContent);
    session.updatedAt = this.now().toISOString(); this.persistSession(session);
    return { session, restoredSnapshot: target, preRestoreSnapshot };
  }
  private findSnapshot(session: DocumentSession, snapshotId: string): SnapshotRecord {
    const needle = snapshotId.trim(), lower = needle.toLowerCase();
    if (lower === "latest") {
      const latest = [...session.snapshots].sort((a, b) => a.number - b.number).pop();
      if (!latest) throw new Error("No snapshots available to restore.");
      return latest;
    }
    const match = session.snapshots.find((snapshot) => snapshot.id === needle || snapshot.fileName === needle
      || String(snapshot.number) === needle || `snapshot-${snapshot.id}` === lower
      || `snapshot-${snapshot.number}` === lower);
    if (!match) throw new Error(`Snapshot not found: ${snapshotId}`);
    return match;
  }
  /** Restore a snapshot after snapshotting current working copy so restore is reversible. */
  restore(sessionId: string, snapshotId: string): RestoreResult;
  restore(snapshotId: string): RestoreResult;
  restore(sessionIdOrSnapshot: string, maybeSnapshot?: string): RestoreResult {
    let sessionId: string, snapshotId: string;
    if (maybeSnapshot !== undefined) { sessionId = validateSessionId(sessionIdOrSnapshot); snapshotId = maybeSnapshot; }
    else { sessionId = this.requireActiveOr(undefined); snapshotId = sessionIdOrSnapshot; }
    const session = this.getSession(sessionId), snapshot = this.findSnapshot(session, snapshotId);
    const snapshotPath = path.join(session.snapshotsDir, path.basename(snapshot.fileName));
    if (!existsSync(snapshotPath)) throw new Error(`Snapshot file missing: ${snapshotPath}`);
    const snapshotContent = readFileSync(snapshotPath);
    const preRestoreSnapshot = this.createSnapshot(session, "pre-restore");
    atomicWriteBufferSync(session.workingPath, snapshotContent);
    session.updatedAt = this.now().toISOString(); this.persistSession(session);
    return { session, restoredSnapshot: snapshot, preRestoreSnapshot };
  }
  /** Save the working XCF copy to a workspace-confined `.xcf` path with POSIX relativePath. */
  save(sessionId: string, targetPath?: string): SaveResult;
  save(targetPath: string): SaveResult;
  save(sessionIdOrPath: string, maybeTargetPath?: string): SaveResult {
    let sessionId: string, targetInput: string | undefined;
    if (maybeTargetPath !== undefined) { sessionId = validateSessionId(sessionIdOrPath); targetInput = maybeTargetPath; }
    else if (SESSION_ID_RE.test(sessionIdOrPath) && existsSync(path.join(this.sessionsDir, sessionIdOrPath, "session.json"))) {
      sessionId = validateSessionId(sessionIdOrPath); targetInput = undefined;
    } else { sessionId = this.requireActiveOr(undefined); targetInput = sessionIdOrPath; }
    const session = this.getSession(sessionId), chosenTarget = targetInput ?? session.savedPath ?? `${session.id}.xcf`;
    // doc_save can repeat to session.savedPath (or an explicit target) without requiring an overwrite flag.
    const { absolutePath, relativePath } = resolveSafeOutputPath(this.workspaceRoot, this.sessionsDir, chosenTarget, { overwrite: true });
    if (!absolutePath.toLowerCase().endsWith(".xcf")) throw new WorkspacePathError(`Save target must use the .xcf extension: ${chosenTarget}`);
    const content = readFileSync(session.workingPath);
    atomicWriteBufferSync(absolutePath, content);
    const normalizedRelativePath = toPosixRelative(relativePath);
    session.savedPath = normalizedRelativePath; session.updatedAt = this.now().toISOString(); this.persistSession(session);
    return { path: absolutePath, relativePath: normalizedRelativePath, sizeBytes: content.length, session };
  }
}

/** Alias for consumers that prefer the explicit document-session name. */
export { SessionStore as DocumentSessionStore };
