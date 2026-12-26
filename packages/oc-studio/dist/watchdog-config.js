/** Validated Worker Watchdog defaults. */
export const DEFAULT_WATCHDOG_CONFIG = Object.freeze({
    enabled: true,
    checkIntervalMs: 15_000,
    silentWarnMs: 90_000,
    graceAfterNudgeMs: 60_000,
    activeToolMultiplier: 4,
    maxIdenticalToolCalls: 4,
    maxRepeatedClauses: 4,
    maxInterruptAttempts: 2,
    maxAlternationRepeats: 5,
});
const WATCHDOG_NUMERIC_LIMITS = {
    checkIntervalMs: { min: 1_000, max: 120_000, integer: true },
    silentWarnMs: { min: 10_000, max: 900_000, integer: true },
    graceAfterNudgeMs: { min: 5_000, max: 600_000, integer: true },
    activeToolMultiplier: { min: 1, max: 10, integer: false },
    maxIdenticalToolCalls: { min: 2, max: 20, integer: true },
    maxRepeatedClauses: { min: 2, max: 20, integer: true },
    maxInterruptAttempts: { min: 1, max: 5, integer: true },
    maxAlternationRepeats: { min: 2, max: 10, integer: true },
};
/** Merges one raw watchdog layer onto `base`, warning about invalid values. */
export function normalizeWatchdogConfig(raw, base, warnings, label = "global.watchdog") {
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
        if (raw !== undefined) {
            warnings?.push(`Ignoring invalid ${label} because it is not an object; preserving previous settings.`);
        }
        return { ...base };
    }
    const record = raw;
    const next = { ...base };
    if (record.enabled !== undefined) {
        if (typeof record.enabled === "boolean") {
            next.enabled = record.enabled;
        }
        else {
            warnings?.push("Ignoring invalid watchdog.enabled value; preserving previous setting.");
            next.enabled = base.enabled;
        }
    }
    for (const key of Object.keys(WATCHDOG_NUMERIC_LIMITS)) {
        const value = record[key];
        if (value === undefined)
            continue;
        const limit = WATCHDOG_NUMERIC_LIMITS[key];
        if (typeof value !== "number" || !Number.isFinite(value)) {
            warnings?.push(`Ignoring invalid watchdog.${key} value; preserving previous setting.`);
            next[key] = base[key];
            continue;
        }
        const normalized = limit.integer ? Math.round(value) : value;
        const clamped = Math.min(limit.max, Math.max(limit.min, normalized));
        if (clamped !== value) {
            warnings?.push(`Clamping watchdog.${key} to ${limit.min}..${limit.max}.`);
        }
        next[key] = clamped;
    }
    return next;
}
/** Resolves a partial Worker Watchdog config against validated defaults. */
export function resolveWatchdogConfig(value) {
    return normalizeWatchdogConfig(value, { ...DEFAULT_WATCHDOG_CONFIG });
}
//# sourceMappingURL=watchdog-config.js.map