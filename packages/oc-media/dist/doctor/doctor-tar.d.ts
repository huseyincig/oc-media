export declare const MAX_TAR_ENTRIES = 512;
export declare const MAX_TAR_BYTES: number;
export declare class TarArchiveError extends Error {
    constructor(message: string);
}
/** Safely extracts a gzip-compressed USTAR/PAX tar archive into an existing staging directory. */
export declare function extractSafeTarGz(archive: Buffer, stageDir: string): void;
//# sourceMappingURL=doctor-tar.d.ts.map