import { randomUUID } from "node:crypto";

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
export const MAX_ACTIVITY_ENTRIES = 100;

/** Maximum worker history records retained per session (newest first). */
export const MAX_WORKER_HISTORY_ENTRIES = 30;

const ACTIVITY_KINDS: ReadonlySet<string> = new Set<ActivityKind>([
  "delegation",
  "preview",
  "export",
  "effort",
  "tool",
  "qa",
]);

function nonEmpty(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function normalizeDuration(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? Math.round(value)
    : undefined;
}

function normalizeCount(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? Math.round(value)
    : undefined;
}

function durationBetween(startedAt?: string, endedAt?: string): number | undefined {
  if (!startedAt || !endedAt) return undefined;
  const start = Date.parse(startedAt);
  const end = Date.parse(endedAt);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return undefined;
  return Math.max(0, Math.round(end - start));
}

function normalizeWorkerDetail(input: WorkerDetailInput): WorkerDetail | undefined {
  if (!input || typeof input !== "object") return undefined;
  const id = nonEmpty(input.id);
  if (!id) return undefined;
  const roleId = nonEmpty(input.roleId) ?? id;
  const childSessionID = nonEmpty(input.childSessionID);
  const startedAt = nonEmpty(input.startedAt);
  const taskSummary = nonEmpty(input.taskSummary);
  const endedAt = nonEmpty(input.endedAt);
  const durationMs = normalizeDuration(input.durationMs);
  const model = nonEmpty(input.model);
  const variant = nonEmpty(input.variant);
  const effort = nonEmpty(input.effort);
  const parentId = nonEmpty(input.parentId);
  const phase = nonEmpty(input.phase);
  const health = nonEmpty(input.health);
  const stallReason = nonEmpty(input.stallReason);
  const reasoningChars = normalizeCount(input.reasoningChars);
  const outputChars = normalizeCount(input.outputChars);
  const toolCount = normalizeCount(input.toolCount);
  const lastTool = nonEmpty(input.lastTool);
  const lastEventAt = nonEmpty(input.lastEventAt);
  const failureClass = nonEmpty(input.failureClass);
  const seatLabel = nonEmpty(input.seatLabel);
  const seatRound = nonEmpty(input.seatRound);
  const seatLens = nonEmpty(input.seatLens);
  const status = nonEmpty(input.status) ?? "running";
  const resultExcerpt = status === "completed" ? nonEmpty(input.resultExcerpt) : undefined;
  return {
    id,
    roleId,
    label: nonEmpty(input.label) ?? roleId,
    status,
    ...(childSessionID ? { childSessionID } : {}),
    ...(startedAt ? { startedAt } : {}),
    ...(taskSummary ? { taskSummary } : {}),
    ...(endedAt ? { endedAt } : {}),
    ...(durationMs !== undefined ? { durationMs } : {}),
    ...(model ? { model } : {}),
    ...(variant ? { variant } : {}),
    ...(effort ? { effort } : {}),
    ...(parentId ? { parentId } : {}),
    ...(phase ? { phase } : {}),
    ...(health ? { health } : {}),
    ...(stallReason ? { stallReason } : {}),
    ...(reasoningChars !== undefined ? { reasoningChars } : {}),
    ...(outputChars !== undefined ? { outputChars } : {}),
    ...(toolCount !== undefined ? { toolCount } : {}),
    ...(lastTool ? { lastTool } : {}),
    ...(lastEventAt ? { lastEventAt } : {}),
    ...(failureClass ? { failureClass } : {}),
    ...(seatLabel ? { seatLabel } : {}),
    ...(seatRound ? { seatRound } : {}),
    ...(seatLens ? { seatLens } : {}),
    ...(resultExcerpt ? { resultExcerpt } : {}),
  };
}

function normalizeActivity(input: ActivityEntryInput): ActivityEntry | undefined {
  if (!input || typeof input !== "object") return undefined;
  const kind = nonEmpty(input.kind);
  if (!kind || !ACTIVITY_KINDS.has(kind)) return undefined;
  const path = nonEmpty(input.path);
  const roleId = nonEmpty(input.roleId);
  const workerId = nonEmpty(input.workerId);
  const status = nonEmpty(input.status);
  const failureClass = nonEmpty(input.failureClass);
  return {
    id: nonEmpty(input.id) ?? randomUUID(),
    kind: kind as ActivityKind,
    label: nonEmpty(input.label) ?? kind,
    ...(path ? { path } : {}),
    ...(roleId ? { roleId } : {}),
    ...(workerId ? { workerId } : {}),
    ...(status ? { status } : {}),
    ...(failureClass ? { failureClass } : {}),
    timestamp: nonEmpty(input.timestamp) ?? new Date().toISOString(),
  };
}

function mergePatch(base: WorkerDetail, patch: WorkerDetailPatch | undefined): WorkerDetailInput {
  const merged: Record<string, unknown> = { ...base };
  if (patch && typeof patch === "object") {
    for (const [key, value] of Object.entries(patch)) {
      if (value !== undefined) merged[key] = value;
    }
  }
  return merged as unknown as WorkerDetailInput;
}

/**
 * Bounded per-session worker detail, history and activity tracking. Worker
 * details are keyed by worker id; activity and worker history are newest first
 * and capped per session.
 */
export class WorkerActivityTracker {
  private readonly details = new Map<string, Map<string, WorkerDetail>>();
  private readonly activity = new Map<string, ActivityEntry[]>();
  private readonly history = new Map<string, WorkerDetail[]>();

  private recordHistory(sessionID: string, detail: WorkerDetail): void {
    const current = this.history.get(sessionID) ?? [];
    const next = [detail, ...current.filter((entry) => entry.id !== detail.id)].slice(
      0,
      MAX_WORKER_HISTORY_ENTRIES,
    );
    this.history.set(sessionID, next.map((entry) => ({ ...entry })));
  }

  upsertDetail(sessionID: string, input: WorkerDetailInput): WorkerDetail[] {
    const detail = normalizeWorkerDetail(input);
    if (!detail) return this.getDetails(sessionID);
    let session = this.details.get(sessionID);
    if (!session) {
      session = new Map();
      this.details.set(sessionID, session);
    }
    session.set(detail.id, detail);
    this.recordHistory(sessionID, detail);
    return this.getDetails(sessionID);
  }

  removeDetail(
    sessionID: string,
    workerID: string,
    patch?: WorkerDetailPatch,
  ): WorkerDetail[] {
    const id = nonEmpty(workerID);
    const session = this.details.get(sessionID);
    const existing = id ? session?.get(id) : undefined;
    if (id && session) {
      session.delete(id);
      if (session.size === 0) this.details.delete(sessionID);
    }
    if (id) {
      const past = this.history.get(sessionID)?.find((entry) => entry.id === id);
      if (existing || past) {
        const base: WorkerDetail =
          existing ??
          past ?? {
            id,
            roleId: id,
            label: id,
            status: "running",
          };
        const merged = mergePatch(base, patch);
        const endedAt = nonEmpty(patch?.endedAt) ?? nonEmpty(base.endedAt) ?? new Date().toISOString();
        const status =
          nonEmpty(patch?.status) ??
          (base.status && base.status !== "running" ? base.status : "completed");
        const durationMs =
          normalizeDuration(patch?.durationMs) ??
          base.durationMs ??
          durationBetween(base.startedAt, endedAt);
        const completed = normalizeWorkerDetail({
          ...merged,
          id,
          status,
          endedAt,
          ...(durationMs !== undefined ? { durationMs } : {}),
        });
        if (completed) this.recordHistory(sessionID, completed);
      }
    }
    return this.getDetails(sessionID);
  }

  getDetails(sessionID: string): WorkerDetail[] {
    const session = this.details.get(sessionID);
    return session ? [...session.values()].map((detail) => ({ ...detail })) : [];
  }

  getWorkerHistory(sessionID: string): WorkerDetail[] {
    return [...(this.history.get(sessionID) ?? [])].map((detail) => ({ ...detail }));
  }

  record(sessionID: string, input: ActivityEntryInput): ActivityEntry[] {
    const entry = normalizeActivity(input);
    if (!entry) return this.getActivity(sessionID);
    const next = [entry, ...(this.activity.get(sessionID) ?? [])].slice(
      0,
      MAX_ACTIVITY_ENTRIES,
    );
    this.activity.set(sessionID, next);
    return [...next];
  }

  getActivity(sessionID: string): ActivityEntry[] {
    return [...(this.activity.get(sessionID) ?? [])];
  }

  clearDetails(sessionID: string): void {
    this.details.delete(sessionID);
  }

  clearSession(sessionID: string): void {
    this.details.delete(sessionID);
    this.activity.delete(sessionID);
    this.history.delete(sessionID);
  }
}
