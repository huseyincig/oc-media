/** `provider/model[#variant]`, without characters that could break out of a one-line listing. */
export const MODEL_REF = /^[^\s\p{Cc}\p{Cf}#;/]+\/[^\s\p{Cc}\p{Cf}#;]+(?:#[^\s\p{Cc}\p{Cf}#;/]+)?$/u;
function isRecord(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}
/** Keeps the non-empty tier entries; undefined when the input is not an object. */
export function normalizeVariantsByEffort(raw) {
    if (!isRecord(raw))
        return undefined;
    const variants = {};
    for (const tier of ["low", "balanced", "deep"]) {
        const value = raw[tier];
        if (typeof value === "string" && value.trim())
            variants[tier] = value.trim();
    }
    return variants;
}
/** A later layer replaces the whole fallback; `null` clears it; invalid input keeps the previous one. */
export function normalizeFallback(raw, current, warnings, roleId) {
    if (raw === undefined)
        return current;
    if (raw === null)
        return null;
    const model = isRecord(raw) && typeof raw.model === "string" ? raw.model.trim() : "";
    const rawVariants = isRecord(raw) ? raw.variantsByEffort : undefined;
    const variantsByEffort = normalizeVariantsByEffort(rawVariants);
    if (!MODEL_REF.test(model) || (rawVariants !== undefined && !variantsByEffort)) {
        warnings.push(`Ignoring invalid fallback for role "${roleId}"; expected { model: "provider/model[#variant]" }.`);
        return current;
    }
    return { model, ...(variantsByEffort ? { variantsByEffort } : {}) };
}
//# sourceMappingURL=model-config.js.map