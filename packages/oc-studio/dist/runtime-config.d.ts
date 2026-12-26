/** Optional, clamped `global.toolSurfaces`, `global.qa` and `global.fallback` settings. */
export interface ToolSurfacesConfig {
    launchTimeoutMs?: number;
    /** Timeout for the short status, list and stop commands. */
    listTimeoutMs?: number;
    maxManagedClipProcesses?: number;
}
export interface QaConfig {
    totalTimeoutMs?: number;
}
export interface FallbackConfig {
    /** Used when the provider sends no retry-after hint. */
    rateLimitCooldownMs?: number;
    transientCooldownMs?: number;
    deprecatedCooldownMs?: number;
}
export interface RuntimeConfig {
    toolSurfaces?: ToolSurfacesConfig;
    qa?: QaConfig;
    fallback?: FallbackConfig;
}
export type NumericLimits<T> = {
    [Key in keyof T]-?: readonly [min: number, max: number];
};
/** Copies the integer fields named by `limits` onto `target`; an invalid field keeps its value. */
export declare function mergeClampedNumbers(raw: Record<string, unknown>, target: object, limits: object, section: string, warnings: string[] | undefined): void;
/** Merges one raw global layer onto `target`. */
export declare function applyRuntimeSections(target: RuntimeConfig, raw: Record<string, unknown>, warnings: string[], source: string): void;
/** Maps the settings to tool surface manager options; unset fields keep the manager defaults. */
export declare function toolSurfaceOptions(config?: ToolSurfacesConfig): {
    launchTimeoutMs?: number;
    commandTimeoutMs?: number;
    maxManagedClipProcesses?: number;
};
//# sourceMappingURL=runtime-config.d.ts.map