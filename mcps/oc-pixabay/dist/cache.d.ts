export declare const CACHE_KEY_PATTERN: RegExp;
export declare const MAX_CACHE_FILE_BYTES: number;
export interface CacheEntry {
    created: number;
    [key: string]: unknown;
}
export type CacheEntryInput = Record<string, unknown> & {
    created?: number;
};
/** Stable JSON representation with recursively sorted object keys. */
export declare function stableSortedJson(value: unknown): string;
/** Hash an endpoint and query parameters (ignoring page/per_page) into a 16-char result ID. */
export declare function computeResultId(endpoint: string, params: Record<string, unknown>): string;
export declare class DiskCache {
    readonly cacheDir: string;
    readonly ttlSeconds: number;
    private readonly now;
    constructor(cacheDir: string, ttlSeconds?: number, nowMs?: (() => number) | number);
    private fileFor;
    private isExpired;
    private safeUnlink;
    private readExistingCreated;
    get(key: string): CacheEntry | null;
    /** Pass `refresh` when `entry` holds newly fetched data so its TTL restarts. */
    set(key: string, entry: CacheEntryInput, options?: {
        refresh?: boolean;
    }): CacheEntry;
    keys(): string[];
    delete(key: string): boolean;
    /** Remove expired and corrupt cache files, returning the number deleted. */
    purgeExpired(): number;
}
//# sourceMappingURL=cache.d.ts.map