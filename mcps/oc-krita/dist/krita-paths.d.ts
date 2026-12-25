export interface KritaResourcePaths {
    dataDir: string;
    pykritaDir: string;
    pluginDir: string;
    desktopFilePath: string;
    kritaRcPath: string;
    discoveryPath: string;
}
export declare function getEnv(env: NodeJS.ProcessEnv, name: string): string | undefined;
export declare function stripQuotes(value: string): string;
export declare function isAbsoluteFor(platform: NodeJS.Platform, candidate: string): boolean;
export declare function safeExists(fileExists: (candidatePath: string) => boolean, candidatePath: string): boolean;
export declare function sanitizeEnvCandidate(raw: string | undefined, platform: NodeJS.Platform): string | null;
export declare function resolveHome(platform: NodeJS.Platform, env: NodeJS.ProcessEnv, homeDir?: string): string;
/** True for files inside Flatpak Krita's sandbox home; PIDs recorded there are not host PIDs. */
export declare function isFlatpakKritaPath(candidatePath: string): boolean;
/**
 * Flatpak Krita's sandbox XDG paths, or undefined when a native Krita takes precedence.
 * Parity with `packages/oc-studio/src/doctor/doctor-krita-bridge.ts`.
 */
export declare function resolveFlatpakKritaPaths(platform?: NodeJS.Platform, env?: NodeJS.ProcessEnv, homeDir?: string, existsSync?: (candidatePath: string) => boolean): KritaResourcePaths | undefined;
/** Resolve kritarc candidates in Krita's read order (`LOCALAPPDATA` first on Windows). */
export declare function resolveKritaRcPathCandidates(platform?: NodeJS.Platform, env?: NodeJS.ProcessEnv, homeDir?: string, existsSync?: (candidatePath: string) => boolean): string[];
/** Resolve Krita resource, plugin, and config paths for the target platform. */
export declare function resolveKritaResourcePaths(platform?: NodeJS.Platform, env?: NodeJS.ProcessEnv, homeDir?: string, existsSync?: (candidatePath: string) => boolean): KritaResourcePaths;
//# sourceMappingURL=krita-paths.d.ts.map