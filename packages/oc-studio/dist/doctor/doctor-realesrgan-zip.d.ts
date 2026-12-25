/** Verified SHA-256 digests for the official xinntao/Real-ESRGAN v0.2.5.0 archives. */
export declare const REALESRGAN_RELEASE_SHA256: Partial<Record<NodeJS.Platform, string>>;
export declare const MAX_REALESRGAN_DOWNLOAD_BYTES: number;
export declare const MAX_REALESRGAN_ENTRIES = 100;
export declare const MAX_REALESRGAN_UNCOMPRESSED_BYTES: number;
export type RealesrganArchiveErrorCode = "http-error" | "too-large" | "invalid-archive" | "hash-mismatch";
export declare class RealesrganArchiveError extends Error {
    readonly code: RealesrganArchiveErrorCode;
    constructor(code: RealesrganArchiveErrorCode, message: string);
}
export interface DownloadRealesrganOptions {
    controller: AbortController;
    maxBytes?: number;
}
/** Downloads an archive with a strict byte cap enforced from headers and streamed chunks. */
export declare function downloadRealesrganZip(fetchImpl: typeof fetch, url: string, options: DownloadRealesrganOptions): Promise<Buffer>;
export interface SafeZipExtractOptions {
    stagePrefix?: string;
    backupPrefix?: string;
    validateStage?: (stageDir: string) => void;
}
/** Safely validates and extracts any ZIP archive using staging, bounds, and zip-slip checks. */
export declare function extractSafeZipArchive(zip: Buffer, destDir: string, options?: SafeZipExtractOptions): void;
/**
 * Verifies the pinned SHA-256 digest before validating and extracting the ZIP.
 * The optional digest is for internal unit tests only; production callers always
 * pass the platform digest from {@link REALESRGAN_RELEASE_SHA256}.
 */
export declare function verifyAndExtractRealesrganZip(zip: Buffer, destDir: string, platform: NodeJS.Platform, expectedSha256?: string): void;
//# sourceMappingURL=doctor-realesrgan-zip.d.ts.map