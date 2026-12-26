/**
 * Layer 1: recovery guidance injected into the root session. One instruction
 * entry exists per root, so it aggregates every child still awaiting a decision.
 */
import { CREATIVE_LAB_SEAT_ID } from "../creative-lab-config.js";
import { formatFailureGuidance } from "../failure-classifier.js";
import type { ClassifiedFailure } from "../failure-classifier.js";
import { WATCHDOG_RECOVERY_INSTRUCTION_KEY } from "./types.js";
import type {
  WatchdogState,
  WorkerRecoveryInstruction,
  WorkerWatchdogInstructionsEntryLike,
} from "./types.js";
import { errorText, logWarning, safeCall, secondsSince } from "./util.js";

const MAX_RECOVERY_RECORDS = 4;
const MAX_RECOVERY_ROOTS = 200;

interface RootRecovery {
  records: Map<string, WorkerRecoveryInstruction>;
  /** Stamp of the first unresolved interrupt per recovery key; survives root turns. */
  interrupted: Map<string, number>;
  version: number;
  inFlight: boolean;
  installed: boolean;
}

/** Parallel council seats share one role, so their model keeps their recovery apart. */
export function recoveryKey(state: WatchdogState): string {
  const agent = state.agent || "subagent";
  return agent === CREATIVE_LAB_SEAT_ID && state.model ? `${agent}:${state.model}` : agent;
}

const fallbackKey = (key: string): string => `fallback:${key}`;

/** Kept beside the records so the key is not injected into the root session. */
const recordKeys = new WeakMap<WorkerRecoveryInstruction, string>();

function buildRecord(state: WatchdogState, now: number): WorkerRecoveryInstruction {
  const agent = state.agent || "subagent";
  const record: WorkerRecoveryInstruction = {
    kind: "worker-recovery",
    agent,
    childAgent: agent,
    childSessionID: state.childID,
    reason: state.stallReason ?? "worker stalled or looped",
    phase: state.phase,
    health: state.health,
    elapsedSec: secondsSince(now, state.startedAt),
    lastEventAgeSec: secondsSince(now, state.lastEventAt),
    reasoningChars: state.reasoningChars,
    outputChars: state.outputChars,
    toolCount: state.toolCount,
    lastTool: state.lastTool ?? "none",
    instruction: "",
  };
  recordKeys.set(record, recoveryKey(state));
  return record;
}

function compose(records: WorkerRecoveryInstruction[]): Record<string, unknown> {
  const latest = records[records.length - 1]!;
  if (records.length === 1) return latest;
  const others = records.slice(0, -1);
  return {
    ...latest,
    additionalWorkers: others.map(({ instruction: _instruction, ...worker }) => worker),
    instruction: `${records.length} workers need recovery; handle each one. ${records
      .map((record) => record.instruction)
      .join(" ")}`,
  };
}

export class RecoveryLedger {
  private readonly roots = new Map<string, RootRecovery>();
  private disposed = false;
  private sequence = 0;

  constructor(
    private readonly entryOf: () => WorkerWatchdogInstructionsEntryLike | undefined,
  ) {}

  /** Orders child turns against interrupts, independently of the clock. */
  stamp(): number {
    return ++this.sequence;
  }

  recordInterrupt(state: WatchdogState, now: number): void {
    const root = this.rootFor(state.rootSessionID);
    const record = buildRecord(state, now);
    const key = recoveryKey(state);
    const first = root.interrupted.get(key);
    // Siblings already running at the first interrupt are not retries of it.
    const isRetry = first !== undefined && first < state.birth;
    if (first === undefined) root.interrupted.set(key, this.stamp());
    const head = `Worker ${record.agent} (${state.childID}) was interrupted by the OC-Studio Watchdog`;
    record.instruction =
      !isRetry
        ? `${head} (${record.reason}). Start at most 1 fresh delegation to ${record.agent} WITHOUT reusing sessionID "${state.childID}", or report a concise blocker to the user.`
        : `${head} again (${record.reason}). Do NOT start another delegation to ${record.agent}; report a concise blocker to the user.`;
    this.put(state.rootSessionID, root, record);
  }

  /** Notes a worker the watchdog could not stop; this does not consume a retry. */
  recordUninterruptible(state: WatchdogState, now: number): void {
    const root = this.rootFor(state.rootSessionID);
    const record = buildRecord(state, now);
    record.instruction = `Worker ${record.agent} (${state.childID}) is stuck and could not be interrupted (${record.reason}). Do not start a replacement while it may still be running; report a concise blocker to the user.`;
    this.put(state.rootSessionID, root, record);
  }

