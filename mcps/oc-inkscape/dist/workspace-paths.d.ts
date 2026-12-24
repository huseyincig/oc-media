export declare class WorkspacePathError extends Error {
    constructor(message: string);
}
export interface SafeOutputPathOptions {
    overwrite?: boolean;
    allowExisting?: boolean;
    platform?: NodeJS.Platform;
}
export interface ResolvedWorkspacePath {
    absolutePath: string;
    relativePath: string;
}
/**
 * Resolve a workspace root to its canonical realpath when it exists, falling back
 * to the canonical existing ancestor or lexical resolved path when it does not.
 */
export declare function canonicalizeWorkspaceRoot(workspaceRoot: string): string;
export declare function normalizeSegment(segment: string): string;
export declare function assertPortableOutputSegments(relativePath: string, platform?: NodeJS.Platform, targetPath?: string): void;
/** Resolve a user path inside `workspaceRoot`, blocking traversal, ADS names and escaping symlinks. */
export declare function resolveWorkspacePath(workspaceRoot: string, targetPath: string): ResolvedWorkspacePath;
/** Canonicalize parent+basename, rejecting git/session paths, escaping symlinks and unapproved overwrites. */
export declare function resolveSafeOutputPath(workspaceRoot: string, sessionsDir: string, targetPath: string, options?: SafeOutputPathOptions): ResolvedWorkspacePath;
//# sourceMappingURL=workspace-paths.d.ts.map