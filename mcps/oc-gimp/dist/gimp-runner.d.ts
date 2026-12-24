/** Headless batch execution and GUI launch for oc-gimp (zero runtime dependencies). */
import { spawn } from "node:child_process";
import type { GimpBatchJob, GimpBinary, GimpJobResult } from "./types.js";
export interface GimpCommandInvocation {
    command: string;
    args: string[];
    cwd?: string;
    env: NodeJS.ProcessEnv;
    timeoutMs: number;
    shell: false;
    windowsHide: true;
    platform: NodeJS.Platform;
    signal?: AbortSignal;
    stdin: string;
    input?: string;
}
export interface GimpCommandResult {
    exitCode: number | null;
    signal?: NodeJS.Signals | null;
    stdout: string;
    stderr: string;
    timedOut?: boolean;
    truncated?: boolean;
    errorCode?: string;
    errorMessage?: string;
}
export type GimpCommandExecutor = (invocation: GimpCommandInvocation) => GimpCommandResult | Promise<GimpCommandResult>;
export interface GimpRunOptions {
    timeoutMs?: number;
    cwd?: string;
    env?: NodeJS.ProcessEnv;
    executor?: GimpCommandExecutor;
    signal?: AbortSignal;
    script?: string;
}
export interface LaunchGimpGuiOptions {
    filePath?: string;
    path?: string;
    args?: string[];
    env?: NodeJS.ProcessEnv;
    spawnImpl?: typeof spawn;
}
export interface LaunchGimpGuiResult {
    ok: boolean;
    pid?: number;
    error?: string;
    command?: string;
    args?: string[];
}
export interface GimpRunnerErrorDetails {
    exitCode?: number | null;
    stdout?: string;
    stderr?: string;
    timedOut?: boolean;
    resultPath?: string;
}
export declare class GimpRunnerError extends Error {
    readonly details: GimpRunnerErrorDetails;
    constructor(message: string, details?: GimpRunnerErrorDetails);
}
export declare const SECRET_ENV_KEY: RegExp;
export declare function buildGimpEnv(platform: NodeJS.Platform, baseEnv?: NodeJS.ProcessEnv, extraEnv?: NodeJS.ProcessEnv): NodeJS.ProcessEnv;
export declare function resolveTaskkillPath(env?: NodeJS.ProcessEnv): string;
export declare function buildGimpBatchArgs(binary: GimpBinary): string[];
export declare const buildGimpCommandArgs: typeof buildGimpBatchArgs;
export declare function verifyFreshOutput(outputPath: string, beforeMtimeMs: number | null, startedAtMs: number): Promise<number>;
export declare function parseGimpJobResult(raw: string, stdout?: string, stderr?: string): GimpJobResult;
export declare function runGimpJob(binary: GimpBinary, job: GimpBatchJob, options?: GimpRunOptions): Promise<GimpJobResult>;
export declare function launchGimpGui(binary: GimpBinary, filePathOrOptions?: string | LaunchGimpGuiOptions, maybeOptions?: LaunchGimpGuiOptions): Promise<LaunchGimpGuiResult>;
//# sourceMappingURL=gimp-runner.d.ts.map