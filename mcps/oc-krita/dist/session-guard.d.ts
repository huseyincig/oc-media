/**
 * lstat every component from the canonical `workspaceRoot` down to `target`, refusing symlinks, and require
 * the canonical target to stay inside the workspace (and inside `within`, when given).
 * Returns false when the target does not exist; throws for symlinks, escapes and unexpected file types.
 */
export declare function lstatConfined(workspaceRoot: string, target: string, kind: "file" | "directory", within?: string): boolean;
//# sourceMappingURL=session-guard.d.ts.map