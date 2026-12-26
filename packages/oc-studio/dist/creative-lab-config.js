import { MODEL_REF, normalizeVariantsByEffort } from "./model-config.js";
/** Reserved id of the hidden council seat agent; never a configurable role. */
export const CREATIVE_LAB_SEAT_ID = "creative-lab-seat";
const MAX_COUNCIL_MODELS = 8;
/** Merges one raw layer onto `base`; invalid input warns and is skipped. */
export function normalizeCreativeLabConfig(raw, base = {}, warnings, label = "global.creativeLab") {
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
        if (raw !== undefined)
            warnings?.push(`Ignoring invalid ${label} because it is not an object.`);
        return { ...base };
    }
    const { models, variantsByModel } = raw;
    const next = { ...base };
    if (Array.isArray(models)) {
        next.models = normalizeModels(models, warnings, label);
    }
    else if (models !== undefined) {
        warnings?.push(`Ignoring invalid ${label}.models; preserving previous setting.`);
    }
    if (variantsByModel !== undefined) {
        const merged = mergeVariantsByModel(variantsByModel, base.variantsByModel, warnings, label);
        if (merged)
            next.variantsByModel = merged;
    }
    return next;
}
function normalizeModels(models, warnings, label) {
    const valid = [];
    models.forEach((entry, index) => {
        const ref = typeof entry === "string" ? entry.trim() : "";
        if (!MODEL_REF.test(ref)) {
            warnings?.push(`Ignoring ${label}.models[${index}]; expected provider/model[#variant].`);
        }
        else if (valid.length >= MAX_COUNCIL_MODELS) {
            warnings?.push(`Ignoring ${label}.models[${index}]; at most ${MAX_COUNCIL_MODELS} models are allowed.`);
        }
        else {
            valid.push(ref);
        }
    });
    return valid;
}
function mergeVariantsByModel(raw, base, warnings, label) {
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
        }
        else if (!merged.has(key) && merged.size >= MAX_COUNCIL_MODELS) {
            warnings?.push(`Ignoring a ${label}.variantsByModel entry; at most ${MAX_COUNCIL_MODELS} models are allowed.`);
        }
        else {
            merged.set(key, variants);
        }
    }
    return merged.size > 0 ? Object.fromEntries(merged) : base;
}
//# sourceMappingURL=creative-lab-config.js.map