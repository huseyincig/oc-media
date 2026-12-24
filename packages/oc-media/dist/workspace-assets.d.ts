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
export declare const ASSET_EXTENSIONS: Readonly<Record<string, AssetKind>>;
/** Directory names skipped at every recursion depth during asset scans. */
export declare const SKIP_DIRS: ReadonlySet<string>;
/** Default and maximum number of assets returned by a workspace listing. */
export declare const MAX_ASSET_LIST_LIMIT = 100;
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
/** Classifies a file path by extension, or returns `undefined` when unknown. */
export declare function classifyAssetPath(filePath: string): AssetKind | undefined;
/** Alias for {@link classifyAssetPath}. */
export declare const classifyAsset: typeof classifyAssetPath;
/**
 * Recursively lists recognized assets under the given workspace-relative
 * directories. Missing directories and paths escaping the workspace are
 * skipped silently, skipped directories and overlapping directories are
 * de-duplicated, symlinks are not followed, and results are sorted by
 * modification time (newest first, then path ascending) before limiting to at
 * most {@link MAX_ASSET_LIST_LIMIT} entries (100 by default).
 */
export declare function listWorkspaceAssets(workspaceDir: string, assetDirs: readonly string[], kind?: AssetKind | "all" | "other" | null, limit?: number): WorkspaceAsset[];
//# sourceMappingURL=workspace-assets.d.ts.map