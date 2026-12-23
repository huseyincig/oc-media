/** Workspace-confined binary KRA session registry with reversible snapshots and safe saves. */
import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, realpathSync, renameSync, unlinkSync, writeFileSync, type Stats } from "node:fs";
import path from "node:path";
import process from "node:process";
import type { DocumentSession, RestoreResult, SaveResult, SnapshotRecord } from "./types.js";
export type { RestoreResult, SaveResult } from "./types.js";
export class WorkspacePathError extends Error { constructor(message: string) { super(message); this.name = "WorkspacePathError"; } }
export interface SessionStoreOptions { sessionsDir?: string; now?: () => Date; }
export interface CreateSessionOptions { title?: string; id?: string; initialBuffer?: Buffer | Uint8Array; sourcePath?: string; }
export interface CreateSessionShortOptions { id?: string; sourcePath?: string; }
export interface CommitWorkingFileOptions { label?: string; snapshot?: boolean; }
export interface WriteWorkingCopyOptions { label?: string; snapshot?: boolean; }
export interface SafeOutputPathOptions { overwrite?: boolean; allowExisting?: boolean; }
export interface ResolvedWorkspacePath { absolutePath: string; relativePath: string; }
const SESSION_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
function isInside(root: string, candidate: string): boolean {
  const rel = path.relative(root, candidate); return rel === "" || (!path.isAbsolute(rel) && rel !== ".." && !rel.startsWith(".." + path.sep));
}
function canonicalizePotential(targetPath: string): string {
  let current = path.resolve(targetPath);
  const suffix: string[] = [], done = () => (suffix.length > 0 ? path.join(current, ...suffix.reverse()) : current);
  while (true) {
    try { const real = realpathSync(current); return suffix.length > 0 ? path.join(real, ...suffix.reverse()) : real; }
    catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if ((code !== "ENOENT" && code !== "ENOTDIR") || path.dirname(current) === current) return done();
      suffix.push(path.basename(current));
      current = path.dirname(current);
    }
  }
}
function assertConfinedResolvedPath(root: string, absolutePath: string, targetPath: string): void {
  let realRoot = root;
  try { realRoot = realpathSync(root); } catch { /* workspace may not exist yet */ }
  let queue = path.relative(root, absolutePath).split(path.sep).filter((segment) => segment.length > 0);
  let current = realRoot, hops = 0;
  while (queue.length > 0) {
    const segment = queue.shift() as string;
    if (segment === ".") continue;
    if (segment === "..") {
      current = path.dirname(current);
      if (!isInside(realRoot, current)) throw new WorkspacePathError(`Refusing path outside workspace root: ${targetPath}`);
      continue;
    }
    const next = path.join(current, segment);
    let info: Stats;
    try { info = lstatSync(next); } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === "ENOENT" || code === "ENOTDIR") break;
      throw new WorkspacePathError(`Refusing path that cannot be verified inside workspace root: ${targetPath}`);
    }
    if (!info.isSymbolicLink()) { current = next; continue; }
    hops += 1;
    if (hops > 40) throw new WorkspacePathError(`Refusing symlink chain that is too deep: ${targetPath}`);
    let linkTarget: string;
    try { linkTarget = readlinkSync(next); } catch { throw new WorkspacePathError(`Refusing unreadable symlink: ${targetPath}`); }
    const targetAbsolute = path.resolve(current, linkTarget);
    let targetRelative: string;
    if (isInside(realRoot, targetAbsolute)) targetRelative = path.relative(realRoot, targetAbsolute);
    else if (isInside(root, targetAbsolute)) targetRelative = path.relative(root, targetAbsolute);
    else throw new WorkspacePathError(`Refusing symlink path outside workspace root: ${targetPath}`);
    queue = [...targetRelative.split(path.sep).filter((part) => part.length > 0), ...queue];
    current = realRoot;
  }
  if (!isInside(realRoot, current)) throw new WorkspacePathError(`Refusing symlink path outside workspace root: ${targetPath}`);
}
/** Resolve a user path inside `workspaceRoot`, blocking traversal and escaping symlinks. */
export function resolveWorkspacePath(workspaceRoot: string, targetPath: string): ResolvedWorkspacePath {
  const root = path.resolve(workspaceRoot);
  if (typeof targetPath !== "string" || targetPath.includes("\0")) {
    throw new WorkspacePathError("Target path must be a string without NUL bytes.");
  }
  const normalizedInput = path.sep === "/" ? targetPath.replace(/\\/g, "/") : targetPath;
  const absolutePath = path.resolve(root, normalizedInput), relativePath = path.relative(root, absolutePath);
  if (relativePath === "" || !isInside(root, absolutePath)) throw new WorkspacePathError(`Refusing path outside workspace root: ${targetPath}`);
  assertConfinedResolvedPath(root, absolutePath, targetPath);
  return { absolutePath, relativePath: relativePath || path.basename(absolutePath) };
}
/** Canonicalize parent+basename, rejecting git/session paths, escaping symlinks and unapproved overwrites. */
export function resolveSafeOutputPath(
  workspaceRoot: string, sessionsDir: string, targetPath: string, options: SafeOutputPathOptions = {},
): ResolvedWorkspacePath {
  const root = path.resolve(workspaceRoot), resolved = resolveWorkspacePath(root, targetPath);
  const absolute = resolved.absolutePath, base = path.basename(absolute);
  if (!base || base === "." || base === "..") throw new WorkspacePathError(`Invalid output path: ${targetPath}`);
  const realRoot = canonicalizePotential(root), canonicalTarget = path.join(canonicalizePotential(path.dirname(absolute)), base);
  const relativeCanonical = path.relative(realRoot, canonicalTarget);
  if (relativeCanonical === "" || !isInside(realRoot, canonicalTarget)) throw new WorkspacePathError(`Refusing path outside workspace root: ${targetPath}`);
  const lowerSegments = relativeCanonical.split(path.sep).map((segment) => segment.replace(/[. ]+$/, "").toLowerCase());
  const logicalSegments = resolved.relativePath.split(path.sep).map((segment) => segment.replace(/[. ]+$/, "").toLowerCase());
  const realGit = canonicalizePotential(path.join(realRoot, ".git"));
  if (lowerSegments.includes(".git") || logicalSegments.includes(".git")
    || canonicalTarget === realGit || isInside(realGit, canonicalTarget)) throw new WorkspacePathError(`Refusing to write inside .git: ${targetPath}`);
  if ((lowerSegments[0] === ".oc-krita" && lowerSegments[1] === "sessions")
    || (logicalSegments[0] === ".oc-krita" && logicalSegments[1] === "sessions")) throw new WorkspacePathError(`Refusing to write inside internal session storage: ${targetPath}`);
  const sessionsAbsolute = path.isAbsolute(sessionsDir) ? path.resolve(sessionsDir) : path.resolve(root, sessionsDir);
  const realSessions = canonicalizePotential(sessionsAbsolute);
  if (canonicalTarget === realSessions || isInside(realSessions, canonicalTarget)) throw new WorkspacePathError(`Refusing to write inside internal session storage: ${targetPath}`);
  let existing: Stats | undefined;
  try { existing = lstatSync(absolute); } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== "ENOENT" && code !== "ENOTDIR") throw new WorkspacePathError(`Refusing unreadable output path: ${targetPath}`);
    existing = undefined;
  }
  if (existing?.isSymbolicLink()) throw new WorkspacePathError(`Refusing symlink output path: ${targetPath}`);
  if (existing?.isDirectory()) throw new WorkspacePathError(`Save target is a directory: ${targetPath}`);
  if (existing) {
    if (!existing.isFile()) throw new WorkspacePathError(`Refusing non-regular output file: ${targetPath}`);
    if (options.overwrite === false || (options.overwrite !== true && options.allowExisting !== true)) throw new WorkspacePathError(`Refusing to overwrite existing file without overwrite: ${targetPath}`);
  }
  return { absolutePath: canonicalTarget, relativePath: relativeCanonical };
}
function validateSessionId(sessionId: string): string {
  if (typeof sessionId !== "string" || !SESSION_ID_RE.test(sessionId)) throw new Error(`Invalid session id: ${String(sessionId)}`);
  return sessionId;
}
function atomicWriteBufferSync(filePath: string, content: Buffer): void {
  const directory = path.dirname(filePath);
  mkdirSync(directory, { recursive: true });
  const tempPath = path.join(directory, `.${path.basename(filePath)}.${process.pid}.${randomBytes(16).toString("hex")}.tmp`);
  let created = false;
  try {
    writeFileSync(tempPath, content, { flag: "wx", mode: 0o600 });
    created = true;
    renameSync(tempPath, filePath);
  } catch (error) {
    if (created) { try { unlinkSync(tempPath); } catch { /* temp may not exist */ } }
    throw error;
  }
}
function writeImmutableBufferSync(filePath: string, content: Buffer): void {
  mkdirSync(path.dirname(filePath), { recursive: true });
  writeFileSync(filePath, content, { flag: "wx", mode: 0o600 });
  try { chmodSync(filePath, 0o444); } catch { /* best effort on Windows */ }
}
function toPosixRelative(relativePath: string): string { return relativePath.split(path.sep).join("/"); }
function slugify(value: string): string {
  return value.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 32) || "session";
}
/** Workspace-confined registry for KRA sessions, binary snapshots, undo/restore and safe saves. */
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
    this.workspaceRoot = path.resolve(workspaceRoot);
    this.sessionsDir = resolveWorkspacePath(this.workspaceRoot, options.sessionsDir ?? ".oc-krita/sessions").absolutePath;
    this.now = options.now ?? (() => new Date());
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
    atomicWriteBufferSync(path.join(session.sessionDir, "session.json"), Buffer.from(`${JSON.stringify(session, null, 2)}\n`));
  }
  private normalizeLoadedSession(sessionId: string, raw: string): DocumentSession {
    const parsed = JSON.parse(raw) as Partial<DocumentSession>;
    const sessionDir = path.join(this.sessionsDir, sessionId), snapshotsDir = path.join(sessionDir, "snapshots");
    const snapshots: SnapshotRecord[] = Array.isArray(parsed.snapshots)
      ? parsed.snapshots.filter((s): s is SnapshotRecord => Boolean(s) && typeof s.id === "string" && typeof s.fileName === "string")
        .map((s) => ({ ...s, path: path.join(snapshotsDir, path.basename(s.fileName)) })).sort((a, b) => a.number - b.number)
      : [];
    let savedPath: string | null = null;
    if (typeof parsed.savedPath === "string" && parsed.savedPath.trim()) {
      try {
        const resolved = resolveSafeOutputPath(this.workspaceRoot, this.sessionsDir, parsed.savedPath, { allowExisting: true });
        if (resolved.absolutePath.toLowerCase().endsWith(".kra")) savedPath = toPosixRelative(resolved.relativePath);
      } catch { savedPath = null; }
    }
    let sourcePath: string | null = null;
    if (typeof parsed.sourcePath === "string" && parsed.sourcePath.trim()) {
      try { sourcePath = toPosixRelative(resolveWorkspacePath(this.workspaceRoot, parsed.sourcePath).relativePath); } catch { sourcePath = null; }
    }
    const nowIso = this.now().toISOString();
    return {
      id: sessionId, title: typeof parsed.title === "string" ? parsed.title : "Untitled",
      workspaceRoot: this.workspaceRoot, sessionDir, originalPath: path.join(sessionDir, "original.kra"),
      workingPath: path.join(sessionDir, "working.kra"), snapshotsDir, sourcePath, savedPath,
      createdAt: typeof parsed.createdAt === "string" ? parsed.createdAt : nowIso,
      updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : nowIso,
      snapshotCount: snapshots.length, snapshots,
    };
  }
  /** Create a new session with immutable `original.kra` and atomic working copy. */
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
    if (existsSync(sessionDir)) throw new Error(`Session already exists: ${id}`);
    mkdirSync(path.join(sessionDir, "snapshots"), { recursive: true });
    const originalPath = path.join(sessionDir, "original.kra"), workingPath = path.join(sessionDir, "working.kra");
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
  /** Load a session by id (and remember it as the active convenience session). */
  getSession(sessionId: string): DocumentSession {
    validateSessionId(sessionId);
    const sessionDir = path.join(this.sessionsDir, sessionId), metadataPath = path.join(sessionDir, "session.json");
    if (!existsSync(metadataPath)) throw new Error(`Session not found: ${sessionId}`);
    const session = this.normalizeLoadedSession(sessionId, readFileSync(metadataPath, "utf8"));
    this.activeSessionId = sessionId;
    return session;
  }
  /** List all persisted sessions in deterministic id order. */
  listSessions(): DocumentSession[] {
    if (!existsSync(this.sessionsDir)) return [];
    return readdirSync(this.sessionsDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort()
      .map((id) => { try { return this.getSession(id); } catch { return null; } })
      .filter((session): session is DocumentSession => session !== null);
  }
  /** Read current working KRA bytes (binary-safe). */
  readWorkingCopy(sessionId: string): Buffer { return readFileSync(this.getSession(sessionId).workingPath); }
  /** Read immutable original KRA bytes (binary-safe). */
  readOriginalCopy(sessionId: string): Buffer { return readFileSync(this.getSession(sessionId).originalPath); }
  private createSnapshot(session: DocumentSession, label: string): SnapshotRecord {
    const content = readFileSync(session.workingPath);
    mkdirSync(session.snapshotsDir, { recursive: true });
    let number = session.snapshots.reduce((max, snapshot) => Math.max(max, snapshot.number), 0) + 1;
    let id = String(number).padStart(4, "0"), fileName = `${id}.kra`, snapshotPath = path.join(session.snapshotsDir, fileName);
    while (existsSync(snapshotPath)) {
      number += 1; id = String(number).padStart(4, "0"); fileName = `${id}.kra`; snapshotPath = path.join(session.snapshotsDir, fileName);
    }
    writeImmutableBufferSync(snapshotPath, content);
    const record: SnapshotRecord = { id, number, fileName, path: snapshotPath, label, createdAt: this.now().toISOString(), sizeBytes: content.length };
    session.snapshots.push(record);
    session.snapshots.sort((a, b) => a.number - b.number);
    session.snapshotCount = session.snapshots.length;
    return record;
  }
  /** Snapshot the current working copy before external tooling mutates it. */
  snapshotWorkingCopy(sessionId: string, label = "snapshot"): SnapshotRecord {
    const session = this.getSession(sessionId);
    const record = this.createSnapshot(session, typeof label === "string" && label.trim() ? label : "snapshot");
    session.updatedAt = this.now().toISOString();
    this.persistSession(session);
    return record;
  }
  /** Atomically move updated KRA into `working.kra` with optional pre-mutation snapshot. */
  commitWorkingFile(sessionId: string, tempPath: string, options: CommitWorkingFileOptions = {}): DocumentSession {
    if (typeof tempPath !== "string" || tempPath.length === 0) throw new Error("commitWorkingFile requires a non-empty tempPath.");
    const session = this.getSession(sessionId), resolved = resolveWorkspacePath(this.workspaceRoot, tempPath);
    const tempAbsolute = resolved.absolutePath;
    let info: Stats;
    try { info = lstatSync(tempAbsolute); } catch { throw new Error(`Updated working file not found: ${tempPath}`); }
    if (!info.isFile()) throw new WorkspacePathError(`Updated working file is not a regular file: ${tempPath}`);
    if (tempAbsolute === session.originalPath) throw new WorkspacePathError("Refusing to commit original.kra as the working file.");
    if (options.snapshot !== false) this.createSnapshot(session, options.label ?? "pre-mutation");
    try { renameSync(tempAbsolute, session.workingPath); } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EXDEV") throw error;
      atomicWriteBufferSync(session.workingPath, readFileSync(tempAbsolute));
      try { unlinkSync(tempAbsolute); } catch { /* source may already be gone */ }
    }
    session.updatedAt = this.now().toISOString(); this.persistSession(session);
    return session;
  }
  /** Atomically replace `working.kra` with binary bytes, snapshotting first by default. */
  writeWorkingCopy(sessionId: string, content: Buffer | Uint8Array, options: WriteWorkingCopyOptions = {}): DocumentSession {
    if (!(content instanceof Uint8Array)) throw new Error("writeWorkingCopy content must be a Buffer.");
    const session = this.getSession(sessionId);
    if (options.snapshot !== false) this.createSnapshot(session, options.label ?? "pre-mutation");
    atomicWriteBufferSync(session.workingPath, Buffer.from(content));
    session.updatedAt = this.now().toISOString(); this.persistSession(session);
    return session;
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
    const preRestoreSnapshot = this.createSnapshot(session, "pre-undo");
    atomicWriteBufferSync(session.workingPath, readFileSync(targetPath));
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
    const preRestoreSnapshot = this.createSnapshot(session, "pre-restore");
    atomicWriteBufferSync(session.workingPath, readFileSync(snapshotPath));
    session.updatedAt = this.now().toISOString(); this.persistSession(session);
    return { session, restoredSnapshot: snapshot, preRestoreSnapshot };
  }
  /** Save the working KRA copy to a workspace-confined `.kra` path with POSIX relativePath. */
  save(sessionId: string, targetPath?: string): SaveResult;
  save(targetPath: string): SaveResult;
  save(sessionIdOrPath: string, maybeTargetPath?: string): SaveResult {
    let sessionId: string, targetInput: string | undefined;
    if (maybeTargetPath !== undefined) { sessionId = validateSessionId(sessionIdOrPath); targetInput = maybeTargetPath; }
    else if (SESSION_ID_RE.test(sessionIdOrPath) && existsSync(path.join(this.sessionsDir, sessionIdOrPath, "session.json"))) {
      sessionId = validateSessionId(sessionIdOrPath); targetInput = undefined;
    } else { sessionId = this.requireActiveOr(undefined); targetInput = sessionIdOrPath; }
    const session = this.getSession(sessionId), chosenTarget = targetInput ?? session.savedPath ?? `${session.id}.kra`;
    const { absolutePath, relativePath } = resolveSafeOutputPath(this.workspaceRoot, this.sessionsDir, chosenTarget, { overwrite: true });
    if (!absolutePath.toLowerCase().endsWith(".kra")) throw new WorkspacePathError(`Save target must use the .kra extension: ${chosenTarget}`);
    const content = readFileSync(session.workingPath);
    atomicWriteBufferSync(absolutePath, content);
    const normalizedRelativePath = toPosixRelative(relativePath);
    session.savedPath = normalizedRelativePath; session.updatedAt = this.now().toISOString(); this.persistSession(session);
    return { path: absolutePath, relativePath: normalizedRelativePath, sizeBytes: content.length, session };
  }
}
/** Alias for consumers that prefer the explicit document-session name. */
export { SessionStore as DocumentSessionStore };
