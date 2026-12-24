import type { DoctorDeps, DoctorItem } from "./doctor-types.js";
/** Checks whether compiled dist output exists and is at least as new as all src files. */
export declare function distNeedsRebuild(deps: DoctorDeps, packageRoot?: string): boolean;
/** Probes git checkout state and dist freshness for the explicit-only repo-update target. */
export declare function probeRepoUpdate(deps: DoctorDeps): Promise<DoctorItem>;
//# sourceMappingURL=doctor-repo-probe.d.ts.map