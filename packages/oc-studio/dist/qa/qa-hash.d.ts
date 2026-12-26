export declare class QaOversizeError extends Error {
    constructor(maxBytes: number);
}
/** Streams a file through SHA-256; the size is the number of bytes actually hashed. */
export declare function hashFile(absPath: string, signal?: AbortSignal, maxBytes?: number): Promise<{
    sha256: string;
    sizeBytes: number;
}>;
//# sourceMappingURL=qa-hash.d.ts.map