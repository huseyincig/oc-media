import type { DoctorApplyResult, DoctorDeps, DoctorScope } from "./doctor-types.js";
export { planInstallTarget } from "./doctor-install-catalog.js";
export type { DoctorInstallPlan, DoctorInstallStep } from "./doctor-install-catalog.js";
export interface DoctorApplyOptions {
    confirm?: boolean;
    targets: readonly string[];
    scope?: DoctorScope;
    signal?: AbortSignal;
}
/** Applies install/fix targets sequentially, re-probing before and after. */
export declare function applyDoctor(deps: DoctorDeps, options: DoctorApplyOptions): Promise<DoctorApplyResult>;
//# sourceMappingURL=doctor-installers.d.ts.map