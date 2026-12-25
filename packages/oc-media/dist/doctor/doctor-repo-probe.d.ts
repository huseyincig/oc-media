import type { DoctorDeps, DoctorItem } from "./doctor-types.js";
/** Lists workspace package roots whose dist output is missing or older than src. */
export declare function staleWorkspacePackages(deps: DoctorDeps, packageRoot?: string): string[];
/** Checks whether compiled dist output exists and is at least as new as all src files across workspace packages. */
export declare function distNeedsRebuild(deps: DoctorDeps, packageRoot?: string): boolean;
/** Probes git checkout state and dist freshness for the explicit-only repo-update target. */
export declare function probeRepoUpdate(deps: DoctorDeps): Promise<DoctorItem>;
//# sourceMappingURL=doctor-repo-probe.d.ts.map