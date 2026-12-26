import { resolveWatchdogConfig } from "./config.js";
import type { WatchdogConfig } from "./config.js";
import type { ChildReuseState } from "./session-reuse-fitness.js";
import { clearWarning } from "./watchdog/escalation.js";
import { ingestEvent } from "./watchdog/ingest.js";
import { RecoveryLedger } from "./watchdog/recovery.js";
import { retireFallbackDetail } from "./watchdog/telemetry.js";
import { runLivenessCheck } from "./watchdog/tick.js";
import type {
  SessionMeta,
  WatchdogRuntime,
  WatchdogState,
  WorkerWatchdogOptions,
} from "./watchdog/types.js";

export {
  WATCHDOG_LOOKUP_RETRY_MS,
  WATCHDOG_LOOKUP_TIMEOUT_MS,
  WATCHDOG_RECOVERY_INSTRUCTION_KEY,
  WORKER_DETAIL_EMIT_INTERVAL_MS,
} from "./watchdog/types.js";
export type {
  WatchdogHealth,
  WatchdogPhase,
  WorkerRecoveryInstruction,
  WorkerWatchdogContextLike,
  WorkerWatchdogEffortStateLike,
  WorkerWatchdogInstructionsEntryLike,
  WorkerWatchdogOptions,
  WorkerWatchdogSessionLike,
  WorkerWatchdogUpdateEvent,
} from "./watchdog/types.js";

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
  private readonly now: () => number;
  private readonly workers = new Map<string, WatchdogState>();
  private readonly sessionMeta = new Map<string, SessionMeta>();
  private readonly recovery: RecoveryLedger;
  private readonly interruptedChildren = new Set<string>();
  private readonly lookupInFlight = new Set<string>();
  private readonly lookupFailedAt = new Map<string, number>();
  private readonly pendingLookupEvents = new Map<string, unknown[]>();
  private readonly rootResolutionInFlight = new Set<string>();
  private readonly runtime: WatchdogRuntime;
  private timer: ReturnType<typeof setInterval> | undefined;
  private readonly signal: AbortSignal | undefined;
  private readonly abortHandler: (() => void) | undefined;
  private disposed = false;

  constructor(options: WorkerWatchdogOptions) {
    this.getConfig = options.getConfig;
    this.configSource = options.getConfig ? options.getConfig() : options.config;
    this.currentConfig = resolveWatchdogConfig(this.configSource);
    this.now = typeof options.now === "function" ? options.now : Date.now;
    this.signal = options.signal;
    this.recovery = new RecoveryLedger(() => options.ctx.session?.instructions?.entry);
    this.runtime = this.createRuntime(options);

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

  private createRuntime(options: WorkerWatchdogOptions): WatchdogRuntime {
    const config = (): WatchdogConfig => this.currentConfig;
    const disposed = (): boolean => this.disposed;
    return {
      get config() {
        return config();
      },
      get disposed() {
        return disposed();
      },
      ctx: options.ctx,
      effortState: options.effortState,
      now: this.now,
      onWorkerChange: options.onWorkerChange,
      emitState: options.emitState,
      getRoleHasFallback: options.getRoleHasFallback,
      onPrimaryFailure: options.onPrimaryFailure,
      workers: this.workers,
      sessionMeta: this.sessionMeta,
      recovery: this.recovery,
      interruptedChildren: this.interruptedChildren,
      lookupInFlight: this.lookupInFlight,
      lookupFailedAt: this.lookupFailedAt,
      pendingLookupEvents: this.pendingLookupEvents,
      rootResolutionInFlight: this.rootResolutionInFlight,
      ingest: (event) => ingestEvent(this.runtime, event),
    };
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
      for (const state of this.workers.values()) retireFallbackDetail(this.runtime, state);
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
      if (state.nudgeReason === "silent") clearWarning(this.runtime, state, now);
      else if (state.nudgeSentAt !== undefined) state.nudgeSentAt = now;
    }
  }

  /** Stops the periodic timer and releases all in-memory state. Idempotent. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.recovery.dispose();
    if (this.timer) {
      clearInterval(this.timer);
    }
    if (this.signal && this.abortHandler) {
      this.signal.removeEventListener("abort", this.abortHandler);
    }
    this.workers.clear();
    this.sessionMeta.clear();
    this.interruptedChildren.clear();
    this.lookupInFlight.clear();
    this.lookupFailedAt.clear();
    this.pendingLookupEvents.clear();
    this.rootResolutionInFlight.clear();
  }

  /**
   * Synchronous-fast-path event ingestion. Never awaits host RPCs; missing
   * session lookups run asynchronously and are deduplicated per session.
   */
  handleEvent(event: unknown): Promise<void> {
    this.refreshConfig();
    if (this.disposed || !this.config.enabled) return Promise.resolve();
    try {
      ingestEvent(this.runtime, event);
    } catch {
      // The watchdog is best-effort supervision; malformed events are ignored.
    }
    return Promise.resolve();
  }

  /** True while a supervised child session is still executing. */
  isChildActive(sessionID: string): boolean {
    return this.workers.get(sessionID)?.active === true;
  }

  /** What supervision knows about whether a child session is safe to resume. */
  getChildReuseState(sessionID: string): ChildReuseState {
    return {
      interrupted: this.interruptedChildren.has(sessionID),
      deleted: this.sessionMeta.get(sessionID)?.deleted === true,
      active: this.isChildActive(sessionID),
    };
  }

  /**
   * Runs one periodic liveness check with an optional explicit clock value.
   * Never blocks on host RPCs; all side effects are invoked best-effort.
   */
  check(now: number = this.now()): void {
    this.refreshConfig();
    if (this.disposed || !this.config.enabled || this.suspended) return;
    try {
      runLivenessCheck(this.runtime, Number.isFinite(now) ? now : this.now());
    } catch {
      // Periodic checks must never crash the timer callback.
    }
  }

  /** Alias for {@link check}. */
  tick(now?: number): void {
    this.check(now);
  }
}

/** Factory helper for the Worker Watchdog. */
export function createWorkerWatchdog(options: WorkerWatchdogOptions): WorkerWatchdog {
  return new WorkerWatchdog(options);
}
