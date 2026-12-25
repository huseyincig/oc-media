import { isEffortMode, isEffortTier } from "./config.js";
import type { EffortMode, EffortTier } from "./config.js";
import { clearDelegationWorkerTracking } from "./delegation-workers.js";
import { WorkerActivityTracker } from "./worker-activity.js";
import type {
  ActivityEntry,
  ActivityEntryInput,
  WorkerDetail,
  WorkerDetailInput,
  WorkerDetailPatch,
} from "./worker-activity.js";

export type {
  ActivityEntry,
  ActivityEntryInput,
  WorkerDetail,
  WorkerDetailInput,
  WorkerDetailPatch,
} from "./worker-activity.js";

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
export type RecentPreviewInput =
  | string
  | { path: string; mode?: string; compareWith?: string; requestedAt?: string | number | Date };

/** Maximum previews retained per session. */
export const MAX_RECENT_PREVIEWS = 20;

/** Storage key holding the effort mode for a session. */
export function effortStorageKey(sessionID: string): string {
  return `effort:${sessionID}`;
}

function requireSessionID(sessionID: string, operation: string): string {
  if (typeof sessionID !== "string" || sessionID.trim().length === 0) {
    throw new TypeError(`${operation} requires a non-empty sessionID.`);
  }
  return sessionID;
}

/**
 * Per-session effort state backed by host storage, with a synchronous cache,
 * active-worker tracking, and a bounded recent-preview history.
 */
export class EffortStateManager {
  private readonly storage: StorageLike | undefined;
  private readonly defaultMode: EffortMode;
  private readonly modes = new Map<string, EffortMode>();
  private readonly generations = new Map<string, number>();
  private readonly workers = new Map<string, Set<string>>();
  private readonly previews = new Map<string, RecentPreview[]>();
  private readonly workerActivity = new WorkerActivityTracker();

  constructor(storage?: StorageLike | null, defaultMode: EffortMode = "auto") {
    this.storage = storage ?? undefined;
    this.defaultMode = isEffortMode(defaultMode) ? defaultMode : "auto";
  }

  /** The configured fallback mode used when a session has no stored value. */
  getDefaultMode(): EffortMode {
    return this.defaultMode;
  }

  /** Reads the cached mode synchronously, falling back to the default. */
  getEffortSync(sessionID: string): EffortMode {
    return this.modes.get(sessionID) ?? this.defaultMode;
  }

  /** Alias for {@link getEffortSync}. */
  getMode(sessionID: string): EffortMode {
    return this.getEffortSync(sessionID);
  }

  /** Returns the cached explicit per-session mode, or undefined when unset. */
  getExplicitEffortSync(sessionID: string): EffortMode | undefined {
    return this.modes.get(sessionID);
  }

  /**
   * Resolves an explicit per-session mode from cache or storage. Returns
   * undefined when the session has no user-set value, so the configured
   * default mode remains only a fallback instead of an explicit lock.
   */
  private generationOf(sessionID: string): number {
    return this.generations.get(sessionID) ?? 0;
  }

  private bumpGeneration(sessionID: string): void {
    this.generations.set(sessionID, this.generationOf(sessionID) + 1);
  }

  async getExplicitEffort(sessionID: string): Promise<EffortMode | undefined> {
    const cached = this.modes.get(sessionID);
    if (cached !== undefined) return cached;
    if (!this.storage) return undefined;
    const generation = this.generationOf(sessionID);
    try {
      const stored: unknown = await this.storage.get(effortStorageKey(sessionID));
      if (this.generationOf(sessionID) !== generation) {
        return this.modes.get(sessionID);
      }
      if (isEffortMode(stored)) {
        this.modes.set(sessionID, stored);
        return stored;
      }
    } catch {
      // Storage is best-effort; a missing lock means no explicit mode.
      if (this.generationOf(sessionID) !== generation) {
        return this.modes.get(sessionID);
      }
    }
    return undefined;
  }

  /**
   * Resolves the stored mode from cache or storage. Invalid stored values
   * are ignored and the default mode is returned.
   */
  async getEffort(sessionID: string): Promise<EffortMode> {
    const explicit = await this.getExplicitEffort(sessionID);
    return explicit ?? this.defaultMode;
  }

  /** Alias for {@link getEffort}. */
  async getModeAsync(sessionID: string): Promise<EffortMode> {
    return this.getEffort(sessionID);
  }

  /** Primes the synchronous cache without touching storage. */
  setEffortSync(sessionID: string, mode: EffortMode): EffortMode {
    requireSessionID(sessionID, "setEffortSync");
    if (!isEffortMode(mode)) {
      throw new TypeError(`Invalid effort mode: ${String(mode)}`);
    }
    this.modes.set(sessionID, mode);
    this.bumpGeneration(sessionID);
    this.recordActivity(sessionID, {
      kind: "effort",
      label: `Effort set to ${mode}`,
      status: mode,
    });
    return mode;
  }

