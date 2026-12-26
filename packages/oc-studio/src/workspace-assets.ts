import { existsSync, readdirSync, statSync } from "node:fs";
import type { Dirent } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import {
  canonicalizeWithExistingParents,
  escapesRelativePath,
  isCanonicalPathInside,
  isRealPathContained,
  realpathOrUndefined,
  resolveWorkspacePath,
} from "./path-containment.js";
import { enrichAssets, isLineageMasterPath, projectOf } from "./workspace-asset-lineage.js";

export { escapesRelativePath, isPathInsideWorkspace, resolveWorkspacePath } from "./path-containment.js";

/** Media and document kinds recognized in workspace asset listings. */
export type AssetKind = "image" | "video" | "audio" | "web" | "document";

/** Semantic role used to present workspace assets in the Studio. */
export type AssetRole = "master" | "export" | "brand";

/** A file discovered inside the workspace. */
export interface WorkspaceAsset {
  /** Workspace-relative path with forward slashes. */
  path: string;
  /** Absolute filesystem path with forward slashes. */
  absolutePath: string;
  kind: AssetKind;
  sizeBytes: number;
  modifiedAt?: string;
  /** Path of a paired previewable export or source master. */
  companionPreview?: string;
  /** Role of the asset within source/export pairing. */
  assetRole?: AssetRole;
  /** Parent directory relative to the workspace root, or `.` at the root. */
  directory?: string;
  /** Campaign project id when the asset lives under `projects/<id>/...`. */
  project?: string;
  /** Path of the one native master this derivative was exported from. */
  sourceMaster?: string;
  /** Set when `sourceMaster` changed after this derivative was written. */
  sourceNewer?: boolean;
}

/** Extension (without dot, lowercase) to asset kind mapping. */
export const ASSET_EXTENSIONS: Readonly<Record<string, AssetKind>> = {
  png: "image",
  jpg: "image",
  jpeg: "image",
  gif: "image",
  webp: "image",
  svg: "image",
  avif: "image",
  bmp: "image",
  ico: "image",
  tif: "image",
  tiff: "image",
  heic: "image",
  heif: "image",
  xcf: "image",
  kra: "image",
  psd: "image",
  ai: "image",
  mp4: "video",
  webm: "video",
  mov: "video",
  mkv: "video",
  avi: "video",
  m4v: "video",
  mpg: "video",
  mpeg: "video",
  aep: "video",
  prproj: "video",
  fcpxml: "video",
  kdenlive: "video",
  mlt: "video",
  veg: "video",
  drp: "video",
  edl: "video",
  otio: "video",
  mp3: "audio",
  wav: "audio",
  ogg: "audio",
  m4a: "audio",
  flac: "audio",
  aac: "audio",
  opus: "audio",
  html: "web",
  htm: "web",
  pdf: "document",
  txt: "document",
  md: "document",
  doc: "document",
  docx: "document",
  xls: "document",
  xlsx: "document",
  ppt: "document",
  pptx: "document",
  csv: "document",
  rtf: "document",
  odt: "document",
  epub: "document",
  srt: "document",
  ass: "document",
  vtt: "document",
  json: "document",
  xml: "document",
};

/** Directory names skipped at every recursion depth during asset scans. */
export const SKIP_DIRS: ReadonlySet<string> = new Set([
  "node_modules",
  ".git",
  ".hg",
  ".svn",
  "dist",
  "build",
  ".cache",
  ".opencode",
  "coverage",
  "__pycache__",
  ".venv",
  "target",
]);

/** Default and maximum number of assets returned by a workspace listing. */
export const MAX_ASSET_LIST_LIMIT = 100;

/** Classifies a file path by extension, or returns `undefined` when unknown. */
export function classifyAssetPath(filePath: string): AssetKind | undefined {
  const base = filePath.replace(/\\/g, "/").split("/").pop() ?? "";
  const dot = base.lastIndexOf(".");
  if (dot <= 0 || dot === base.length - 1) return undefined;
  const extension = base.slice(dot + 1).toLowerCase();
  // Avoid classifying multi-part archive tails such as `file.tar.gz` by luck:
  // only the final extension is considered, which is the documented behavior.
  return ASSET_EXTENSIONS[extension];
}

