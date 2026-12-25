import type { ToolSurfaceChildLike, ToolSurfaceExec, ToolSurfaceFindOnPath, ToolSurfaceSpawn } from "./rpc-tool-surfaces.js";
/** Upper bound for buffered MakeMyClip stdout while waiting for its URL. */
export declare const MAX_CLIP_STDOUT_BUFFER: number;
export interface ClipUrlResult {
    url?: string;
    error?: string;
    cancelled?: boolean;
}
export declare function binaryExtraDirs(platform?: NodeJS.Platform): string[];
export declare const defaultExec: ToolSurfaceExec;
export declare const defaultSpawn: ToolSurfaceSpawn;
export declare const defaultFind: ToolSurfaceFindOnPath;
export declare function clipChildAlive(child: ToolSurfaceChildLike): boolean;
/** Terminates a child process and resolves once it exits (bounded by two grace windows). */
export declare function terminateChild(child: ToolSurfaceChildLike, graceMs: number): Promise<void>;
/** Collects a loopback preview URL from stdout, bounding the buffer and draining afterwards. */
export declare function waitForClipUrl(child: ToolSurfaceChildLike, timeoutMs: number, signal?: AbortSignal, cancelReason?: string): Promise<ClipUrlResult>;
//# sourceMappingURL=tool-surfaces-clip.d.ts.map