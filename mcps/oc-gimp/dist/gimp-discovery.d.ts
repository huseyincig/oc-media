import type { GimpBinary, GimpVersionParts, JsonObject } from "./types.js";
export interface GimpProbeCommandResult {
    status: number | null;
    exitCode?: number | null;
    stdout: string;
    stderr: string;
    error?: string;
    errorCode?: string;
    timedOut?: boolean;
    truncated?: boolean;
}
export interface GimpProbeCommandOptions {
    timeoutMs: number;
    env: NodeJS.ProcessEnv;
    platform: NodeJS.Platform;
}
export type GimpProbeCommandRunner = (command: string, args: string[], options: GimpProbeCommandOptions) => GimpProbeCommandResult | Promise<GimpProbeCommandResult>;
export type GimpRegistryQuery = (key: string, valueName?: string) => string | null;
export interface GimpExecutablePair {
    cliPath: string;
    guiPath: string;
}
export interface DetectGimpOptions {
    platform?: NodeJS.Platform;
    env?: NodeJS.ProcessEnv;
    existsSync?: (candidatePath: string) => boolean;
    fileExists?: (candidatePath: string) => boolean;
    probe?: GimpProbeCommandRunner;
    runCommand?: GimpProbeCommandRunner;
    registryQuery?: GimpRegistryQuery;
    skipRegistry?: boolean;
    timeoutMs?: number;
    log?: (message: string) => void;
}
/** Parse `gimp-console --version` output (GIMP 2.x and 3.x formats). */
export declare function parseGimpVersion(output: string): GimpVersionParts | null;
export declare function pairCliAndGuiExecutable(candidatePath: string, platform?: NodeJS.Platform, fileExists?: (candidatePath: string) => boolean): GimpExecutablePair | null;
export declare function detectGimp(options?: DetectGimpOptions): Promise<GimpBinary | null>;
export declare function buildGimpInstallGuidance(platform?: NodeJS.Platform, foundLegacyVersion?: string): JsonObject;
//# sourceMappingURL=gimp-discovery.d.ts.map