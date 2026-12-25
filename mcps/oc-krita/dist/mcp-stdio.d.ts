/**
 * Zero-dependency newline-delimited JSON-RPC 2.0 MCP stdio server.
 *
 * Only JSON-RPC responses are written to stdout, one line per message.
 * Diagnostics go to stderr (or an injected logger for tests). Both LF and
 * CRLF input line endings are accepted. The exported {@link McpServer} can be
 * driven in-memory via `handleLine`/`handleMessage` without spawning a child.
 */
import type { JsonObject, JsonRpcId, ToolDefinition, ToolResult } from "./types.js";
export declare const DEFAULT_PROTOCOL_VERSION = "2025-06-18";
export declare const SUPPORTED_PROTOCOL_VERSIONS: readonly ["2024-11-05", "2025-03-26", "2025-06-18", "2025-11-25"];
export declare const MAX_NDJSON_LINE_BYTES: number;
export declare const PARSE_ERROR = -32700;
export declare const INVALID_REQUEST = -32600;
export declare const METHOD_NOT_FOUND = -32601;
export declare const INVALID_PARAMS = -32602;
export declare const INTERNAL_ERROR = -32603;
export interface JsonRpcRequest {
    jsonrpc: "2.0";
    id?: JsonRpcId;
    method: string;
    params?: unknown;
}
export interface JsonRpcErrorObject {
    code: number;
    message: string;
    data?: unknown;
}
export interface JsonRpcSuccessResponse {
    jsonrpc: "2.0";
    id: JsonRpcId;
    result: unknown;
}
export interface JsonRpcErrorResponse {
    jsonrpc: "2.0";
    id: JsonRpcId;
    error: JsonRpcErrorObject;
}
export type JsonRpcResponse = JsonRpcSuccessResponse | JsonRpcErrorResponse;
/** Protocol-level failure mapped to a JSON-RPC error response. */
export declare class RpcFailure extends Error {
    readonly code: number;
    readonly data?: unknown;
    constructor(code: number, message: string, data?: unknown);
}
export interface McpServerOptions {
    name: string;
    version: string;
    /** Optional server instructions returned verbatim from `initialize`. */
    instructions?: string;
    tools?: readonly ToolDefinition[];
    defaultProtocolVersion?: string;
    /** Diagnostics sink; defaults to prefixed stderr output. */
    logger?: (message: string) => void;
}
export declare function isObject(value: unknown): value is JsonObject;
export declare function errorMessage(error: unknown): string;
export declare function logStderr(message: string, prefix?: string): void;
/** Build a successful text tool result. */
export declare function textResult(text: string): ToolResult;
/** Build a successful image tool result (base64 payload). */
export declare function imageResult(data: string, mimeType?: string, text?: string): ToolResult;
/** Build a tool-level error result that the model can inspect and recover from. */
export declare function toolError(text: string): ToolResult;
export declare class McpServer {
    readonly name: string;
    readonly version: string;
    readonly instructions: string;
    readonly defaultProtocolVersion: string;
    private readonly toolList;
    private readonly toolsByName;
    private readonly inFlight;
    private readonly immediate;
    private readonly cancelledRequestIds;
    private readonly log;
    private input;
    private queue;
    private shuttingDown;
    private stdinIsProcess;
    constructor(options: McpServerOptions);
    /** Return a shallow copy of registered tool definitions. */
    listTools(): ToolDefinition[];
    /** Look up a registered tool by exact name. */
    getTool(name: string): ToolDefinition | undefined;
    /** Abort all in-flight tool calls associated with `requestId`. */
    abortRequest(requestId: JsonRpcId, reason?: string): boolean;
    private trackController;
    private untrackController;
    private abortAllInFlight;
    private errorResponse;
    private successResponse;
    /** Handle one decoded JSON-RPC message. Notifications return `null`. */
    handleMessage(message: unknown): Promise<JsonRpcResponse | null>;
    /** Process one raw input line and return the serialized response, or `null`. */
    handleLine(line: string): Promise<string | null>;
    private handleInitialize;
    private handleToolsList;
    private handleCancellation;
    private rememberCancelledRequest;
    private handleToolsCall;
    private dispatch;
    private drain;
    /**
     * Attach to readable/writable streams and handle newline-delimited messages.
     * Resolves once the input stream closes and all queued responses are drained.
     */
    serve(input?: NodeJS.ReadableStream, output?: NodeJS.WritableStream): Promise<void>;
    private isBypassQueueLine;
    private handleImmediateCancellation;
    /** Start the stdio server on process.stdin/process.stdout. */
    start(): void;
    /** Stop reading input, release stdin, and wait for queued responses. */
    close(exitCode?: number): Promise<void>;
}
//# sourceMappingURL=mcp-stdio.d.ts.map