/** Alias for {@link classifyAssetPath}. */
export const classifyAsset = classifyAssetPath;

function canonicalDirKey(dirPath: string): string {
  const resolved = resolve(dirPath);
  return process.platform === "win32" || /^[A-Za-z]:[\\/]|^\\\\/.test(resolved)
    ? resolved.toLowerCase()
    : resolved;
}

type ProjectFilter =
  | { mode: "all" }
  | { mode: "brand" }
  | { mode: "project"; id: string }
  | { mode: "invalid" };

function projectFilterOf(project: string | undefined): ProjectFilter {
  if (project === undefined) return { mode: "all" };
  if (typeof project !== "string") return { mode: "invalid" };
  const trimmed = project.trim();
  if (trimmed.length === 0 || trimmed === "all") return { mode: "all" };
  if (trimmed === "__brand__") return { mode: "brand" };
  if (
    trimmed.includes("..") ||
    trimmed.includes("/") ||
    trimmed.includes("\\") ||
    trimmed.includes("\0")
  ) {
    return { mode: "invalid" };
  }
  return { mode: "project", id: trimmed };
}

function matchesProjectFilter(asset: WorkspaceAsset, filter: ProjectFilter): boolean {
  if (filter.mode === "all") return true;
  if (filter.mode === "brand") {
    if (asset.project !== undefined) return false;
    const lower = asset.path.toLowerCase();
    return lower.startsWith("brand/") || lower.startsWith("assets/");
  }
  return filter.mode === "project" && asset.project === filter.id;
}

/** Workspace asset page plus the total number of matching assets before limiting. */
export interface WorkspaceAssetListing {
  assets: WorkspaceAsset[];
  totalCount: number;
  /** True when the scan stopped at its file cap, so results may be incomplete. */
  truncated: boolean;
}

/** Whether a directory can hold assets (or their paired files) for the project filter. */
function isDirInProjectScope(relativeDir: string, filter: ProjectFilter): boolean {
  const [head, id] = relativeDir.split("/");
  if (filter.mode === "brand") return head !== "projects";
  if (filter.mode !== "project") return true;
  if (relativeDir === "") return true;
  return head === "projects" && (id === undefined || id === filter.id);
}

/**
 * Recursively lists recognized assets under the given workspace-relative
 * directories. Missing directories and paths escaping the workspace are
 * skipped silently, skipped directories and overlapping directories are
 * de-duplicated, symlinks are not followed, and results are sorted by
 * modification time (newest first, then path ascending) before limiting to at
 * most {@link MAX_ASSET_LIST_LIMIT} entries (100 by default). An optional
 * `project` filter accepts `all`/empty, `__brand__`, or a single project id.
 */
