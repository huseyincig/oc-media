import { isEffortTier } from "./config.js";
import { findModelInfo, resolveModelRefParts } from "./delegation.js";
import { variantsMapForModel } from "./model-fallback.js";
import { resolveEffortVariant } from "./variants.js";
function isRecord(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}
async function sessionModelParts(ctx, sessionID) {
    try {
        const raw = await ctx.session.get({ sessionID });
        if (!isRecord(raw))
            return undefined;
        const info = isRecord(raw.data) ? raw.data : raw;
        return resolveModelRefParts(info.model);
    }
    catch {
        return undefined;
    }
}
async function agentModelParts(ctx, agentID) {
    try {
        const raw = await ctx.agent.get({ agentID });
        if (!isRecord(raw))
            return undefined;
        const info = isRecord(raw.data) ? raw.data : raw;
        return resolveModelRefParts(info.model);
    }
    catch {
        return undefined;
    }
}
export async function resolveDirectorVariant(ctx, config, effortState, getModelCatalog, sessionID) {
    try {
        const director = config.roles[config.global.directorId];
        const locked = await effortState.getExplicitEffort(sessionID);
        const fallback = effortState.getDefaultMode();
        const tier = isEffortTier(locked)
            ? locked
            : isEffortTier(director?.defaultEffort)
                ? director.defaultEffort
                : isEffortTier(fallback)
                    ? fallback
                    : "balanced";
        let base = resolveModelRefParts(director?.model ?? undefined);
        if (!base)
            base = await sessionModelParts(ctx, sessionID);
        if (!base)
            base = await agentModelParts(ctx, config.global.directorId);
        if (!base)
            return undefined;
        const catalog = await getModelCatalog();
        const map = director ? variantsMapForModel(director, base) : undefined;
        return resolveEffortVariant(findModelInfo(catalog, base), tier, map);
    }
    catch {
        return undefined;
    }
}
export function roleSummaries(config) {
    return Object.entries(config.roles).map(([id, role]) => ({
        id,
        name: role.name?.trim() ? role.name.trim() : id,
        mode: role.mode ?? "subagent",
        description: role.description ?? "",
        ...(typeof role.model === "string" && role.model.trim().length > 0
            ? { model: role.model }
            : {}),
        defaultEffort: role.defaultEffort ?? "auto",
        disabled: role.disabled ?? false,
        promptFile: role.promptFile ?? "",
        defaultSkills: [...(role.defaultSkills ?? [])],
        variantsByEffort: { ...(role.variantsByEffort ?? {}) },
    }));
}
//# sourceMappingURL=server-state.js.map