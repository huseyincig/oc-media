import type { JsonObject, KritaBinary, KritaVersionParts } from "./types.js";
export interface KritaProbeCommandResult {
    status: number | null;
    exitCode?: number | null;
    stdout: string;
    stderr: string;
    error?: string;
    errorCode?: string;
    timedOut?: boolean;
    truncated?: boolean;
}
export interface KritaProbeCommandOptions {
    timeoutMs: number;
    env: NodeJS.ProcessEnv;
    platform: NodeJS.Platform;
}
export type KritaProbeCommandRunner = (command: string, args: string[], options: KritaProbeCommandOptions) => KritaProbeCommandResult | Promise<KritaProbeCommandResult>;
export type KritaRegistryQuery = (key: string, valueName?: string) => string | null;
export interface DetectKritaOptions {
    platform?: NodeJS.Platform;
    env?: NodeJS.ProcessEnv;
    existsSync?: (candidatePath: string) => boolean;
    fileExists?: (candidatePath: string) => boolean;
    probe?: KritaProbeCommandRunner;
    runCommand?: KritaProbeCommandRunner;
    registryQuery?: KritaRegistryQuery;
    skipRegistry?: boolean;
    timeoutMs?: number;
    log?: (message: string) => void;
}
export interface KritaResourcePaths {
    dataDir: string;
    pykritaDir: string;
    pluginDir: string;
    desktopFilePath: string;
    kritaRcPath: string;
    discoveryPath: string;
}
/** Parse Krita `--version` output (for example `krita 5.2.6`). */
export declare function parseKritaVersion(output: string): KritaVersionParts | null;
/** Detect a local Krita 5.x binary across Windows, macOS, and Linux. */
export declare function detectKrita(options?: DetectKritaOptions): Promise<KritaBinary | null>;
/** Resolve kritarc candidates in Krita's read order (`LOCALAPPDATA` first on Windows). */
export declare function resolveKritaRcPathCandidates(platform?: NodeJS.Platform, env?: NodeJS.ProcessEnv, homeDir?: string): string[];
/** Resolve Krita resource, plugin, and config paths for the target platform. */
export declare function resolveKritaResourcePaths(platform?: NodeJS.Platform, env?: NodeJS.ProcessEnv, homeDir?: string): KritaResourcePaths;
/** Build install guidance payload while preserving explicit-approval requirements. */
export declare function buildKritaInstallGuidance(platform?: NodeJS.Platform, foundLegacyVersion?: string): JsonObject;
//# sourceMappingURL=krita-discovery.d.ts.map