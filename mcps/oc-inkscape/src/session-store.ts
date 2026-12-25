/** Workspace-confined document session registry with reversible snapshots and safe saves. */
import { randomBytes } from "node:crypto";
import {
  chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync,
  unlinkSync, writeFileSync,
} from "node:fs";
import path from "node:path";
import process from "node:process";
import type { DocumentSession, SnapshotRecord } from "./types.js";
import {
  canonicalizeWorkspaceRoot, resolveSafeOutputPath, resolveWorkspacePath, WorkspacePathError,
} from "./workspace-paths.js";
import { lstatConfined } from "./session-guard.js";

export {
  assertPortableOutputSegments, normalizeSegment, resolveSafeOutputPath,
  resolveWorkspacePath, WorkspacePathError,
} from "./workspace-paths.js";
export type { SafeOutputPathOptions } from "./workspace-paths.js";
export interface SessionStoreOptions { sessionsDir?: string; now?: () => Date; }
export interface CreateSessionOptions { title?: string; svg: string; id?: string; }
export interface WriteWorkingCopyOptions { label?: string; snapshot?: boolean; }
export interface SaveResult { path: string; relativePath: string; sizeBytes: number; session: DocumentSession; }
export interface RestoreResult { session: DocumentSession; restoredSnapshot: SnapshotRecord; preRestoreSnapshot: SnapshotRecord; }
export const MAX_SNAPSHOTS = 20;
export const STALE_TEMP_MAX_AGE_MS = 5 * 60_000;
const SNAPSHOT_FILE_RE = /^\d{4,}\.svg$/;

function validateSessionId(sessionId: string): string {
  if (typeof sessionId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(sessionId)) throw new Error(`Invalid session id: ${String(sessionId)}`);
  return sessionId;
}
function atomicWriteFileSync(filePath: string, content: string): void {
  const directory = path.dirname(filePath);
  mkdirSync(directory, { recursive: true });
  const tempPath = path.join(directory, `.${path.basename(filePath)}.${process.pid}.${randomBytes(16).toString("hex")}.tmp`);
  try {
    writeFileSync(tempPath, content, { encoding: "utf8", flag: "wx", mode: 0o600 });
    renameSync(tempPath, filePath);
  } catch (error) {
    try { unlinkSync(tempPath); } catch { /* temp may not exist or partial write failed */ }
    throw error;
  }
}
function writeImmutableFileSync(filePath: string, content: string): void {
  mkdirSync(path.dirname(filePath), { recursive: true });
  writeFileSync(filePath, content, { encoding: "utf8", flag: "wx", mode: 0o600 });
  try { chmodSync(filePath, 0o400); } catch { /* best effort on Windows */ }
}
function sweepStaleTempFiles(rootDir: string, nowMs = Date.now()): void {
  const stack: Array<{ dir: string; depth: number }> = [{ dir: rootDir, depth: 0 }];
  while (stack.length > 0) {
    const { dir, depth } = stack.pop() as { dir: string; depth: number };
    let entries;
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { continue; }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) { if (depth < 8) stack.push({ dir: full, depth: depth + 1 }); continue; }
      if (entry.isFile() && entry.name.toLowerCase().endsWith(".tmp")) {
        try {
          const info = lstatSync(full);
          if (nowMs - info.mtimeMs < STALE_TEMP_MAX_AGE_MS) continue;
          unlinkSync(full);
        } catch { /* best effort stale cleanup */ }
      }
    }
  }
}
function toPosixRelative(relativePath: string): string { return relativePath.split(path.sep).join("/"); }
function slugify(value: string): string {
  const slug = value.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 32);
  return slug || "session";
}

