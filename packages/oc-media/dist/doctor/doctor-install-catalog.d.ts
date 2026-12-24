import type { DoctorDeps, DoctorTargetId } from "./doctor-types.js";
export interface DoctorInstallStep {
    file: string;
    args: string[];
    timeoutMs: number;
    cwd?: string;
    env?: NodeJS.ProcessEnv;
    onceKey?: string;
}
export interface DoctorInstallPlan {
    target: DoctorTargetId;
    kind: "command" | "internal" | "git";
    steps: DoctorInstallStep[];
    manualCommand: string;
}
export declare const FLATHUB_REPO_URL = "https://flathub.org/repo/flathub.flatpakrepo";
/** Plans the native Linux package-manager fallback for a target, when available. */
export declare function planNativeLinuxFallback(target: DoctorTargetId, deps: DoctorDeps): Promise<DoctorInstallPlan | undefined>;
/** Single-source per-OS silent installer catalog. */
export declare function planInstallTarget(target: DoctorTargetId, deps: DoctorDeps): Promise<DoctorInstallPlan>;
//# sourceMappingURL=doctor-install-catalog.d.ts.map