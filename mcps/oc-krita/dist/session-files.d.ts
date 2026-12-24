/** Atomic write via sibling temp file; remove temp on every failure path. */
export declare function atomicWriteBufferSync(filePath: string, content: Buffer): void;
/** Create a read-only (`0o400`) immutable file, failing if the target already exists. */
export declare function writeImmutableBufferSync(filePath: string, content: Buffer): void;
/** Remove orphaned atomic-write temp files left in session storage by a crashed process. */
export declare function sweepOrphanedTempFiles(rootDir: string, depth?: number): number;
//# sourceMappingURL=session-files.d.ts.map