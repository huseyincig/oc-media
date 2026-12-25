import { isLoopbackUrl } from "./rpc-tool-surfaces.js";
import type { LaunchToolSurfaceOutput, ReadToolContextOutput, StopToolSurfaceOutput, ToolSurfaceInfo, ToolSurfaceManagerOptions } from "./rpc-tool-surfaces.js";
export type { ToolSurfaceCallOptions, ToolSurfaceChildLike, ToolSurfaceExec, ToolSurfaceExecOptions, ToolSurfaceExecResult, ToolSurfaceFindOnPath, ToolSurfaceFindOptions, ToolSurfaceManagerOptions, ToolSurfaceReadableLike, ToolSurfaceSpawn, ToolSurfaceSpawnOptions, } from "./rpc-tool-surfaces.js";
export { HYPERFRAMES_CAPABILITIES, HYPERFRAMES_TITLE, MAKEMYCLIP_CAPABILITIES, MAKEMYCLIP_TITLE, MAX_MANAGED_CLIP_PROCESSES, TOOL_SURFACE_LAUNCH_TIMEOUT_MS, TOOL_SURFACE_LIST_TIMEOUT_MS, isLoopbackUrl, normalizeLoopbackUrl, } from "./rpc-tool-surfaces.js";
export declare const HYPERFRAMES_NO_COMPOSITION_DETAIL = "No HyperFrames composition in this workspace yet (needs hyperframes.json or index.html with data-composition-id).";
/** Creates the injectable HyperFrames + MakeMyClip surface manager. */
export declare function createToolSurfaceManager(options?: ToolSurfaceManagerOptions): {
    list: (first?: unknown, second?: unknown) => Promise<ToolSurfaceInfo[]>;
    launch: (first: unknown, second?: unknown, third?: unknown) => Promise<LaunchToolSurfaceOutput>;
    stop: (first: unknown, second?: unknown, third?: unknown) => Promise<StopToolSurfaceOutput>;
    readContext: (first?: unknown, second?: unknown, third?: unknown) => Promise<ReadToolContextOutput>;
    getCachedSurfaces: (first?: unknown, second?: unknown) => Promise<ToolSurfaceInfo[]>;
    dispose: () => Promise<void>;
    isLoopbackUrl: typeof isLoopbackUrl;
};
export type ToolSurfaceManager = ReturnType<typeof createToolSurfaceManager>;
//# sourceMappingURL=tool-surfaces.d.ts.map