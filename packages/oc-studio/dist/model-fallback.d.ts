/** Single-hop role model fallback: cooldowns, eligibility and selection. */
import type { FallbackConfig, OcStudioConfig, RoleConfig, VariantsByEffort } from "./config.js";
import type { ModelRefParts } from "./delegation-models.js";
import type { FailureClass } from "./failure-classifier.js";
import type { ModelInfoLike } from "./variants.js";
export declare const MAX_MODEL_COOLDOWNS = 16;
/** Lowercased `provider/model` identity used for cooldowns and comparisons. */
export declare function modelKey(providerID: string, modelID: string): string;
/** Bounded per-setup memory of models to avoid; entries expire lazily, without timers. */
export declare class ModelCooldownStore {
    private readonly now;
    private readonly until;
    constructor(now?: () => number);
    isCooling(key: string): boolean;
    /** An active cooldown is never extended, so repeated failures cannot pin a model out. */
    mark(key: string, durationMs: number): void;
}
/** How long to avoid a model after a failure; undefined means the failure must not fall back. */
export declare function cooldownDurationFor(failureClass: FailureClass, { attempt, retryAfterMs, config }: {
    attempt: number;
    retryAfterMs?: number | undefined;
    config?: FallbackConfig | undefined;
}): number | undefined;
/**
 * Cools a role's primary after a failed delegated run, so the next one takes the fallback.
 * Does nothing unless `ran` is that primary: a failing fallback must not count against it.
 */
export declare function coolRolePrimary(config: OcStudioConfig | undefined, cooldowns: ModelCooldownStore | undefined, { agent, ran, failureClass }: {
    agent: string;
    ran: string | undefined;
    failureClass: FailureClass;
}): void;
/** Exact provider and model id match; an id offered by another provider does not count. */
export declare function hasExactCatalogModel(catalog: readonly ModelInfoLike[], providerID: string, modelID: string): boolean;
export interface RoleModelSelection {
    base: ModelRefParts;
    /** The map belonging to `base`; a fallback never inherits the primary's. */
    variantsByEffort: VariantsByEffort | undefined;
    usedFallback: boolean;
}
/** The model a role should run on now; undefined when the role configures none. */
export declare function selectRoleModel(role: RoleConfig | undefined, catalog: readonly ModelInfoLike[], cooldowns?: ModelCooldownStore): RoleModelSelection | undefined;
/** The variant map for the model a session runs; unrelated models keep the role's map. */
export declare function variantsMapForModel(role: RoleConfig, active: {
    providerID: string;
    modelID: string;
}): VariantsByEffort | undefined;
//# sourceMappingURL=model-fallback.d.ts.map