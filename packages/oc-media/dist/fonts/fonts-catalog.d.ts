export declare const FONTSOURCE_CATALOG_URL = "https://api.fontsource.org/v1/fonts";
export declare const GOOGLE_FONTS_CSS2_URL = "https://fonts.googleapis.com/css2";
export declare const MAX_WEIGHTS_PER_INSTALL = 4;
export declare const DEFAULT_INSTALL_WEIGHTS: readonly [400, 700];
export declare const MAX_FONT_DOWNLOAD_BYTES: number;
export declare const MAX_CATALOG_BYTES: number;
export declare const MAX_CSS_BYTES: number;
export declare const CATALOG_CACHE_TTL_MS: number;
export declare const ALLOWED_FONT_HOSTS: Set<string>;
export interface FontCatalogEntry {
    id: string;
    family: string;
    subsets: string[];
    weights: number[];
    styles: string[];
    category: string;
    variable: boolean;
}
export interface FontSearchOptions {
    query?: string;
    category?: string;
    subsets?: string[];
    checkText?: string;
    weight?: number;
    limit?: number;
    fetchImpl?: typeof fetch;
    signal?: AbortSignal;
}
export interface ResolvedFontDownload {
    weight: number;
    style: "normal" | "italic";
    url: string;
    weightRange?: {
        min: number;
        max: number;
    };
}
/** Clears the in-memory catalog cache (used by tests). */
export declare function clearFontCatalogCache(): void;
/** Validates that a font URL uses HTTPS on an allowlisted open-source font host. */
export declare function assertAllowedFontUrl(rawUrl: string): URL;
/** Fetches the keyless Fontsource catalog (cached for 10 minutes; zero font files downloaded). */
export declare function loadFontCatalog(options?: {
    fetchImpl?: typeof fetch;
    signal?: AbortSignal;
    forceRefresh?: boolean;
}): Promise<FontCatalogEntry[]>;
/** Searches the open-source font catalog without downloading any font binary. */
export declare function searchFontCatalog(options?: FontSearchOptions): Promise<{
    entries: FontCatalogEntry[];
    totalMatches: number;
    inferredSubsets: string[];
}>;
/** Normalizes and bounds requested weights (defaults to [400, 700], max 4 weights). */
export declare function normalizeInstallWeights(rawWeights?: readonly number[]): number[];
/** Resolves direct full-charset TTF download URLs for one Google Font family and selected weights. */
export declare function resolveGoogleFontTtfUrls(family: string, weights: readonly number[], options?: {
    italic?: boolean;
    fetchImpl?: typeof fetch;
    signal?: AbortSignal;
}): Promise<ResolvedFontDownload[]>;
/** Downloads one allowlisted font binary with a strict streaming byte cap and full-body timeout. */
export declare function downloadFontBinary(url: string, options?: {
    fetchImpl?: typeof fetch;
    signal?: AbortSignal;
}): Promise<Buffer>;
//# sourceMappingURL=fonts-catalog.d.ts.map