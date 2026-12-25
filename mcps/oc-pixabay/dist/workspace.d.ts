export declare const STALE_TMP_MAX_AGE_MS: number;
/** Best-effort removal of stale `.tmp.*` files older than the safe age threshold. */
export declare function sweepStaleTempFiles(directory: string, maxAgeMs?: number, nowMs?: number): number;
export declare function isInsideOrEqual(root: string, candidate: string): boolean;
/** Verify the nearest existing ancestor (or target) resolves inside the canonical root. */
export declare function assertRealConfined(realRoot: string, candidate: string): void;
export declare function atomicRename(temp: string, target: string): void;
export declare function atomicWriteFile(target: string, data: string): void;
export declare function atomicCopyFile(source: string, target: string): void;
export declare function abortDownloadError(signal?: AbortSignal): Error;
export interface WorkspaceTarget {
    root: string;
    realRoot: string;
    target: string;
    relative: string;
    assetsRoot: string;
}
export interface WorkspaceEntry {
    entry_id: string;
    path: string;
    attribution: string;
    attribution_notice: string;
}
export declare function resolveWorkspaceTarget(kind: "image" | "video", hitId: number | string, size: string, ext: string, options: {
    workspaceDir?: string;
    workspacePath?: string;
}): WorkspaceTarget;
export declare function exportToWorkspace(entry: WorkspaceEntry, target: WorkspaceTarget): string;
//# sourceMappingURL=workspace.d.ts.map