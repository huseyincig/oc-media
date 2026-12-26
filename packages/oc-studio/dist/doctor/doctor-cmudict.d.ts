import type { DoctorApplyAction, DoctorDeps, DoctorItem } from "./doctor-types.js";
import { upstream } from "./upstream-manifest.js";
type CmudictAssets = typeof upstream.cmudict.assets;
export declare const cmudictPath: (deps: DoctorDeps) => string;
export declare const cmudictLicensePath: (deps: DoctorDeps) => string;
/** `assets` is overridable for tests only. */
export declare function probeCmudict(deps: DoctorDeps, assets?: CmudictAssets): DoctorItem;
/** Installs the license before the dictionary, so a valid dictionary implies its license is present. */
export declare function applyCmudictInstall(deps: DoctorDeps, signal?: AbortSignal, assets?: CmudictAssets): Promise<DoctorApplyAction>;
export {};
//# sourceMappingURL=doctor-cmudict.d.ts.map