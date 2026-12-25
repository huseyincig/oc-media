#!/usr/bin/env node
import { type KritaResourcePaths } from "./krita-discovery.js";
import { type KritaCommandExecutor, type LaunchKritaBackgroundResult } from "./krita-runner.js";
import { McpServer } from "./mcp-stdio.js";
import { type LaunchGuiOutcome, type OcKritaBridgeClient, type OcKritaRuntime } from "./tools-doc.js";
import type { KritaBinary, ToolDefinition } from "./types.js";
export declare const SERVER_NAME = "oc-krita";
export declare const SERVER_VERSION = "0.1.0";
export declare const SERVER_INSTRUCTIONS: string;
export interface OcKritaServerOptions {
    workspaceRoot?: string;
    binary?: KritaBinary | null;
    detect?: (refresh?: boolean) => KritaBinary | null | Promise<KritaBinary | null>;
    bridgeClient?: OcKritaBridgeClient;
    autoLaunchBridge?: boolean;
    launchBackground?: (binary: KritaBinary) => Promise<LaunchKritaBackgroundResult>;
    stopBackground?: (pids: {
        launcherPid?: number;
        bridgePid?: number;
    }) => void;
    backgroundStartupTimeoutMs?: number;
    backgroundPollIntervalMs?: number;
    backgroundIdleMs?: number;
    executor?: KritaCommandExecutor | {
        executor: KritaCommandExecutor;
    };
    launchGui?: (binary: KritaBinary, filePath: string) => LaunchGuiOutcome | Promise<LaunchGuiOutcome>;
    resourcePaths?: Partial<KritaResourcePaths>;
    fontDirs?: string[];
    logger?: (message: string) => void;
    name?: string;
    version?: string;
    now?: () => Date;
    sessionsDir?: string;
}
export interface OcKritaServer {
    server: McpServer;
    runtime: OcKritaRuntime;
    tools: ToolDefinition[];
    start: () => void;
    dispose: () => void;
}
/** Create the in-memory MCP server and runtime without touching stdio. */
export declare function createOcKritaServer(options?: OcKritaServerOptions): OcKritaServer;
/** Return true only when the module URL is the process entry script (symlink and Windows safe). */
export declare function isDirectExecution(argv?: string[], moduleUrl?: string): boolean;
/** Backwards-compatible alias for {@link isDirectExecution}. */
export declare const isMainModule: typeof isDirectExecution;
export * from "./types.js";
export * from "./mcp-stdio.js";
export * from "./krita-discovery.js";
export * from "./krita-bridge.js";
export * from "./krita-background.js";
export * from "./krita-runner.js";
export * from "./fonts-cmap.js";
export * from "./png-inspect.js";
export * from "./png-transform.js";
export * from "./kra-inspect.js";
export * from "./session-store.js";
export { createDocTools, type LaunchGuiOutcome, type OcKritaBridgeCallOptions, type OcKritaBridgeClient, type OcKritaBridgeStatusOptions, type OcKritaRuntime, type RunningBridge, } from "./tools-doc.js";
export { createEditTools } from "./tools-edit.js";
export { createAnimExportTools } from "./tools-anim-export.js";
//# sourceMappingURL=index.d.ts.map