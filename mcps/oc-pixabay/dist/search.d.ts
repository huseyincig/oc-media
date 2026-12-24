import { type PixabayClient, type PixabayHit } from "./client.js";
import { type CacheEntry, type DiskCache } from "./cache.js";
import { type SlimImage, type SlimVideo } from "./projections.js";
export type SearchKind = "image" | "video";
export type SearchKindInput = SearchKind | "images" | "videos";
export interface SearchCacheEntry extends CacheEntry {
    result_id: string;
    kind: SearchKind;
    endpoint: string;
    params: Record<string, string>;
    hits: PixabayHit[];
    total_hits: number;
    total: number;
    pages_fetched: number;
    page_size: number;
    cursor: number;
}
export interface SearchResult {
    result_id: string;
    kind: SearchKind;
    offset: number;
    returned: number;
    total_hits: number;
    cached_hits: number;
    more: boolean;
    attribution_notice: string;
    hits: Array<SlimImage | SlimVideo>;
}
export type SearchDetail = PixabayHit & {
    result_id: string;
    kind: SearchKind;
    attribution: string;
    attribution_notice: string;
};
export declare class ResultExpiredError extends Error {
    readonly resultId: string;
    constructor(resultId: string);
}
export declare class HitNotFoundError extends Error {
    readonly resultId: string;
    readonly hitId: number | string;
    constructor(resultId: string, hitId: number | string);
}
export declare class SearchService {
    readonly client: PixabayClient;
    readonly cache: DiskCache;
    constructor(client: PixabayClient, cache: DiskCache);
    private readEntry;
    private requireEntry;
    private fetchPage;
    private buildResult;
    search(kindInput: SearchKindInput, params: Record<string, unknown>, fullTags?: boolean, signal?: AbortSignal): Promise<SearchResult>;
    paginate(resultId: string, fullTags?: boolean, signal?: AbortSignal): Promise<SearchResult>;
    lookup(resultId: string, hitId: number | string): {
        entry: SearchCacheEntry;
        hit: PixabayHit;
    };
    getHit(resultId: string, hitId: number | string): PixabayHit;
    detail(resultId: string, hitId: number | string): SearchDetail;
}
//# sourceMappingURL=search.d.ts.map