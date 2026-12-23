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
 * Resolves the workspace root for a session from its `location.directory`.
 * Falls back to the plugin-level location directory when the session lookup
 * fails, the session has no location, or no session ID is supplied.
 */
export declare function resolveSessionWorkspaceRoot(ctx: SessionWorkspaceContextLike, sessionID: string, fallback: string): Promise<string>;
//# sourceMappingURL=session-workspace.d.ts.map