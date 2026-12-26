import type { EffortMode, VariantsByEffort } from "../config.js";
import type { DoctorApplyAction, DoctorDeps, DoctorItem, DoctorScope } from "./doctor-types.js";
/** One role entry loaded declaratively from the bundled recommended preset. */
export interface OcStudioModelsPresetRole {
    model: string;
    defaultEffort: EffortMode;
    variantsByEffort?: VariantsByEffort;
}
/** Declarative recommended role model and variant preset. */
export interface OcStudioModelsPreset {
    global?: Record<string, unknown>;
    roles: Record<string, OcStudioModelsPresetRole>;
}
/**
 * The one `oc-studio.json` a doctor write targets. Both layers pick the file `loadConfig`
 * reads, so a legacy `%APPDATA%` or root project file is never shadowed.
 */
export declare function studioConfigPath(deps: DoctorDeps, layer: "global" | "project"): string;
/** Without a `global` object the loader reads top-level settings; adding one would silence them. */
export declare function isFlatConfigDoc(doc: Record<string, unknown>): boolean;
/** Loads the recommended preset declaratively from the package examples directory. */
export declare function loadOcStudioModelsPreset(deps: DoctorDeps): OcStudioModelsPreset | undefined;
/** Probes whether catalog-verified recommended role model presets can be suggested. */
export declare function probeOcStudioModels(deps: DoctorDeps, scope?: DoctorScope): Promise<DoctorItem>;
/** Refuses a project target reached through a symlink, including one that stays inside the workspace. */
export declare function unsafeProjectTarget(deps: DoctorDeps, scope: DoctorScope, targetPath: string): DoctorApplyAction | undefined;
type TargetDocumentResult = {
    ok: true;
    doc: Record<string, unknown>;
} | {
    ok: false;
    action: DoctorApplyAction;
};
export declare function readTargetDocument(deps: DoctorDeps, targetPath: string): TargetDocumentResult;
/** Applies catalog-verified recommended role model presets to the target config file. */
export declare function applyOcStudioModels(deps: DoctorDeps, scope?: DoctorScope): Promise<DoctorApplyAction>;
export {};
//# sourceMappingURL=doctor-models.d.ts.map