/** Minimal session/location host surface used to resolve a workspace root. */
export interface SessionWorkspaceContextLike {
    session?: {
        get(input: {
            sessionID: string;
        }): Promise<unknown> | unknown;
    };
    location?: {
        directory?: string;
    };
}
/** Returns true when the value is an http:// or https:// URL. */
export declare function isHttpUrl(value: string): boolean;
/**
 * Resolves a child/subagent session ID up its `parentID`/`parentId` chain to
 * the root campaign session ID so subagent views share the parent's agency state.
 */
export declare function resolveRootSessionId(ctx: SessionWorkspaceContextLike, sessionID: string): Promise<string>;
/**
 * Resolves the workspace root for a session from its `location.directory`,
 * walking up parent sessions if a child session omits location metadata.
 * Falls back to the plugin-level location directory when unavailable.
 */
export declare function resolveSessionWorkspaceRoot(ctx: SessionWorkspaceContextLike, sessionID: string, fallback: string): Promise<string>;
//# sourceMappingURL=session-workspace.d.ts.map