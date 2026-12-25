/** Rename with brief backoff on Windows transient EPERM/EBUSY/EACCES file locks. */
export declare function renameWithRetrySync(fromPath: string, toPath: string, platform?: NodeJS.Platform): void;
/** Atomic write via sibling temp file; remove temp on every failure path. */
export declare function atomicWriteBufferSync(filePath: string, content: Buffer): void;
/** Create a read-only (`0o400`) immutable file, failing if the target already exists. */
export declare function writeImmutableBufferSync(filePath: string, content: Buffer): void;
/** Temp files younger than this may belong to a concurrent live MCP instance and must not be swept. */
export declare const STALE_TEMP_MAX_AGE_MS: number;
/** Remove orphaned atomic-write temp files older than the safe age threshold. */
export declare function sweepOrphanedTempFiles(rootDir: string, depth?: number, nowMs?: number): number;
//# sourceMappingURL=session-files.d.ts.map