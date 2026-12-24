export interface OutputSnapshot {
    mtimeMs: number;
    sizeBytes: number;
    sha256: string;
}
export type FreshOutputCheck = {
    ok: true;
    sizeBytes: number;
} | {
    ok: false;
    message: string;
};
/** Capture size, mtime and SHA-256 of an existing output file before running Inkscape. */
export declare function snapshotOutputFile(filePath: string): Promise<OutputSnapshot | null>;
/** Verify an output was created/rewritten, accepting changed content even when coarse mtime did not tick. */
export declare function checkFreshOutput(outputPath: string, before: OutputSnapshot | null, startedAtMs: number): Promise<FreshOutputCheck>;
//# sourceMappingURL=output-freshness.d.ts.map