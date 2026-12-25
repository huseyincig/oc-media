import type { Plugin } from "@opencode/plugin";
import { clearDelegationWorkerTracking } from "./delegation-workers.js";
import type { EffortStateManager } from "./effort-state.js";

/** Session lifecycle events consumed by the plugin. */
export const SESSION_LIFECYCLE_EVENT_TYPES = [
  "session.execution.succeeded",
  "session.execution.failed",
  "session.execution.interrupted",
  "session.deleted",
] as const;

export interface SessionLifecycleOptions {
  signal: AbortSignal;
  effortState: EffortStateManager;
  emitState: (sessionID: string) => Promise<void>;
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
 * events clear only finished workers and notify RPC listeners so effort locks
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
      if (event.type === "session.deleted") {
        await options.effortState.clearSession(sid);
        clearDelegationWorkerTracking(options.effortState, sid);
        continue;
      }
      if (
        event.type === "session.execution.succeeded" ||
        event.type === "session.execution.failed" ||
        event.type === "session.execution.interrupted"
      ) {
        options.effortState.clearWorkers(sid);
        clearDelegationWorkerTracking(options.effortState, sid);
        try {
          await options.emitState(sid);
        } catch {
          // RPC refresh is best-effort and must not stop the lifecycle stream.
        }
      }
    }
  } catch {
    // Aborts and transport closure end the stream quietly.
  }
}
