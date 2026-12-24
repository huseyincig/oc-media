/** Headless Krita CLI export fallback and detached GUI launcher for oc-krita. */
import { spawn } from "node:child_process";
import type { KritaBinary } from "./types.js";
export declare const DEFAULT_KRITA_EXPORT_TIMEOUT_MS = 120000;
export declare const MAX_KRITA_OUTPUT_BYTES: number;
export declare const SECRET_ENV_KEY: RegExp;
export interface KritaCommandResult {
    exitCode: number | null;
    status?: number | null;
    signal?: NodeJS.Signals | null;
    stdout: string;
    stderr: string;
    timedOut?: boolean;
    truncated?: boolean;
    errorCode?: string;
    errorMessage?: string;
}
export interface KritaCommandInvocation {
    command: string;
    args: string[];
    cwd?: string;
    env: NodeJS.ProcessEnv;
    timeoutMs: number;
    shell: false;
    windowsHide: true;
    platform: NodeJS.Platform;
    signal?: AbortSignal;
}
export type KritaCommandExecutor = (invocation: KritaCommandInvocation) => KritaCommandResult | Promise<KritaCommandResult>;
export interface KritaRunOptions {
    timeoutMs?: number;
    cwd?: string;
    env?: NodeJS.ProcessEnv;
    executor?: KritaCommandExecutor;
    signal?: AbortSignal;
    platform?: NodeJS.Platform;
}
export interface KritaCliExportOptions extends KritaRunOptions {
    format?: string;
    exportSequence?: boolean;
    sequence?: boolean;
    exportPdf?: boolean;
    pdf?: boolean;
}
export interface KritaCliExportResult {
    outputPath: string;
    format: string;
    sequence: boolean;
    pdf: boolean;
    sizeBytes: number;
    stdout: string;
    stderr: string;
    command: string;
    args: string[];
}
export interface LaunchKritaGuiOptions {
    env?: NodeJS.ProcessEnv;
    spawnImpl?: typeof spawn;
    platform?: NodeJS.Platform;
    cwd?: string;
}
export interface LaunchKritaGuiResult {
    ok: boolean;
    pid?: number;
    command?: string;
    args?: string[];
    error?: string;
}
export declare class KritaRunnerError extends Error {
    readonly details: {
        exitCode?: number | null;
        stdout?: string;
        stderr?: string;
        timedOut?: boolean;
    };
    constructor(message: string, details?: {
        exitCode?: number | null;
        stdout?: string;
        stderr?: string;
        timedOut?: boolean;
    });
}
export declare function resolveTaskkillPath(env?: NodeJS.ProcessEnv): string;
/** Build a scrubbed environment for Krita CLI/GUI child processes. */
export declare function buildKritaEnv(platform?: NodeJS.Platform, baseEnv?: NodeJS.ProcessEnv): NodeJS.ProcessEnv;
/** Force the offscreen QPA plugin on headless Linux to avoid xcb/SIGABRT probes. */
export declare function applyHeadlessLinuxQtEnv(platform: NodeJS.Platform, env: NodeJS.ProcessEnv): NodeJS.ProcessEnv;
/** Export a `.kra` or image through Krita's headless CLI and verify a fresh output file. */
export declare function exportWithKritaCli(binary: KritaBinary | string, inputPath: string, outputPath: string, options?: KritaCliExportOptions): Promise<KritaCliExportResult>;
/** Launch the detached Krita GUI for a file and resolve once the spawn event fires. */
export declare function launchKritaGui(binary: KritaBinary | string, filePath?: string, options?: LaunchKritaGuiOptions): Promise<LaunchKritaGuiResult>;
//# sourceMappingURL=krita-runner.d.ts.map