export function listWorkspaceAssetsListing(
  workspaceDir: string,
  assetDirs: readonly string[],
  kind?: AssetKind | "all" | "other" | null,
  limit?: number,
  project?: string,
): WorkspaceAssetListing {
  const filter = projectFilterOf(project);
  if (filter.mode === "invalid") return { assets: [], totalCount: 0, truncated: false };
  const root = resolveWorkspacePath(workspaceDir, ".");
  if (root === undefined) return { assets: [], totalCount: 0, truncated: false };
  const rootReal = realpathOrUndefined(root) ?? realpathOrUndefined(workspaceDir);
  const requested =
    limit === undefined || !Number.isFinite(limit) ? MAX_ASSET_LIST_LIMIT : Math.floor(limit);
  const effectiveLimit = Math.max(0, Math.min(MAX_ASSET_LIST_LIMIT, requested));

  const found = new Map<string, WorkspaceAsset>();
  const hiddenMasters = new Map<string, WorkspaceAsset>();
  const visited = new Set<string>();
  let truncated = false;
  const visit = (dirAbsolute: string, depth: number): void => {
    if (depth > 12) return;
    if (!isDirInProjectScope(relative(root, dirAbsolute).split(sep).join("/"), filter)) return;
    const key = canonicalDirKey(dirAbsolute);
    if (visited.has(key)) return;
    if (found.size >= 5000) {
      truncated = true;
      return;
    }
    visited.add(key);
    let entries: Dirent[];
    try {
      entries = readdirSync(dirAbsolute, { withFileTypes: true });
    } catch {
      return;
    }
    const sorted = [...entries].sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of sorted) {
      if (entry.isSymbolicLink()) continue;
      const absolute = join(dirAbsolute, entry.name);
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name.toLowerCase())) continue;
        visit(absolute, depth + 1);
        continue;
      }
      if (!entry.isFile()) continue;
      const assetKind = classifyAssetPath(entry.name);
      if (assetKind === undefined) continue;
      const matches =
        !kind ||
        kind === "all" ||
        (kind === "other" ? assetKind === "document" || assetKind === "web" : assetKind === kind);
      if (!matches && (!isLineageMasterPath(entry.name) || hiddenMasters.size >= 5000)) continue;
      if (!isRealPathContained(rootReal, absolute)) continue;
      let sizeBytes = 0;
      let modifiedAt: string | undefined;
      try {
        const stat = statSync(absolute);
        sizeBytes = stat.size;
        modifiedAt = stat.mtime.toISOString();
      } catch {
        continue;
      }
      const relativePath = relative(root, absolute).split(sep).join("/");
      if (escapesRelativePath(relativePath)) continue;
      // Other projects' files must not use up the cap.
      if (filter.mode === "project" && projectOf(relativePath) !== filter.id) continue;
      (matches ? found : hiddenMasters).set(absolute, {
        path: relativePath,
        absolutePath: absolute.replace(/\\/g, "/"),
        kind: assetKind,
        sizeBytes,
        ...(modifiedAt ? { modifiedAt } : {}),
      });
    }
  };

  // Site captures sit beside the standard layout; `projects/<id>/capture` is covered by `projects`.
  const scanDirs = assetDirs?.includes("projects") ? [...assetDirs, "capture", "research/capture"] : assetDirs ?? [];
  for (const dir of scanDirs) {
    if (typeof dir !== "string" || dir.trim().length === 0) continue;
    const resolved = resolveWorkspacePath(workspaceDir, dir);
    if (resolved === undefined) continue;
    const dirReal = canonicalizeWithExistingParents(resolved);
    if (
      rootReal !== undefined &&
      (dirReal === undefined || !isCanonicalPathInside(rootReal, dirReal))
    ) {
      continue;
    }
    const relativeDir = relative(root, resolved).split(sep).join("/");
    if (escapesRelativePath(relativeDir)) continue;
    if (
      relativeDir.length > 0 &&
      relativeDir
        .split("/")
        .some((segment) => segment.length > 0 && SKIP_DIRS.has(segment.toLowerCase()))
    ) {
      continue;
    }
    if (!existsSync(resolved)) continue;
    try {
      if (!statSync(resolved).isDirectory()) continue;
    } catch {
      continue;
    }
    visit(resolved, 0);
  }

  const enriched = [...found.values()];
  enrichAssets(enriched, [...hiddenMasters.values()]);
  const matching = enriched
    .filter((asset) => matchesProjectFilter(asset, filter))
    .sort((a, b) => {
      const timeCompare = (b.modifiedAt ?? "").localeCompare(a.modifiedAt ?? "");
      return timeCompare !== 0 ? timeCompare : a.path.localeCompare(b.path);
    });
  return {
    assets: matching.slice(0, effectiveLimit),
    totalCount: matching.length,
    truncated,
  };
}

/** Lists recognized workspace assets (page only); see {@link listWorkspaceAssetsListing} for totals. */
export function listWorkspaceAssets(
  workspaceDir: string,
  assetDirs: readonly string[],
  kind?: AssetKind | "all" | "other" | null,
  limit?: number,
  project?: string,
): WorkspaceAsset[] {
  return listWorkspaceAssetsListing(workspaceDir, assetDirs, kind, limit, project).assets;
}