  /** Sets and persists an explicit session mode, recording effort activity. */
  async setExplicitEffort(sessionID: string, mode: EffortMode): Promise<EffortMode> {
    return this.setEffort(sessionID, mode);
  }

  /**
   * Sets and persists the session mode. The cache is updated even when
   * storage is unavailable or fails, so the session keeps working offline.
   */
  async setEffort(sessionID: string, mode: EffortMode): Promise<EffortMode> {
    this.setEffortSync(sessionID, mode);
    if (this.storage) {
      try {
        await this.storage.set(effortStorageKey(sessionID), mode);
      } catch {
        // Keep the cached value; persistence is retried on the next change.
      }
    }
    return mode;
  }

  /** Alias for {@link setEffort}. */
  async setMode(sessionID: string, mode: EffortMode): Promise<EffortMode> {
    return this.setEffort(sessionID, mode);
  }

  /**
   * Resolves the effective tier synchronously: an explicit tier lock wins,
   * then the role default, then the configured default mode when it is a
   * tier, and finally `balanced`.
   */
  resolveTier(sessionID: string, roleDefault?: EffortTier | EffortMode): EffortTier {
    const explicit = this.modes.get(sessionID);
    if (isEffortTier(explicit)) return explicit;
    if (isEffortTier(roleDefault)) return roleDefault;
    if (isEffortTier(this.defaultMode)) return this.defaultMode;
    return "balanced";
  }

  /** Async variant of {@link resolveTier} that loads stored state first. */
  async resolveTierAsync(
    sessionID: string,
    roleDefault?: EffortTier | EffortMode,
  ): Promise<EffortTier> {
    await this.getEffort(sessionID);
    return this.resolveTier(sessionID, roleDefault);
  }

  /** Marks a worker (for example a delegated subagent session) as active. */
  addWorker(sessionID: string, workerID: string): string[] {
    requireSessionID(sessionID, "addWorker");
    if (!workerID) return this.getActiveWorkers(sessionID);
    let set = this.workers.get(sessionID);
    if (!set) {
      set = new Set<string>();
      this.workers.set(sessionID, set);
    }
    set.add(workerID);
    return this.getActiveWorkers(sessionID);
  }

  /** Alias for {@link addWorker}. */
  trackWorker(sessionID: string, workerID: string): string[] {
    return this.addWorker(sessionID, workerID);
  }

  /** Removes a worker; empty sessions are dropped from the map. */
  removeWorker(sessionID: string, workerID: string): string[] {
    requireSessionID(sessionID, "removeWorker");
    const set = this.workers.get(sessionID);
    if (set) {
      set.delete(workerID);
      if (set.size === 0) this.workers.delete(sessionID);
    }
    return this.getActiveWorkers(sessionID);
  }

  /** Returns a sorted copy of the active worker ids for a session. */
  getActiveWorkers(sessionID: string): string[] {
    const set = this.workers.get(sessionID);
    return set ? [...set].sort() : [];
  }

  /** Returns the number of active workers, optionally for one session. */
  activeWorkerCount(sessionID?: string): number {
    if (sessionID !== undefined) return this.workers.get(sessionID)?.size ?? 0;
    let total = 0;
    for (const set of this.workers.values()) total += set.size;
    return total;
  }

  /**
   * Clears all active workers and details for a session, closing any
   * still-running history entry with the given terminal status.
   */
  clearWorkers(sessionID: string, status = "cancelled"): void {
    requireSessionID(sessionID, "clearWorkers");
    this.workers.delete(sessionID);
    const tracked = new Map(
      [
        ...this.workerActivity.getWorkerHistory(sessionID).reverse(),
        ...this.workerActivity.getDetails(sessionID),
      ].map((detail) => [detail.id, detail]),
    );
    for (const detail of tracked.values()) {
      const open = detail.status === "running" || detail.status === "stalled";
      if (open) this.workerActivity.removeDetail(sessionID, detail.id, { status });
    }
    this.workerActivity.clearDetails(sessionID);
    clearDelegationWorkerTracking(this, sessionID);
  }

  /** Creates or updates a worker detail entry for a session. */
  upsertWorkerDetail(sessionID: string, detail: WorkerDetailInput): WorkerDetail[] {
    requireSessionID(sessionID, "upsertWorkerDetail");
    return this.workerActivity.upsertDetail(sessionID, detail);
  }

  /** Removes one worker detail entry and returns the remaining details. */
  removeWorkerDetail(
    sessionID: string,
    workerID: string,
    patch?: WorkerDetailPatch,
  ): WorkerDetail[] {
    requireSessionID(sessionID, "removeWorkerDetail");
    return this.workerActivity.removeDetail(sessionID, workerID, patch);
  }

