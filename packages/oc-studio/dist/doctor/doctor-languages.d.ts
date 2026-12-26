import type { DoctorDeps, DoctorScope } from "./doctor-types.js";
export interface SavedProductionLanguages {
    status: "saved" | "unchanged";
    path: string;
    languages: string[];
    /** What a fresh load resolves; differs when a project file or plugin option overrides the save. */
    effective: string[];
}
/** Loads from disk on every call: the plugin's cached config is stale right after a save. */
export declare function readProductionLanguages(deps: DoctorDeps): string[] | undefined;
export declare function saveProductionLanguages(deps: DoctorDeps, scope: DoctorScope, languages: string[]): SavedProductionLanguages;
//# sourceMappingURL=doctor-languages.d.ts.map