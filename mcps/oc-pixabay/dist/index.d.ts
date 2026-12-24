#!/usr/bin/env node
import { type PixabayRuntime, type RuntimeOptions, type ToolDefinition } from "./tools.js";
export * from "./config.js";
export * from "./client.js";
export * from "./cache.js";
export * from "./projections.js";
export * from "./search.js";
export * from "./library.js";
export * from "./tools.js";
export declare const SERVER_NAME = "oc-pixabay";
export declare const SERVER_VERSION = "0.1.0";
export declare const DEFAULT_PROTOCOL_VERSION = "2025-06-18";
export declare const SUPPORTED_PROTOCOL_VERSIONS: readonly ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
export declare const MAX_LINE_BYTES: number;
export interface PixabayServer {
    runtime: PixabayRuntime;
    tools: ToolDefinition[];
}
/** Create an in-memory server runtime and tool registry without touching stdio. */
export declare function createPixabayServer(options?: RuntimeOptions): PixabayServer;
export declare function handleInitialize(params: unknown): unknown;
export declare function handleToolsList(): unknown;
export declare function handleLine(line: string): Promise<void>;
export declare function isFastMethodLine(line: string): boolean;
export declare function isMainModule(argv?: string[], moduleUrl?: string): boolean;
//# sourceMappingURL=index.d.ts.map