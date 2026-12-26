/** POSIX process-group reaping so tool grandchildren do not outlive their runner. */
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
export declare function groupSpawnOptions(platform?: NodeJS.Platform): {
    detached?: true;
};
/** Only register children spawned with {@link groupSpawnOptions}: their pid doubles as the group id. */
export declare function trackProcessGroup(child: TrackableChild, opts?: TrackOptions): void;
/** Returns false when the caller still has to signal the child itself. */
export declare function killProcessGroup(child: TrackableChild, signal: NodeJS.Signals, opts?: {
    kill?: typeof process.kill;
}): boolean;
//# sourceMappingURL=process-tree.d.ts.map