import type { EffortMode, EffortTier, VariantsByEffort } from "./config.js";
/** Minimal structural view of a model used for variant resolution. */
export interface ModelInfoLike {
    id?: string;
    modelID?: string;
    providerID?: string;
    variants?: readonly (string | {
        id?: string;
        name?: string;
    })[] | Record<string, unknown> | null;
    variantIds?: readonly string[];
    availableVariants?: readonly (string | {
        id?: string;
    })[];
    experimental?: {
        defaultVariant?: string | null;
    } | null;
}
/** A parsed `provider/model#variant` reference. */
export interface ParsedModelRef {
    providerID: string;
    modelID: string;
    variant?: string;
}
/** Structural context accepted by {@link loadModelCatalog}. */
export interface ModelCatalogContextLike {
    model?: {
        list?: unknown;
    } | null;
    list?: unknown;
}
/** Returns true for the reserved persistent variant, which is never selected. */
export declare function isPersistentVariant(value: string | undefined | null): boolean;
/**
 * Collects the variant ids actually advertised by a model. Accepts arrays of
 * strings or `{ id }` objects, records keyed by variant id, and defensive
 * alias fields. Unknown shapes simply yield an empty list.
 */
export declare function getAvailableVariantIds(modelInfo: ModelInfoLike | null | undefined): string[];
/**
 * Resolves the model variant for an effort tier.
 *
 * A valid custom mapping wins first. Otherwise a deterministic ladder is used:
 * `low` prefers low/minimal/none, `balanced` prefers medium then the model's
 * non-persistent experimental default, and `deep` prefers
 * max/xhigh/high/thinking. The reserved `persistent` variant is strictly
 * excluded and variants are never invented when a model does not list them.
 */
export declare function resolveVariantForModel(modelInfo: ModelInfoLike | null | undefined, tier: EffortTier | EffortMode | string, customMap?: VariantsByEffort | Partial<Record<string, string>> | null): string | undefined;
/**
 * {@link resolveVariantForModel} for request shaping: an advertised custom
 * mapping wins, then on/off style models follow the tier (`low` is off), and
 * everything else uses the ladders.
 */
export declare function resolveEffortVariant(modelInfo: ModelInfoLike | null | undefined, tier: EffortTier | EffortMode | string, customMap?: VariantsByEffort | Partial<Record<string, string>> | null): string | undefined;
/**
 * Parses a model reference in `provider/model#variant` form. The model id may
 * itself contain slashes; only the first slash separates the provider.
 */
export declare function parseModelRef(raw: string | null | undefined): ParsedModelRef | undefined;
/** Formats a model reference as `provider/model#variant` (variant optional). */
export declare function formatModelRef(providerID: string, modelID: string, variant?: string | null): string;
/**
 * Loads the model catalog through `ctx.model.list()`, defensively handling an
 * array response, a `{ data }` envelope, and a record payload. Failures and
 * unexpected shapes resolve to an empty catalog instead of throwing. Results
 * are cached per model/context instance for 5 seconds with in-flight
 * deduplication so concurrent callers share one host round-trip.
 */
export declare function loadModelCatalog(ctx: ModelCatalogContextLike | null | undefined): Promise<ModelInfoLike[]>;
//# sourceMappingURL=variants.d.ts.map