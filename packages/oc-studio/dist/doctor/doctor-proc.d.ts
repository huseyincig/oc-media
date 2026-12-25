import type { DoctorExec, DoctorExecOptions, DoctorExecResult } from "./doctor-types.js";
export declare const MAX_CAPTURE_CHARS = 4096;
export declare const DEFAULT_TIMEOUT_MS = 15000;
/** Environment keys whose values must never reach child tool processes. */
export declare const SECRET_ENV_PATTERN: RegExp;
export interface RunCaptureOptions extends DoctorExecOptions {
    platform?: NodeJS.Platform;
}
export interface SpawnInvocation {
    file: string;
    args: string[];
    windowsVerbatimArguments?: boolean;
}
export interface FindOnPathOptions {
    platform?: NodeJS.Platform;
    env?: NodeJS.ProcessEnv;
    existsSync?: (candidatePath: string) => boolean;
    exec?: DoctorExec;
    signal?: AbortSignal;
    includeWindowsRegistryRefresh?: boolean;
    extraDirs?: string[];
}
export type StreamCallback = (stream: "stdout" | "stderr", text: string) => void;
/** Returns a copy of the environment with secret-looking variables removed. */
export declare function scrubSecretEnv(env?: NodeJS.ProcessEnv): NodeJS.ProcessEnv;
/** Drops variables that can inject code or configuration into package installers. */
export declare function scrubInstallerEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv;
/** Case-insensitive environment lookup (Windows commonly exposes `Path` rather than `PATH`). */
export declare function getEnvValue(env: NodeJS.ProcessEnv, name: string): string | undefined;
/**
 * Resolves a trusted Windows system executable beneath `SystemRoot` using an
 * absolute, non-traversing path and `existsSync` validation. Never returns a
 * bare executable name or a relative/unvalidated path.
 */
export declare function resolveWindowsSystemBinary(relativeParts: readonly string[], options?: {
    env?: NodeJS.ProcessEnv;
    existsSync?: (candidatePath: string) => boolean;
}): string | undefined;
/**
 * Builds a safe `ComSpec /d /s /c` invocation for Windows `.cmd`/`.bat` shims.
 * Arguments are rejected when they contain quoting or cmd.exe metacharacters so
 * no untrusted string can escape the shim's argument list.
 */
export declare function buildWindowsShimInvocation(file: string, args: readonly string[], env?: NodeJS.ProcessEnv): SpawnInvocation;
/** Synchronous PATH lookup used to turn extensionless commands into Windows shims. */
export declare function resolveCommandOnPathSync(command: string, options?: {
    platform?: NodeJS.Platform;
    env?: NodeJS.ProcessEnv;
    existsSync?: (path: string) => boolean;
    extraDirs?: string[];
}): string | undefined;
export declare function expandWindowsEnv(value: string, env: NodeJS.ProcessEnv): string;
/** Queries Windows HKCU/HKLM Path values so freshly installed tools appear without restarting OpenCode. */
export declare function refreshWindowsPathDirs(exec: DoctorExec, env?: NodeJS.ProcessEnv, signal?: AbortSignal): Promise<string[]>;
/**
 * Finds an executable on PATH. On Windows it also refreshes PATH from the
 * registry and probes PATHEXT variants, so newly winget-installed tools are
 * found without restarting OpenCode.
 */
export declare function findOnPath(command: string, options?: FindOnPathOptions): Promise<string | undefined>;
/** Runs a subprocess without a shell, abort/timeout support, scrubbed env, and bounded tail capture. */
export declare function runCapture(file: string, args: readonly string[], options?: RunCaptureOptions): Promise<DoctorExecResult>;
/** Same safety contract as {@link runCapture}, also forwarding live output chunks to `onStream`. */
export declare function runStream(file: string, args: readonly string[], options: RunCaptureOptions, onStream: StreamCallback): Promise<DoctorExecResult>;
//# sourceMappingURL=doctor-proc.d.ts.map