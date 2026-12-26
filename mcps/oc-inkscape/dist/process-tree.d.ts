/**
 * POSIX process-group reaping so Inkscape grandchildren do not outlive the runner.
 * Kept in step with oc-studio's process-tree.ts; workspaces do not import each other.
 */
export interface TrackableChild {
    pid?: number | undefined;
    once?(event: string, listener: () => void): unknown;
}
export interface TrackOptions {
    /** Kill lingering descendants when the leader exits; otherwise normal exit leaves them running. */
    sweepOnExit?: boolean;
    platform?: NodeJS.Platform;
    kill?: typeof process.kill;
}
/** Rejects pids whose negation would address every process or our own group. */
export declare function canSignalGroup(pid: unknown): pid is number;
/** Only register children spawned detached: their pid doubles as the group id. */
export declare function trackProcessGroup(child: TrackableChild, opts?: TrackOptions): void;
/** Returns false when the caller still has to signal the child itself. */
export declare function killProcessGroup(child: TrackableChild, signal: NodeJS.Signals, opts?: {
    kill?: typeof process.kill;
}): boolean;
//# sourceMappingURL=process-tree.d.ts.map