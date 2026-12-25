export declare const LUCIDE_STATIC_VERSION = "1.96.0";
export declare const ICON_CDN_HOST = "cdn.jsdelivr.net";
export declare const LUCIDE_TAGS_URL = "https://cdn.jsdelivr.net/npm/lucide-static@1.96.0/tags.json";
export declare const LUCIDE_LICENSE_COMMENT = "<!-- @license lucide-static v1.96.0 - ISC -->";
export declare const MAX_ICON_CATALOG_BYTES: number;
export declare const MAX_ICON_SVG_BYTES: number;
export declare const ICON_CATALOG_CACHE_TTL_MS: number;
export declare const MAX_ICON_REDIRECTS = 5;
export declare const ICON_DOWNLOAD_TIMEOUT_MS = 20000;
export declare const MAX_ICON_SEARCH_RESULTS = 25;
export interface IconFetchOptions {
    fetchImpl?: typeof fetch;
    signal?: AbortSignal;
}
export interface IconCatalogEntry {
    name: string;
    tags: string[];
}
/** Clears the in-memory catalog cache (used by tests). */
export declare function clearIconCatalogCache(): void;
export declare function isValidIconName(name: unknown): name is string;
export declare function assertIconName(name: unknown): string;
/** Validates that an icon URL is HTTPS on the allowlisted host and inside the pinned package. */
export declare function assertAllowedIconUrl(rawUrl: string): URL;
export declare function lucideIconUrl(name: string): string;
/** Loads the pinned `tags.json` catalog (cached for 10 minutes; downloads zero icons). */
export declare function loadIconCatalog(options?: IconFetchOptions): Promise<IconCatalogEntry[]>;
/** Searches the catalog by icon name or tag (at most 25 matches). */
export declare function searchIconCatalog(options: IconFetchOptions & {
    query: string;
    limit?: number;
}): Promise<{
    icons: IconCatalogEntry[];
    totalMatches: number;
}>;
/**
 * Validates one Lucide SVG against an element/attribute allowlist and returns it
 * with the pinned license comment. Anything outside the allowlist is rejected.
 */
export declare function sanitizeLucideSvg(input: string | Buffer): string;
/** Downloads one pinned icon and returns its sanitized SVG text. */
export declare function downloadLucideSvg(name: string, options?: IconFetchOptions): Promise<string>;
//# sourceMappingURL=icons-catalog.d.ts.map