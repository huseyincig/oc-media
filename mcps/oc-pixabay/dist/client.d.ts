export declare const IMAGE_ENDPOINT = "https://pixabay.com/api/";
export declare const VIDEO_ENDPOINT = "https://pixabay.com/api/videos/";
export interface PixabayImageHit {
    id: number;
    pageURL: string;
    type: string;
    tags: string;
    previewURL: string;
    previewWidth: number;
    previewHeight: number;
    webformatURL: string;
    webformatWidth: number;
    webformatHeight: number;
    largeImageURL: string;
    imageWidth: number;
    imageHeight: number;
    imageSize: number;
    fullHDURL?: string;
    imageURL?: string;
    vectorURL?: string;
    views?: number;
    downloads?: number;
    likes?: number;
    comments?: number;
    user_id?: number;
    user: string;
    userImageURL?: string;
    [key: string]: unknown;
}
export interface VideoRendition {
    url: string;
    width: number;
    height: number;
    size: number;
    thumbnail?: string;
    [key: string]: unknown;
}
export interface PixabayVideoHit {
    id: number;
    pageURL: string;
    type: string;
    tags: string;
    duration: number;
    picture_id?: string;
    videos: Partial<Record<"large" | "medium" | "small" | "tiny", VideoRendition>>;
    views?: number;
    downloads?: number;
    likes?: number;
    comments?: number;
    user_id?: number;
    user: string;
    userImageURL?: string;
    [key: string]: unknown;
}
export type PixabayHit = PixabayImageHit | PixabayVideoHit;
export interface PixabaySearchResponse<T> {
    total: number;
    totalHits: number;
    hits: T[];
}
export type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
export type SleepLike = (ms: number) => Promise<void>;
export interface RateLimitSnapshot {
    limit: number | null;
    remaining: number | null;
    reset_seconds: number | null;
}
export declare class PixabayError extends Error {
    readonly status: number | null;
    readonly statusCode: number | null;
    readonly retryable: boolean;
    constructor(message: string, status?: number | null, retryable?: boolean);
}
type HeaderSource = Headers | {
    get(name: string): string | null;
} | Record<string, string | undefined>;
/** Latest rate-limit headers observed from API responses. */
export declare class RateLimitState {
    limit: number | null;
    remaining: number | null;
    reset_seconds: number | null;
    update(headers: HeaderSource): void;
    reset(): void;
    get snapshot(): RateLimitSnapshot;
    get state(): RateLimitSnapshot;
    toJSON(): RateLimitSnapshot;
}
/** Normalize API query parameters: drop empty/falsy noise, stringify booleans, force defaults. */
export declare function normalizeParams(params: Record<string, unknown>, apiKey?: string, pageSize?: number): Record<string, string>;
export interface PixabayClientOptions {
    apiKey: string;
    fetchImpl?: FetchLike;
    sleepImpl?: SleepLike;
    timeoutMs?: number;
    maxRetries?: number;
}
export declare class PixabayClient {
    readonly rateLimit: RateLimitState;
    readonly timeoutMs: number;
    readonly maxRetries: number;
    private readonly apiKey;
    private readonly fetchImpl;
    private readonly sleepImpl?;
    constructor(options: PixabayClientOptions);
    normalizeParams(params: Record<string, unknown>): Record<string, string>;
    get rateLimitState(): RateLimitState;
    searchImages(params: Record<string, unknown>, signal?: AbortSignal): Promise<PixabaySearchResponse<PixabayImageHit>>;
    searchVideos(params: Record<string, unknown>, signal?: AbortSignal): Promise<PixabaySearchResponse<PixabayVideoHit>>;
    private scrub;
    private redactError;
    private wait;
    private readBody;
    private request;
}
export {};
//# sourceMappingURL=client.d.ts.map