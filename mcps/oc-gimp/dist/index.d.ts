#!/usr/bin/env node
import { type GimpCommandExecutor } from "./gimp-runner.js";
import { McpServer } from "./mcp-stdio.js";
import { type LaunchGuiOutcome, type OcGimpRuntime } from "./tools-doc.js";
import type { GimpBinary, ToolDefinition } from "./types.js";
export declare const SERVER_NAME = "oc-gimp";
export declare const SERVER_VERSION = "0.1.0";
export declare const SERVER_INSTRUCTIONS: string;
export interface OcGimpServerOptions {
    workspaceRoot?: string;
    binary?: GimpBinary | null;
    detect?: (refresh?: boolean) => GimpBinary | null | Promise<GimpBinary | null>;
    executor?: GimpCommandExecutor | {
        executor: GimpCommandExecutor;
    };
    launchGui?: (binary: GimpBinary, filePath: string) => LaunchGuiOutcome | Promise<LaunchGuiOutcome>;
    fontDirs?: string[];
    logger?: (message: string) => void;
    name?: string;
    version?: string;
    now?: () => Date;
    sessionsDir?: string;
}
export interface OcGimpServer {
    server: McpServer;
    runtime: OcGimpRuntime;
    tools: ToolDefinition[];
    start: () => void;
}
/** Create the in-memory MCP server and runtime without touching stdio. */
export declare function createOcGimpServer(options?: OcGimpServerOptions): OcGimpServer;
/** Return true only when the module URL is the process entry script (symlink and Windows safe). */
export declare function isDirectExecution(argv?: string[], moduleUrl?: string): boolean;
/** Backwards-compatible alias for {@link isDirectExecution}. */
export declare const isMainModule: typeof isDirectExecution;
export * from "./types.js";
export * from "./mcp-stdio.js";
export * from "./gimp-discovery.js";
export * from "./gimp-runner.js";
export * from "./fonts-cmap.js";
export * from "./png-inspect.js";
export * from "./session-store.js";
export * from "./gimp-python-gen.js";
export * from "./gimp-python-ops.js";
export { createDocTools, type LaunchGuiOutcome, type OcGimpRuntime } from "./tools-doc.js";
export { createEditTools } from "./tools-edit.js";
export { createExportTools } from "./tools-export.js";
//# sourceMappingURL=index.d.ts.map