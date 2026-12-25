import { createHash } from "node:crypto";
import { resolveWatchdogConfig } from "./config.js";
import type { WatchdogConfig } from "./config.js";
import { createWorkerKey } from "./delegation-workers.js";
import type { WorkerUpdatedEvent } from "./rpc-tool-surfaces.js";
import type { ActivityEntryInput, WorkerDetail, WorkerDetailInput } from "./worker-activity.js";
import {
  appendBoundedTail,
  createToolCallHistory,
  detectRepetitionLoop,
  recordToolCall,
  updateToolCallOutcome,
} from "./worker-watchdog-detectors.js";
import type {
  RepetitionLoopResult,
  ToolCallEntry,
  ToolCallHistory,
  ToolCallLoopResult,
} from "./worker-watchdog-detectors.js";

/** Instruction-entry key carrying watchdog recovery guidance to a parent. */
export const WATCHDOG_RECOVERY_INSTRUCTION_KEY = "oc-studio-worker-recovery";

/** Minimum interval between non-transition worker detail telemetry pushes. */
export const WORKER_DETAIL_EMIT_INTERVAL_MS = 2_000;

/** Timeout for one best-effort session metadata lookup. */
export const WATCHDOG_LOOKUP_TIMEOUT_MS = 2_000;

/** Minimum delay between retries after a transient session lookup failure. */
export const WATCHDOG_LOOKUP_RETRY_MS = 5_000;

const TAIL_MAX_CHARS = 8_192;
const CLEAN_TAIL_MAX_CHARS = 2_048;
const SILENT_HEAL_MIN_CHARS = 24;
const LOOP_CLEAR_MIN_CHARS = 200;
const MAX_SESSION_META = 1_000;
const MAX_PENDING_TOOLS = 64;
const MAX_TOOL_NAMES = 64;
const MAX_PARENT_HOPS = 8;
const MAX_LOOKUP_QUEUE = 32;
const MAX_INTERRUPT_ATTEMPTS = 2;
const LOOP_SCAN_MIN_CHARS = 256;
const LOOP_SCAN_INTERVAL_MS = 2_000;

const TERMINAL_EXECUTION_EVENTS: ReadonlySet<string> = new Set([
  "session.execution.succeeded",
  "session.execution.failed",
  "session.execution.interrupted",
]);

export type WatchdogPhase =
  | "starting"
  | "thinking"
  | "streaming"
  | "tool"
  | "shell"
  | "compacting"
  | "idle";

export type WatchdogHealth =
  | "healthy"
  | "stalled_warning"
  | "loop_detected"
  | "interrupted_stall"
  | "interrupted_loop";

type WatchdogOutcome = "completed" | "failed" | "interrupted";

type WatchdogStatus = "running" | "stalled" | WatchdogOutcome;

interface LoopScan {
  pending: string;
  chars: number;
  at: number;
}

function newLoopScan(): LoopScan {
  return { pending: "", chars: 0, at: Number.NEGATIVE_INFINITY };
}

export interface WorkerWatchdogInstructionsEntryLike {
  put?(input: { sessionID: string; key: string; value: unknown }): Promise<unknown> | unknown;
  remove?(input: { sessionID: string; key: string }): Promise<unknown> | unknown;
}

export interface WorkerWatchdogSessionLike {
  get?(input: { sessionID: string }): Promise<unknown> | unknown;
  prompt?(input: {
    sessionID: string;
    delivery?: "steer" | "queue";
    text: string;
  }): Promise<unknown> | unknown;
  interrupt?(input: { sessionID: string }): Promise<unknown> | unknown;
  instructions?: {
    entry?: WorkerWatchdogInstructionsEntryLike;
  };
}

export interface WorkerWatchdogContextLike {
  session?: WorkerWatchdogSessionLike;
}

/** Minimal effort-state surface needed for telemetry updates. */
export interface WorkerWatchdogEffortStateLike {
  getActiveWorkers?(sessionID: string): string[];
  getWorkerDetails?(sessionID: string): WorkerDetail[];
  upsertWorkerDetail?(sessionID: string, detail: WorkerDetailInput): unknown;
  removeWorkerDetail?(
    sessionID: string,
    workerId: string,
    patch?: { status?: string; health?: string; stallReason?: string },
  ): unknown;
  recordActivity?(sessionID: string, entry: ActivityEntryInput): unknown;
}

/** Extended worker update payload emitted by the watchdog. */
export interface WorkerWatchdogUpdateEvent extends WorkerUpdatedEvent {
  phase?: string;
  health?: string;
  stallReason?: string;
  reasoningChars?: number;
  outputChars?: number;
  toolCount?: number;
  lastTool?: string;
  lastEventAt?: string;
}

/** Structured guidance injected into the root session on Stage 2 interrupt. */
export interface WorkerRecoveryInstruction extends Record<string, unknown> {
  kind: "worker-recovery";
  agent: string;
  childAgent: string;
  childSessionID: string;
  reason: string;
  phase: string;
  health: string;
  elapsedSec: number;
  lastEventAgeSec: number;
  reasoningChars: number;
  outputChars: number;
  toolCount: number;
  lastTool: string;
  instruction: string;
}

export interface WorkerWatchdogOptions {
  ctx: WorkerWatchdogContextLike;
  config?: Partial<WatchdogConfig>;
  /** Live config source; takes precedence over `config` and is re-read on events and ticks. */
  getConfig?: () => Partial<WatchdogConfig> | undefined;
  effortState?: WorkerWatchdogEffortStateLike;
  now?: () => number;
  signal?: AbortSignal;
  onWorkerChange?: (event: WorkerWatchdogUpdateEvent) => unknown;
  emitState?: (sessionID: string) => Promise<void> | void;
}

interface SessionMeta {
  child: boolean;
  parentID?: string;
  agent?: string;
  ended?: boolean;
}

interface SessionLookupResult {
  definitive: boolean;
  parentID?: string;
  agent?: string;
}

interface NudgeProgressSnap {
  reasoningChars: number;
  outputChars: number;
  toolInputChars: number;
  toolCount: number;
  lastProgressAt: number;
}

type NudgeReason = "silent" | "repetition" | "tool_loop";

interface PendingInterrupt {
  kind: "stall" | "loop";
  detail: string;
}

interface PendingTool {
  entry?: ToolCallEntry;
  tool?: string;
  inputHash: string;
  activeId: string;
  distinctFromPrevious: boolean;
}

