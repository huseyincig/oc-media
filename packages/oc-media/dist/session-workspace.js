function isRecord(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}
/** Returns true when the value is an http:// or https:// URL. */
export function isHttpUrl(value) {
    return /^https?:\/\/[^\s]+$/i.test(value.trim());
}
/**
 * Resolves the workspace root for a session from its `location.directory`.
 * Falls back to the plugin-level location directory when the session lookup
 * fails, the session has no location, or no session ID is supplied.
 */
export async function resolveSessionWorkspaceRoot(ctx, sessionID, fallback) {
    if (sessionID.length === 0)
        return fallback;
    try {
        const raw = await ctx.session?.get({ sessionID });
        if (!isRecord(raw))
            return fallback;
        const info = isRecord(raw.data) ? raw.data : raw;
        const location = isRecord(info.location) ? info.location : undefined;
        const directory = typeof location?.directory === "string" ? location.directory.trim() : "";
        return directory.length > 0 ? directory : fallback;
    }
    catch {
        return fallback;
    }
}
//# sourceMappingURL=session-workspace.js.map