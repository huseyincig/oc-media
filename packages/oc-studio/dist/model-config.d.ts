/** Pure normalization of model references, per-tier variants and role fallbacks. */
import type { VariantsByEffort } from "./config.js";
/** `provider/model[#variant]`, without characters that could break out of a one-line listing. */
export declare const MODEL_REF: RegExp;
/** A second model for a role, with its own per-tier variants. */
export interface RoleFallback {
    model: string;
    variantsByEffort?: VariantsByEffort;
}
/** Keeps the non-empty tier entries; undefined when the input is not an object. */
export declare function normalizeVariantsByEffort(raw: unknown): VariantsByEffort | undefined;
/** A later layer replaces the whole fallback; `null` clears it; invalid input keeps the previous one. */
export declare function normalizeFallback(raw: unknown, current: RoleFallback | null | undefined, warnings: string[], roleId: string): RoleFallback | null | undefined;
//# sourceMappingURL=model-config.d.ts.map