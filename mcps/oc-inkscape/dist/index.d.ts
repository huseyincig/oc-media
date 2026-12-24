#!/usr/bin/env node
import { type InkscapeCommandExecutor } from "./inkscape-runner.js";
import { McpServer } from "./mcp-stdio.js";
import { type LaunchGuiOutcome, type OcInkscapeRuntime } from "./tools-doc.js";
import type { InkscapeInfo, ToolDefinition } from "./types.js";
export declare const SERVER_NAME = "oc-inkscape";
export declare const SERVER_VERSION = "0.1.0";
export declare const SERVER_INSTRUCTIONS: string;
export interface OcInkscapeServerOptions {
    workspaceRoot?: string;
    binary?: InkscapeInfo;
    runner?: InkscapeCommandExecutor | {
        executor: InkscapeCommandExecutor;
    };
    detect?: (refresh?: boolean) => Promise<InkscapeInfo | null>;
    launchGui?: (binary: InkscapeInfo, svgPath: string) => LaunchGuiOutcome | Promise<LaunchGuiOutcome>;
    now?: () => Date;
    logger?: (message: string) => void;
    fontDirs?: string[];
    sessionsDir?: string;
}
export interface OcInkscapeServer {
    server: McpServer;
    runtime: OcInkscapeRuntime;
    tools: ToolDefinition[];
}
/** Create the in-memory MCP server and runtime without touching stdio. */
export declare function createOcInkscapeServer(options?: OcInkscapeServerOptions): OcInkscapeServer;
/** Return true only when the module URL is the process entry script (symlink and Windows safe). */
export declare function isMainModule(argv?: string[], moduleUrl?: string): boolean;
export * from "./types.js";
export * from "./mcp-stdio.js";
export * from "./inkscape-discovery.js";
export * from "./inkscape-runner.js";
export * from "./fonts-cmap.js";
export * from "./png-inspect.js";
export * from "./session-store.js";
export * from "./workspace-paths.js";
export * from "./svg-xml.js";
export * from "./svg-builders.js";
export * from "./svg-edit.js";
export * from "./svg-id-refs.js";
export * from "./svg-audit.js";
export * from "./svg-color.js";
export * from "./svg-path-bounds.js";
export { createDocTools, type LaunchGuiOutcome, type OcInkscapeRuntime } from "./tools-doc.js";
export { createEditTools } from "./tools-edit.js";
export { createExportTools } from "./tools-export.js";
//# sourceMappingURL=index.d.ts.map