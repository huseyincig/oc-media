import type { Plugin } from "@opencode/plugin";
import { isEffortTier } from "./config.js";
import type { OcStudioConfig } from "./config.js";
import { findModelInfo, resolveModelRefParts } from "./delegation.js";
import type { ModelRefParts } from "./delegation.js";
import type { EffortStateManager } from "./effort-state.js";
import { variantsMapForModel } from "./model-fallback.js";
import { resolveEffortVariant } from "./variants.js";
import type { ModelInfoLike } from "./variants.js";

type HostContext = Plugin.Context;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function sessionModelParts(
  ctx: HostContext,
  sessionID: string,
): Promise<ModelRefParts | undefined> {
  try {
    const raw: unknown = await ctx.session.get({ sessionID });
    if (!isRecord(raw)) return undefined;
    const info = isRecord(raw.data) ? raw.data : raw;
    return resolveModelRefParts(info.model);
  } catch {
    return undefined;
  }
}

async function agentModelParts(
  ctx: HostContext,
  agentID: string,
): Promise<ModelRefParts | undefined> {
  try {
    const raw: unknown = await ctx.agent.get({ agentID });
    if (!isRecord(raw)) return undefined;
    const info = isRecord(raw.data) ? raw.data : raw;
    return resolveModelRefParts(info.model);
  } catch {
    return undefined;
  }
}

export async function resolveDirectorVariant(
  ctx: HostContext,
  config: OcStudioConfig,
  effortState: EffortStateManager,
  getModelCatalog: () => Promise<ModelInfoLike[]>,
  sessionID: string,
): Promise<string | undefined> {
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
    if (!base) base = await sessionModelParts(ctx, sessionID);
    if (!base) base = await agentModelParts(ctx, config.global.directorId);
    if (!base) return undefined;
    const catalog = await getModelCatalog();
    const map = director ? variantsMapForModel(director, base) : undefined;
    return resolveEffortVariant(findModelInfo(catalog, base), tier, map);
  } catch {
    return undefined;
  }
}

export function roleSummaries(config: OcStudioConfig): Record<string, unknown>[] {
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
