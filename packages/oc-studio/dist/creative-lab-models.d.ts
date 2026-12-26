/** Pure council model pool rules. */
import type { OcStudioConfig } from "./config.js";
import type { ModelInfoLike } from "./variants.js";
/** Identity of a model for council purposes: lowercased `provider/model`, no variant. */
export declare function bareModelKey(ref: string): string;
/** Enabled roles plus the configured director. */
export declare function councilRoleIds(config: OcStudioConfig): string[];
/**
 * A non-empty `global.creativeLab.models` wins, in user order. Otherwise each
 * council role contributes its configured model, else its native agent model,
 * without the variant. Inherited session models are not counted.
 */
export declare function buildCouncilPool(config: OcStudioConfig, native: ReadonlyMap<string, string | null | undefined>): string[];
/** Pool entries the catalog offers under exactly that provider and model id. */
export declare function usableCouncilPool(pool: readonly string[], catalog: readonly ModelInfoLike[]): string[];
/** One-line, cache-stable pool listing for the `oc_delegate` description. */
export declare function formatCouncilSummary(pool: readonly string[]): string;
//# sourceMappingURL=creative-lab-models.d.ts.map