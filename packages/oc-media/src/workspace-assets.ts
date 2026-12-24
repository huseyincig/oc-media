import { existsSync, readdirSync, statSync } from "node:fs";
import type { Dirent } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import {
  canonicalizeWithExistingParents,
  isCanonicalPathInside,
  realpathOrUndefined,
} from "./path-containment.js";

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
  mp4: "video",
  webm: "video",
  mov: "video",
  mkv: "video",
  avi: "video",
  m4v: "video",
  mpg: "video",
  mpeg: "video",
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

interface ParsedPath {
  prefix: string;
  segments: string[];
  absolute: boolean;
  hasDrive: boolean;
  isUnc: boolean;
}

/**
 * Splits a Windows- or POSIX-style path into a prefix and normalized segments.
 * Backslashes become forward slashes, duplicate separators and `.` segments
 * collapse, and `..` segments are applied lexically.
 */
function parsePath(raw: string): ParsedPath {
  const unified = raw.trim().replace(/\\/g, "/");
  let prefix = "";
  let rest = unified;
  let hasDrive = false;
  let isUnc = false;
  let absolute = false;

  if (/^[A-Za-z]:(\/|$)/.test(unified)) {
    hasDrive = true;
    absolute = true;
    prefix = unified.slice(0, 2);
    rest = unified.slice(2);
  } else if (unified.startsWith("//")) {
    absolute = true;
    const parts = unified.split("/").filter((part) => part.length > 0);
    if (parts.length >= 2) {
      isUnc = true;
      prefix = `//${parts[0]}/${parts[1]}`;
      rest = parts.slice(2).join("/");
    } else {
      prefix = "/";
      rest = unified;
    }
  } else if (unified.startsWith("/")) {
    absolute = true;
    prefix = "/";
    rest = unified.slice(1);
  }

  const segments: string[] = [];
  for (const part of rest.split("/")) {
    if (part.length === 0 || part === ".") continue;
    if (part === "..") {
      const last = segments[segments.length - 1];
      if (last !== undefined && last !== "..") {
        segments.pop();
      } else if (!absolute) {
        segments.push("..");
      }
      continue;
    }
    segments.push(part);
  }
  return { prefix, segments, absolute, hasDrive, isUnc };
}

function formatPath(parsed: ParsedPath): string {
  const joined = parsed.segments.join("/");
  if (parsed.hasDrive) return joined ? `${parsed.prefix}/${joined}` : `${parsed.prefix}/`;
  if (parsed.isUnc) return joined ? `${parsed.prefix}/${joined}` : parsed.prefix;
  if (parsed.absolute) return joined ? `/${joined}` : "/";
  return joined;
}

function sameSegment(left: string, right: string, insensitive: boolean): boolean {
  return insensitive ? left.toLowerCase() === right.toLowerCase() : left === right;
}

function isInside(candidate: ParsedPath, workspace: ParsedPath): boolean {
  const insensitive =
    candidate.hasDrive || workspace.hasDrive || candidate.isUnc || workspace.isUnc;
  if (!sameSegment(candidate.prefix, workspace.prefix, insensitive)) {
    // A bare leading-slash candidate inherits the workspace drive prefix in
    // the caller, so exact prefix equality is the correct strict check here.
    return false;
  }
  if (candidate.segments.length < workspace.segments.length) return false;
  for (let index = 0; index < workspace.segments.length; index += 1) {
    if (!sameSegment(candidate.segments[index] ?? "", workspace.segments[index] ?? "", insensitive)) {
      return false;
    }
  }
  return true;
}

function isRealPathContained(rootReal: string | undefined, candidatePath: string): boolean {
  if (rootReal === undefined) return true;
  const candidateReal = canonicalizeWithExistingParents(candidatePath);
  return candidateReal !== undefined && isCanonicalPathInside(rootReal, candidateReal);
}

function containedWorkspaceTarget(
  workspaceDir: string,
  resolved: string,
): string | undefined {
  const rootReal = realpathOrUndefined(workspaceDir);
  return isRealPathContained(rootReal, resolved) ? resolved : undefined;
}

