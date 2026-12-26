import type { VariantsByEffort } from "./config.js";
/** Reserved id of the hidden council seat agent; never a configurable role. */
export declare const CREATIVE_LAB_SEAT_ID = "creative-lab-seat";
/** Optional `global.creativeLab` settings. */
export interface CreativeLabConfig {
    /** Council model pool; when non-empty it replaces the pool derived from the roles. */
    models?: string[];
    /** Per-tier seat variants, keyed by lowercase `provider/model`. */
    variantsByModel?: Record<string, VariantsByEffort>;
}
/** Merges one raw layer onto `base`; invalid input warns and is skipped. */
export declare function normalizeCreativeLabConfig(raw: unknown, base?: CreativeLabConfig, warnings?: string[], label?: string): CreativeLabConfig;
//# sourceMappingURL=creative-lab-config.d.ts.map