  /** Returns a copy of the tracked worker details for a session. */
  getWorkerDetails(sessionID: string): WorkerDetail[] {
    return this.workerActivity.getDetails(sessionID);
  }

  /** Returns a copy of bounded recent worker history, newest first. */
  getWorkerHistory(sessionID: string): WorkerDetail[] {
    return this.workerActivity.getWorkerHistory(sessionID);
  }

  /** Records one bounded activity entry for a session (newest first). */
  recordActivity(sessionID: string, entry: ActivityEntryInput): ActivityEntry[] {
    requireSessionID(sessionID, "recordActivity");
    return this.workerActivity.record(sessionID, entry);
  }

  /** Returns a copy of the bounded activity feed, newest first. */
  getActivity(sessionID: string): ActivityEntry[] {
    return this.workerActivity.getActivity(sessionID);
  }

  /**
   * Records a preview at the front of the session history, de-duplicating by
   * path/mode/compareWith and keeping at most {@link MAX_RECENT_PREVIEWS}.
   */
  addRecentPreview(sessionID: string, preview: RecentPreviewInput): RecentPreview[] {
    requireSessionID(sessionID, "addRecentPreview");
    const record = normalizePreview(preview);
    if (!record) return this.getRecentPreviews(sessionID);
    const existing = this.previews.get(sessionID) ?? [];
    const identity = (entry: RecentPreview): string =>
      `${entry.path}|${entry.mode ?? ""}|${entry.compareWith ?? ""}`;
    const filtered = existing.filter((entry) => identity(entry) !== identity(record));
    const next = [record, ...filtered].slice(0, MAX_RECENT_PREVIEWS);
    this.previews.set(sessionID, next);
    this.recordActivity(sessionID, {
      kind: "preview",
      label: `Preview requested: ${record.path}`,
      path: record.path,
      ...(record.mode ? { status: record.mode } : {}),
      timestamp: record.requestedAt,
    });
    return [...next];
  }

  /** Alias for {@link addRecentPreview}. */
  recordPreview(sessionID: string, preview: RecentPreviewInput): RecentPreview[] {
    return this.addRecentPreview(sessionID, preview);
  }

  /** Returns a copy of the bounded recent-preview history, newest first. */
  getRecentPreviews(sessionID: string): RecentPreview[] {
    return [...(this.previews.get(sessionID) ?? [])];
  }

  /** Clears the recent-preview history for a session. */
  clearRecentPreviews(sessionID: string): void {
    requireSessionID(sessionID, "clearRecentPreviews");
    this.previews.delete(sessionID);
  }

  /** Forgets all in-memory and stored state for a session. */
  async clearSession(sessionID: string): Promise<void> {
    requireSessionID(sessionID, "clearSession");
    this.bumpGeneration(sessionID);
    this.modes.delete(sessionID);
    this.workers.delete(sessionID);
    this.previews.delete(sessionID);
    this.workerActivity.clearSession(sessionID);
    clearDelegationWorkerTracking(this, sessionID);
    if (this.storage) {
      try {
        await this.storage.remove(effortStorageKey(sessionID));
      } catch {
        // Best-effort cleanup only.
      }
    }
  }

  /** Returns a snapshot of the session state for RPC handlers. */
  snapshot(sessionID: string): {
    effortMode: EffortMode;
    activeWorkers: string[];
    recentPreviews: RecentPreview[];
  } {
    return {
      effortMode: this.getEffortSync(sessionID),
      activeWorkers: this.getActiveWorkers(sessionID),
      recentPreviews: this.getRecentPreviews(sessionID),
    };
  }
}

function normalizePreview(input: RecentPreviewInput): RecentPreview | undefined {
  if (typeof input === "string") {
    const path = input.trim();
    return path.length > 0 ? { path, requestedAt: new Date().toISOString() } : undefined;
  }
  if (!input || typeof input.path !== "string" || input.path.trim().length === 0) {
    return undefined;
  }
  const when =
    input.requestedAt instanceof Date
      ? input.requestedAt
      : typeof input.requestedAt === "number" || typeof input.requestedAt === "string"
        ? new Date(input.requestedAt)
        : new Date();
  const requestedAt = Number.isNaN(when.getTime()) ? new Date().toISOString() : when.toISOString();
  return {
    path: input.path.trim(),
    ...(input.mode ? { mode: input.mode } : {}),
    ...(input.compareWith ? { compareWith: input.compareWith } : {}),
    requestedAt,
  };
}

/** Creates an {@link EffortStateManager} bound to optional host storage. */
export function createEffortState(
  storage?: StorageLike | null,
  defaultMode: EffortMode = "auto",
): EffortStateManager {
  return new EffortStateManager(storage, defaultMode);
}

/** Alias for {@link EffortStateManager}. */
export const EffortState = EffortStateManager;
