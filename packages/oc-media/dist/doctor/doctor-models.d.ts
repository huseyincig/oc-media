import type { EffortMode, VariantsByEffort } from "../config.js";
import type { DoctorApplyAction, DoctorDeps, DoctorItem, DoctorScope } from "./doctor-types.js";
/** One role entry loaded declaratively from the bundled recommended preset. */
export interface OcMediaModelsPresetRole {
    model: string;
    defaultEffort: EffortMode;
    variantsByEffort?: VariantsByEffort;
}
/** Declarative recommended role model and variant preset. */
export interface OcMediaModelsPreset {
    global?: Record<string, unknown>;
    roles: Record<string, OcMediaModelsPresetRole>;
}
/** Loads the recommended preset declaratively from the package examples directory. */
export declare function loadOcMediaModelsPreset(deps: DoctorDeps): OcMediaModelsPreset | undefined;
/** Probes whether catalog-verified recommended role model presets can be suggested. */
export declare function probeOcMediaModels(deps: DoctorDeps, scope?: DoctorScope): Promise<DoctorItem>;
/** Applies catalog-verified recommended role model presets to the target config file. */
export declare function applyOcMediaModels(deps: DoctorDeps, scope?: DoctorScope): Promise<DoctorApplyAction>;
//# sourceMappingURL=doctor-models.d.ts.map