  /** Notes a failed run that a retry cannot fix; this does not consume a retry. */
  recordFailure(state: WatchdogState, failure: ClassifiedFailure, now: number, hasFallback = false): void {
    const root = this.rootFor(state.rootSessionID);
    const record = buildRecord(state, now);
    record.reason = failure.summary;
    record.failureClass = failure.failureClass;
    let offerFallback = false;
    if (hasFallback && failure.failureClass === "model-deprecated") {
      // Offered once: a later turn failing the same way must not loop.
      const key = fallbackKey(recoveryKey(state));
      const offered = root.interrupted.get(key);
      offerFallback = offered === undefined || offered >= state.birth;
      if (offered === undefined) root.interrupted.set(key, this.stamp());
    }
    const guidance = formatFailureGuidance(failure, { hasFallback: offerFallback });
    record.instruction = `Worker ${record.agent} (${state.childID}) failed: ${failure.summary}. ${guidance}`;
    this.put(state.rootSessionID, root, record);
  }

  /** Forgets one child, for example when it starts executing again. */
  drop(rootSessionID: string, childSessionID: string): void {
    const root = this.roots.get(rootSessionID);
    if (!root?.records.delete(childSessionID)) return;
    this.changed(rootSessionID, root);
  }

  /** A fresh child with the same recovery key means the earlier guidance was acted on. */
  supersede(rootSessionID: string, key: string): void {
    const root = this.roots.get(rootSessionID);
    if (!root) return;
    let removed = false;
    for (const [child, record] of root.records) {
      if (recordKeys.get(record) === key) removed = root.records.delete(child) || removed;
    }
    if (removed) this.changed(rootSessionID, root);
  }

  /** The root turn ended: retract the note but remember who was interrupted. */
  clearRecords(rootSessionID: string): void {
    const root = this.roots.get(rootSessionID);
    if (!root?.records.size) return;
    root.records.clear();
    this.changed(rootSessionID, root);
  }

  /** A turn completed, so the retry budget of its recovery key is restored. */
  resetAgent(rootSessionID: string, key: string): void {
    const interrupted = this.roots.get(rootSessionID)?.interrupted;
    interrupted?.delete(key);
    interrupted?.delete(fallbackKey(key));
  }

  /** The root session is gone. */
  forget(rootSessionID: string): void {
    const root = this.roots.get(rootSessionID);
    if (!root) return;
    root.records.clear();
    root.interrupted.clear();
    this.changed(rootSessionID, root);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const [rootSessionID, root] of this.roots) {
      if (root.installed || root.inFlight) this.remove(rootSessionID);
    }
    this.roots.clear();
  }

  private rootFor(rootSessionID: string): RootRecovery {
    let root = this.roots.get(rootSessionID);
    if (!root) {
      if (this.roots.size >= MAX_RECOVERY_ROOTS) this.evictIdleRoot();
      root = {
        records: new Map(),
        interrupted: new Map(),
        version: 0,
        inFlight: false,
        installed: false,
      };
      this.roots.set(rootSessionID, root);
    }
    return root;
  }

  private evictIdleRoot(): void {
    for (const [rootSessionID, root] of this.roots) {
      if (root.records.size === 0 && !root.installed && !root.inFlight) {
        this.roots.delete(rootSessionID);
        return;
      }
    }
  }

  private put(rootSessionID: string, root: RootRecovery, record: WorkerRecoveryInstruction): void {
    if (!this.entryOf()?.put) {
      logWarning(
        `instructions.entry.put unavailable; recovery guidance for ${record.childSessionID} not injected`,
      );
      return;
    }
    root.records.delete(record.childSessionID);
    root.records.set(record.childSessionID, record);
    if (root.records.size > MAX_RECOVERY_RECORDS) {
      root.records.delete(root.records.keys().next().value!);
    }
    this.changed(rootSessionID, root);
  }

  private changed(rootSessionID: string, root: RootRecovery): void {
    root.version += 1;
    void this.flush(rootSessionID, root);
  }

  /** Writes the newest version; at most one put per root is ever in flight. */
  private async flush(rootSessionID: string, root: RootRecovery): Promise<void> {
    if (root.inFlight || this.disposed) return;
    if (root.records.size === 0) {
      if (root.installed) this.remove(rootSessionID);
      root.installed = false;
      if (root.interrupted.size === 0) this.roots.delete(rootSessionID);
      return;
    }
    const entry = this.entryOf();
    if (!entry?.put) return;
    const version = root.version;
    root.inFlight = true;
    try {
      // Invoked synchronously so the note is queued before the parent can resume.
      await entry.put({
        sessionID: rootSessionID,
        key: WATCHDOG_RECOVERY_INSTRUCTION_KEY,
        value: compose([...root.records.values()]),
      });
      root.installed = true;
    } catch (error) {
      logWarning(`instructions.entry.put failed for ${rootSessionID}: ${errorText(error)}`);
    }
    root.inFlight = false;
    if (this.disposed) {
      this.remove(rootSessionID);
      return;
    }
    if (root.version !== version) void this.flush(rootSessionID, root);
  }

  private remove(sessionID: string): void {
    const entry = this.entryOf();
    if (!entry?.remove) return;
    safeCall(() =>
      entry.remove?.({
        sessionID,
        key: WATCHDOG_RECOVERY_INSTRUCTION_KEY,
      }),
    );
  }
}
