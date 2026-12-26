import type { VersionParts } from "./doctor-probe-helper.js";
import type { DoctorApplyAction, DoctorDeps, DoctorItem } from "./doctor-types.js";
import type { DoctorInstallStep } from "./doctor-install-catalog.js";
export { REALESRGAN_RELEASE_SHA256, verifyAndExtractRealesrganZip } from "./doctor-realesrgan-zip.js";
export declare const REALESRGAN_RELEASE_PAGE_URL: string;
export declare const REALESRGAN_RELEASE_URLS: Partial<Record<NodeJS.Platform, string>>;
/** Parses yt-dlp calendar or semver output such as `2026.03.17` into normalized parts. */
export declare const parseYtDlpVersion: (output: string) => VersionParts | undefined;
/** Probes the yt-dlp CLI (calendar versions or semver). */
export declare function probeYtDlp(deps: DoctorDeps): Promise<DoctorItem>;
/** Returns the managed Real-ESRGAN NCNN Vulkan tools directory for the current platform. */
export declare function realesrganInstallDir(deps: DoctorDeps): string;
/** Probes Real-ESRGAN NCNN Vulkan, accepting its non-zero `-h` usage exit status. */
export declare function probeRealesrgan(deps: DoctorDeps): Promise<DoctorItem>;
/** Returns the isolated venv directory for rembg. */
export declare function rembgVenvDir(deps: DoctorDeps): string;
/** Returns the isolated venv directory for Edge TTS. */
export declare function edgeTtsVenvDir(deps: DoctorDeps): string;
/** Probes rembg, preferring the managed isolated venv binary. */
export declare function probeRembg(deps: DoctorDeps): Promise<DoctorItem>;
/** Probes Edge TTS, preferring EDGE_TTS_BIN and its isolated venv binary before PATH/uv locations. */
export declare function probeEdgeTts(deps: DoctorDeps): Promise<DoctorItem>;
/** Plans a user-local uv or pipx tool install for one package spec. */
export declare function planUvPipxToolInstall(deps: DoctorDeps, spec: string, quoteManual?: boolean | string, onlyBinaryPackages?: readonly string[]): Promise<{
    steps: DoctorInstallStep[];
    manualCommand: string;
} | undefined>;
/** Plans an isolated Python tool install via uv, pipx, or a dedicated venv (never global pip). */
export declare function planIsolatedPythonToolInstall(deps: DoctorDeps, spec: string, venvDir: string, quoteManual?: boolean | string, onlyBinaryPackages?: readonly string[]): Promise<{
    steps: DoctorInstallStep[];
    manualCommand: string;
}>;
/** Plans an isolated rembg install via uv, pipx, or a dedicated Python venv (never global pip). */
export declare function planRembgInstall(deps: DoctorDeps): Promise<{
    steps: DoctorInstallStep[];
    manualCommand: string;
}>;
/** Plans an isolated Edge TTS install via uv, pipx, or a dedicated Python venv (never global pip). */
export declare function planEdgeTtsInstall(deps: DoctorDeps): Promise<{
    steps: DoctorInstallStep[];
    manualCommand: string;
}>;
/** Installs Edge TTS in an isolated uv/pipx/venv environment (zero GPU, no local model weights). */
export declare function installEdgeTts(deps: DoctorDeps, signal?: AbortSignal): Promise<DoctorApplyAction>;
/** Verifies, extracts, and links a Real-ESRGAN ZIP; optional digest is for internal tests only. */
export declare function extractAndInstallRealesrgan(deps: DoctorDeps, zip: Buffer, expectedSha256?: string): DoctorApplyAction;
/** Downloads, hash-verifies, and extracts the official Real-ESRGAN NCNN Vulkan archive. */
export declare function applyRealesrganInstall(deps: DoctorDeps, signal?: AbortSignal): Promise<DoctorApplyAction>;
//# sourceMappingURL=doctor-local-tools.d.ts.map