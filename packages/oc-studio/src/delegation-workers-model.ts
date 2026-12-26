/** Types, tracker storage and pure helpers behind delegated worker tracking. */
import { randomUUID } from "node:crypto";
import type { WorkerUpdatedEvent } from "./rpc-tool-surfaces.js";
import type { ActivityEntryInput, WorkerDetailInput, WorkerDetailPatch } from "./worker-activity.js";

/** Optional callback receiving worker lifecycle changes (best-effort). */
export type WorkerChangeHandler = (event: WorkerUpdatedEvent) => unknown;

/** Optional metadata captured when a delegated worker starts. */
export interface WorkerTrackingOptions {
  onWorkerChange?: WorkerChangeHandler;
  model?: string;
  variant?: string;
  effort?: string;
  parentId?: string;
  seatLabel?: string;
  seatRound?: string;
  seatLens?: string;
}

/** Optional release behavior overriding status or callback. */
export interface WorkerReleaseOptions {
  onWorkerChange?: WorkerChangeHandler;
  status?: string;
  endedAt?: string;
  durationMs?: number;
  failureClass?: string;
  errorSummary?: string;
}

/** Minimal effort-state surface needed for active delegated worker tracking. */
export interface DelegationWorkerStateLike {
  addWorker?(sessionID: string, workerID: string): unknown;
  trackWorker?(sessionID: string, workerID: string): unknown;
  removeWorker?(sessionID: string, workerID: string): unknown;
  upsertWorkerDetail?(sessionID: string, detail: WorkerDetailInput): unknown;
  removeWorkerDetail?(sessionID: string, workerID: string, patch?: WorkerDetailPatch): unknown;
  recordActivity?(sessionID: string, entry: ActivityEntryInput): unknown;
}

/** Structural view of an event that starts or ends a delegated tool call. */
export interface DelegationCallEventLike {
  sessionID: string;
  id?: string;
  callID?: string;
  childSessionID?: string;
  status?: string;
  input?: unknown;
  onWorkerChange?: WorkerChangeHandler;
}

export interface PendingWorker {
  sessionID: string;
  workerKey: string;
  callKey?: string;
  agent: string;
  childSessionID?: string;
  startedAt: string;
  /** Set when the host launched the child asynchronously; its own terminal event releases it. */
  background?: boolean;
  model?: string;
  effort?: string;
  seatRound?: string;
}

export interface WorkerTracker {
  byCall: Map<string, PendingWorker>;
  bySession: Map<string, PendingWorker[]>;
  /** Recently ended sessions, so a child that ends before `execute.after` is not left running. */
  finished: Map<string, string>;
}

export const MAX_FINISHED_CHILDREN = 200;

export const trackers = new WeakMap<object, WorkerTracker>();

export function trackerFor(state: object): WorkerTracker {
  let tracker = trackers.get(state);
  if (!tracker) {
    tracker = { byCall: new Map(), bySession: new Map(), finished: new Map() };
    trackers.set(state, tracker);
  }
  return tracker;
}

export function callIDOf(event: DelegationCallEventLike): string | undefined {
  const candidate = event.id ?? event.callID;
  return typeof candidate === "string" && candidate.trim().length > 0
    ? candidate.trim()
    : undefined;
}

export function roleOf(event: DelegationCallEventLike): string | undefined {
  if (typeof event.input !== "object" || event.input === null || Array.isArray(event.input)) {
    return undefined;
  }
  const agent = (event.input as Record<string, unknown>).agent;
  return typeof agent === "string" && agent.trim().length > 0 ? agent.trim() : undefined;
}

export function childSessionIDOf(event: DelegationCallEventLike): string | undefined {
  const direct = typeof event.childSessionID === "string" ? event.childSessionID.trim() : "";
  if (direct.length > 0) return direct;
  if (typeof event.input !== "object" || event.input === null || Array.isArray(event.input)) {
    return undefined;
  }
  const record = event.input as Record<string, unknown>;
  const fromChild = typeof record.childSessionID === "string" ? record.childSessionID.trim() : "";
  if (fromChild.length > 0) return fromChild;
  const fromInput = typeof record.sessionID === "string" ? record.sessionID.trim() : "";
  return fromInput.length > 0 ? fromInput : undefined;
}

export function safeCall(action: (() => unknown) | undefined): void {
  if (!action) return;
  try {
    const result = action();
    if (result && typeof (result as Promise<unknown>).then === "function") {
      void (result as Promise<unknown>).catch(() => undefined);
    }
  } catch {
    // Worker tracking is observability only; it must never fail the call.
  }
}

export function normalizeTrackingOptions(
  value: WorkerTrackingOptions | WorkerChangeHandler | undefined,
): WorkerTrackingOptions {
  if (typeof value === "function") return { onWorkerChange: value };
  return value && typeof value === "object" ? value : {};
}

export function normalizeReleaseOptions(
  value: WorkerReleaseOptions | WorkerChangeHandler | undefined,
): WorkerReleaseOptions {
  if (typeof value === "function") return { onWorkerChange: value };
  return value && typeof value === "object" ? value : {};
}

export function notifyWorker(
  sessionID: string,
  workerId: string,
  roleId: string,
  status: string,
  callback: WorkerChangeHandler | undefined,
): void {
  if (typeof callback !== "function") return;
  safeCall(() => callback({ sessionID, workerId, roleId, status }));
}

export function taskSummaryOf(input: unknown): string | undefined {
  if (typeof input !== "object" || input === null || Array.isArray(input)) return undefined;
  const record = input as Record<string, unknown>;
  for (const key of ["description", "task", "prompt"]) {
    const value = record[key];
    if (typeof value === "string" && value.trim().length > 0) {
      return value.trim().slice(0, 200);
    }
  }
  return undefined;
}

/** Builds a unique worker key so parallel same-role workers never collapse. */
export function createWorkerKey(agent: string, childSessionID?: string, callID?: string): string {
  const child = typeof childSessionID === "string" ? childSessionID.trim() : "";
  const call = typeof callID === "string" ? callID.trim() : "";
  const unique = [child, call].filter((part) => part.length > 0).join(":") || randomUUID();
  return `${agent}:${unique}`;
}

export function removeEntry(list: PendingWorker[], entry: PendingWorker): void {
  const index = list.indexOf(entry);
  if (index >= 0) list.splice(index, 1);
}

export function detailOf(effortState: object, entry: PendingWorker): WorkerDetailInput | undefined {
  const state = effortState as { getWorkerDetails?(sessionID: string): WorkerDetailInput[] };
  return state.getWorkerDetails?.(entry.sessionID).find((detail) => detail.id === entry.workerKey);
}
