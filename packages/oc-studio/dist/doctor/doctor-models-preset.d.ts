import type { EffortMode, RoleFallback, VariantsByEffort } from "../config.js";
import type { CreativeLabConfig } from "../creative-lab-config.js";
import type { ModelInfoLike } from "../variants.js";
import type { DoctorDeps } from "./doctor-types.js";
/** One role entry loaded declaratively from the bundled recommended preset. */
export interface OcStudioModelsPresetRole {
    model: string;
    defaultEffort: EffortMode;
    variantsByEffort?: VariantsByEffort;
    fallback?: RoleFallback;
}
/** Declarative recommended role model and variant preset. */
export interface OcStudioModelsPreset {
    /** Plain global settings; the Creative Lab is kept apart because it needs catalog filtering. */
    global?: Record<string, unknown>;
    creativeLab?: CreativeLabConfig;
    roles: Record<string, OcStudioModelsPresetRole>;
}
export interface ResolvedPresetRole extends OcStudioModelsPresetRole {
    roleId: string;
}
/** Loads the recommended preset declaratively from the package examples directory. */
export declare function loadOcStudioModelsPreset(deps: DoctorDeps): OcStudioModelsPreset | undefined;
export declare function loadLiveCatalog(deps: DoctorDeps): Promise<ModelInfoLike[]>;
/** Undefined when the primary is unavailable; a fallback never stands in for it. */
export declare function resolvePresetRole(roleId: string, role: OcStudioModelsPresetRole, catalog: readonly ModelInfoLike[]): ResolvedPresetRole | undefined;
export declare function resolvePresetCreativeLab(lab: CreativeLabConfig | undefined, catalog: readonly ModelInfoLike[]): CreativeLabConfig | undefined;
export declare function formatPresetRole(entry: ResolvedPresetRole): string;
//# sourceMappingURL=doctor-models-preset.d.ts.map