/** Workspace-confined registry for SVG sessions, snapshots, undo/restore and safe saves. */
export class SessionStore {
  readonly workspaceRoot: string;
  readonly sessionsDir: string;
  private readonly now: () => Date;
  private activeSessionId: string | null = null;
  constructor(workspaceRoot: string, options: SessionStoreOptions = {}) {
    if (typeof workspaceRoot !== "string" || workspaceRoot.trim().length === 0) throw new Error("SessionStore requires a non-empty workspace root.");
    const requestedRoot = path.resolve(workspaceRoot);
    mkdirSync(requestedRoot, { recursive: true });
    this.workspaceRoot = canonicalizeWorkspaceRoot(requestedRoot);
    // Kept lexical so that later symlink checks see the links themselves rather than their targets.
    this.sessionsDir = resolveWorkspacePath(this.workspaceRoot, options.sessionsDir ?? ".oc-inkscape/sessions").absolutePath;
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
    atomicWriteFileSync(path.join(session.sessionDir, "session.json"), `${JSON.stringify(session, null, 2)}\n`);
  }
  private normalizeLoadedSession(sessionId: string, raw: string): DocumentSession {
    const parsed = JSON.parse(raw) as Partial<DocumentSession>, sessionDir = path.join(this.sessionsDir, sessionId);
    const snapshotsDir = path.join(sessionDir, "snapshots");
    const snapshots: SnapshotRecord[] = Array.isArray(parsed.snapshots)
      ? parsed.snapshots.filter((snapshot): snapshot is SnapshotRecord =>
        Boolean(snapshot) && typeof snapshot.id === "string" && typeof snapshot.fileName === "string" && SNAPSHOT_FILE_RE.test(snapshot.fileName))
        .map((snapshot) => ({ ...snapshot, path: path.join(snapshotsDir, snapshot.fileName) }))
        .sort((a, b) => a.number - b.number) : [];
    this.confined(path.join(sessionDir, "original.svg"), "file");
    this.confined(path.join(sessionDir, "working.svg"), "file");
    this.confined(snapshotsDir, "directory");
    for (const snapshot of snapshots) this.confined(snapshot.path, "file");
    let savedPath: string | null = null;
    if (typeof parsed.savedPath === "string" && parsed.savedPath.trim()) {
      try {
        const resolved = resolveSafeOutputPath(this.workspaceRoot, this.sessionsDir, parsed.savedPath, { allowExisting: true });
        if (resolved.absolutePath.toLowerCase().endsWith(".svg")) savedPath = toPosixRelative(resolved.relativePath);
      } catch { savedPath = null; }
    }
    const nowIso = this.now().toISOString();
    return {
      id: sessionId, title: typeof parsed.title === "string" ? parsed.title : "Untitled",
      workspaceRoot: this.workspaceRoot, sessionDir,
      originalPath: path.join(sessionDir, "original.svg"), workingPath: path.join(sessionDir, "working.svg"), snapshotsDir, savedPath,
      createdAt: typeof parsed.createdAt === "string" ? parsed.createdAt : nowIso,
      updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : nowIso,
      snapshotCount: snapshots.length, snapshots,
    };
  }

