import type { Plugin } from "@opencode/plugin";
import type { EffortStateManager } from "./effort-state.js";
/** Session lifecycle events consumed by the plugin. */
export declare const SESSION_LIFECYCLE_EVENT_TYPES: readonly ["session.execution.succeeded", "session.execution.failed", "session.execution.interrupted", "session.deleted"];
export interface SessionLifecycleOptions {
    signal: AbortSignal;
    effortState: EffortStateManager;
    emitState: (sessionID: string) => Promise<void>;
}
/**
 * Watches terminal execution events and session deletions. Terminal execution
 * events clear only finished workers and notify RPC listeners so effort locks
 * and preview history survive across turns; session deletion clears all state.
 */
export declare function watchSessionLifecycle(ctx: Plugin.Context, options: SessionLifecycleOptions): Promise<void>;
//# sourceMappingURL=lifecycle.d.ts.map