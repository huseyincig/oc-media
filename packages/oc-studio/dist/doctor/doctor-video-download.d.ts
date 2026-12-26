export type VideoDownloadErrorCode = "aborted" | "timeout" | "http-error" | "too-large" | "invalid-url" | "host-not-allowed" | "invalid-response" | "redirects" | "network";
export declare class VideoDownloadError extends Error {
    readonly code: VideoDownloadErrorCode;
    constructor(code: VideoDownloadErrorCode, message: string);
}
export interface VideoDownloadPolicy {
    allowedHost: (host: string) => boolean;
    maxBytes: number;
    maxRedirects?: number;
    signal?: AbortSignal;
    timeoutMs?: number;
}
export declare function isAllowedGithubReleaseHost(host: string): boolean;
/** Downloads an allowlisted HTTPS URL into memory with redirects and size cap enforced. */
export declare function downloadBufferWithPolicy(fetchImpl: typeof fetch, url: string, policy: VideoDownloadPolicy): Promise<Buffer>;
/** Streams an allowlisted HTTPS URL to a temp file while computing its SHA-256 digest. */
export declare function downloadFileWithSha256(fetchImpl: typeof fetch, url: string, outputPath: string, policy: VideoDownloadPolicy): Promise<{
    bytes: number;
    sha256: string;
}>;
//# sourceMappingURL=doctor-video-download.d.ts.map