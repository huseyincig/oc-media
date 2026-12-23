import type { InkscapeInfo } from "./types.js";
export interface ProbeCommandResult {
    status: number | null;
    exitCode?: number | null;
    stdout: string;
    stderr: string;
    error?: string;
    errorCode?: string;
    timedOut?: boolean;
    truncated?: boolean;
}
export interface ProbeCommandOptions {
    timeoutMs: number;
    env: NodeJS.ProcessEnv;
    platform: NodeJS.Platform;
}
export type ProbeCommandRunner = (command: string, args: string[], options: ProbeCommandOptions) => ProbeCommandResult | Promise<ProbeCommandResult>;
export type RegistryQuery = (key: string, valueName?: string) => string | null;
export interface ExecutablePair {
    cliPath: string;
    guiPath: string;
}
export interface DetectInkscapeOptions {
    platform?: NodeJS.Platform;
    env?: NodeJS.ProcessEnv;
    existsSync?: (candidatePath: string) => boolean;
    fileExists?: (candidatePath: string) => boolean;
    probe?: ProbeCommandRunner;
    runCommand?: ProbeCommandRunner;
    registryQuery?: RegistryQuery;
    skipRegistry?: boolean;
    timeoutMs?: number;
    actionListTimeoutMs?: number;
    probeTag?: string;
    log?: (message: string) => void;
}
export declare function clearDiscoveryCache(): void;
export declare function parseVersionOutput(output: string): string | null;
export declare function parseActionList(output: string): string[];
export declare function pairCliAndGuiExecutable(candidatePath: string, platform?: NodeJS.Platform, fileExists?: (candidatePath: string) => boolean): ExecutablePair | null;
export declare function detectInkscape(options?: DetectInkscapeOptions): Promise<InkscapeInfo | null>;
//# sourceMappingURL=inkscape-discovery.d.ts.map