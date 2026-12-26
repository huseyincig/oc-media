/** HyperFrames composition discovery and running-preview ownership. */
import { readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";

const SKIP_DIRS = new Set(["node_modules", ".git", "dist", ".oc-gimp", ".oc-inkscape", ".oc-krita", ".oc-pixabay"]);
const WALK_INTERVAL_MS = 3_000;
const MAX_CACHED_ROOTS = 64;
export const HYPERFRAMES_NO_COMPOSITION_DETAIL =
  "No HyperFrames composition in this workspace yet (needs hyperframes.json or index.html with data-composition-id).";

export function isDirWithin(candidateDir: string, rootDir: string): boolean {
  const rel = relative(rootDir, candidateDir);
  return rel === "" || (!rel.startsWith("..") && !/^[a-zA-Z]:/.test(rel));
}

export function targetKeyMatch(a: string, b: string): boolean {
  const normA = resolve(a);
  const normB = resolve(b);
  return process.platform === "win32" ? normA.toLowerCase() === normB.toLowerCase() : normA === normB;
}

/** Realpath of the longest existing prefix, so aliases such as macOS `/tmp` compare equal. */
function canonicalDir(dir: string): string {
  const resolved = resolve(dir);
  try {
    return realpathSync(resolved);
  } catch {
    const parent = dirname(resolved);
    return parent === resolved ? resolved : join(canonicalDir(parent), basename(resolved));
  }
}

/** True when `dir` is `targetDir` or nested inside it. */
export function isSessionDirInScope(dir: string, targetDir: string): boolean {
  return isDirWithin(canonicalDir(dir), canonicalDir(targetDir));
}

/** Exact match, else a nested one, else a session without `dir`; never another project's. */
export function pickHyperframesSession(
  items: Array<{ url?: string; dir?: string }>,
  targetDir?: string,
): { url?: string; dir?: string } | undefined {
  const withUrl = items.filter((item) => Boolean(item.url));
  if (targetDir && withUrl.length > 0) {
    const target = canonicalDir(targetDir);
    const exact = withUrl.find((item) => item.dir && targetKeyMatch(canonicalDir(item.dir), target));
    if (exact) return exact;
    const nested = withUrl.find((item) => item.dir && isDirWithin(canonicalDir(item.dir), target));
    if (nested) return nested;
  }
  return withUrl.find((item) => !item.dir);
}

function hasComposition(dir: string, exists: (p: string) => boolean): boolean {
  if (exists(join(dir, "hyperframes.json"))) return true;
  const indexPath = join(dir, "index.html");
  if (!exists(indexPath)) return false;
  try {
    const sample = readFileSync(indexPath, "utf8").slice(0, 8192);
    return /data-composition-id\s*=|hyperframes/i.test(sample);
  } catch {
    return false;
  }
}

/** The workspace root if it is a composition, else the most recently edited nested one. */
function walkForComposition(rootDir: string, exists: (p: string) => boolean): string | undefined {
  if (hasComposition(rootDir, exists)) return rootDir;
  let bestDir: string | undefined;
  let bestMtime = -1;
  const walk = (dir: string, depth: number): void => {
    if (depth > 4) return;
    let entries;
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
      if (entry.name.startsWith(".") || SKIP_DIRS.has(entry.name)) continue;
      const full = join(dir, entry.name);
      if (hasComposition(full, exists)) {
        let mtime = 0;
        try { mtime = statSync(join(full, "index.html")).mtimeMs; } catch {
          try { mtime = statSync(full).mtimeMs; } catch { mtime = 0; }
        }
        if (mtime >= bestMtime) { bestMtime = mtime; bestDir = full; }
      } else {
        walk(full, depth + 1);
      }
    }
  };
  walk(rootDir, 0);
  return bestDir;
}

export function createCompositionLocator(exists: (p: string) => boolean) {
  const walks = new Map<string, { dir: string | undefined; at: number }>();
  /** Always walks; for explicit list, launch and stop. */
  const find = (rootDir: string): string | undefined => {
    const dir = walkForComposition(rootDir, exists);
    walks.delete(rootDir);
    walks.set(rootDir, { dir, at: Date.now() });
    if (walks.size > MAX_CACHED_ROOTS) walks.delete(walks.keys().next().value!);
    return dir;
  };
  /** For passive reads: checks the root and last hit, walking at most once per interval. */
  const findCached = (rootDir: string): string | undefined => {
    if (hasComposition(rootDir, exists)) return rootDir;
    const last = walks.get(rootDir);
    if (!last || Date.now() - last.at >= WALK_INTERVAL_MS) return find(rootDir);
    return last.dir && hasComposition(last.dir, exists) ? last.dir : undefined;
  };
  return { find, findCached };
}