  /** Create a new session with immutable `original.svg` and atomic working copy. */
  createSession(options: CreateSessionOptions): DocumentSession;
  createSession(title: string, svg: string, options?: { id?: string }): DocumentSession;
  createSession(input: CreateSessionOptions | string, svgArg?: string, extra?: { id?: string }): DocumentSession {
    const options: CreateSessionOptions = typeof input === "string" ? { title: input, svg: svgArg ?? "", ...(extra ?? {}) } : input;
    if (!options || typeof options.svg !== "string") throw new Error("createSession requires SVG content as a string.");
    const title = (typeof options.title === "string" && options.title.trim()) || "Untitled";
    const id = options.id ? validateSessionId(options.id) : this.generateSessionId(title);
    const sessionDir = path.join(this.sessionsDir, id);
    this.confined(this.sessionsDir, "directory");
    this.confined(sessionDir, "directory");
    if (existsSync(sessionDir)) throw new Error(`Session already exists: ${id}`);
    mkdirSync(path.join(sessionDir, "snapshots"), { recursive: true });
    const originalPath = path.join(sessionDir, "original.svg"), workingPath = path.join(sessionDir, "working.svg");
    writeImmutableFileSync(originalPath, options.svg);
    atomicWriteFileSync(workingPath, options.svg);
    const timestamp = this.now().toISOString();
    const session: DocumentSession = {
      id, title, workspaceRoot: this.workspaceRoot, sessionDir, originalPath, workingPath,
      snapshotsDir: path.join(sessionDir, "snapshots"), savedPath: null,
      createdAt: timestamp, updatedAt: timestamp, snapshotCount: 0, snapshots: [],
    };
    this.persistSession(session);
    this.activeSessionId = id;
    return session;
  }
  /** Load a session by id without changing the convenience active session. */
  getSession(sessionId: string): DocumentSession {
    validateSessionId(sessionId);
    const sessionDir = path.join(this.sessionsDir, sessionId), metadataPath = path.join(sessionDir, "session.json");
    if (!this.confined(sessionDir, "directory") || !this.confined(metadataPath, "file")) throw new Error(`Session not found: ${sessionId}`);
    return this.normalizeLoadedSession(sessionId, readFileSync(metadataPath, "utf8"));
  }
  /** List all persisted sessions in deterministic id order. */
  listSessions(): DocumentSession[] {
    if (!this.confined(this.sessionsDir, "directory")) return [];
    return readdirSync(this.sessionsDir, { withFileTypes: true }).filter((entry) => entry.isDirectory())
      .map((entry) => entry.name).sort()
      .map((id) => { try { return this.getSession(id); } catch { return null; } })
      .filter((session): session is DocumentSession => session !== null);
  }
  /** Read the current working SVG text. */
  readWorkingCopy(sessionId: string): string { return readFileSync(this.getSession(sessionId).workingPath, "utf8"); }
  private createSnapshot(session: DocumentSession, label: string): SnapshotRecord {
    this.confined(session.workingPath, "file");
    const content = readFileSync(session.workingPath, "utf8");
    this.confined(session.snapshotsDir, "directory");
    mkdirSync(session.snapshotsDir, { recursive: true });
    let number = session.snapshots.reduce((max, snapshot) => Math.max(max, snapshot.number), 0) + 1;
    let id = String(number).padStart(4, "0"), fileName = `${id}.svg`, snapshotPath = path.join(session.snapshotsDir, fileName);
    while (existsSync(snapshotPath)) {
      number += 1; id = String(number).padStart(4, "0"); fileName = `${id}.svg`;
      snapshotPath = path.join(session.snapshotsDir, fileName);
    }
    writeImmutableFileSync(snapshotPath, content);
    const record: SnapshotRecord = {
      id, number, fileName, path: snapshotPath, label, createdAt: this.now().toISOString(), sizeBytes: Buffer.byteLength(content, "utf8"),
    };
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
  /** Snapshot the current working copy, then atomically write new SVG content. */
  writeWorkingCopy(sessionId: string, svg: string, options: WriteWorkingCopyOptions = {}): DocumentSession {
    if (typeof svg !== "string") throw new Error("writeWorkingCopy requires SVG content as a string.");
    const session = this.getSession(sessionId);
    const snapshot = options.snapshot !== false ? this.createSnapshot(session, options.label ?? "pre-mutation") : undefined;
    try {
      atomicWriteFileSync(session.workingPath, svg);
      session.updatedAt = this.now().toISOString();
      this.persistSession(session);
      return session;
    } catch (error) {
      if (snapshot) this.discardSnapshot(session, snapshot);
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
    const target = snapshots[snapshots.length - steps], targetContent = readFileSync(target.path, "utf8");
    const preRestoreSnapshot = this.createSnapshot(session, "pre-undo");
    atomicWriteFileSync(session.workingPath, targetContent);
    session.updatedAt = this.now().toISOString();
    this.persistSession(session);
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
      || String(snapshot.number) === needle || `snapshot-${snapshot.id}` === lower || `snapshot-${snapshot.number}` === lower);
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
    const snapshotContent = readFileSync(snapshotPath, "utf8");
    const preRestoreSnapshot = this.createSnapshot(session, "pre-restore");
    atomicWriteFileSync(session.workingPath, snapshotContent);
    session.updatedAt = this.now().toISOString();
    this.persistSession(session);
    return { session, restoredSnapshot: snapshot, preRestoreSnapshot };
  }
  /** Save the working copy to a workspace-confined path; omitted path uses savedPath or `<id>.svg`. */
  save(sessionId: string, targetPath?: string): SaveResult;
  save(targetPath: string): SaveResult;
  save(sessionIdOrPath: string, maybeTargetPath?: string): SaveResult {
    let sessionId: string, targetInput: string | undefined;
    if (maybeTargetPath !== undefined) { sessionId = validateSessionId(sessionIdOrPath); targetInput = maybeTargetPath; }
    else if (this.activeSessionId && existsSync(path.join(this.sessionsDir, sessionIdOrPath, "session.json"))) {
      sessionId = validateSessionId(sessionIdOrPath); targetInput = undefined;
    } else { sessionId = this.requireActiveOr(undefined); targetInput = sessionIdOrPath; }
    const session = this.getSession(sessionId), chosenTarget = targetInput ?? session.savedPath ?? `${session.id}.svg`;
    const { absolutePath, relativePath } = resolveSafeOutputPath(this.workspaceRoot, this.sessionsDir, chosenTarget, { overwrite: true });
    const content = readFileSync(session.workingPath, "utf8");
    atomicWriteFileSync(absolutePath, content);
    const normalizedRelativePath = toPosixRelative(relativePath);
    session.savedPath = normalizedRelativePath;
    session.updatedAt = this.now().toISOString();
    this.persistSession(session);
    return { path: absolutePath, relativePath: normalizedRelativePath, sizeBytes: Buffer.byteLength(content, "utf8"), session };
  }
}
/** Alias for consumers that prefer the explicit document-session name. */
export { SessionStore as DocumentSessionStore };