/** Returns true when the relative path escapes the workspace root. */
export function escapesRelativePath(relativePath: string): boolean {
  return (
    relativePath === ".." ||
    relativePath.startsWith("../") ||
    relativePath.startsWith("..\\") ||
    isAbsolute(relativePath)
  );
}

/** Returns true when the normalized target lies inside the workspace. */
export function isPathInsideWorkspace(workspaceDir: string, targetPath: string): boolean {
  return resolveWorkspacePath(workspaceDir, targetPath) !== undefined;
}

/**
 * Resolves a target path against a workspace directory in a Windows-safe way.
 * Drive letters, backslashes, and spaces are handled, `.`/`..` segments are
 * normalized lexically, and any target escaping the workspace (including a
 * different drive or a symlink pointing outside the canonical workspace root)
 * is rejected by returning `undefined`.
 */
export function resolveWorkspacePath(
  workspaceDir: string,
  targetPath: string,
): string | undefined {
  if (typeof workspaceDir !== "string" || workspaceDir.trim().length === 0) return undefined;
  if (typeof targetPath !== "string") return undefined;

  const workspace = parsePath(workspaceDir);
  const trimmedTarget = targetPath.trim();
  if (trimmedTarget.length === 0 || trimmedTarget === ".") {
    return containedWorkspaceTarget(workspaceDir, formatPath(workspace));
  }
  if (/^[A-Za-z]:[^/\\]/.test(trimmedTarget)) return undefined;

  const unifiedTarget = trimmedTarget.replace(/\\/g, "/");
  const targetAbsolute =
    /^[A-Za-z]:(\/|$)/.test(unifiedTarget) ||
    unifiedTarget.startsWith("/") ||
    unifiedTarget.startsWith("\\");

  if (targetAbsolute) {
    const candidate = parsePath(trimmedTarget);
    if (workspace.hasDrive && !candidate.hasDrive && !candidate.isUnc) {
      candidate.prefix = workspace.prefix;
      candidate.hasDrive = true;
    }
    if (!candidate.absolute) candidate.absolute = true;
    if (!isInside(candidate, workspace)) return undefined;
    return containedWorkspaceTarget(workspaceDir, formatPath(candidate));
  }

  const floor = workspace.segments.length;
  const stack = [...workspace.segments];
  for (const part of unifiedTarget.split("/")) {
    if (part.length === 0 || part === ".") continue;
    if (part === "..") {
      if (stack.length <= floor) return undefined;
      stack.pop();
      continue;
    }
    stack.push(part);
  }
  return containedWorkspaceTarget(
    workspaceDir,
    formatPath({ ...workspace, segments: stack }),
  );
}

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

const MASTER_EXTENSIONS: ReadonlySet<string> = new Set(["svg", "xcf", "kra"]);
const EXPORT_PRIORITY: Readonly<Record<string, number>> = { png: 0, webp: 1, pdf: 2, jpg: 3 };

function baseNameOf(relativePath: string): string {
  const slash = relativePath.lastIndexOf("/");
  return slash >= 0 ? relativePath.slice(slash + 1) : relativePath;
}

function extensionOf(relativePath: string): string {
  const base = baseNameOf(relativePath);
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : "";
}

function stemOf(relativePath: string): string {
  const base = baseNameOf(relativePath);
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(0, dot) : base;
}

function directoryOf(relativePath: string): string {
  const slash = relativePath.lastIndexOf("/");
  return slash >= 0 && slash > 0 ? relativePath.slice(0, slash) : ".";
}

function exportSearchDirs(directory: string): string[] {
  const dirs = [directory];
  if (directory !== ".") {
    const slash = directory.lastIndexOf("/");
    const parent = slash >= 0 ? directory.slice(0, slash) : "";
    dirs.push(parent ? `${parent}/exports` : "exports", parent ? `${parent}/deliverables` : "deliverables");
  }
  dirs.push("exports", "deliverables");
  return [...new Set(dirs)];
}

