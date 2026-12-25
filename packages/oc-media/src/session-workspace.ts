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

const MAX_PARENT_HOPS = 8;

function extractSessionInfo(raw: unknown): Record<string, unknown> | undefined {
  if (!isRecord(raw)) return undefined;
  return isRecord(raw.data) ? raw.data : raw;
}

function parentIdOfInfo(info: Record<string, unknown> | undefined): string {
  if (!info) return "";
  const raw = info.parentID ?? info.parentId;
  return typeof raw === "string" ? raw.trim() : "";
}

function directoryOfInfo(info: Record<string, unknown> | undefined): string {
  if (!info) return "";
  const location = isRecord(info.location) ? info.location : undefined;
  if (typeof location?.directory === "string" && location.directory.trim().length > 0) {
    return location.directory.trim();
  }
  if (typeof info.directory === "string" && info.directory.trim().length > 0) {
    return info.directory.trim();
  }
  return "";
}

/**
 * Resolves a child/subagent session ID up its `parentID`/`parentId` chain to
 * the root campaign session ID so subagent views share the parent's agency state.
 */
export async function resolveRootSessionId(
  ctx: SessionWorkspaceContextLike,
  sessionID: string,
): Promise<string> {
  let current = sessionID.trim();
  if (current.length === 0 || typeof ctx.session?.get !== "function") return current;
  const visited = new Set<string>([current]);
  for (let hop = 0; hop < MAX_PARENT_HOPS; hop += 1) {
    let info: Record<string, unknown> | undefined;
    try {
      info = extractSessionInfo(await ctx.session.get({ sessionID: current }));
    } catch {
      break;
    }
    const parent = parentIdOfInfo(info);
    if (parent.length === 0 || visited.has(parent)) break;
    visited.add(parent);
    current = parent;
  }
  return current;
}

/**
 * Resolves the workspace root for a session from its `location.directory`,
 * walking up parent sessions if a child session omits location metadata.
 * Falls back to the plugin-level location directory when unavailable.
 */
export async function resolveSessionWorkspaceRoot(
  ctx: SessionWorkspaceContextLike,
  sessionID: string,
  fallback: string,
): Promise<string> {
  let current = sessionID.trim();
  if (current.length === 0 || typeof ctx.session?.get !== "function") return fallback;
  const visited = new Set<string>();
  for (let hop = 0; hop <= MAX_PARENT_HOPS; hop += 1) {
    if (visited.has(current)) break;
    visited.add(current);
    let info: Record<string, unknown> | undefined;
    try {
      info = extractSessionInfo(await ctx.session.get({ sessionID: current }));
    } catch {
      break;
    }
    const directory = directoryOfInfo(info);
    if (directory.length > 0) return directory;
    const parent = parentIdOfInfo(info);
    if (parent.length === 0) break;
    current = parent;
  }
  return fallback;
}
