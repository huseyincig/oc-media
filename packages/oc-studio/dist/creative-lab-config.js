/** Reserved id of the hidden council seat agent; never a configurable role. */
export const CREATIVE_LAB_SEAT_ID = "creative-lab-seat";
const MAX_COUNCIL_MODELS = 8;
/** `provider/model[#variant]`, without characters that could break out of a one-line listing. */
const MODEL_REF = /^[^\s\p{Cc}\p{Cf}#;/]+\/[^\s\p{Cc}\p{Cf}#;]+(?:#[^\s\p{Cc}\p{Cf}#;/]+)?$/u;
/** Merges one raw layer onto `base`; invalid input warns and is skipped. */
export function normalizeCreativeLabConfig(raw, base = {}, warnings, label = "global.creativeLab") {
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
        if (raw !== undefined)
            warnings?.push(`Ignoring invalid ${label} because it is not an object.`);
        return { ...base };
    }
    const { models } = raw;
    if (!Array.isArray(models)) {
        if (models !== undefined)
            warnings?.push(`Ignoring invalid ${label}.models; preserving previous setting.`);
        return { ...base };
    }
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
    return { ...base, models: valid };
}
//# sourceMappingURL=creative-lab-config.js.map