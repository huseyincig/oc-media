/** Minimal session/location host surface used to resolve a workspace root. */
export interface SessionWorkspaceContextLike {
  session?: {
    get(input: { sessionID: string }): Promise<unknown> | unknown;
  };
  location?: {
    directory?: string;
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Returns true when the value is an http:// or https:// URL. */
export function isHttpUrl(value: string): boolean {
  return /^https?:\/\/[^\s]+$/i.test(value.trim());
}

/**
 * Resolves the workspace root for a session from its `location.directory`.
 * Falls back to the plugin-level location directory when the session lookup
 * fails, the session has no location, or no session ID is supplied.
 */
export async function resolveSessionWorkspaceRoot(
  ctx: SessionWorkspaceContextLike,
  sessionID: string,
  fallback: string,
): Promise<string> {
  if (sessionID.length === 0) return fallback;
  try {
    const raw: unknown = await ctx.session?.get({ sessionID });
    if (!isRecord(raw)) return fallback;
    const info = isRecord(raw.data) ? raw.data : raw;
    const location = isRecord(info.location) ? info.location : undefined;
    const directory =
      typeof location?.directory === "string" ? location.directory.trim() : "";
    return directory.length > 0 ? directory : fallback;
  } catch {
    return fallback;
  }
}
