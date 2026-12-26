import type { Plugin } from "@opencode/plugin";
import type { WorkerChangeHandler } from "./delegation-workers.js";
import type { EffortStateManager } from "./effort-state.js";
/** Session lifecycle and watchdog telemetry events consumed by the plugin. */
export declare const SESSION_LIFECYCLE_EVENT_TYPES: readonly ["session.created", "session.execution.started", "session.execution.succeeded", "session.execution.failed", "session.execution.interrupted", "session.deleted", "session.reasoning.started", "session.reasoning.delta", "session.reasoning.ended", "session.text.started", "session.text.delta", "session.text.ended", "session.tool.input.started", "session.tool.input.delta", "session.step.started", "session.tool.called", "session.tool.progress", "session.tool.success", "session.tool.failed", "session.shell.started", "session.shell.ended", "session.compaction.started", "session.compaction.ended", "session.compaction.failed", "session.retry.scheduled", "mcp.status.changed"];
/** Minimal watchdog surface fed by the lifecycle event stream. */
export interface SessionLifecycleWatchdogLike {
    handleEvent(event: unknown): Promise<void> | void;
    isChildActive?(sessionID: string): boolean;
    suspend?(): void;
    resume?(): void;
}
/** Backoff used when resubscribing a dropped event stream. */
export interface SessionLifecycleReconnectOptions {
    initialDelayMs?: number;
    maxDelayMs?: number;
    /** How long a silent resubscription must survive before it counts as connected. */
    settleMs?: number;
}
export interface SessionLifecycleOptions {
    signal: AbortSignal;
    effortState: EffortStateManager;
    emitState: (sessionID: string) => Promise<void>;
    watchdog?: SessionLifecycleWatchdogLike;
    onWorkerChange?: WorkerChangeHandler;
    onMcpStatusChanged?: () => Promise<void> | void;
    /** Resubscribe when the stream fails or ends without an abort. Off by default. */
    reconnect?: boolean | SessionLifecycleReconnectOptions;
}
/**
 * Watches terminal execution events and session deletions. Terminal execution
 * events clear only finished workers (background children that are still running
 * are kept) and notify RPC listeners so effort locks
 * and preview history survive across turns; session deletion clears all state.
 */
export declare function watchSessionLifecycle(ctx: Plugin.Context, options: SessionLifecycleOptions): Promise<void>;
//# sourceMappingURL=lifecycle.d.ts.map