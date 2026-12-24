import type { JsonObject, JsonRpcId, ToolDefinition, ToolResult } from "./types.js";
export type { JsonRpcId };
export declare const DEFAULT_PROTOCOL_VERSION = "2025-06-18";
export declare const SUPPORTED_PROTOCOL_VERSIONS: readonly ["2024-11-05", "2025-03-26", "2025-06-18", "2025-11-25"];
export declare const MAX_LINE_BYTES: number;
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
//# sourceMappingURL=mcp-protocol.d.ts.map