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
}

/** Optional release behavior overriding status or callback. */
export interface WorkerReleaseOptions {
  onWorkerChange?: WorkerChangeHandler;
  status?: string;
  endedAt?: string;
  durationMs?: number;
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

interface PendingWorker {
  sessionID: string;
  workerKey: string;
  callKey?: string;
  agent: string;
  childSessionID?: string;
  startedAt: string;
}

interface WorkerTracker {
  byCall: Map<string, PendingWorker>;
  bySession: Map<string, PendingWorker[]>;
}

const trackers = new WeakMap<object, WorkerTracker>();

function trackerFor(state: object): WorkerTracker {
  let tracker = trackers.get(state);
  if (!tracker) {
    tracker = { byCall: new Map(), bySession: new Map() };
    trackers.set(state, tracker);
  }
  return tracker;
}

function callIDOf(event: DelegationCallEventLike): string | undefined {
  const candidate = event.id ?? event.callID;
  return typeof candidate === "string" && candidate.trim().length > 0
    ? candidate.trim()
    : undefined;
}

function roleOf(event: DelegationCallEventLike): string | undefined {
  if (typeof event.input !== "object" || event.input === null || Array.isArray(event.input)) {
    return undefined;
  }
  const agent = (event.input as Record<string, unknown>).agent;
  return typeof agent === "string" && agent.trim().length > 0 ? agent.trim() : undefined;
}

function childSessionIDOf(event: DelegationCallEventLike): string | undefined {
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

function safeCall(action: (() => unknown) | undefined): void {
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

function normalizeTrackingOptions(
  value: WorkerTrackingOptions | WorkerChangeHandler | undefined,
): WorkerTrackingOptions {
  if (typeof value === "function") return { onWorkerChange: value };
  return value && typeof value === "object" ? value : {};
}

function normalizeReleaseOptions(
  value: WorkerReleaseOptions | WorkerChangeHandler | undefined,
): WorkerReleaseOptions {
  if (typeof value === "function") return { onWorkerChange: value };
  return value && typeof value === "object" ? value : {};
}

function notifyWorker(
  sessionID: string,
  workerId: string,
  roleId: string,
  status: string,
  callback: WorkerChangeHandler | undefined,
): void {
  if (typeof callback !== "function") return;
  safeCall(() => callback({ sessionID, workerId, roleId, status }));
}

function taskSummaryOf(input: unknown): string | undefined {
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

/** Records an active delegated worker and remembers its call for `execute.after`. */
export function trackDelegatedWorker(
  effortState: object,
  event: DelegationCallEventLike,
  agent: string,
  childSessionID?: string,
  optionsOrCallback?: WorkerTrackingOptions | WorkerChangeHandler,
): string | undefined {
  const sessionID = typeof event.sessionID === "string" ? event.sessionID : "";
  if (sessionID.length === 0) return undefined;
  const tracking = normalizeTrackingOptions(optionsOrCallback);
  const onWorkerChange = tracking.onWorkerChange ?? event.onWorkerChange;
  const callID = callIDOf(event);
  const explicitChild = typeof childSessionID === "string" && childSessionID.trim().length > 0
    ? childSessionID.trim()
    : undefined;
  const resolvedChildSessionID = explicitChild ?? childSessionIDOf(event);
  const workerKey = createWorkerKey(agent, resolvedChildSessionID, callID);
  const state = effortState as DelegationWorkerStateLike;
  const startedAt = new Date().toISOString();
  let tracked = false;
  try {
    if (typeof state.addWorker === "function") {
      state.addWorker(sessionID, workerKey);
      tracked = true;
    } else if (typeof state.trackWorker === "function") {
      state.trackWorker(sessionID, workerKey);
      tracked = true;
    }
  } catch {
    return undefined;
  }
  const hasDetailHooks =
    typeof state.upsertWorkerDetail === "function" ||
    typeof state.recordActivity === "function";
  if (!tracked && !hasDetailHooks) return workerKey;
  const tracker = trackerFor(effortState);
  const entry: PendingWorker = {
    sessionID,
    workerKey,
    agent,
    startedAt,
    ...(resolvedChildSessionID ? { childSessionID: resolvedChildSessionID } : {}),
  };
  const list = tracker.bySession.get(sessionID) ?? [];
  if (callID) {
    const callKey = `${sessionID}:${callID}`;
    entry.callKey = callKey;
    tracker.byCall.set(callKey, entry);
  }
  list.push(entry);
  tracker.bySession.set(sessionID, list);
  const taskSummary = taskSummaryOf(event.input);
  safeCall(
    typeof state.upsertWorkerDetail === "function"
      ? () =>
          state.upsertWorkerDetail!(sessionID, {
            id: workerKey,
            roleId: agent,
            label: agent,
            status: "running",
            ...(resolvedChildSessionID ? { childSessionID: resolvedChildSessionID } : {}),
            startedAt,
            ...(taskSummary ? { taskSummary } : {}),
            ...(tracking.model ? { model: tracking.model } : {}),
            ...(tracking.variant ? { variant: tracking.variant } : {}),
            ...(tracking.effort ? { effort: tracking.effort } : {}),
            ...(tracking.parentId ? { parentId: tracking.parentId } : {}),
          })
      : undefined,
  );
  safeCall(
    typeof state.recordActivity === "function"
      ? () =>
          state.recordActivity!(sessionID, {
            kind: "delegation",
            label: `Delegated to ${agent}`,
            roleId: agent,
            status: "running",
            timestamp: startedAt,
          })
      : undefined,
  );
  notifyWorker(sessionID, workerKey, agent, "running", onWorkerChange);
  return workerKey;
}

function removeEntry(list: PendingWorker[], entry: PendingWorker): void {
  const index = list.indexOf(entry);
  if (index >= 0) list.splice(index, 1);
}

/** Removes the tracked worker for a completed or failed delegated call. */
export function releaseDelegatedWorker(
  effortState: object,
  event: DelegationCallEventLike,
  optionsOrCallback?: WorkerReleaseOptions | WorkerChangeHandler,
): string | undefined {
  const sessionID = typeof event.sessionID === "string" ? event.sessionID : "";
  if (sessionID.length === 0) return undefined;
  const releaseOptions = normalizeReleaseOptions(optionsOrCallback);
  const onWorkerChange = releaseOptions.onWorkerChange ?? event.onWorkerChange;
  const tracker = trackers.get(effortState);
  if (!tracker) return undefined;
  const callID = callIDOf(event);
  const childSessionID = childSessionIDOf(event);
  let trackerSessionID = sessionID;
  let sessionList = tracker.bySession.get(trackerSessionID);
  if (!sessionList) {
    for (const [candidateSessionID, list] of tracker.bySession) {
      if (list.some((item) => item.childSessionID === sessionID)) {
        trackerSessionID = candidateSessionID;
        sessionList = list;
        break;
      }
    }
  }
  const lookupChild = childSessionID ??
    (sessionID !== trackerSessionID ? sessionID : undefined);
  const role = roleOf(event);
  let entry: PendingWorker | undefined;
  if (callID) {
    const callKey = `${trackerSessionID}:${callID}`;
    const candidate = tracker.byCall.get(callKey) ?? (
      lookupChild
        ? [...tracker.byCall.values()].find((item) =>
          item.sessionID === trackerSessionID && item.childSessionID === lookupChild,
        )
        : undefined
    );
    if (
      candidate &&
      (!lookupChild || !candidate.childSessionID || candidate.childSessionID === lookupChild)
    ) {
      entry = candidate;
    } else if (lookupChild && sessionList) {
      entry = sessionList.find((item) => item.callKey === callKey && item.childSessionID === lookupChild);
    }
  }
  if (!entry && sessionList && sessionList.length > 0) {
    if (lookupChild) {
      const matchingChild = sessionList.filter((candidate) => candidate.childSessionID === lookupChild);
      entry = role
        ? matchingChild.find((candidate) => candidate.agent === role)
        : matchingChild[0];
      if (!entry && !role) entry = matchingChild[0];
    } else if (!callID) {
      entry = role
        ? sessionList.find((candidate) => candidate.agent === role)
        : sessionList[0];
    }
  }
  if (!entry) return undefined;
  if (entry.callKey) tracker.byCall.delete(entry.callKey);
  if (sessionList) {
    removeEntry(sessionList, entry);
    if (sessionList.length === 0) tracker.bySession.delete(trackerSessionID);
  }
  const state = effortState as DelegationWorkerStateLike;
  const failed = event.status === "error" || event.status === "failed";
  const status = releaseOptions.status ?? (failed ? "failed" : "completed");
  const endedAt = releaseOptions.endedAt ?? new Date().toISOString();
  const startedMs = Date.parse(entry.startedAt);
  const endedMs = Date.parse(endedAt);
  const durationMs =
    releaseOptions.durationMs ??
    (Number.isFinite(startedMs) && Number.isFinite(endedMs)
      ? Math.max(0, Math.round(endedMs - startedMs))
      : 0);
  safeCall(
    typeof state.removeWorker === "function"
      ? () => state.removeWorker!(entry.sessionID, entry.workerKey)
      : undefined,
  );
  safeCall(
    typeof state.removeWorkerDetail === "function"
      ? () =>
          state.removeWorkerDetail!(entry.sessionID, entry.workerKey, {
            status,
            endedAt,
            durationMs,
          })
      : undefined,
  );
  safeCall(
    typeof state.recordActivity === "function"
      ? () =>
          state.recordActivity!(entry.sessionID, {
            kind: "delegation",
            label: `${failed ? "Delegation failed" : "Delegation completed"}: ${entry.agent}`,
            roleId: entry.agent,
            status: failed ? "failed" : "completed",
            timestamp: endedAt,
          })
      : undefined,
  );
  notifyWorker(entry.sessionID, entry.workerKey, entry.agent, status, onWorkerChange);
  return entry.workerKey;
}

/** Drops all pending delegation tracker state for a cleared or deleted session. */
export function clearDelegationWorkerTracking(effortState: object, sessionID: string): void {
  if (typeof sessionID !== "string" || sessionID.trim().length === 0) return;
  const tracker = trackers.get(effortState);
  if (!tracker) return;
  const list = tracker.bySession.get(sessionID);
  if (list) {
    for (const entry of list) {
      if (entry.callKey) tracker.byCall.delete(entry.callKey);
    }
    tracker.bySession.delete(sessionID);
  }
  for (const [key, entry] of tracker.byCall) {
    if (entry.sessionID === sessionID) tracker.byCall.delete(key);
  }
}
