import type { InkscapeInfo, JsonObject, ToolDefinition } from "./types.js";
import type { InkscapeRunOptions, LaunchGuiResult } from "./inkscape-runner.js";
import { type SessionStore } from "./session-store.js";
export type LaunchGuiOutcome = LaunchGuiResult | {
    pid: number | null;
    command?: string;
    args?: string[];
    error?: string;
};
/** Shared runtime handed to both tool factories and exposed by createOcInkscapeServer. */
export interface OcInkscapeRuntime {
    readonly workspaceRoot: string;
    readonly store: SessionStore;
    readonly binary: InkscapeInfo | null;
    resolveBinary(refresh?: boolean): Promise<InkscapeInfo | null>;
    runOptions(signal?: AbortSignal): InkscapeRunOptions;
    launchGui(binary: InkscapeInfo, svgPath: string): LaunchGuiOutcome | Promise<LaunchGuiOutcome>;
    fontDirs?: string[];
    logger?: (message: string) => void;
}
export declare function buildInkscapeInstallGuidance(platform?: NodeJS.Platform): JsonObject;
/** Build the seven document tools bound to one runtime. */
export declare function createDocTools(runtime: OcInkscapeRuntime): ToolDefinition[];
//# sourceMappingURL=tools-doc.d.ts.map