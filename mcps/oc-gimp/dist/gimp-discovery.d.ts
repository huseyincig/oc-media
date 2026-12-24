import type { GimpBinary, GimpVersionParts } from "./types.js";
export { buildGimpInstallGuidance } from "./gimp-install-guidance.js";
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
/** Parse `gimp-console --version` output (GIMP 2.x/3.x, localized GNU lines and exit-0 first-line fallback). */
export declare function parseGimpVersion(output: string): GimpVersionParts | null;
export declare function pairCliAndGuiExecutable(candidatePath: string, platform?: NodeJS.Platform, fileExists?: (candidatePath: string) => boolean): GimpExecutablePair | null;
export declare function detectGimp(options?: DetectGimpOptions): Promise<GimpBinary | null>;
//# sourceMappingURL=gimp-discovery.d.ts.map