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
/** Resolve kritarc candidates in Krita's read order (`LOCALAPPDATA` first on Windows). */
export declare function resolveKritaRcPathCandidates(platform?: NodeJS.Platform, env?: NodeJS.ProcessEnv, homeDir?: string): string[];
/** Resolve Krita resource, plugin, and config paths for the target platform. */
export declare function resolveKritaResourcePaths(platform?: NodeJS.Platform, env?: NodeJS.ProcessEnv, homeDir?: string): KritaResourcePaths;
//# sourceMappingURL=krita-paths.d.ts.map