import type { FetchLike } from "./client.js";
export declare const ENTRY_ID_PATTERN: RegExp;
export type LibraryKind = "image" | "video";
export interface AttributableHit {
    id: number | string;
    user: string;
    pageURL: string;
}
export interface LibraryEntry {
    entry_id: string;
    hit_id: number | string;
    kind: LibraryKind;
    size: string;
    path: string;
    bytes: number;
    content_type: string;
    source_url: string;
    by: string;
    page_url: string;
    attribution: string;
    attribution_notice: string;
    downloaded_at: string;
}
export interface LibraryDownloadResult extends LibraryEntry {
    deduped: boolean;
    workspace_path?: string;
}
export interface LibraryOptions {
    timeoutMs?: number;
}
export interface DownloadOptions {
    saveToWorkspace?: boolean;
    workspaceDir?: string;
    workspacePath?: string;
    signal?: AbortSignal;
    timeoutMs?: number;
}
/** Validate that a download URL is an HTTPS Pixabay URL without credentials or custom ports. */
export declare function validateDownloadUrl(raw: string): URL;
export declare class Library {
    readonly libraryDir: string;
    readonly manifestPath: string;
    readonly timeoutMs: number;
    private readonly fetchImpl;
    constructor(libraryDir: string, manifestPath: string, fetchImpl?: FetchLike, options?: LibraryOptions | number);
    private sweepTempFiles;
    private quarantineCorruptManifest;
    private loadManifest;
    private saveManifest;
    private isConfinedLibraryPath;
    private isExistingLibraryFile;
    private fetchWithRedirects;
    private downloadToTemp;
    download(hit: AttributableHit, size: string, url: string, kind: LibraryKind, options?: DownloadOptions): Promise<LibraryDownloadResult>;
    list(): LibraryEntry[];
    count(): number;
    remove(entryId: string): boolean;
}
//# sourceMappingURL=library.d.ts.map