import type { Plugin } from "@opencode/plugin";
import {
  clearDelegationWorkerTracking,
  noteDelegatedChildStarted,
  releaseBackgroundChild,
  releaseIdleSessionWorkers,
} from "./delegation-workers.js";
import type { WorkerChangeHandler } from "./delegation-workers.js";
import type { EffortStateManager } from "./effort-state.js";

/** Session lifecycle and watchdog telemetry events consumed by the plugin. */
export const SESSION_LIFECYCLE_EVENT_TYPES = [
  "session.created",
  "session.execution.started",
  "session.execution.succeeded",
  "session.execution.failed",
  "session.execution.interrupted",
  "session.deleted",
  "session.reasoning.started",
  "session.reasoning.delta",
  "session.reasoning.ended",
  "session.text.started",
  "session.text.delta",
  "session.text.ended",
  "session.tool.input.started",
  "session.tool.input.delta",
  "session.step.started",
  "session.tool.called",
  "session.tool.progress",
  "session.tool.success",
  "session.tool.failed",
  "session.shell.started",
  "session.shell.ended",
  "session.compaction.started",
  "session.compaction.ended",
  "session.compaction.failed",
  "session.retry.scheduled",
] as const;

/** Minimal watchdog surface fed by the lifecycle event stream. */
export interface SessionLifecycleWatchdogLike {
  handleEvent(event: unknown): Promise<void> | void;
  isChildActive?(sessionID: string): boolean;
}

export interface SessionLifecycleOptions {
  signal: AbortSignal;
  effortState: EffortStateManager;
  emitState: (sessionID: string) => Promise<void>;
  watchdog?: SessionLifecycleWatchdogLike;
  onWorkerChange?: WorkerChangeHandler;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function sessionIDOf(event: unknown): string {
  const data = (event as { data?: unknown }).data;
  return isRecord(data) && typeof data.sessionID === "string" ? data.sessionID : "";
}

/**
 * Watches terminal execution events and session deletions. Terminal execution
 * events clear only finished workers (background children that are still running
 * are kept) and notify RPC listeners so effort locks
 * and preview history survive across turns; session deletion clears all state.
 */
export async function watchSessionLifecycle(
  ctx: Plugin.Context,
  options: SessionLifecycleOptions,
): Promise<void> {
  try {
    const stream = ctx.event.subscribe({
      signal: options.signal,
      types: [...SESSION_LIFECYCLE_EVENT_TYPES],
    });
    for await (const event of stream) {
      if (options.signal.aborted) break;
      const sid = sessionIDOf(event);
      if (!sid) continue;
      if (options.watchdog) {
        try {
          const pending = options.watchdog.handleEvent(event);
          if (pending && typeof (pending as Promise<void>).then === "function") {
            void Promise.resolve(pending).catch(() => undefined);
          }
        } catch {
          // Watchdog supervision is best-effort and must never stop lifecycle cleanup.
        }
      }
      if (event.type === "session.execution.started") {
        noteDelegatedChildStarted(options.effortState, sid);
        continue;
      }
      if (event.type === "session.deleted") {
        releaseBackgroundChild(options.effortState, sid, "interrupted", options.onWorkerChange);
        await options.effortState.clearSession(sid);
        clearDelegationWorkerTracking(options.effortState, sid);
        continue;
      }
      if (
        event.type === "session.execution.succeeded" ||
        event.type === "session.execution.failed" ||
        event.type === "session.execution.interrupted"
      ) {
        const status =
          event.type === "session.execution.succeeded"
            ? "completed"
            : event.type === "session.execution.failed"
              ? "failed"
              : "interrupted";
        const parents = releaseBackgroundChild(
          options.effortState,
          sid,
          status,
          options.onWorkerChange,
        );
        const keptRunningChildren = releaseIdleSessionWorkers(
          options.effortState,
          sid,
          status,
          (childID) => options.watchdog?.isChildActive?.(childID) === true,
        );
        if (!keptRunningChildren) options.effortState.clearWorkers(sid);
        for (const sessionID of new Set([sid, ...parents])) {
          try {
            await options.emitState(sessionID);
          } catch {
            // RPC refresh is best-effort and must not stop the lifecycle stream.
          }
        }
      }
    }
  } catch {
    // Aborts and transport closure end the stream quietly.
  }
}
