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
/** Canonicalize a workspace root or storage directory; falls back to a normalized path when missing. */
export declare function canonicalizeWorkspaceRoot(value: string): string;
/** Resolve a user path inside `workspaceRoot`, blocking traversal and escaping symlinks. */
export declare function resolveWorkspacePath(workspaceRoot: string, targetPath: string): ResolvedWorkspacePath;
/** Canonicalize parent+basename, rejecting git/session paths, escaping symlinks and unapproved overwrites. */
export declare function resolveSafeOutputPath(workspaceRoot: string, sessionsDir: string, targetPath: string, options?: SafeOutputPathOptions): ResolvedWorkspacePath;
//# sourceMappingURL=session-paths.d.ts.map