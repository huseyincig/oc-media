import type { DoctorInstallStep } from "./doctor-install-catalog.js";
import type { DoctorApplyAction, DoctorDeps } from "./doctor-types.js";
/** Plans an isolated PySceneDetect install via uv, pipx, or a dedicated venv (never global pip). */
export declare function planScenedetectInstall(deps: DoctorDeps): Promise<{
    steps: DoctorInstallStep[];
    manualCommand: string;
}>;
/** Verifies Node.js >= 24 and plans the global MakeMyClip Editor CLI install. */
export declare function planMakeMyClipInstall(deps: DoctorDeps): Promise<{
    steps: DoctorInstallStep[];
    manualCommand: string;
}>;
/** Plans the upstream MakeMyClip skill install, or reports bundled package skills already ready. */
export declare function planMakeMyClipSkillsInstall(deps: DoctorDeps): Promise<{
    steps: DoctorInstallStep[];
    manualCommand: string;
}>;
/** Best-effort links the managed npm `clip` binary into `~/.local/bin` on POSIX. */
export declare function linkManagedMakeMyClip(deps: DoctorDeps): void;
export declare function installWhisperTar(deps: DoctorDeps, archive: Buffer, destDir: string, manual: string, activeSignal: AbortSignal | undefined): DoctorApplyAction;
/** Installs Whisper.cpp: Homebrew on macOS, pinned official archives on Linux/Windows. */
export declare function applyWhisperCppInstall(deps: DoctorDeps, signal?: AbortSignal): Promise<DoctorApplyAction>;
/** Downloads, SHA-256 verifies, and atomically installs ggml-small.bin into the central cache. */
export declare function applyWhisperModelInstall(deps: DoctorDeps, signal?: AbortSignal): Promise<DoctorApplyAction>;
//# sourceMappingURL=doctor-video-install.d.ts.map