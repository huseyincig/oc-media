/** Optional, clamped `global.toolSurfaces`, `global.qa` and `global.fallback` settings. */
const TOOL_SURFACE_LIMITS = {
    launchTimeoutMs: [3_000, 120_000],
    listTimeoutMs: [1_000, 60_000],
    maxManagedClipProcesses: [1, 8],
};
const QA_LIMITS = { totalTimeoutMs: [30_000, 3_600_000] };
const FALLBACK_LIMITS = {
    rateLimitCooldownMs: [60_000, 900_000],
    transientCooldownMs: [30_000, 600_000],
    deprecatedCooldownMs: [60_000, 86_400_000],
};
function isRecord(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}
/** Copies the integer fields named by `limits` onto `target`; an invalid field keeps its value. */
export function mergeClampedNumbers(raw, target, limits, section, warnings) {
    for (const [key, [min, max]] of Object.entries(limits)) {
        const value = raw[key];
        if (value === undefined)
            continue;
        if (typeof value !== "number" || !Number.isFinite(value)) {
            warnings?.push(`Ignoring invalid ${section}.${key}; preserving previous setting.`);
            continue;
        }
        const clamped = Math.min(max, Math.max(min, Math.round(value)));
        if (clamped !== value)
            warnings?.push(`Clamping ${section}.${key} to ${min}..${max}.`);
        target[key] = clamped;
    }
}
function mergeSection(raw, base, limits, section, warnings, source) {
    if (raw === undefined)
        return base;
    if (!isRecord(raw)) {
        warnings.push(`Ignoring invalid ${section} in ${source} because it is not an object.`);
        return base;
    }
    const next = { ...base };
    mergeClampedNumbers(raw, next, limits, section, warnings);
    return next;
}
/** Merges one raw global layer onto `target`. */
export function applyRuntimeSections(target, raw, warnings, source) {
    const toolSurfaces = mergeSection(raw.toolSurfaces, target.toolSurfaces, TOOL_SURFACE_LIMITS, "toolSurfaces", warnings, source);
    if (toolSurfaces)
        target.toolSurfaces = toolSurfaces;
    const qa = mergeSection(raw.qa, target.qa, QA_LIMITS, "qa", warnings, source);
    if (qa)
        target.qa = qa;
    const fallback = mergeSection(raw.fallback, target.fallback, FALLBACK_LIMITS, "fallback", warnings, source);
    if (fallback)
        target.fallback = fallback;
}
/** Maps the settings to tool surface manager options; unset fields keep the manager defaults. */
export function toolSurfaceOptions(config = {}) {
    const { listTimeoutMs, ...rest } = config;
    return { ...rest, ...(listTimeoutMs !== undefined ? { commandTimeoutMs: listTimeoutMs } : {}) };
}
//# sourceMappingURL=runtime-config.js.map