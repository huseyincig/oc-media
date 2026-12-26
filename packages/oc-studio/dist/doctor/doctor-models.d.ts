import type { DoctorApplyAction, DoctorDeps, DoctorItem, DoctorScope } from "./doctor-types.js";
export { loadOcStudioModelsPreset } from "./doctor-models-preset.js";
export type { OcStudioModelsPreset, OcStudioModelsPresetRole } from "./doctor-models-preset.js";
/**
 * The one `oc-studio.json` a doctor write targets. Both layers pick the file `loadConfig`
 * reads, so a legacy `%APPDATA%` or root project file is never shadowed.
 */
export declare function studioConfigPath(deps: DoctorDeps, layer: "global" | "project"): string;
/** Without a `global` object the loader reads top-level settings; adding one would silence them. */
export declare function isFlatConfigDoc(doc: Record<string, unknown>): boolean;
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
//# sourceMappingURL=doctor-models.d.ts.map