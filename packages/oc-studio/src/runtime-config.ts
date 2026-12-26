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

export type NumericLimits<T> = { [Key in keyof T]-?: readonly [min: number, max: number] };

const TOOL_SURFACE_LIMITS: NumericLimits<ToolSurfacesConfig> = {
  launchTimeoutMs: [3_000, 120_000],
  listTimeoutMs: [1_000, 60_000],
  maxManagedClipProcesses: [1, 8],
};
const QA_LIMITS: NumericLimits<QaConfig> = { totalTimeoutMs: [30_000, 3_600_000] };
const FALLBACK_LIMITS: NumericLimits<FallbackConfig> = {
  rateLimitCooldownMs: [60_000, 900_000],
  transientCooldownMs: [30_000, 600_000],
  deprecatedCooldownMs: [60_000, 86_400_000],
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Copies the integer fields named by `limits` onto `target`; an invalid field keeps its value. */
export function mergeClampedNumbers(
  raw: Record<string, unknown>,
  target: object,
  limits: object,
  section: string,
  warnings: string[] | undefined,
): void {
  for (const [key, [min, max]] of Object.entries(limits) as Array<[string, readonly [number, number]]>) {
    const value = raw[key];
    if (value === undefined) continue;
    if (typeof value !== "number" || !Number.isFinite(value)) {
      warnings?.push(`Ignoring invalid ${section}.${key}; preserving previous setting.`);
      continue;
    }
    const clamped = Math.min(max, Math.max(min, Math.round(value)));
    if (clamped !== value) warnings?.push(`Clamping ${section}.${key} to ${min}..${max}.`);
    (target as Record<string, unknown>)[key] = clamped;
  }
}

function mergeSection<T extends object>(
  raw: unknown,
  base: T | undefined,
  limits: NumericLimits<T>,
  section: string,
  warnings: string[],
  source: string,
): T | undefined {
  if (raw === undefined) return base;
  if (!isRecord(raw)) {
    warnings.push(`Ignoring invalid ${section} in ${source} because it is not an object.`);
    return base;
  }
  const next = { ...base } as T;
  mergeClampedNumbers(raw, next, limits, section, warnings);
  return next;
}

/** Merges one raw global layer onto `target`. */
export function applyRuntimeSections(
  target: RuntimeConfig,
  raw: Record<string, unknown>,
  warnings: string[],
  source: string,
): void {
  const toolSurfaces = mergeSection(raw.toolSurfaces, target.toolSurfaces, TOOL_SURFACE_LIMITS, "toolSurfaces", warnings, source);
  if (toolSurfaces) target.toolSurfaces = toolSurfaces;
  const qa = mergeSection(raw.qa, target.qa, QA_LIMITS, "qa", warnings, source);
  if (qa) target.qa = qa;
  const fallback = mergeSection(raw.fallback, target.fallback, FALLBACK_LIMITS, "fallback", warnings, source);
  if (fallback) target.fallback = fallback;
}

/** Maps the settings to tool surface manager options; unset fields keep the manager defaults. */
export function toolSurfaceOptions(config: ToolSurfacesConfig = {}): {
  launchTimeoutMs?: number;
  commandTimeoutMs?: number;
  maxManagedClipProcesses?: number;
} {
  const { listTimeoutMs, ...rest } = config;
  return { ...rest, ...(listTimeoutMs !== undefined ? { commandTimeoutMs: listTimeoutMs } : {}) };
}
