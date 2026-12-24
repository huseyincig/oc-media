import { type PixabayConfig } from "./config.js";
import { PixabayClient, type FetchLike, type SleepLike } from "./client.js";
import { DiskCache } from "./cache.js";
import { SearchService } from "./search.js";
import { Library } from "./library.js";
export interface ToolTextContent {
    type: "text";
    text: string;
}
export interface ToolResult {
    content: ToolTextContent[];
    isError?: boolean;
}
export interface ToolContext {
    requestId: string | number | null;
    signal?: AbortSignal;
}
export interface ToolDefinition {
    name: string;
    description: string;
    inputSchema: Record<string, unknown>;
    handler: (args: Record<string, unknown>, context: ToolContext) => ToolResult | Promise<ToolResult>;
}
export interface PixabayRuntime {
    config: PixabayConfig;
    client: PixabayClient;
    cache: DiskCache;
    search: SearchService;
    library: Library;
    workspaceDir: string;
}
export interface RuntimeOptions {
    env?: NodeJS.ProcessEnv;
    homeDir?: string;
    fetchImpl?: FetchLike;
    sleepImpl?: SleepLike;
    now?: (() => number) | number;
    workspaceDir?: string;
    timeoutMs?: number;
    maxRetries?: number;
}
export declare function createPixabayRuntime(options?: RuntimeOptions): PixabayRuntime;
export declare function createPixabayTools(runtime: PixabayRuntime): ToolDefinition[];
//# sourceMappingURL=tools.d.ts.map