interface WatchdogState {
  childID: string;
  parentID: string;
  rootSessionID: string;
  agent: string;
  workerKey?: string;
  fallbackWorkerKey?: string;
  fallbackDetailRootSessionID?: string;
  phase: WatchdogPhase;
  status: WatchdogStatus;
  health: WatchdogHealth;
  stallReason?: string;
  startedAt: number;
  lastEventAt: number;
  lastProgressAt: number;
  executionStarted: boolean;
  reasoningChars: number;
  outputChars: number;
  toolInputChars: number;
  reasoningScan: LoopScan;
  textScan: LoopScan;
  toolCount: number;
  lastTool?: string;
  activeToolIds: Set<string>;
  activeShellIds: Set<string>;
  compacting: boolean;
  reasoningTail: string;
  textTail: string;
  toolHistory: ToolCallHistory;
  pendingTools: Map<string, PendingTool>;
  toolNames: Map<string, string>;
  nudgeSentAt?: number;
  nudgeProgressAt?: number;
  nudgeReason?: NudgeReason;
  nudgeProgressSnap?: NudgeProgressSnap;
  nudgeCleanChars: number;
  nudgeCleanTail: string;
  loopTool?: string;
  silentNudgeCount: number;
  turnGeneration: number;
  pendingInterrupt?: PendingInterrupt;
  interrupted: boolean;
  interruptInFlight: boolean;
  interruptAttempts: number;
  postNudgeLoopHits: number;
  lastReasoningLoop?: RepetitionLoopResult;
  lastTextLoop?: RepetitionLoopResult;
  lastDetailEmitAt: number;
  lastEmittedPhase?: string;
  lastEmittedHealth?: string;
  lastEmittedStatus?: string;
  active: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function nonEmpty(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function iso(ms: number): string {
  if (!Number.isFinite(ms)) return new Date(0).toISOString();
  try {
    return new Date(ms).toISOString();
  } catch {
    return new Date(0).toISOString();
  }
}

function secondsSince(now: number, then: number): number {
  if (!Number.isFinite(now) || !Number.isFinite(then)) return 0;
  return Math.max(0, Math.round((now - then) / 1_000));
}

function safeCall<T>(action: (() => T | Promise<T>) | undefined): void {
  if (!action) return;
  try {
    const result = action();
    if (result && typeof (result as Promise<T>).then === "function") {
      void Promise.resolve(result).catch(() => undefined);
    }
  } catch {
    // Watchdog side effects are best-effort and must never fail the event stream.
  }
}

function logWarning(message: string): void {
  try {
    console.warn(`[oc-studio watchdog] ${message}`);
  } catch {
    // Logging must never throw.
  }
}

function errorText(error: unknown): string {
  if (error instanceof Error) return error.message;
  return typeof error === "string" ? error : "unknown error";
}

function stableSerialize(value: unknown, depth = 0): string {
  if (value === null || value === undefined) return "null";
  if (typeof value === "string") return JSON.stringify(value);
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (typeof value === "bigint") return value.toString();
  if (depth > 6) return JSON.stringify(String(value));
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableSerialize(item, depth + 1)).join(",")}]`;
  }
  if (isRecord(value)) {
    const keys = Object.keys(value).sort();
    return `{${keys
      .map((key) => `${JSON.stringify(key)}:${stableSerialize(value[key], depth + 1)}`)
      .join(",")}}`;
  }
  return JSON.stringify(String(value));
}

function hashInput(input: unknown): string {
  return createHash("sha256").update(stableSerialize(input)).digest("hex").slice(0, 24);
}

function firstString(...values: unknown[]): string | undefined {
  for (const value of values) {
    if (typeof value === "string" && value.length > 0) return value;
  }
  return undefined;
}

function explicitToolName(data: Record<string, unknown>): string | undefined {
  const direct =
    nonEmpty(data.name) ??
    nonEmpty(data.tool) ??
    nonEmpty(data.toolName) ??
    nonEmpty(data.tool_name);
  if (direct) return direct;
  const call = isRecord(data.call) ? data.call : undefined;
  const fromCall = call ? nonEmpty(call.name) ?? nonEmpty(call.tool) : undefined;
  if (fromCall) return fromCall;
  const metadata = isRecord(data.metadata) ? data.metadata : undefined;
  const fromMetadata = metadata
    ? nonEmpty(metadata.tool) ?? nonEmpty(metadata.name)
    : undefined;
  return fromMetadata;
}

function knownToolName(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const lower = value.toLowerCase();
  if (lower === "unknown" || lower === "<unknown>" || lower === "unknown_tool") {
    return undefined;
  }
  return value;
}

function toolNameFor(
  data: Record<string, unknown>,
  callId: string | undefined,
  state: WatchdogState,
): string | undefined {
  const explicit = knownToolName(explicitToolName(data));
  if (explicit) return explicit;
  if (callId) {
    const remembered = knownToolName(state.toolNames.get(callId));
    if (remembered) return remembered;
  }
  return undefined;
}

function toolCallIdOf(data: Record<string, unknown>): string | undefined {
  return (
    nonEmpty(data.id) ??
    nonEmpty(data.callID) ??
    nonEmpty(data.callId) ??
    nonEmpty(data.toolCallID) ??
    nonEmpty(data.toolCallId)
  );
}

function inputHashFor(data: Record<string, unknown>): string {
  const explicit = nonEmpty(data.inputHash);
  if (explicit) return explicit;
  return hashInput(data.input ?? {});
}

function errorSignatureOf(data: Record<string, unknown>): string {
  const explicit = nonEmpty(data.errorSig);
  if (explicit) return explicit.trim().replace(/\s+/g, " ").slice(0, 240);
  const raw = data.error ?? data.errorMessage ?? data.message;
  if (typeof raw === "string") return raw.trim().replace(/\s+/g, " ").slice(0, 240);
  if (isRecord(raw)) {
    const message = nonEmpty(raw.message);
    const code = nonEmpty(raw.code) ?? nonEmpty(raw.type) ?? nonEmpty(raw.name);
    if (message || code) {
      return `${code ? `${code}: ` : ""}${message ?? ""}`.trim().replace(/\s+/g, " ").slice(0, 240);
    }
    return stableSerialize(raw).slice(0, 240);
  }
  return "";
}

function shellIdOf(data: Record<string, unknown>): string {
  const fromInfo = isRecord(data.shell)
    ? nonEmpty(data.shell.id) ?? nonEmpty(data.shell.shellID) ?? nonEmpty(data.shell.shellId)
    : undefined;
  const direct =
    fromInfo ??
    nonEmpty(data.shellID) ??
    nonEmpty(data.shellId) ??
    nonEmpty(data.id);
  return direct ?? "shell-default";
}

function isMeaningfulDelta(delta: string): boolean {
  return delta.length > 0;
}

function deltaString(data: Record<string, unknown>): string {
  return firstString(data.delta, data.text, data.content) ?? "";
}

function endedTextString(data: Record<string, unknown>): string {
  return firstString(data.text, data.content, data.delta) ?? "";
}

/**
 * AOM-grade smart liveness and loop supervisor for delegated child sessions.
 * It only observes child sessions (never roots or `ses_aut_*` automations),
 * uses streamed progress and loop signals instead of a wall-clock kill cap,
 * and escalates from a single soft steer to a single per-turn verified interrupt.
 */
export class WorkerWatchdog {
  private currentConfig: WatchdogConfig;
  private configSource: Partial<WatchdogConfig> | undefined;
  private readonly getConfig: WorkerWatchdogOptions["getConfig"];
  private suspended = false;
  private readonly ctx: WorkerWatchdogContextLike;
  private readonly effortState: WorkerWatchdogEffortStateLike | undefined;
  private readonly now: () => number;
  private readonly onWorkerChange: WorkerWatchdogOptions["onWorkerChange"];
  private readonly emitState: WorkerWatchdogOptions["emitState"];
  private readonly workers = new Map<string, WatchdogState>();
  private readonly sessionMeta = new Map<string, SessionMeta>();
  private readonly recoveryParents = new Set<string>();
  private readonly recoveryEpochs = new Map<string, number>();
  private readonly lookupInFlight = new Set<string>();
  private readonly lookupFailedAt = new Map<string, number>();
  private readonly pendingLookupEvents = new Map<string, unknown[]>();
  private readonly rootResolutionInFlight = new Set<string>();
  private readonly pendingRecoveryPuts = new Set<string>();
  private timer: ReturnType<typeof setInterval> | undefined;
  private readonly signal: AbortSignal | undefined;
  private readonly abortHandler: (() => void) | undefined;
  private disposed = false;

  constructor(options: WorkerWatchdogOptions) {
    this.getConfig = options.getConfig;
    this.configSource = options.getConfig ? options.getConfig() : options.config;
    this.currentConfig = resolveWatchdogConfig(this.configSource);
    this.ctx = options.ctx;
    this.effortState = options.effortState;
    this.now = typeof options.now === "function" ? options.now : Date.now;
    this.onWorkerChange = options.onWorkerChange;
    this.emitState = options.emitState;
    this.signal = options.signal;

    this.startTimer();
    if (this.signal) {
      this.abortHandler = () => {
        this.dispose();
      };
      if (this.signal.aborted) {
        this.dispose();
      } else {
        this.signal.addEventListener("abort", this.abortHandler, { once: true });
      }
    }
  }

  get config(): WatchdogConfig {
    return this.currentConfig;
  }

  private startTimer(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    if (this.disposed || !this.config.enabled) return;
    const interval = setInterval(() => {
      this.check();
    }, this.config.checkIntervalMs);
    interval.unref?.();
    this.timer = interval;
  }

  private refreshConfig(): void {
    if (!this.getConfig || this.disposed) return;
    let source: Partial<WatchdogConfig> | undefined;
    try {
      source = this.getConfig();
    } catch {
      return;
    }
    if (source === this.configSource) return;
    this.configSource = source;
    const previous = this.currentConfig;
    this.currentConfig = resolveWatchdogConfig(source);
    if (previous.enabled && !this.currentConfig.enabled) {
      // Events are ignored while disabled, so tracked turns would be stale on re-enable.
      for (const state of this.workers.values()) this.retireFallbackDetail(state);
      this.workers.clear();
    }
    if (
      previous.enabled !== this.currentConfig.enabled ||
      previous.checkIntervalMs !== this.currentConfig.checkIntervalMs
    ) {
      this.startTimer();
    }
  }

  /** Pauses stall ticks while the event stream is disconnected. */
  suspend(): void {
    this.suspended = true;
  }

  /** Resumes stall ticks and restarts every progress window after a reconnect. */
  resume(now: number = this.now()): void {
    if (!this.suspended) return;
    this.suspended = false;
    for (const state of this.workers.values()) {
      if (!state.active) continue;
      state.lastProgressAt = now;
      if (state.nudgeReason === "silent") this.clearWarning(state, now);
      else if (state.nudgeSentAt !== undefined) state.nudgeSentAt = now;
    }
  }

  /** Stops the periodic timer and releases all in-memory state. Idempotent. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const sessionID of new Set([...this.recoveryParents, ...this.pendingRecoveryPuts])) {
      this.removeRecoveryInstruction(sessionID);
    }
    if (this.timer) {
      clearInterval(this.timer);
    }
    if (this.signal && this.abortHandler) {
      this.signal.removeEventListener("abort", this.abortHandler);
    }
    this.workers.clear();
    this.sessionMeta.clear();
    this.recoveryParents.clear();
    this.recoveryEpochs.clear();
    this.lookupInFlight.clear();
    this.lookupFailedAt.clear();
    this.pendingLookupEvents.clear();
    this.rootResolutionInFlight.clear();
    this.pendingRecoveryPuts.clear();
  }

  /**
   * Synchronous-fast-path event ingestion. Never awaits host RPCs; missing
   * session lookups run asynchronously and are deduplicated per session.
   */
  handleEvent(event: unknown): Promise<void> {
    this.refreshConfig();
    if (this.disposed || !this.config.enabled) return Promise.resolve();
    try {
      this.handleEventSync(event);
    } catch {
      // The watchdog is best-effort supervision; malformed events are ignored.
    }
    return Promise.resolve();
  }

  /** True while a supervised child session is still executing. */
  isChildActive(sessionID: string): boolean {
    return this.workers.get(sessionID)?.active === true;
  }

  /**
   * Runs one periodic liveness check with an optional explicit clock value.
   * Never blocks on host RPCs; all side effects are invoked best-effort.
   */
  check(now: number = this.now()): void {
    this.refreshConfig();
    if (this.disposed || !this.config.enabled || this.suspended) return;
    try {
      const current = Number.isFinite(now) ? now : this.now();
      for (const state of [...this.workers.values()]) {
        if (!state.active || state.interrupted || state.interruptInFlight) continue;
        this.scanStream(state, "reasoning", "", current);
        this.scanStream(state, "text", "", current);
        if (state.interrupted || state.interruptInFlight) continue;
        if (state.phase === "starting" && !state.executionStarted) continue;
        const activeWork =
          state.activeToolIds.size > 0 || state.activeShellIds.size > 0 || state.compacting;
        const multiplier = activeWork ? this.config.activeToolMultiplier : 1;
        if (state.nudgeSentAt === undefined) {
          const effectiveSilentWarnMs = this.config.silentWarnMs * multiplier;
          if (current - state.lastProgressAt >= effectiveSilentWarnMs) {
            const elapsedMs = Math.max(0, current - state.lastProgressAt);
            if (!activeWork && state.silentNudgeCount >= 2) {
              this.triggerInterrupt(
                state,
                "stall",
                `repeated silent stall after ${state.silentNudgeCount} nudges`,
                current,
              );
            } else {
              this.triggerNudge(
                state,
                "silent",
                `no progress for ${secondsSince(current, state.lastProgressAt)}s while ${state.phase}`,
                current,
                elapsedMs,
              );
            }
          }
          continue;
        }
        // Never Stage-2 interrupt active long-running tools, shells or compaction.
        if (activeWork) continue;
        if (
          state.nudgeReason === "silent" &&
          this.hasSubstantialOutputProgressSinceNudge(state)
        ) {
          this.clearWarning(state, current);
          continue;
        }
        if (
          state.nudgeReason !== "silent" &&
          this.hasSubstantialOutputProgressSinceNudge(state)
        ) {
          continue;
        }
        const effectiveGraceMs = this.config.graceAfterNudgeMs;
        if (current - state.nudgeSentAt < effectiveGraceMs) continue;
        this.triggerInterrupt(
          state,
          "stall",
          `silent freeze persisted ${secondsSince(current, state.nudgeSentAt)}s after nudge with no substantial progress`,
          current,
        );
      }
    } catch {
      // Periodic checks must never crash the timer callback.
    }
  }

  /** Alias for {@link check}. */
  tick(now?: number): void {
    this.check(now);
  }

  private handleEventSync(event: unknown): void {
    if (!isRecord(event)) return;
    const type = nonEmpty(event.type);
    if (!type) return;
    const data = isRecord(event.data) ? event.data : {};
    const sessionID = nonEmpty(data.sessionID);
    if (!sessionID) return;
    const now = this.now();
    const terminal = TERMINAL_EXECUTION_EVENTS.has(type);

    if (
      (terminal || type === "session.deleted") &&
      (this.recoveryParents.has(sessionID) || this.pendingRecoveryPuts.has(sessionID))
    ) {
      this.recoveryParents.delete(sessionID);
      this.bumpRecoveryEpoch(sessionID);
      if (!this.pendingRecoveryPuts.has(sessionID)) {
        this.removeRecoveryInstruction(sessionID);
      }
    }

    if (sessionID.startsWith("ses_aut_")) return;

    if (type === "session.deleted") {
      const state = this.workers.get(sessionID);
      if (state) {
        this.retireFallbackDetail(state, "interrupted");
        this.workers.delete(sessionID);
      }
      this.rootResolutionInFlight.delete(sessionID);
      this.lookupInFlight.delete(sessionID);
      this.lookupFailedAt.delete(sessionID);
      this.pendingLookupEvents.delete(sessionID);
      const meta = this.sessionMeta.get(sessionID);
      if (meta) {
        meta.ended = true;
        this.rememberMeta(sessionID, meta);
      }
      return;
    }

    if (type === "session.created") {
      const parentID = nonEmpty(data.parentID) ?? nonEmpty(data.parentId);
      const agent = nonEmpty(data.agent) ?? nonEmpty(data.agentID);
      const existing = this.workers.get(sessionID);
      if (existing) {
        if (agent && (!existing.agent || existing.agent === "subagent")) {
          existing.agent = agent;
        }
        const meta = this.sessionMeta.get(sessionID);
        if (meta?.child) {
          if (agent && !meta.agent) meta.agent = agent;
          if (parentID && !meta.parentID) meta.parentID = parentID;
          this.rememberMeta(sessionID, meta);
        }
        return;
      }
      if (!parentID || parentID.startsWith("ses_aut_")) {
        this.rememberMeta(sessionID, { child: false });
        return;
      }
      const chain = this.resolveRootChainSync(parentID);
      const state = this.createState(
        sessionID,
        parentID,
        chain.root,
        agent ?? "subagent",
        now,
      );
      this.rememberMeta(sessionID, {
        child: true,
        parentID,
        agent: state.agent,
        ended: false,
      });
      this.workers.set(sessionID, state);
      if (chain.unresolved) this.kickRootResolution(sessionID, chain.unresolved);
      this.maybePublishDetail(state, now, true);
      return;
    }

    if (terminal) {
      const state = this.workers.get(sessionID);
      if (state) {
        this.finishWorker(
          state,
          now,
          type === "session.execution.succeeded"
            ? "completed"
            : type === "session.execution.failed"
              ? "failed"
              : "interrupted",
        );
        this.workers.delete(sessionID);
      }
      this.rootResolutionInFlight.delete(sessionID);
      const meta = this.sessionMeta.get(sessionID);
      if (meta?.child) {
        meta.ended = true;
        this.rememberMeta(sessionID, meta);
      }
      return;
    }

    let state = this.workers.get(sessionID);
    if (!state) {
      const meta = this.sessionMeta.get(sessionID);
      if (meta && !meta.child) return;
      if (meta?.child && meta.ended && type !== "session.execution.started") return;
      if (!meta?.child) {
        this.queuePendingLookupEvent(sessionID, event);
        this.scheduleMissingLookup(sessionID, now);
        return;
      }
      if (!meta.parentID) return;
      const chain = this.resolveRootChainSync(meta.parentID);
      state = this.createState(
        sessionID,
        meta.parentID,
        chain.root,
        meta.agent ?? "subagent",
        now,
      );
      this.workers.set(sessionID, state);
      if (chain.unresolved) this.kickRootResolution(sessionID, chain.unresolved);
    }

    if (type === "session.execution.started") {
      const eventAgent = nonEmpty(data.agent) ?? nonEmpty(data.agentID);
      const midTurnActivity =
        state.nudgeSentAt !== undefined ||
        state.interrupted ||
        state.reasoningChars > 0 ||
        state.outputChars > 0 ||
        state.toolCount > 0 ||
        state.activeToolIds.size > 0 ||
        state.activeShellIds.size > 0 ||
        state.compacting;
      const shouldReset =
        !state.active ||
        state.phase === "idle" ||
        (state.phase === "starting" && !midTurnActivity);
      if (shouldReset) {
        this.resetTurn(state, now, eventAgent ?? state.agent);
      } else if (eventAgent && (!state.agent || state.agent === "subagent")) {
        state.agent = eventAgent;
      }
      const meta = this.sessionMeta.get(sessionID);
      if (meta) {
        meta.ended = false;
        meta.agent = state.agent;
        this.rememberMeta(sessionID, meta);
      }
      if (shouldReset) this.maybePublishDetail(state, now, true);
      return;
    }

    this.dispatch(state, type, data, now);
  }

  private queuePendingLookupEvent(sessionID: string, event: unknown): void {
    let queue = this.pendingLookupEvents.get(sessionID);
    if (!queue) {
      queue = [];
      this.pendingLookupEvents.set(sessionID, queue);
    }
    queue.push(event);
    if (queue.length > MAX_LOOKUP_QUEUE) {
      queue.splice(0, queue.length - MAX_LOOKUP_QUEUE);
    }
  }

  private scheduleMissingLookup(sessionID: string, now: number): void {
    if (this.lookupInFlight.has(sessionID)) return;
    const failedAt = this.lookupFailedAt.get(sessionID);
    if (failedAt !== undefined && now - failedAt < WATCHDOG_LOOKUP_RETRY_MS) return;
    this.lookupInFlight.add(sessionID);
    void (async () => {
      try {
        const result = await this.lookupSession(sessionID);
        if (this.disposed || !this.config.enabled) {
          this.pendingLookupEvents.delete(sessionID);
          return;
        }
        if (!result.definitive) {
          this.lookupFailedAt.set(sessionID, this.now());
          this.pendingLookupEvents.delete(sessionID);
          return;
        }
        this.lookupFailedAt.delete(sessionID);
        if (!result.parentID) {
          this.rememberMeta(sessionID, { child: false });
          this.pendingLookupEvents.delete(sessionID);
          return;
        }
        if (result.parentID.startsWith("ses_aut_")) {
          this.pendingLookupEvents.delete(sessionID);
          return;
        }
        this.rememberMeta(sessionID, {
          child: true,
          parentID: result.parentID,
          agent: result.agent,
          ended: false,
        });
        const queued = this.pendingLookupEvents.get(sessionID) ?? [];
        this.pendingLookupEvents.delete(sessionID);
        for (const queuedEvent of queued) {
          if (this.disposed || !this.config.enabled) break;
          this.handleEventSync(queuedEvent);
        }
      } finally {
        this.lookupInFlight.delete(sessionID);
      }
    })();
  }

  private async lookupSession(sessionID: string): Promise<SessionLookupResult> {
    const getter = this.ctx.session?.get;
    if (typeof getter !== "function") return { definitive: false };
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const raw = await Promise.race<unknown>([
        Promise.resolve().then(() => getter.call(this.ctx.session, { sessionID })),
        new Promise<undefined>((resolve) => {
          timer = setTimeout(() => resolve(undefined), WATCHDOG_LOOKUP_TIMEOUT_MS);
          timer.unref?.();
        }),
      ]);
      if (!isRecord(raw)) return { definitive: false };
      const nested = isRecord(raw.data) ? raw.data : undefined;
      const parentID =
        nonEmpty(raw.parentID) ??
        nonEmpty(raw.parentId) ??
        nonEmpty(nested?.parentID) ??
        nonEmpty(nested?.parentId);
      const agent =
        nonEmpty(raw.agent) ??
        nonEmpty(raw.agentID) ??
        nonEmpty(nested?.agent) ??
        nonEmpty(nested?.agentID);
      return {
        definitive: true,
        ...(parentID ? { parentID } : {}),
        ...(agent ? { agent } : {}),
      };
    } catch {
      return { definitive: false };
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  }

  private resolveRootChainSync(parentID: string): { root: string; unresolved?: string } {
    let current = parentID;
    const seen = new Set<string>();
    for (let hops = 0; hops < MAX_PARENT_HOPS; hops += 1) {
      if (!current || current.startsWith("ses_aut_") || seen.has(current)) {
        return { root: current };
      }
      const meta = this.sessionMeta.get(current);
      if (!meta) return { root: current, unresolved: current };
      if (!meta.child || !meta.parentID) return { root: current };
      seen.add(current);
      current = meta.parentID;
    }
    return { root: current };
  }

  private kickRootResolution(childSessionID: string, unresolvedAncestor: string): void {
    if (this.rootResolutionInFlight.has(childSessionID)) return;
    this.rootResolutionInFlight.add(childSessionID);
    void (async () => {
      try {
        let current = unresolvedAncestor;
        let root = "";
        const seen = new Set<string>();
        for (let hops = 0; hops < MAX_PARENT_HOPS && current; hops += 1) {
          if (current.startsWith("ses_aut_") || seen.has(current)) {
            root = current;
            break;
          }
          seen.add(current);
          const meta = this.sessionMeta.get(current);
          if (meta) {
            if (!meta.child || !meta.parentID) {
              root = current;
              break;
            }
            current = meta.parentID;
            continue;
          }
          const result = await this.lookupSession(current);
          if (this.disposed || !this.config.enabled) return;
          if (!result.definitive) {
            root = current;
            break;
          }
          if (!result.parentID || result.parentID.startsWith("ses_aut_")) {
            this.rememberMeta(current, { child: false });
            root = current;
            break;
          }
          this.rememberMeta(current, {
            child: true,
            parentID: result.parentID,
            agent: result.agent,
            ended: false,
          });
          current = result.parentID;
        }
        if (!root) root = current;
        const state = this.workers.get(childSessionID);
        if (state && state.active && root && root !== state.rootSessionID) {
          this.moveWorkerRoot(state, root);
        }
      } finally {
        this.rootResolutionInFlight.delete(childSessionID);
      }
    })();
  }

  private moveWorkerRoot(state: WatchdogState, rootSessionID: string): void {
    if (state.rootSessionID === rootSessionID) return;
    if (state.fallbackWorkerKey) this.retireFallbackDetail(state);
    state.rootSessionID = rootSessionID;
    state.workerKey = undefined;
    state.lastEmittedPhase = undefined;
    state.lastEmittedHealth = undefined;
    state.lastEmittedStatus = undefined;
    state.lastDetailEmitAt = Number.NEGATIVE_INFINITY;
    this.maybePublishDetail(state, this.now(), true);
  }

  private bumpRecoveryEpoch(rootSessionID: string): void {
    this.recoveryEpochs.set(rootSessionID, (this.recoveryEpochs.get(rootSessionID) ?? 0) + 1);
  }

  private rememberMeta(sessionID: string, meta: SessionMeta): void {
    if (!this.sessionMeta.has(sessionID) && this.sessionMeta.size >= MAX_SESSION_META) {
      for (const key of this.sessionMeta.keys()) {
        if (!this.workers.has(key)) {
          this.sessionMeta.delete(key);
          break;
        }
      }
      if (this.sessionMeta.size >= MAX_SESSION_META) {
        const first = this.sessionMeta.keys().next().value;
        if (first !== undefined) this.sessionMeta.delete(first);
      }
    }
    this.sessionMeta.set(sessionID, meta);
  }

  private createState(
    childID: string,
    parentID: string,
    rootSessionID: string,
    agent: string,
    now: number,
  ): WatchdogState {
    return {
      childID,
      parentID,
      rootSessionID,
      agent: agent || "subagent",
      phase: "starting",
      status: "running",
      health: "healthy",
      startedAt: now,
      lastEventAt: now,
      lastProgressAt: now,
      executionStarted: false,
      reasoningChars: 0,
      outputChars: 0,
      toolInputChars: 0,
      reasoningScan: newLoopScan(),
      textScan: newLoopScan(),
      toolCount: 0,
      activeToolIds: new Set(),
      activeShellIds: new Set(),
      compacting: false,
      reasoningTail: "",
      textTail: "",
      toolHistory: createToolCallHistory(),
      pendingTools: new Map(),
      toolNames: new Map(),
      nudgeCleanChars: 0,
      nudgeCleanTail: "",
      silentNudgeCount: 0,
      turnGeneration: 0,
      interrupted: false,
      interruptInFlight: false,
      interruptAttempts: 0,
      postNudgeLoopHits: 0,
      lastDetailEmitAt: Number.NEGATIVE_INFINITY,
      active: true,
    };
  }

  private resetTurn(state: WatchdogState, now: number, agent?: string): void {
    if (agent && agent.trim()) state.agent = agent.trim();
    state.phase = "starting";
    state.status = "running";
    state.health = "healthy";
    state.stallReason = undefined;
    state.startedAt = now;
    state.lastEventAt = now;
    state.lastProgressAt = now;
    state.executionStarted = true;
    state.reasoningChars = 0;
    state.outputChars = 0;
    state.toolInputChars = 0;
    state.reasoningScan = newLoopScan();
    state.textScan = newLoopScan();
    state.toolCount = 0;
    state.lastTool = undefined;
    state.activeToolIds.clear();
    state.activeShellIds.clear();
    state.compacting = false;
    state.reasoningTail = "";
    state.textTail = "";
    state.toolHistory = createToolCallHistory();
    state.pendingTools.clear();
    state.toolNames.clear();
    state.nudgeSentAt = undefined;
    state.nudgeProgressAt = undefined;
    state.nudgeReason = undefined;
    state.nudgeProgressSnap = undefined;
    state.nudgeCleanChars = 0;
    state.nudgeCleanTail = "";
    state.loopTool = undefined;
    state.silentNudgeCount = 0;
    state.turnGeneration += 1;
    state.pendingInterrupt = undefined;
    state.interrupted = false;
    state.interruptInFlight = false;
    state.interruptAttempts = 0;
    state.postNudgeLoopHits = 0;
    state.lastReasoningLoop = undefined;
    state.lastTextLoop = undefined;
    state.lastDetailEmitAt = Number.NEGATIVE_INFINITY;
    state.lastEmittedPhase = undefined;
    state.lastEmittedHealth = undefined;
    state.lastEmittedStatus = undefined;
    state.active = true;
    if (state.fallbackWorkerKey) this.retireFallbackDetail(state);
  }

  private finishWorker(state: WatchdogState, now: number, outcome: WatchdogOutcome): void {
    // The terminal event can arrive before our own interrupt() call settles.
    const own =
      outcome === "interrupted" && !state.interrupted ? state.pendingInterrupt : undefined;
    if (own) this.recordInterrupt(state, own, now);
    state.pendingInterrupt = undefined;
    state.interruptInFlight = false;
    state.status = state.interrupted ? "interrupted" : outcome;
    state.active = false;
    state.phase = "idle";
    state.lastEventAt = now;
    state.lastProgressAt = now;
    state.activeToolIds.clear();
    state.activeShellIds.clear();
    state.compacting = false;
    const key = state.workerKey;
    const details = this.effortState?.getWorkerDetails?.(state.rootSessionID);
    // Never re-create a detail that `execute.after` already released.
    const publish = key && (!details || details.some((detail) => detail.id === key));
    if (publish) this.publishDetail(state, true);
    else if (key && state.interrupted) {
      // Released already: annotate its history entry without reviving the detail.
      safeCall(() =>
        this.effortState?.removeWorkerDetail?.(state.rootSessionID, key, {
          status: state.status,
          health: state.health,
          stallReason: state.stallReason,
        }),
      );
    }
    const fallback = state.fallbackWorkerKey;
    this.retireFallbackDetail(state, state.status);
    // A fallback-only worker must not be re-resolved here: it could claim a sibling's detail.
    const ended = key ?? fallback;
    if (!publish && ended) {
      this.emitUpdate(state, ended, state.agent, true);
      safeCall(() => this.emitState?.(state.rootSessionID));
    }
  }

  private dispatch(
    state: WatchdogState,
    type: string,
    data: Record<string, unknown>,
    now: number,
  ): void {
    switch (type) {
      case "session.reasoning.started": {
        state.phase = "thinking";
        this.touch(state, now, true);
        this.maybePublishDetail(state, now);
        return;
      }
      case "session.reasoning.delta": {
        const delta = deltaString(data);
        state.phase = "thinking";
        state.executionStarted = true;
        this.touch(state, now, isMeaningfulDelta(delta));
        if (isMeaningfulDelta(delta)) {
          state.reasoningChars += delta.length;
          state.reasoningTail = appendBoundedTail(state.reasoningTail, delta, TAIL_MAX_CHARS);
          this.processStreamOutput(state, "reasoning", delta, now);
        }
        this.maybePublishDetail(state, now);
        return;
      }
      case "session.reasoning.ended": {
        const text = endedTextString(data);
        state.phase = "thinking";
        state.executionStarted = true;
        this.touch(state, now, true);
        if (state.reasoningChars === 0 && isMeaningfulDelta(text)) {
          state.reasoningChars += text.length;
          state.reasoningTail = appendBoundedTail(state.reasoningTail, text, TAIL_MAX_CHARS);
          this.processStreamOutput(state, "reasoning", text, now);
        }
        this.scanStream(state, "reasoning", "", now, true);
        this.maybePublishDetail(state, now);
        return;
      }
      case "session.text.started": {
        state.phase = "streaming";
        this.touch(state, now, true);
        this.maybePublishDetail(state, now);
        return;
      }
      case "session.text.delta": {
        const delta = deltaString(data);
        state.phase = "streaming";
        state.executionStarted = true;
        this.touch(state, now, isMeaningfulDelta(delta));
        if (isMeaningfulDelta(delta)) {
          state.outputChars += delta.length;
          state.textTail = appendBoundedTail(state.textTail, delta, TAIL_MAX_CHARS);
          this.processStreamOutput(state, "text", delta, now);
        }
        this.maybePublishDetail(state, now);
        return;
      }
      case "session.text.ended": {
        const text = endedTextString(data);
        state.phase = "streaming";
        state.executionStarted = true;
        this.touch(state, now, true);
        if (state.outputChars === 0 && isMeaningfulDelta(text)) {
          state.outputChars += text.length;
          state.textTail = appendBoundedTail(state.textTail, text, TAIL_MAX_CHARS);
          this.processStreamOutput(state, "text", text, now);
        }
        this.scanStream(state, "text", "", now, true);
        this.maybePublishDetail(state, now);
        return;
      }
      case "session.step.started": {
        if (state.phase === "starting") state.phase = "thinking";
        state.executionStarted = true;
        this.touch(state, now, true);
        this.maybePublishDetail(state, now);
        return;
      }
      case "session.tool.input.delta": {
        const delta = deltaString(data);
        state.phase = "tool";
        state.executionStarted = true;
        this.touch(state, now, isMeaningfulDelta(delta));
        state.toolInputChars += delta.length;
        if (
          state.nudgeSentAt !== undefined &&
          state.nudgeReason === "silent" &&
          !state.interruptInFlight &&
          this.hasSubstantialOutputProgressSinceNudge(state)
        ) {
          this.clearWarning(state, now);
        }
        this.maybePublishDetail(state, now);
        return;
      }
      case "session.tool.input.started": {
        const id = toolCallIdOf(data);
        const name = knownToolName(explicitToolName(data));
        if (id && name) {
          if (state.toolNames.size >= MAX_TOOL_NAMES && !state.toolNames.has(id)) {
            const first = state.toolNames.keys().next().value;
            if (first !== undefined) state.toolNames.delete(first);
          }
          state.toolNames.set(id, name);
        }
        state.phase = "tool";
        this.touch(state, now, true);
        this.maybePublishDetail(state, now);
        return;
      }
      case "session.tool.called": {
        this.handleToolCalled(state, data, now);
        return;
      }
      case "session.tool.progress": {
        const callId = toolCallIdOf(data);
        const explicit = knownToolName(explicitToolName(data));
        if (callId) {
          if (!state.pendingTools.has(callId)) {
            if (state.pendingTools.size >= MAX_PENDING_TOOLS) {
              this.evictOldestPendingTool(state);
            }
            state.pendingTools.set(callId, {
              ...(explicit ? { tool: explicit } : {}),
              inputHash: inputHashFor(data),
              activeId: callId,
              distinctFromPrevious: false,
            });
          }
          this.addActiveToolId(state, callId);
        }
        if (explicit) state.lastTool = explicit;
        state.phase = "tool";
        this.touch(state, now, true);
        this.maybePublishDetail(state, now);
        return;
      }
      case "session.tool.success": {
        this.handleToolSuccess(state, data, now);
        return;
      }
      case "session.tool.failed": {
        this.handleToolFailed(state, data, now);
        return;
      }
      case "session.shell.started": {
        state.executionStarted = true;
        const shellID = shellIdOf(data);
        state.activeShellIds.add(shellID);
        state.phase = "shell";
        this.touch(state, now, true);
        this.maybePublishDetail(state, now);
        return;
      }
      case "session.shell.ended": {
        const shellID = shellIdOf(data);
        state.activeShellIds.delete(shellID);
        state.phase = this.phaseAfterWork(state);
        this.touch(state, now, true);
        this.healSilentAfterWork(state, now);
        this.maybePublishDetail(state, now);
        return;
      }
      case "session.compaction.started": {
        state.compacting = true;
        state.phase = "compacting";
        this.touch(state, now, true);
        this.maybePublishDetail(state, now);
        return;
      }
      case "session.compaction.ended":
      case "session.compaction.failed": {
        state.compacting = false;
        state.phase = this.phaseAfterWork(state);
        this.touch(state, now, true);
        this.healSilentAfterWork(state, now);
        this.maybePublishDetail(state, now);
        return;
      }
      case "session.retry.scheduled": {
        if (state.phase === "starting") state.phase = "thinking";
        this.touch(state, now, true);
        this.maybePublishDetail(state, now);
        return;
      }
      default:
        return;
    }
  }

  private touch(state: WatchdogState, now: number, progress: boolean): void {
    state.lastEventAt = now;
    if (progress) state.lastProgressAt = now;
  }

  private phaseAfterWork(state: WatchdogState): WatchdogPhase {
    if (state.compacting) return "compacting";
    if (state.activeShellIds.size > 0) return "shell";
    if (state.activeToolIds.size > 0) return "tool";
    return "thinking";
  }

  private addActiveToolId(state: WatchdogState, callId: string): void {
    if (state.activeToolIds.has(callId)) return;
    if (state.activeToolIds.size >= MAX_PENDING_TOOLS) {
      const oldest = state.activeToolIds.values().next().value as string | undefined;
      if (oldest !== undefined) {
        state.activeToolIds.delete(oldest);
        for (const [key, pending] of state.pendingTools) {
          if (pending.activeId === oldest) {
            state.pendingTools.delete(key);
            break;
          }
        }
      }
    }
    state.activeToolIds.add(callId);
  }

  private evictOldestPendingTool(state: WatchdogState): void {
    const firstKey = state.pendingTools.keys().next().value as string | undefined;
    if (firstKey === undefined) return;
    const pending = state.pendingTools.get(firstKey);
    state.pendingTools.delete(firstKey);
    if (pending) state.activeToolIds.delete(pending.activeId);
  }

  private handleToolCalled(
    state: WatchdogState,
    data: Record<string, unknown>,
    now: number,
  ): void {
    state.executionStarted = true;
    const callId = toolCallIdOf(data) ?? `call-${state.toolCount + 1}`;
    const tool = toolNameFor(data, callId, state);
    const inputHash = inputHashFor(data);
    const previousLast = state.toolHistory.entries[state.toolHistory.entries.length - 1];
    const distinctFromPrevious =
      !previousLast || !tool || previousLast.tool !== tool || previousLast.inputHash !== inputHash;
    let result: ToolCallLoopResult = { detected: false, count: 0 };
    let recorded: ToolCallEntry | undefined;
    if (tool) {
      const rawEntry: ToolCallEntry = { tool, inputHash, failed: false };
      result = recordToolCall(
        state.toolHistory,
        rawEntry,
        this.config.maxIdenticalToolCalls,
      );
      recorded = state.toolHistory.entries[state.toolHistory.entries.length - 1] ?? rawEntry;
    }
    if (
      state.pendingTools.size >= MAX_PENDING_TOOLS &&
      !state.pendingTools.has(callId)
    ) {
      this.evictOldestPendingTool(state);
    }
    state.pendingTools.set(callId, {
      ...(recorded ? { entry: recorded } : {}),
      ...(tool ? { tool } : {}),
      inputHash,
      activeId: callId,
      distinctFromPrevious,
    });
    this.addActiveToolId(state, callId);
    state.toolCount += 1;
    if (tool) state.lastTool = tool;
    state.phase = "tool";
    this.touch(state, now, true);
    if (tool) {
      this.handleToolLoopResult(state, result, tool, distinctFromPrevious, now);
    }
    this.maybePublishDetail(state, now);
  }

  private takePendingTool(
    state: WatchdogState,
    callId: string | undefined,
    preferredTool: string | undefined,
  ): { key: string; pending: PendingTool } | undefined {
    if (callId) {
      const pending = state.pendingTools.get(callId);
      if (pending) {
        state.pendingTools.delete(callId);
        return { key: callId, pending };
      }
    }
    if (preferredTool) {
      for (const [key, pending] of state.pendingTools) {
        if (pending.tool === preferredTool) {
          state.pendingTools.delete(key);
          return { key, pending };
        }
      }
      return undefined;
    }
    if (state.pendingTools.size === 1) {
      const [key, pending] = state.pendingTools.entries().next().value as [
        string,
        PendingTool,
      ];
      state.pendingTools.delete(key);
      return { key, pending };
    }
    return undefined;
  }

  private handleToolSuccess(
    state: WatchdogState,
    data: Record<string, unknown>,
    now: number,
  ): void {
    const callId = toolCallIdOf(data);
    const preferredTool = knownToolName(explicitToolName(data));
    const taken = this.takePendingTool(state, callId, preferredTool);
    if (taken) {
      state.activeToolIds.delete(taken.pending.activeId);
      if (!state.lastTool && taken.pending.tool) state.lastTool = taken.pending.tool;
    } else if (callId) {
      state.activeToolIds.delete(callId);
    }
    state.phase = this.phaseAfterWork(state);
    this.touch(state, now, true);
    if (state.nudgeSentAt !== undefined && !state.interrupted && !state.interruptInFlight) {
      const pendingTool = taken?.pending.tool;
      if (state.nudgeReason === "silent") {
        this.clearWarning(state, now);
      } else if (
        state.nudgeReason === "tool_loop" &&
        pendingTool &&
        pendingTool !== state.loopTool &&
        taken?.pending.distinctFromPrevious
      ) {
        this.clearWarning(state, now);
      } else if (
        state.nudgeReason === "repetition" &&
        pendingTool &&
        taken?.pending.distinctFromPrevious
      ) {
        this.clearWarning(state, now);
      }
    }
    this.maybePublishDetail(state, now);
  }

  private handleToolFailed(
    state: WatchdogState,
    data: Record<string, unknown>,
    now: number,
  ): void {
    const callId = toolCallIdOf(data);
    const explicitTool = knownToolName(explicitToolName(data));
    const errorSig = errorSignatureOf(data);
    const taken = this.takePendingTool(state, callId, explicitTool);
    const previousLast = state.toolHistory.entries[state.toolHistory.entries.length - 1];
    let result: ToolCallLoopResult = { detected: false, count: 0 };
    let tool: string | undefined;
    let distinctFromPrevious = false;
    let recordedCall = false;
    if (taken) {
      tool = taken.pending.tool;
      distinctFromPrevious = taken.pending.distinctFromPrevious;
      state.activeToolIds.delete(taken.pending.activeId);
      if (tool && taken.pending.entry) {
        result = updateToolCallOutcome(
          state.toolHistory,
          taken.pending.entry,
          { failed: true, errorSig },
          this.config.maxIdenticalToolCalls,
        );
        recordedCall = true;
      }
    } else {
      tool = explicitTool ?? toolNameFor(data, callId, state);
      const inputHash = inputHashFor(data);
      distinctFromPrevious =
        !previousLast || !tool || previousLast.tool !== tool || previousLast.inputHash !== inputHash;
      if (tool) {
        const entry: ToolCallEntry = { tool, inputHash, failed: true, errorSig };
        result = recordToolCall(state.toolHistory, entry, this.config.maxIdenticalToolCalls);
        recordedCall = true;
      }
      state.toolCount += 1;
      if (callId) state.activeToolIds.delete(callId);
    }
    if (tool) state.lastTool = tool;
    state.phase = "tool";
    this.touch(state, now, true);
    if (recordedCall && tool) {
      this.handleToolLoopResult(state, result, tool, distinctFromPrevious, now);
    }
    if (state.nudgeSentAt !== undefined && !state.interrupted && !state.interruptInFlight) {
      if (state.nudgeReason === "silent") {
        this.clearWarning(state, now);
      } else if (
        state.nudgeReason === "tool_loop" &&
        tool &&
        tool !== state.loopTool &&
        taken?.pending.distinctFromPrevious &&
        !result.detected
      ) {
        this.clearWarning(state, now);
      } else if (
        state.nudgeReason === "repetition" &&
        tool &&
        taken?.pending.distinctFromPrevious &&
        !result.detected
      ) {
        this.clearWarning(state, now);
      }
    }
    this.maybePublishDetail(state, now);
  }

  private handleToolLoopResult(
    state: WatchdogState,
    result: ToolCallLoopResult,
    tool: string,
    distinctFromPrevious: boolean,
    now: number,
  ): void {
    if (result.detected) {
      const detail =
        result.kind === "repeated_tool_error"
          ? `repeated tool error "${result.tool ?? tool}" x${result.count}`
          : `identical tool call "${result.tool ?? tool}" x${result.count}`;
      if (state.nudgeSentAt === undefined) {
        this.triggerNudge(state, "tool_loop", detail, now, undefined, tool);
      } else if (!state.interrupted && !state.interruptInFlight) {
        if (state.nudgeReason === "silent") {
          state.nudgeReason = "tool_loop";
          state.loopTool = tool;
        } else if (state.nudgeReason === "tool_loop" && !state.loopTool) {
          state.loopTool = tool;
        }
        state.health = "loop_detected";
        state.status = "stalled";
        state.stallReason = `Tool loop detected: ${detail}`;
        this.maybePublishDetail(state, now, true);
        state.postNudgeLoopHits += 1;
        if (state.postNudgeLoopHits >= 2) {
          this.triggerInterrupt(
            state,
            "loop",
            `tool loop persisted after nudge (${detail})`,
            now,
          );
        }
      }
      return;
    }
    if (state.nudgeSentAt === undefined || state.interrupted || state.interruptInFlight) return;
    if (state.nudgeReason === "tool_loop") {
      if (distinctFromPrevious && tool && tool !== state.loopTool) {
        this.clearWarning(state, now);
      }
      return;
    }
    if (state.nudgeReason === "repetition") {
      if (distinctFromPrevious && tool) this.clearWarning(state, now);
    }
    // Silent warnings heal only on substantial output or a real tool completion.
  }

  private processStreamOutput(
    state: WatchdogState,
    kind: "reasoning" | "text",
    delta: string,
    now: number,
  ): void {
    const scan = kind === "reasoning" ? state.reasoningScan : state.textScan;
    scan.pending = appendBoundedTail(scan.pending, delta, TAIL_MAX_CHARS);
    scan.chars += delta.length;
    this.scanStream(state, kind, delta, now);
  }

  /** Runs the (costly) repetition scan over the text streamed since the previous one. */
  private scanStream(
    state: WatchdogState,
    kind: "reasoning" | "text",
    latest: string,
    now: number,
    force = false,
  ): void {
    const scan = kind === "reasoning" ? state.reasoningScan : state.textScan;
    if (scan.chars === 0) return;
    if (!force && scan.chars < LOOP_SCAN_MIN_CHARS && now - scan.at < LOOP_SCAN_INTERVAL_MS) return;
    const delta = scan.pending;
    scan.pending = "";
    scan.chars = 0;
    scan.at = now;
    const previous =
      kind === "reasoning" ? state.lastReasoningLoop : state.lastTextLoop;
    const buffer = kind === "reasoning" ? state.reasoningTail : state.textTail;
    const result = detectRepetitionLoop(buffer, this.config.maxRepeatedClauses);
    const normDelta = delta.toLowerCase().replace(/\s+/g, " ").trim();
    const newActivity = this.isNewLoopActivity(result, previous, buffer, normDelta);
    if (kind === "reasoning") state.lastReasoningLoop = result;
    else state.lastTextLoop = result;
    const loopDetected = result.detected && newActivity;

    if (state.nudgeSentAt === undefined) {
      if (loopDetected) {
        const detail = this.loopDetail(result);
        this.triggerNudge(state, "repetition", detail, now);
      }
      return;
    }
    if (state.interrupted || state.interruptInFlight) return;

    if (state.nudgeReason === "silent") {
      if (loopDetected) {
        state.nudgeReason = "repetition";
        state.health = "loop_detected";
        state.status = "stalled";
        state.stallReason = `Repetition loop detected: ${this.loopDetail(result)}`;
        state.nudgeCleanChars = 0;
        state.nudgeCleanTail = "";
        this.maybePublishDetail(state, now, true);
        state.postNudgeLoopHits += 1;
        if (state.postNudgeLoopHits >= 2) {
          this.triggerInterrupt(
            state,
            "loop",
            `repetition loop persisted after nudge (${this.loopDetail(result)})`,
            now,
          );
        }
        return;
      }
      if (this.hasSubstantialOutputProgressSinceNudge(state)) {
        this.clearWarning(state, now);
      }
      return;
    }

    if (loopDetected) {
      const detail = this.loopDetail(result);
      state.health = "loop_detected";
      state.status = "stalled";
      state.stallReason = `Repetition loop detected: ${detail}`;
      state.nudgeCleanChars = 0;
      state.nudgeCleanTail = "";
      this.maybePublishDetail(state, now, true);
      state.postNudgeLoopHits += 1;
      // A batch spanning many deltas is not a single burst.
      const fullBurst = this.isFullPostNudgeBurst(
        result,
        delta === latest ? previous : undefined,
        latest,
      );
      if (fullBurst || state.postNudgeLoopHits >= 2) {
        this.triggerInterrupt(
          state,
          "loop",
          `repetition loop persisted after nudge (${detail})`,
          now,
        );
      }
      return;
    }

    const deltaLoop = detectRepetitionLoop(delta, this.config.maxRepeatedClauses).detected;
    if (deltaLoop) {
      state.nudgeCleanChars = 0;
      state.nudgeCleanTail = "";
      return;
    }
    state.nudgeCleanChars += delta.length;
    state.nudgeCleanTail = appendBoundedTail(
      state.nudgeCleanTail,
      delta,
      CLEAN_TAIL_MAX_CHARS,
    );
    if (
      state.nudgeCleanChars >= LOOP_CLEAR_MIN_CHARS &&
      !detectRepetitionLoop(state.nudgeCleanTail, this.config.maxRepeatedClauses).detected
    ) {
      this.clearWarning(state, now);
    }
  }

  private loopDetail(result: RepetitionLoopResult): string {
    const sample = (result.sample ?? "").trim();
    return sample
      ? `repeated phrase "${sample.slice(0, 80)}" x${result.count}`
      : `repeated pattern x${result.count}`;
  }

  private isNewLoopActivity(
    result: RepetitionLoopResult,
    previous: RepetitionLoopResult | undefined,
    fullBuffer: string,
    normDelta: string,
  ): boolean {
    if (!result.detected) return false;
    if (!previous?.detected) return true;
    if (result.count > previous.count) return true;
    if ((result.sample ?? "") !== (previous.sample ?? "")) return true;
    const sample = result.sample ?? "";
    if (sample && normDelta) {
      if (normDelta.includes(sample)) return true;
      if (normDelta.length >= 12 && sample.includes(normDelta)) return true;
    }
    if (sample) {
      const normTail = fullBuffer.toLowerCase().replace(/\s+/g, " ").trim();
      const max = Math.min(sample.length - 1, normTail.length, 64);
      for (let length = max; length >= 8; length -= 1) {
        if (normTail.endsWith(sample.slice(0, length))) return true;
      }
    }
    return false;
  }

  private isFullPostNudgeBurst(
    result: RepetitionLoopResult,
    previous: RepetitionLoopResult | undefined,
    delta: string,
  ): boolean {
    if (detectRepetitionLoop(delta, this.config.maxRepeatedClauses).detected) return true;
    if (previous?.detected && result.detected) {
      return result.count >= previous.count + this.config.maxRepeatedClauses;
    }
    return false;
  }

  private hasSubstantialOutputProgressSinceNudge(state: WatchdogState): boolean {
    const snap = state.nudgeProgressSnap;
    if (!snap) return false;
    const growth =
      Math.max(0, state.reasoningChars - snap.reasoningChars) +
      Math.max(0, state.outputChars - snap.outputChars) +
      Math.max(0, state.toolInputChars - snap.toolInputChars);
    return growth >= SILENT_HEAL_MIN_CHARS;
  }

  /** A finished tool, shell or compaction restarts the quiet window; loop warnings stay. */
  private healSilentAfterWork(state: WatchdogState, now: number): void {
    if (state.nudgeReason === "silent" && !state.interruptInFlight) this.clearWarning(state, now);
  }

  private triggerNudge(
    state: WatchdogState,
    kind: NudgeReason,
    detail: string,
    now: number,
    silentElapsedMs?: number,
    loopTool?: string,
  ): void {
    if (
      state.interrupted ||
      state.interruptInFlight ||
      state.nudgeSentAt !== undefined ||
      this.disposed ||
      !this.config.enabled
    ) {
      return;
    }
    const elapsedMs = silentElapsedMs ?? Math.max(0, now - state.lastProgressAt);
    const elapsedSec = Math.round(elapsedMs / 1_000);
    state.nudgeSentAt = now;
    state.nudgeProgressAt = state.lastProgressAt;
    state.nudgeReason = kind;
    state.nudgeProgressSnap = {
      reasoningChars: state.reasoningChars,
      outputChars: state.outputChars,
      toolInputChars: state.toolInputChars,
      toolCount: state.toolCount,
      lastProgressAt: state.lastProgressAt,
    };
    state.nudgeCleanChars = 0;
    state.nudgeCleanTail = "";
    state.loopTool = kind === "tool_loop" ? loopTool : undefined;
    if (kind === "silent") state.silentNudgeCount += 1;
    if (kind === "silent") {
      state.health = "stalled_warning";
      state.status = "stalled";
      state.stallReason = `No progress for ${elapsedSec}s while ${state.phase}`;
    } else if (kind === "repetition") {
      state.health = "loop_detected";
      state.status = "stalled";
      state.stallReason = `Repetition loop detected: ${detail}`;
    } else {
      state.health = "loop_detected";
      state.status = "stalled";
      state.stallReason = `Tool loop detected: ${detail}`;
    }
    this.maybePublishDetail(state, now, true);
    this.recordWatchdogActivity(
      state,
      kind === "silent"
        ? `Watchdog nudge (silent stall): ${state.agent}`
        : `Watchdog nudge (loop detected): ${state.agent}`,
      now,
    );
    const text =
      kind === "silent"
        ? `[OC-Studio Watchdog] No progress detected for ${elapsedSec}s. Immediately execute your next concrete tool call or return your current result/blocker.`
        : `[OC-Studio Watchdog] Repetition/tool loop detected (${detail}). Stop repeating, switch approach immediately, or return a concise blocker.`;
    safeCall(() =>
      this.ctx.session?.prompt?.({
        sessionID: state.childID,
        delivery: "steer",
        text,
      }),
    );
  }

  private clearWarning(state: WatchdogState, now: number): void {
    if (state.nudgeSentAt === undefined || state.interrupted) return;
    state.nudgeSentAt = undefined;
    state.nudgeProgressAt = undefined;
    state.nudgeReason = undefined;
    state.nudgeProgressSnap = undefined;
    state.nudgeCleanChars = 0;
    state.nudgeCleanTail = "";
    state.loopTool = undefined;
    state.health = "healthy";
    state.status = "running";
    state.stallReason = undefined;
    this.maybePublishDetail(state, now, true);
  }

  private triggerInterrupt(
    state: WatchdogState,
    kind: "stall" | "loop",
    detail: string,
    now: number,
  ): void {
    if (
      state.interrupted ||
      state.interruptInFlight ||
      state.interruptAttempts >= MAX_INTERRUPT_ATTEMPTS ||
      this.disposed ||
      !this.config.enabled
    ) {
      return;
    }
    state.interruptInFlight = true;
    state.interruptAttempts += 1;
    const interrupt = this.ctx.session?.interrupt;
    if (typeof interrupt !== "function") {
      state.interruptInFlight = false;
      logWarning(`session.interrupt unavailable for ${state.childID}; retrying next check`);
      return;
    }
    const request: PendingInterrupt = { kind, detail };
    const generation = state.turnGeneration;
    state.pendingInterrupt = request;
    let result: unknown;
    try {
      result = interrupt.call(this.ctx.session, { sessionID: state.childID });
    } catch (error) {
      this.completeInterrupt(state, generation, request, now, { error });
      return;
    }
    if (result && typeof (result as Promise<unknown>).then === "function") {
      void Promise.resolve(result).then(
        () => {
          this.completeInterrupt(state, generation, request, now);
        },
        (error: unknown) => {
          this.completeInterrupt(state, generation, request, now, { error });
        },
      );
    } else {
      this.completeInterrupt(state, generation, request, now);
    }
  }

  /** Applies an interrupt() outcome unless the turn it targeted is already over. */
  private completeInterrupt(
    state: WatchdogState,
    generation: number,
    request: PendingInterrupt,
    now: number,
    failure?: { error: unknown },
  ): void {
    if (
      this.disposed ||
      !this.config.enabled ||
      this.workers.get(state.childID) !== state ||
      !state.active ||
      state.turnGeneration !== generation
    ) {
      return;
    }
    state.interruptInFlight = false;
    state.pendingInterrupt = undefined;
    if (failure) {
      logWarning(`session.interrupt failed for ${state.childID}: ${errorText(failure.error)}`);
      return;
    }
    this.markInterrupted(state, request);
    this.maybePublishDetail(state, now, true);
    this.announceInterrupt(state, now);
  }

  private recordInterrupt(state: WatchdogState, request: PendingInterrupt, now: number): void {
    this.markInterrupted(state, request);
    this.announceInterrupt(state, now);
  }

  private markInterrupted(state: WatchdogState, { kind, detail }: PendingInterrupt): void {
    state.interrupted = true;
    state.health = kind === "stall" ? "interrupted_stall" : "interrupted_loop";
    state.status = "interrupted";
    state.stallReason =
      kind === "stall"
        ? `Silent stall persisted after nudge (${detail})`
        : `Persistent loop after nudge (${detail})`;
  }

  private announceInterrupt(state: WatchdogState, now: number): void {
    this.recordWatchdogActivity(
      state,
      `Watchdog interrupted ${state.agent}: ${state.stallReason}`,
      now,
    );
    void this.putRecoveryInstruction(state, now);
  }

  private recordWatchdogActivity(state: WatchdogState, label: string, now: number): void {
    safeCall(() =>
      this.effortState?.recordActivity?.(state.rootSessionID, {
        kind: "delegation",
        label,
        roleId: state.agent,
        status: state.health,
        timestamp: iso(now),
      }),
    );
  }

  private retireFallbackDetail(state: WatchdogState, status = "superseded"): void {
    const fallback = state.fallbackWorkerKey;
    const root = state.fallbackDetailRootSessionID ?? state.rootSessionID;
    if (!fallback) return;
    if (fallback !== state.workerKey) {
      const stall =
        state.interrupted && state.stallReason
          ? { health: state.health, stallReason: state.stallReason }
          : {};
      safeCall(() =>
        this.effortState?.removeWorkerDetail?.(root, fallback, { status, ...stall }),
      );
    }
    state.fallbackWorkerKey = undefined;
    state.fallbackDetailRootSessionID = undefined;
  }

  /** Returns undefined while the child cannot be told apart from already tracked workers. */
  private resolveWorkerKey(state: WatchdogState): string | undefined {
    const effort = this.effortState;
    const details = effort?.getWorkerDetails?.(state.rootSessionID) ?? [];
    const active = effort?.getActiveWorkers?.(state.rootSessionID) ?? [];
    let trackerKey: string | undefined;
    if (state.workerKey) {
      const existing = details.find((detail) => detail.id === state.workerKey);
      if (existing && (!existing.childSessionID || existing.childSessionID === state.childID)) {
        trackerKey = existing.id;
      } else {
        state.workerKey = undefined;
      }
    }
    if (!trackerKey) {
      const exact = details.find(
        (detail) =>
          detail.childSessionID === state.childID && detail.id !== state.fallbackWorkerKey,
      );
      if (exact) {
        trackerKey = exact.id;
        if ((!state.agent || state.agent === "subagent") && exact.roleId) {
          state.agent = exact.roleId;
        }
      }
    }
    if (!trackerKey) {
      const activeMatch = active.find((id) => id.endsWith(`:${state.childID}`));
      if (activeMatch) trackerKey = activeMatch;
    }
    let ambiguous = false;
    if (!trackerKey) {
      const unresolved = details.filter(
        (detail) => !detail.childSessionID && detail.id !== state.fallbackWorkerKey,
      );
      const sameRole = unresolved.filter((detail) => detail.roleId === state.agent);
      if (sameRole.length === 1) {
        trackerKey = sameRole[0]!.id;
      } else if ((!state.agent || state.agent === "subagent") && unresolved.length === 1) {
        const match = unresolved[0]!;
        trackerKey = match.id;
        if (match.roleId) state.agent = match.roleId;
      } else {
        ambiguous =
          sameRole.length > 1 ||
          ((!state.agent || state.agent === "subagent") && unresolved.length > 1);
      }
    }
    if (trackerKey) {
      if (state.fallbackWorkerKey && state.fallbackWorkerKey !== trackerKey) {
        this.retireFallbackDetail(state);
      } else if (state.fallbackWorkerKey === trackerKey) {
        state.fallbackWorkerKey = undefined;
        state.fallbackDetailRootSessionID = undefined;
      }
      state.workerKey = trackerKey;
      return trackerKey;
    }
    if (ambiguous && !state.fallbackWorkerKey) return undefined;
    const fallback = state.fallbackWorkerKey ?? createWorkerKey(state.agent || "subagent", state.childID);
    state.fallbackWorkerKey = fallback;
    state.fallbackDetailRootSessionID = state.rootSessionID;
    return fallback;
  }

  private buildWorkerDetail(
    state: WatchdogState,
    workerKey: string,
    now: number,
  ): WorkerDetailInput {
    const existing = this.effortState
      ?.getWorkerDetails?.(state.rootSessionID)
      ?.find((detail) => detail.id === workerKey);
    const base: WorkerDetailInput = existing
      ? { ...existing }
      : {
          id: workerKey,
          roleId: state.agent || "subagent",
          label: state.agent || "subagent",
          startedAt: iso(state.startedAt),
        };
    const next: WorkerDetailInput = {
      ...base,
      id: workerKey,
      roleId: base.roleId || state.agent || "subagent",
      label: base.label || state.agent || "subagent",
      status: state.status,
      childSessionID: state.childID,
      startedAt: base.startedAt || iso(state.startedAt),
      phase: state.phase,
      health: state.health,
      reasoningChars: state.reasoningChars,
      outputChars: state.outputChars,
      toolCount: state.toolCount,
      lastEventAt: iso(state.lastEventAt),
    };
    if (state.lastTool) next.lastTool = state.lastTool;
    else delete next.lastTool;
    if (state.stallReason) next.stallReason = state.stallReason;
    else delete next.stallReason;
    return next;
  }

  private maybePublishDetail(state: WatchdogState, now: number, force = false): void {
    const phaseChanged = state.lastEmittedPhase !== state.phase;
    const healthChanged = state.lastEmittedHealth !== state.health;
    const statusChanged = state.lastEmittedStatus !== state.status;
    const due = now - state.lastDetailEmitAt >= WORKER_DETAIL_EMIT_INTERVAL_MS;
    if (!force && !phaseChanged && !healthChanged && !statusChanged && !due) return;
    // `state.updated` triggers a full GUI refresh, so routine telemetry skips it.
    const transition = healthChanged || statusChanged;
    state.lastEmittedPhase = state.phase;
    state.lastEmittedHealth = state.health;
    state.lastEmittedStatus = state.status;
    state.lastDetailEmitAt = now;
    this.publishDetail(state, transition);
  }

  private publishDetail(state: WatchdogState, transition: boolean): void {
    const workerKey = this.resolveWorkerKey(state);
    if (!workerKey) return;
    const detail = this.buildWorkerDetail(state, workerKey, state.lastEventAt);
    if (state.fallbackWorkerKey === workerKey && !state.workerKey) {
      state.fallbackDetailRootSessionID = state.rootSessionID;
    }
    safeCall(() => this.effortState?.upsertWorkerDetail?.(state.rootSessionID, detail));
    this.emitUpdate(state, workerKey, String(detail.roleId ?? state.agent ?? "subagent"), transition);
  }

  private emitUpdate(
    state: WatchdogState,
    workerKey: string,
    roleId: string,
    transition: boolean,
  ): void {
    const event: WorkerWatchdogUpdateEvent = {
      sessionID: state.rootSessionID,
      workerId: workerKey,
      roleId,
      status: state.status,
      phase: state.phase,
      health: state.health,
      ...(state.stallReason ? { stallReason: state.stallReason } : {}),
      reasoningChars: state.reasoningChars,
      outputChars: state.outputChars,
      toolCount: state.toolCount,
      ...(state.lastTool ? { lastTool: state.lastTool } : {}),
      lastEventAt: iso(state.lastEventAt),
    };
    safeCall(() => this.onWorkerChange?.(event));
    if (transition) safeCall(() => this.emitState?.(state.rootSessionID));
  }

  private async putRecoveryInstruction(state: WatchdogState, now: number): Promise<void> {
    const entry = this.ctx.session?.instructions?.entry;
    if (!entry?.put) {
      logWarning(
        `instructions.entry.put unavailable; recovery guidance for ${state.childID} not injected`,
      );
      return;
    }
    const rootSessionID = state.rootSessionID;
    const epoch = this.recoveryEpochs.get(rootSessionID) ?? 0;
    this.pendingRecoveryPuts.add(rootSessionID);
    const agent = state.agent || "subagent";
    const reason = state.stallReason ?? "worker stalled or looped";
    const payload: WorkerRecoveryInstruction = {
      kind: "worker-recovery",
      agent,
      childAgent: agent,
      childSessionID: state.childID,
      reason,
      phase: state.phase,
      health: state.health,
      elapsedSec: secondsSince(now, state.startedAt),
      lastEventAgeSec: secondsSince(now, state.lastEventAt),
      reasoningChars: state.reasoningChars,
      outputChars: state.outputChars,
      toolCount: state.toolCount,
      lastTool: state.lastTool ?? "none",
      instruction: `Worker ${agent} (${state.childID}) was interrupted by the OC-Studio Watchdog (${reason}). Start at most 1 fresh delegation to ${agent} WITHOUT reusing sessionID "${state.childID}", or report a concise blocker to the user.`,
    };
    try {
      await entry.put({
        sessionID: rootSessionID,
        key: WATCHDOG_RECOVERY_INSTRUCTION_KEY,
        value: payload,
      });
    } catch (error) {
      this.pendingRecoveryPuts.delete(rootSessionID);
      logWarning(
        `instructions.entry.put failed for ${rootSessionID}: ${errorText(error)}`,
      );
      return;
    }
    this.pendingRecoveryPuts.delete(rootSessionID);
    if (this.disposed) {
      this.removeRecoveryInstruction(rootSessionID);
      return;
    }
    if ((this.recoveryEpochs.get(rootSessionID) ?? 0) !== epoch) {
      this.removeRecoveryInstruction(rootSessionID);
      return;
    }
    this.recoveryParents.add(rootSessionID);
  }

  private removeRecoveryInstruction(sessionID: string): void {
    const entry = this.ctx.session?.instructions?.entry;
    if (!entry?.remove) return;
    safeCall(() =>
      entry.remove?.({
        sessionID,
        key: WATCHDOG_RECOVERY_INSTRUCTION_KEY,
      }),
    );
  }
}

/** Factory helper for the Worker Watchdog. */
export function createWorkerWatchdog(options: WorkerWatchdogOptions): WorkerWatchdog {
  return new WorkerWatchdog(options);
}
