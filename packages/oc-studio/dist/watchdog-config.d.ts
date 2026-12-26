/** Smart liveness and loop-supervision settings for delegated workers. */
export interface WatchdogConfig {
    enabled: boolean;
    checkIntervalMs: number;
    silentWarnMs: number;
    graceAfterNudgeMs: number;
    activeToolMultiplier: number;
    maxIdenticalToolCalls: number;
    maxRepeatedClauses: number;
    /** Failed `session.interrupt` calls tolerated per worker turn. */
    maxInterruptAttempts: number;
    /** Cap on A-B repeats before an alternating cycle counts; `maxIdenticalToolCalls` applies below it. */
    maxAlternationRepeats: number;
}
/** Validated Worker Watchdog defaults. */
export declare const DEFAULT_WATCHDOG_CONFIG: Readonly<WatchdogConfig>;
/** Merges one raw watchdog layer onto `base`, warning about invalid values. */
export declare function normalizeWatchdogConfig(raw: unknown, base: WatchdogConfig, warnings?: string[], label?: string): WatchdogConfig;
/** Resolves a partial Worker Watchdog config against validated defaults. */
export declare function resolveWatchdogConfig(value?: Partial<WatchdogConfig> | null): WatchdogConfig;
//# sourceMappingURL=watchdog-config.d.ts.map