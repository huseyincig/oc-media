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
  /** Set when the host launched the child asynchronously; its own terminal event releases it. */
  background?: boolean;
}

interface WorkerTracker {
  byCall: Map<string, PendingWorker>;
  bySession: Map<string, PendingWorker[]>;
  /** Recently ended sessions, so a child that ends before `execute.after` is not left running. */
  finished: Map<string, string>;
}

const MAX_FINISHED_CHILDREN = 200;

const trackers = new WeakMap<object, WorkerTracker>();

function trackerFor(state: object): WorkerTracker {
  let tracker = trackers.get(state);
  if (!tracker) {
    tracker = { byCall: new Map(), bySession: new Map(), finished: new Map() };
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
  if (resolvedChildSessionID) tracker.finished.delete(resolvedChildSessionID);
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
  const failed = event.status === "error" || event.status === "failed";
  return releaseEntry(effortState, tracker, entry, {
    ...releaseOptions,
    status: releaseOptions.status ?? (failed ? "failed" : "completed"),
    ...(onWorkerChange ? { onWorkerChange } : {}),
  });
}

function releaseEntry(
  effortState: object,
  tracker: WorkerTracker,
  entry: PendingWorker,
  releaseOptions: WorkerReleaseOptions & { status: string },
): string {
  if (entry.callKey) tracker.byCall.delete(entry.callKey);
  const sessionList = tracker.bySession.get(entry.sessionID);
  if (sessionList) {
    removeEntry(sessionList, entry);
    if (sessionList.length === 0) tracker.bySession.delete(entry.sessionID);
  }
  const state = effortState as DelegationWorkerStateLike;
  const status = releaseOptions.status;
  const outcome = status === "failed" || status === "interrupted" ? status : "completed";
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
            label: `Delegation ${outcome}: ${entry.agent}`,
            roleId: entry.agent,
            status: outcome,
            timestamp: endedAt,
          })
      : undefined,
  );
  notifyWorker(entry.sessionID, entry.workerKey, entry.agent, status, releaseOptions.onWorkerChange);
  return entry.workerKey;
}

function detailOf(effortState: object, entry: PendingWorker): WorkerDetailInput | undefined {
  const state = effortState as { getWorkerDetails?(sessionID: string): WorkerDetailInput[] };
  return state.getWorkerDetails?.(entry.sessionID).find((detail) => detail.id === entry.workerKey);
}

/**
 * Binds an asynchronously launched child session to its tracked worker instead of
 * releasing it. The worker then lives until the child session itself ends.
 */
export function attachDelegatedChild(
  effortState: object,
  event: DelegationCallEventLike,
  childSessionID: string,
  onWorkerChange?: WorkerChangeHandler,
): string | undefined {
  const tracker = trackers.get(effortState);
  if (!tracker) return undefined;
  const callID = callIDOf(event);
  const role = roleOf(event);
  const list = tracker.bySession.get(event.sessionID) ?? [];
  const entry = callID
    ? tracker.byCall.get(`${event.sessionID}:${callID}`)
    : list.find((item) => !item.background && (!role || item.agent === role));
  if (!entry) return undefined;
  entry.childSessionID = childSessionID;
  entry.background = true;
  const existing = detailOf(effortState, entry);
  const state = effortState as DelegationWorkerStateLike;
  if (existing) {
    safeCall(() => state.upsertWorkerDetail?.(entry.sessionID, { ...existing, childSessionID }));
  }
  const finished = tracker.finished.get(childSessionID);
  if (finished) {
    releaseEntry(effortState, tracker, entry, {
      status: finished,
      ...(onWorkerChange ? { onWorkerChange } : {}),
    });
  }
  return entry.workerKey;
}

/** Forgets an earlier terminal status when a (resumed) session starts executing again. */
export function noteDelegatedChildStarted(effortState: object, childSessionID: string): void {
  trackers.get(effortState)?.finished.delete(childSessionID);
}

/** Releases background workers bound to a child session that ended; returns their parent sessions. */
export function releaseBackgroundChild(
  effortState: object,
  childSessionID: string,
  status: string,
  onWorkerChange?: WorkerChangeHandler,
): string[] {
  const tracker = trackerFor(effortState);
  tracker.finished.delete(childSessionID);
  tracker.finished.set(childSessionID, status);
  if (tracker.finished.size > MAX_FINISHED_CHILDREN) {
    tracker.finished.delete(tracker.finished.keys().next().value!);
  }
  const parents = new Set<string>();
  for (const list of [...tracker.bySession.values()]) {
    for (const entry of [...list]) {
      if (!entry.background || entry.childSessionID !== childSessionID) continue;
      releaseEntry(effortState, tracker, entry, {
        status,
        ...(onWorkerChange ? { onWorkerChange } : {}),
      });
      parents.add(entry.sessionID);
    }
  }
  return [...parents];
}

/**
 * Cleans up a session whose execution ended while keeping workers whose child
 * session is still running. Returns `false` when nothing has to be kept, so the
 * caller can clear the whole session.
 */
export function releaseIdleSessionWorkers(
  effortState: object,
  sessionID: string,
  status: string,
  isChildActive: (childSessionID: string) => boolean,
): boolean {
  const state = effortState as DelegationWorkerStateLike & {
    getActiveWorkers?(sessionID: string): string[];
    getWorkerDetails?(sessionID: string): Array<{ id: string; childSessionID?: string }>;
  };
  const tracker = trackers.get(effortState);
  const list = tracker?.bySession.get(sessionID) ?? [];
  const kept = list.filter((entry) => {
    const child = entry.childSessionID ?? detailOf(effortState, entry)?.childSessionID;
    if (!entry.background && !(child && isChildActive(child))) return false;
    entry.childSessionID = child;
    entry.background = true;
    return true;
  });
  const keptKeys = new Set(kept.map((entry) => entry.workerKey));
  const details = state.getWorkerDetails?.(sessionID) ?? [];
  for (const detail of details) {
    if (detail.childSessionID && isChildActive(detail.childSessionID)) keptKeys.add(detail.id);
  }
  if (keptKeys.size === 0) return false;
  for (const entry of list) {
    if (!kept.includes(entry) && entry.callKey) tracker!.byCall.delete(entry.callKey);
  }
  if (kept.length > 0) tracker!.bySession.set(sessionID, kept);
  else tracker?.bySession.delete(sessionID);
  for (const workerKey of state.getActiveWorkers?.(sessionID) ?? []) {
    if (!keptKeys.has(workerKey)) safeCall(() => state.removeWorker?.(sessionID, workerKey));
  }
  for (const detail of details) {
    if (!keptKeys.has(detail.id)) {
      safeCall(() => state.removeWorkerDetail?.(sessionID, detail.id, { status }));
    }
  }
  return true;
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
