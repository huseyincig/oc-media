import { posix, win32 } from "node:path";
import type { DoctorInstallStep } from "./doctor-install-catalog.js";
import type { DoctorApplyAction, DoctorDeps, DoctorExecResult, DoctorItem } from "./doctor-types.js";
export declare const TESSERACT_LANGS: readonly ["tur", "deu", "eng"];
export declare const TESSDATA_FAST_BASE_URL: string;
export declare const TESSDATA_SHA256: Readonly<Record<(typeof TESSERACT_LANGS)[number], string>>;
export declare const TESSDATA_HOST = "raw.githubusercontent.com";
export declare const MAX_TESSDATA_BYTES: number;
export declare const EMA_TORCH_SPEC: string;
export declare const PYTORCH_CPU_INDEX_URL = "https://download.pytorch.org/whl/cpu";
export declare const ANTV_INFOGRAPHIC_VERSION: string;
export declare function basePathApi(platform: NodeJS.Platform, base: string): typeof posix | typeof win32;
/** Managed per-user oc-studio data directory. */
export declare function ocStudioUserDataDir(deps: DoctorDeps): string;
export declare function inDataDir(deps: DoctorDeps, ...parts: string[]): string;
export declare const tessdataUserDir: (deps: DoctorDeps) => string;
export declare const emaLightningVenvDir: (deps: DoctorDeps) => string;
export declare function run(deps: DoctorDeps, file: string, args: string[], timeoutMs: number, cwd?: string): Promise<DoctorExecResult | undefined>;
export interface TesseractState {
    path?: string;
    version?: string;
    systemLangs: string[];
    userLangs: string[];
    /** Required languages that no single tessdata directory can currently serve. */
    missingLangs: string[];
    /** True when the managed user tessdata directory must be passed with `--tessdata-dir`. */
    useUserDir: boolean;
}
export declare function inspectTesseract(deps: DoctorDeps): Promise<TesseractState>;
/** Optional items stay `ok` so they never fail the report; `fixable` marks them installable. */
export declare function optionalItem(target: "tesseract" | "ema-lightning" | "seslen-tts" | "cmudict" | "antv-infographic", fields: Pick<DoctorItem, "summary" | "fixable"> & Partial<DoctorItem>): DoctorItem;
export declare function probeTesseract(deps: DoctorDeps): Promise<DoctorItem>;
export interface AntvInfographicInstall {
    dir: string;
    version: string;
}
export declare function findAntvInfographic(deps: DoctorDeps): AntvInfographicInstall | undefined;
/** The detected module directory, or the managed install location when absent. */
export declare function antvInfographicModulePath(deps: DoctorDeps): string;
export declare function probeAntvInfographic(deps: DoctorDeps): Promise<DoctorItem>;
/** Plans the pinned, script-free install into the managed npm prefix. */
export declare function planAntvInfographicInstall(deps: DoctorDeps): {
    steps: DoctorInstallStep[];
    manualCommand: string;
};
/**
 * Downloads the required tessdata_fast models into the managed directory (atomic, size capped,
 * SHA-256 verified). `expected` is overridable for tests only.
 */
export declare function downloadTessdata(deps: DoctorDeps, signal?: AbortSignal, expected?: typeof TESSDATA_SHA256): Promise<string[]>;
/** Adds Windows language models when the system tessdata cannot serve the required ones. */
export declare function completeWindowsTesseract(deps: DoctorDeps, signal?: AbortSignal): Promise<DoctorApplyAction>;
export declare function probeEmaLightning(deps: DoctorDeps): Promise<DoctorItem>;
/** Finds a Python 3.11 to 3.14 interpreter (the `py` launcher is included on Windows). */
export declare function findVenvPython(deps: DoctorDeps): Promise<{
    file: string;
    prefix: string[];
} | undefined>;
/** Plans the isolated CPU-only venv; torch is installed first so no CUDA wheel is pulled. */
export declare function planEmaLightningInstall(deps: DoctorDeps): Promise<{
    steps: DoctorInstallStep[];
    manualCommand: string;
}>;
//# sourceMappingURL=doctor-optional-tools.d.ts.map