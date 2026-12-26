/** Pure normalization of model references, per-tier variants and role fallbacks. */
import type { VariantsByEffort } from "./config.js";

/** `provider/model[#variant]`, without characters that could break out of a one-line listing. */
export const MODEL_REF = /^[^\s\p{Cc}\p{Cf}#;/]+\/[^\s\p{Cc}\p{Cf}#;]+(?:#[^\s\p{Cc}\p{Cf}#;/]+)?$/u;

/** A second model for a role, with its own per-tier variants. */
export interface RoleFallback {
  model: string;
  variantsByEffort?: VariantsByEffort;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Keeps the non-empty tier entries; undefined when the input is not an object. */
export function normalizeVariantsByEffort(raw: unknown): VariantsByEffort | undefined {
  if (!isRecord(raw)) return undefined;
  const variants: VariantsByEffort = {};
  for (const tier of ["low", "balanced", "deep"] as const) {
    const value = raw[tier];
    if (typeof value === "string" && value.trim()) variants[tier] = value.trim();
  }
  return variants;
}

/** A later layer replaces the whole fallback; `null` clears it; invalid input keeps the previous one. */
export function normalizeFallback(
  raw: unknown,
  current: RoleFallback | null | undefined,
  warnings: string[],
  roleId: string,
): RoleFallback | null | undefined {
  if (raw === undefined) return current;
  if (raw === null) return null;
  const model = isRecord(raw) && typeof raw.model === "string" ? raw.model.trim() : "";
  const rawVariants = isRecord(raw) ? raw.variantsByEffort : undefined;
  const variantsByEffort = normalizeVariantsByEffort(rawVariants);
  if (!MODEL_REF.test(model) || (rawVariants !== undefined && !variantsByEffort)) {
    warnings.push(`Ignoring invalid fallback for role "${roleId}"; expected { model: "provider/model[#variant]" }.`);
    return current;
  }
  return { model, ...(variantsByEffort ? { variantsByEffort } : {}) };
}