/** Marks brand files, pairs source masters with exports, and sets directories. */
function enrichAssets(assets: WorkspaceAsset[]): void {
  const bySlot = new Map<string, WorkspaceAsset[]>();
  for (const asset of assets) {
    asset.directory = directoryOf(asset.path);
    if (asset.path.toLowerCase().startsWith("brand/")) {
      asset.assetRole = "brand";
    } else if (MASTER_EXTENSIONS.has(extensionOf(asset.path))) {
      asset.assetRole = "master";
    }
    const slot = `${asset.directory}\0${stemOf(asset.path)}`;
    const list = bySlot.get(slot) ?? [];
    list.push(asset);
    bySlot.set(slot, list);
  }
  const masters = assets
    .filter((asset) => asset.assetRole === "master")
    .sort((a, b) => a.path.localeCompare(b.path));
  const claimed = new Set<string>();
  for (const master of masters) {
    const stem = stemOf(master.path);
    const candidates: WorkspaceAsset[] = [];
    for (const dir of exportSearchDirs(master.directory ?? ".")) {
      for (const candidate of bySlot.get(`${dir}\0${stem}`) ?? []) {
        const ext = extensionOf(candidate.path);
        if (candidate.assetRole !== undefined || claimed.has(candidate.path)) continue;
        if (typeof EXPORT_PRIORITY[ext] !== "number") continue;
        candidates.push(candidate);
      }
    }
    candidates.sort((a, b) => {
      const extDiff = (EXPORT_PRIORITY[extensionOf(a.path)] ?? 99) - (EXPORT_PRIORITY[extensionOf(b.path)] ?? 99);
      if (extDiff !== 0) return extDiff;
      const timeDiff = (b.modifiedAt ?? "").localeCompare(a.modifiedAt ?? "");
      return timeDiff !== 0 ? timeDiff : a.path.localeCompare(b.path);
    });
    const chosen = candidates[0];
    if (!chosen) continue;
    claimed.add(chosen.path);
    chosen.assetRole = "export";
    chosen.companionPreview = master.path;
    master.companionPreview = chosen.path;
  }
}

/**
 * Recursively lists recognized assets under the given workspace-relative
 * directories. Missing directories and paths escaping the workspace are
 * skipped silently, skipped directories and overlapping directories are
 * de-duplicated, symlinks are not followed, and results are sorted by
 * modification time (newest first, then path ascending) before limiting to at
 * most {@link MAX_ASSET_LIST_LIMIT} entries (100 by default).
 */
export function listWorkspaceAssets(
  workspaceDir: string,
  assetDirs: readonly string[],
  kind?: AssetKind | "all" | "other" | null,
  limit?: number,
): WorkspaceAsset[] {
  const root = resolveWorkspacePath(workspaceDir, ".");
  if (root === undefined) return [];
  const rootReal = realpathOrUndefined(root) ?? realpathOrUndefined(workspaceDir);
  const requested =
    limit === undefined || !Number.isFinite(limit) ? MAX_ASSET_LIST_LIMIT : Math.floor(limit);
  const effectiveLimit = Math.max(0, Math.min(MAX_ASSET_LIST_LIMIT, requested));
  if (effectiveLimit === 0) return [];

  const found = new Map<string, WorkspaceAsset>();
  const visited = new Set<string>();
  const visit = (dirAbsolute: string, depth: number): void => {
    if (depth > 12 || found.size >= 5000) return;
    const key = canonicalDirKey(dirAbsolute);
    if (visited.has(key)) return;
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
      if (kind && kind !== "all") {
        const matches = kind === "other" ? assetKind === "document" || assetKind === "web" : assetKind === kind;
        if (!matches) continue;
      }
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
      found.set(absolute, {
        path: relativePath,
        absolutePath: absolute.replace(/\\/g, "/"),
        kind: assetKind,
        sizeBytes,
        ...(modifiedAt ? { modifiedAt } : {}),
      });
    }
  };

  for (const dir of assetDirs ?? []) {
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
  enrichAssets(enriched);
  return enriched
    .sort((a, b) => {
      const timeCompare = (b.modifiedAt ?? "").localeCompare(a.modifiedAt ?? "");
      return timeCompare !== 0 ? timeCompare : a.path.localeCompare(b.path);
    })
    .slice(0, effectiveLimit);
}
