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
export const MAX_ACTIVITY_ENTRIES = 50;

const ACTIVITY_KINDS: ReadonlySet<string> = new Set<ActivityKind>([
  "delegation",
  "preview",
  "export",
  "effort",
]);

function nonEmpty(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function normalizeWorkerDetail(input: WorkerDetailInput): WorkerDetail | undefined {
  if (!input || typeof input !== "object") return undefined;
  const id = nonEmpty(input.id);
  if (!id) return undefined;
  const roleId = nonEmpty(input.roleId) ?? id;
  const childSessionID = nonEmpty(input.childSessionID);
  const startedAt = nonEmpty(input.startedAt);
  const taskSummary = nonEmpty(input.taskSummary);
  return {
    id,
    roleId,
    label: nonEmpty(input.label) ?? roleId,
    status: nonEmpty(input.status) ?? "running",
    ...(childSessionID ? { childSessionID } : {}),
    ...(startedAt ? { startedAt } : {}),
    ...(taskSummary ? { taskSummary } : {}),
  };
}

function normalizeActivity(input: ActivityEntryInput): ActivityEntry | undefined {
  if (!input || typeof input !== "object") return undefined;
  const kind = nonEmpty(input.kind);
  if (!kind || !ACTIVITY_KINDS.has(kind)) return undefined;
  const path = nonEmpty(input.path);
  const roleId = nonEmpty(input.roleId);
  const status = nonEmpty(input.status);
  return {
    id: nonEmpty(input.id) ?? randomUUID(),
    kind: kind as ActivityKind,
    label: nonEmpty(input.label) ?? kind,
    ...(path ? { path } : {}),
    ...(roleId ? { roleId } : {}),
    ...(status ? { status } : {}),
    timestamp: nonEmpty(input.timestamp) ?? new Date().toISOString(),
  };
}

/**
 * Bounded per-session worker detail and activity tracking. Worker details are
 * keyed by worker id; activity is newest first and capped at
 * {@link MAX_ACTIVITY_ENTRIES} entries per session.
 */
export class WorkerActivityTracker {
  private readonly details = new Map<string, Map<string, WorkerDetail>>();
  private readonly activity = new Map<string, ActivityEntry[]>();

  upsertDetail(sessionID: string, input: WorkerDetailInput): WorkerDetail[] {
    const detail = normalizeWorkerDetail(input);
    if (!detail) return this.getDetails(sessionID);
    let session = this.details.get(sessionID);
    if (!session) {
      session = new Map();
      this.details.set(sessionID, session);
    }
    session.set(detail.id, detail);
    return this.getDetails(sessionID);
  }

  removeDetail(sessionID: string, workerID: string): WorkerDetail[] {
    const id = nonEmpty(workerID);
    const session = this.details.get(sessionID);
    if (id && session) {
      session.delete(id);
      if (session.size === 0) this.details.delete(sessionID);
    }
    return this.getDetails(sessionID);
  }

  getDetails(sessionID: string): WorkerDetail[] {
    const session = this.details.get(sessionID);
    return session ? [...session.values()].map((detail) => ({ ...detail })) : [];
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
  }
}
