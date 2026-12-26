import type { VariantsByEffort } from "./config.js";
import { MODEL_REF, normalizeVariantsByEffort } from "./model-config.js";

/** Reserved id of the hidden council seat agent; never a configurable role. */
export const CREATIVE_LAB_SEAT_ID = "creative-lab-seat";

/** Optional `global.creativeLab` settings. */
export interface CreativeLabConfig {
  /** Council model pool; when non-empty it replaces the pool derived from the roles. */
  models?: string[];
  /** Per-tier seat variants, keyed by lowercase `provider/model`. */
  variantsByModel?: Record<string, VariantsByEffort>;
}

const MAX_COUNCIL_MODELS = 8;

/** Merges one raw layer onto `base`; invalid input warns and is skipped. */
export function normalizeCreativeLabConfig(
  raw: unknown,
  base: CreativeLabConfig = {},
  warnings?: string[],
  label = "global.creativeLab",
): CreativeLabConfig {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    if (raw !== undefined) warnings?.push(`Ignoring invalid ${label} because it is not an object.`);
    return { ...base };
  }
  const { models, variantsByModel } = raw as { models?: unknown; variantsByModel?: unknown };
  const next: CreativeLabConfig = { ...base };
  if (Array.isArray(models)) {
    next.models = normalizeModels(models, warnings, label);
  } else if (models !== undefined) {
    warnings?.push(`Ignoring invalid ${label}.models; preserving previous setting.`);
  }
  if (variantsByModel !== undefined) {
    const merged = mergeVariantsByModel(variantsByModel, base.variantsByModel, warnings, label);
    if (merged) next.variantsByModel = merged;
  }
  return next;
}

function normalizeModels(models: unknown[], warnings: string[] | undefined, label: string): string[] {
  const valid: string[] = [];
  models.forEach((entry, index) => {
    const ref = typeof entry === "string" ? entry.trim() : "";
    if (!MODEL_REF.test(ref)) {
      warnings?.push(`Ignoring ${label}.models[${index}]; expected provider/model[#variant].`);
    } else if (valid.length >= MAX_COUNCIL_MODELS) {
      warnings?.push(`Ignoring ${label}.models[${index}]; at most ${MAX_COUNCIL_MODELS} models are allowed.`);
    } else {
      valid.push(ref);
    }
  });
  return valid;
}

function mergeVariantsByModel(
  raw: unknown,
  base: Record<string, VariantsByEffort> | undefined,
  warnings: string[] | undefined,
  label: string,
): Record<string, VariantsByEffort> | undefined {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    warnings?.push(`Ignoring invalid ${label}.variantsByModel; preserving previous setting.`);
    return base;
  }
  const merged = new Map(Object.entries(base ?? {}));
  for (const [rawKey, value] of Object.entries(raw)) {
    const key = rawKey.trim().toLowerCase();
    const variants = normalizeVariantsByEffort(value);
    if (!MODEL_REF.test(key) || key.includes("#") || !variants) {
      warnings?.push(`Ignoring an invalid ${label}.variantsByModel entry; expected "provider/model": { tier: variant }.`);
    } else if (!merged.has(key) && merged.size >= MAX_COUNCIL_MODELS) {
      warnings?.push(`Ignoring a ${label}.variantsByModel entry; at most ${MAX_COUNCIL_MODELS} models are allowed.`);
    } else {
      merged.set(key, variants);
    }
  }
  return merged.size > 0 ? Object.fromEntries(merged) : base;
}
