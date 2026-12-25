/** Returns the canonical realpath of an existing path, or undefined. */
export declare function realpathOrUndefined(path: string): string | undefined;
/**
 * Resolves a path to its canonical location, walking up to the nearest
 * existing ancestor when the leaf or intermediate directories do not exist.
 */
export declare function canonicalizeWithExistingParents(path: string): string | undefined;
export declare function isRealPathContained(rootReal: string | undefined, candidatePath: string): boolean;
/** Returns true when the relative path escapes the workspace root. */
export declare function escapesRelativePath(relativePath: string): boolean;
/** Returns true when the normalized target lies inside the workspace. */
export declare function isPathInsideWorkspace(workspaceDir: string, targetPath: string): boolean;
/**
 * Resolves a target path against a workspace directory in a Windows-safe way.
 * Drive letters, backslashes, and spaces are handled, `.`/`..` segments are
 * normalized lexically, and any target escaping the workspace (including a
 * different drive or a symlink pointing outside the canonical workspace root)
 * is rejected by returning `undefined`.
 */
export declare function resolveWorkspacePath(workspaceDir: string, targetPath: string): string | undefined;
/** Returns true when the canonical candidate equals or lies under the canonical root. */
export declare function isCanonicalPathInside(rootCanonical: string, candidateCanonical: string): boolean;
/** Lexical containment check for a root directory and candidate path. */
export declare function isLexicallyInside(rootDir: string, candidatePath: string): boolean;
/** Returns true for POSIX or Windows absolute promptFile references. */
export declare function isAbsolutePromptFile(promptFile: string): boolean;
/**
 * Returns true when a relative promptFile resolves inside the workspace or
 * package root, including through symlinks. Absolute paths are rejected.
 */
export declare function isSafePromptFile(promptFile: string, workspaceDir: string, packageRoot: string): boolean;
//# sourceMappingURL=path-containment.d.ts.map