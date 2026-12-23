/** Workspace-confined document session registry with reversible snapshots and safe saves. */
import { randomBytes } from "node:crypto";
import {
  chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync,
  readlinkSync, realpathSync, renameSync, unlinkSync, writeFileSync, type Stats,
} from "node:fs";
import path from "node:path";
import process from "node:process";
import type { DocumentSession, SnapshotRecord } from "./types.js";

export class WorkspacePathError extends Error {
  constructor(message: string) { super(message); this.name = "WorkspacePathError"; }
}
export interface SessionStoreOptions { sessionsDir?: string; now?: () => Date; }
export interface CreateSessionOptions { title?: string; svg: string; id?: string; }
export interface WriteWorkingCopyOptions { label?: string; snapshot?: boolean; }
export interface SaveResult { path: string; relativePath: string; sizeBytes: number; session: DocumentSession; }
export interface SafeOutputPathOptions { overwrite?: boolean; allowExisting?: boolean; }
export interface RestoreResult { session: DocumentSession; restoredSnapshot: SnapshotRecord; preRestoreSnapshot: SnapshotRecord; }

function isInside(root: string, candidate: string): boolean {
  const rel = path.relative(root, candidate);
  return rel === "" || (!path.isAbsolute(rel) && rel !== ".." && !rel.startsWith(".." + path.sep));
}
function canonicalizePotential(targetPath: string): string {
  let current = path.resolve(targetPath);
  const suffix: string[] = [];
  while (true) {
    try {
      const real = realpathSync(current);
      return suffix.length > 0 ? path.join(real, ...suffix.reverse()) : real;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== "ENOENT" && code !== "ENOTDIR") return suffix.length > 0 ? path.join(current, ...suffix.reverse()) : current;
      const parent = path.dirname(current);
      if (parent === current) return suffix.length > 0 ? path.join(current, ...suffix.reverse()) : current;
      suffix.push(path.basename(current));
      current = parent;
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
    try { linkTarget = readlinkSync(next); } catch { throw new WorkspacePathError(`Refusing unreadable symlink inside workspace: ${targetPath}`); }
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
export function resolveWorkspacePath(workspaceRoot: string, targetPath: string): { absolutePath: string; relativePath: string; } {
  const root = path.resolve(workspaceRoot);
  if (typeof targetPath !== "string" || targetPath.includes("\0")) throw new WorkspacePathError("Target path must be a string without NUL bytes.");
  const normalizedInput = path.sep === "/" ? targetPath.replace(/\\/g, "/") : targetPath;
  const absolutePath = path.resolve(root, normalizedInput), relativePath = path.relative(root, absolutePath);
  if (relativePath === "" || !isInside(root, absolutePath)) throw new WorkspacePathError(`Refusing path outside workspace root: ${targetPath}`);
  assertConfinedResolvedPath(root, absolutePath, targetPath);
  return { absolutePath, relativePath: relativePath || path.basename(absolutePath) };
}

/** Canonicalize real parent+basename, rejecting internal git/session paths, symlink targets and unapproved overwrites. */
export function resolveSafeOutputPath(
  workspaceRoot: string, sessionsDir: string, targetPath: string, options: SafeOutputPathOptions = {},
): { absolutePath: string; relativePath: string } {
  const root = path.resolve(workspaceRoot), resolved = resolveWorkspacePath(root, targetPath);
  const absolute = resolved.absolutePath, base = path.basename(absolute);
  if (!base || base === "." || base === "..") throw new WorkspacePathError(`Invalid output path: ${targetPath}`);
  const realRoot = canonicalizePotential(root), canonicalTarget = path.join(canonicalizePotential(path.dirname(absolute)), base);
  const relativeCanonical = path.relative(realRoot, canonicalTarget);
  if (relativeCanonical === "" || !isInside(realRoot, canonicalTarget)) throw new WorkspacePathError(`Refusing path outside workspace root: ${targetPath}`);
  const lowerSegments = relativeCanonical.split(path.sep).map((segment) => segment.toLowerCase());
  const logicalSegments = resolved.relativePath.split(path.sep).map((segment) => segment.toLowerCase());
  const realGit = canonicalizePotential(path.join(realRoot, ".git"));
  if (lowerSegments.includes(".git") || logicalSegments.includes(".git")
    || canonicalTarget === realGit || isInside(realGit, canonicalTarget)) {
    throw new WorkspacePathError(`Refusing to write inside .git: ${targetPath}`);
  }
  if ((lowerSegments[0] === ".oc-inkscape" && lowerSegments[1] === "sessions")
    || (logicalSegments[0] === ".oc-inkscape" && logicalSegments[1] === "sessions")) {
    throw new WorkspacePathError(`Refusing to write inside internal session storage: ${targetPath}`);
  }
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
    if (options.overwrite === false || (options.overwrite !== true && options.allowExisting !== true)) {
      throw new WorkspacePathError(`Refusing to overwrite existing file without overwrite: ${targetPath}`);
    }
  }
  return { absolutePath: canonicalTarget, relativePath: relativeCanonical };
}

function validateSessionId(sessionId: string): string {
  if (typeof sessionId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(sessionId)) throw new Error(`Invalid session id: ${String(sessionId)}`);
  return sessionId;
}
function atomicWriteFileSync(filePath: string, content: string): void {
  const directory = path.dirname(filePath);
  mkdirSync(directory, { recursive: true });
  const tempPath = path.join(directory, `.${path.basename(filePath)}.${process.pid}.${randomBytes(16).toString("hex")}.tmp`);
  let created = false;
  try {
    writeFileSync(tempPath, content, { encoding: "utf8", flag: "wx", mode: 0o600 });
    created = true;
    renameSync(tempPath, filePath);
  } catch (error) {
    if (created) { try { unlinkSync(tempPath); } catch { /* temp may not exist */ } }
    throw error;
  }
}
function writeImmutableFileSync(filePath: string, content: string): void {
  mkdirSync(path.dirname(filePath), { recursive: true });
  writeFileSync(filePath, content, { encoding: "utf8", flag: "wx", mode: 0o600 });
  try { chmodSync(filePath, 0o444); } catch { /* best effort on Windows */ }
}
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
    mkdirSync(path.resolve(workspaceRoot), { recursive: true });
    this.workspaceRoot = path.resolve(workspaceRoot);
    this.sessionsDir = resolveWorkspacePath(this.workspaceRoot, options.sessionsDir ?? ".oc-inkscape/sessions").absolutePath;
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
    atomicWriteFileSync(path.join(session.sessionDir, "session.json"), `${JSON.stringify(session, null, 2)}\n`);
  }
  private normalizeLoadedSession(sessionId: string, raw: string): DocumentSession {
    const parsed = JSON.parse(raw) as Partial<DocumentSession>, sessionDir = path.join(this.sessionsDir, sessionId);
    const snapshotsDir = path.join(sessionDir, "snapshots");
    const snapshots: SnapshotRecord[] = Array.isArray(parsed.snapshots)
      ? parsed.snapshots.filter((snapshot): snapshot is SnapshotRecord =>
        Boolean(snapshot) && typeof snapshot.id === "string" && typeof snapshot.fileName === "string")
        .map((snapshot) => ({ ...snapshot, path: path.join(snapshotsDir, path.basename(snapshot.fileName)) }))
        .sort((a, b) => a.number - b.number) : [];
    let savedPath: string | null = null;
    if (typeof parsed.savedPath === "string" && parsed.savedPath.trim()) {
      try {
        const resolved = resolveSafeOutputPath(this.workspaceRoot, this.sessionsDir, parsed.savedPath, { allowExisting: true });
        if (resolved.absolutePath.toLowerCase().endsWith(".svg")) savedPath = parsed.savedPath;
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
    return readdirSync(this.sessionsDir, { withFileTypes: true }).filter((entry) => entry.isDirectory())
      .map((entry) => entry.name).sort()
      .map((id) => { try { return this.getSession(id); } catch { return null; } })
      .filter((session): session is DocumentSession => session !== null);
  }
  /** Read the current working SVG text. */
  readWorkingCopy(sessionId: string): string { return readFileSync(this.getSession(sessionId).workingPath, "utf8"); }
  private createSnapshot(session: DocumentSession, label: string): SnapshotRecord {
    const content = readFileSync(session.workingPath, "utf8");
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
    return record;
  }
  /** Snapshot the current working copy, then atomically write new SVG content. */
  writeWorkingCopy(sessionId: string, svg: string, options: WriteWorkingCopyOptions = {}): DocumentSession {
    if (typeof svg !== "string") throw new Error("writeWorkingCopy requires SVG content as a string.");
    const session = this.getSession(sessionId);
    if (options.snapshot !== false) this.createSnapshot(session, options.label ?? "pre-mutation");
    atomicWriteFileSync(session.workingPath, svg);
    session.updatedAt = this.now().toISOString();
    this.persistSession(session);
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
    const target = snapshots[snapshots.length - steps];
    const preRestoreSnapshot = this.createSnapshot(session, "pre-undo");
    atomicWriteFileSync(session.workingPath, readFileSync(target.path, "utf8"));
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
    const preRestoreSnapshot = this.createSnapshot(session, "pre-restore");
    atomicWriteFileSync(session.workingPath, readFileSync(snapshotPath, "utf8"));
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
    const normalizedRelativePath = relativePath.split(path.sep).join("/");
    session.savedPath = normalizedRelativePath;
    session.updatedAt = this.now().toISOString();
    this.persistSession(session);
    return { path: absolutePath, relativePath: normalizedRelativePath, sizeBytes: Buffer.byteLength(content, "utf8"), session };
  }
}
/** Alias for consumers that prefer the explicit document-session name. */
export { SessionStore as DocumentSessionStore };
