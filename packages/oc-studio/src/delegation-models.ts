import { isEffortTier } from "./config.js";
import type { EffortTier, OcStudioConfig, RoleConfig } from "./config.js";
import { formatModelRef, isPersistentVariant, parseModelRef, resolveEffortVariant } from "./variants.js";
import type { ModelInfoLike } from "./variants.js";
import type { DelegationContextLike, DelegationEffortStateLike } from "./delegation.js";
import type { WorkerTrackingOptions } from "./delegation-workers-model.js";

/** A resolved model reference, keeping any variant it was written with. */
export interface ModelRefParts {
  providerID: string;
  modelID: string;
  variant?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stringValue(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

/**
 * Extracts provider and model ids from a model reference given either as a
 * `provider/model#variant` string or as a host-style model object.
 */
export function resolveModelRefParts(value: unknown): ModelRefParts | undefined {
  if (typeof value === "string") return parseModelRef(value);
  if (!isRecord(value)) return undefined;
  const modelID = stringValue(value.id) ?? stringValue(value.modelID);
  if (!modelID) return undefined;
  const variant = stringValue(value.variant);
  return {
    providerID: stringValue(value.providerID) ?? "",
    modelID,
    ...(variant ? { variant } : {}),
  };
}

/** Drops the variant so it is re-derived for the effective effort tier. */
export function withoutVariant({ providerID, modelID }: ModelRefParts): ModelRefParts {
  return { providerID, modelID };
}

/**
 * Finds the catalog entry for a base model reference, matching on provider
 * first and falling back to a model-id-only match only when exactly one
 * catalog entry carries that model id. Ambiguous or missing matches return
 * undefined so callers never silently switch providers.
 */
export function findModelInfo(
  catalog: readonly ModelInfoLike[],
  base: ModelRefParts,
): ModelInfoLike | undefined {
  const matchesId = (entry: ModelInfoLike): boolean =>
    (entry.id ?? entry.modelID) === base.modelID;
  const matches = catalog.filter(matchesId);
  const wantedProvider = base.providerID.trim().toLowerCase();
  if (wantedProvider.length > 0) {
    const exact = matches.find(
      (entry) => (entry.providerID ?? "").trim().toLowerCase() === wantedProvider,
    );
    if (exact) return exact;
  }
  return matches.length === 1 ? matches[0] : undefined;
}

export async function loadCatalogSafe(
  getModelCatalog: (() => readonly ModelInfoLike[] | Promise<readonly ModelInfoLike[]>) | undefined,
): Promise<ModelInfoLike[]> {
  if (typeof getModelCatalog !== "function") return [];
  try {
    const catalog = await getModelCatalog();
    if (!Array.isArray(catalog)) return [];
    return catalog.filter((entry) => isRecord(entry));
  } catch {
    return [];
  }
}

interface SessionModeState {
  mode?: string;
  explicit?: string;
}

export async function readSessionState(
  effortState: DelegationEffortStateLike,
  sessionID: string,
): Promise<SessionModeState> {
  try {
    let mode: string | undefined;
    if (typeof effortState.getEffort === "function") {
      mode = await effortState.getEffort(sessionID);
    } else if (typeof effortState.getMode === "function") {
      mode = effortState.getMode(sessionID);
    } else if (typeof effortState.getEffortSync === "function") {
      mode = effortState.getEffortSync(sessionID);
    }
    let explicit: string | undefined;
    if (typeof effortState.getExplicitEffort === "function") {
      explicit = await effortState.getExplicitEffort(sessionID);
    } else if (typeof effortState.getExplicitEffortSync === "function") {
      explicit = effortState.getExplicitEffortSync(sessionID);
    } else {
      // Legacy doubles without explicit-lock accessors keep the old behavior.
      explicit = mode;
    }
    return { mode, explicit };
  } catch {
    return {};
  }
}

function unwrapInfoModel(result: unknown): unknown {
  if (!isRecord(result)) return undefined;
  const data = isRecord(result.data) ? result.data : result;
  return data.model;
}

async function agentModelParts(
  ctx: DelegationContextLike,
  agent: string,
): Promise<ModelRefParts | undefined> {
  const getter = ctx.agent?.get;
  if (typeof getter !== "function" || agent.length === 0) return undefined;
  try {
    let result: unknown = await getter.call(ctx.agent, { agentID: agent });
    if (result === undefined || result === null) {
      // Tolerate host doubles that accept a bare agent id instead of the
      // documented `{ agentID }` input object.
      result = await getter.call(ctx.agent, agent);
    }
    return resolveModelRefParts(unwrapInfoModel(result));
  } catch {
    return undefined;
  }
}

async function sessionModelParts(
  ctx: DelegationContextLike,
  sessionID: string,
): Promise<ModelRefParts | undefined> {
  const getter = ctx.session?.get;
  if (typeof getter !== "function" || sessionID.length === 0) return undefined;
  try {
    const result: unknown = await getter.call(ctx.session, { sessionID });
    return resolveModelRefParts(unwrapInfoModel(result));
  } catch {
    return undefined;
  }
}

export async function resolveTargetBase(
  ctx: DelegationContextLike,
  config: OcStudioConfig | undefined,
  agent: string,
  sessionID: string,
): Promise<ModelRefParts | undefined> {
  const role = agent.length > 0 ? config?.roles?.[agent] : undefined;
  const configured = resolveModelRefParts(role?.model ?? undefined);
  if (configured) return configured;
  // Only the role's configured variant is user-pinned; inherited ones are not.
  const inherited =
    (await agentModelParts(ctx, agent)) ?? (await sessionModelParts(ctx, sessionID));
  return inherited ? withoutVariant(inherited) : undefined;
}

/** Worker telemetry for a delegated call; `effort` is what actually shaped the model. */
export function modelMetadata(
  resolvedModelRef: string | undefined,
  base: ModelRefParts | undefined,
  effort: string | undefined,
  parentId: string | undefined,
): Pick<WorkerTrackingOptions, "model" | "variant" | "effort" | "parentId"> {
  const parsed = resolvedModelRef ? parseModelRef(resolvedModelRef) : undefined;
  const model =
    (parsed ? formatModelRef(parsed.providerID, parsed.modelID) : undefined) ??
    (base ? formatModelRef(base.providerID, base.modelID) : undefined) ??
    resolvedModelRef;
  return {
    ...(model ? { model } : {}),
    ...(parsed?.variant ? { variant: parsed.variant } : {}),
    ...(effort ? { effort } : {}),
    ...(parentId ? { parentId } : {}),
  };
}

export function parentIdOf(input: Record<string, unknown>): string | undefined {
  return stringValue(input.parentID) ?? stringValue(input.parentId);
}

export function effectiveTierForDelegate(
  sessionLock: string | undefined,
  inputEffort: unknown,
  role: RoleConfig | undefined,
  fallbackMode?: string,
): EffortTier {
  if (isEffortTier(sessionLock)) return sessionLock;
  if (isEffortTier(inputEffort)) return inputEffort;
  if (role && isEffortTier(role.defaultEffort)) return role.defaultEffort;
  if (isEffortTier(fallbackMode)) return fallbackMode;
  return "balanced";
}

const UNSAFE_VARIANT = /[\p{Cc}\p{Cf}\s#;]/u;

/** A variant pinned on a model ref, unless it only names the default or is unsafe to emit. */
export function pinnedVariantOf(variant: string | undefined): string | undefined {
  if (!variant || isPersistentVariant(variant) || UNSAFE_VARIANT.test(variant)) return undefined;
  return variant;
}

export function resolveDelegatedModelRef(
  base: ModelRefParts,
  catalog: readonly ModelInfoLike[],
  tier: EffortTier,
  variantsByEffort?: RoleConfig["variantsByEffort"],
): string | undefined {
  const info = findModelInfo(catalog, base);
  const catalogProvider =
    typeof info?.providerID === "string" ? info.providerID.trim() : "";
  const providerID = catalogProvider.length > 0 ? catalogProvider : base.providerID.trim();
  if (providerID.length === 0) return undefined;
  // A variant still present on `base` is pinned and wins over the tier.
  const variant = pinnedVariantOf(base.variant) ?? resolveEffortVariant(info, tier, variantsByEffort);
  return formatModelRef(providerID, base.modelID, variant);
}
