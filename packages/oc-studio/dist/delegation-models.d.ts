import type { EffortTier, OcStudioConfig, RoleConfig } from "./config.js";
import type { ModelInfoLike } from "./variants.js";
import type { DelegationContextLike, DelegationEffortStateLike } from "./delegation.js";
/** A resolved base model reference without any variant suffix. */
export interface ModelRefParts {
    providerID: string;
    modelID: string;
}
/**
 * Extracts provider and model ids from a model reference given either as a
 * `provider/model#variant` string or as a host-style model object. The
 * variant is intentionally dropped here: callers re-derive a catalog-verified
 * variant for the effective effort tier.
 */
export declare function resolveModelRefParts(value: unknown): ModelRefParts | undefined;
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
export declare function effectiveTierForDelegate(sessionLock: string | undefined, inputEffort: unknown, role: RoleConfig | undefined, fallbackMode?: string): EffortTier;
export declare function resolveDelegatedModelRef(base: ModelRefParts, catalog: readonly ModelInfoLike[], tier: EffortTier, variantsByEffort?: RoleConfig["variantsByEffort"]): string | undefined;
export {};
//# sourceMappingURL=delegation-models.d.ts.map