import type { EffortTier, OcStudioConfig, RoleConfig } from "./config.js";
import type { ModelInfoLike } from "./variants.js";
import type { DelegationContextLike, DelegationEffortStateLike } from "./delegation.js";
import type { WorkerTrackingOptions } from "./delegation-workers-model.js";
/** A resolved model reference, keeping any variant it was written with. */
export interface ModelRefParts {
    providerID: string;
    modelID: string;
    variant?: string;
}
/**
 * Extracts provider and model ids from a model reference given either as a
 * `provider/model#variant` string or as a host-style model object.
 */
export declare function resolveModelRefParts(value: unknown): ModelRefParts | undefined;
/** Drops the variant so it is re-derived for the effective effort tier. */
export declare function withoutVariant({ providerID, modelID }: ModelRefParts): ModelRefParts;
/**
 * Finds the catalog entry for a base model reference, matching on provider
 * first and falling back to a model-id-only match only when exactly one
 * catalog entry carries that model id. Ambiguous or missing matches return
 * undefined so callers never silently switch providers.
 */
export declare function findModelInfo(catalog: readonly ModelInfoLike[], base: ModelRefParts): ModelInfoLike | undefined;
export declare function loadCatalogSafe(getModelCatalog: (() => readonly ModelInfoLike[] | Promise<readonly ModelInfoLike[]>) | undefined): Promise<ModelInfoLike[]>;
interface SessionModeState {
    mode?: string;
    explicit?: string;
}
export declare function readSessionState(effortState: DelegationEffortStateLike, sessionID: string): Promise<SessionModeState>;
export declare function resolveTargetBase(ctx: DelegationContextLike, config: OcStudioConfig | undefined, agent: string, sessionID: string): Promise<ModelRefParts | undefined>;
/** Worker telemetry for a delegated call; `effort` is what actually shaped the model. */
export declare function modelMetadata(resolvedModelRef: string | undefined, base: ModelRefParts | undefined, effort: string | undefined, parentId: string | undefined): Pick<WorkerTrackingOptions, "model" | "variant" | "effort" | "parentId">;
export declare function parentIdOf(input: Record<string, unknown>): string | undefined;
export declare function effectiveTierForDelegate(sessionLock: string | undefined, inputEffort: unknown, role: RoleConfig | undefined, fallbackMode?: string): EffortTier;
/** A variant pinned on a model ref, unless it only names the default or is unsafe to emit. */
export declare function pinnedVariantOf(variant: string | undefined): string | undefined;
export declare function resolveDelegatedModelRef(base: ModelRefParts, catalog: readonly ModelInfoLike[], tier: EffortTier, variantsByEffort?: RoleConfig["variantsByEffort"]): string | undefined;
export {};
//# sourceMappingURL=delegation-models.d.ts.map