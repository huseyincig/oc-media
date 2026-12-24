export declare class WorkspacePathError extends Error {
    constructor(message: string);
}
export interface SafeOutputPathOptions {
    overwrite?: boolean;
    allowExisting?: boolean;
}
export interface ResolvedWorkspacePath {
    absolutePath: string;
    relativePath: string;
}
/** Resolve a user path inside `workspaceRoot`, blocking traversal, ADS names and escaping symlinks. */
export declare function resolveWorkspacePath(workspaceRoot: string, targetPath: string): ResolvedWorkspacePath;
/** Canonicalize parent+basename, rejecting .git/session paths, escaping symlinks and unapproved overwrites. */
export declare function resolveSafeOutputPath(workspaceRoot: string, sessionsDir: string, targetPath: string, options?: SafeOutputPathOptions): ResolvedWorkspacePath;
//# sourceMappingURL=workspace-paths.d.ts.map