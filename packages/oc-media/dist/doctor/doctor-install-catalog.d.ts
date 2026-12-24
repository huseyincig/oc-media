import type { DoctorDeps, DoctorTargetId } from "./doctor-types.js";
export interface DoctorInstallStep {
    file: string;
    args: string[];
    timeoutMs: number;
    cwd?: string;
}
export interface DoctorInstallPlan {
    target: DoctorTargetId;
    kind: "command" | "internal" | "git";
    steps: DoctorInstallStep[];
    manualCommand: string;
}
/** Single-source per-OS silent installer catalog. */
export declare function planInstallTarget(target: DoctorTargetId, deps: DoctorDeps): Promise<DoctorInstallPlan>;
//# sourceMappingURL=doctor-install-catalog.d.ts.map