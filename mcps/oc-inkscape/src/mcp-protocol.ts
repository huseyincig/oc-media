/** JSON-RPC protocol constants, wire types and result builders shared by the MCP stdio server. */
import process from "node:process";
import type { ImageContent, JsonObject, JsonRpcId, TextContent, ToolDefinition, ToolResult } from "./types.js";
export type { JsonRpcId };

export const DEFAULT_PROTOCOL_VERSION = "2025-06-18";
export const SUPPORTED_PROTOCOL_VERSIONS = ["2024-11-05", "2025-03-26", "2025-06-18", "2025-11-25"] as const;
export const MAX_LINE_BYTES = 16 * 1024 * 1024;
export const PARSE_ERROR = -32700;
export const INVALID_REQUEST = -32600;
export const METHOD_NOT_FOUND = -32601;
export const INVALID_PARAMS = -32602;
export const INTERNAL_ERROR = -32603;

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
export class RpcFailure extends Error {
  constructor(readonly code: number, message: string, readonly data?: unknown) {
    super(message);
    this.name = "RpcFailure";
  }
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

export function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function logStderr(message: string, prefix = "oc-inkscape"): void {
  process.stderr.write(`[${prefix}] ${message}\n`);
}

/** Build a successful text tool result. */
export function textResult(text: string): ToolResult {
  return { content: [{ type: "text", text }] };
}

/** Build a successful image tool result (base64 payload). */
export function imageResult(data: string, mimeType = "image/png", text?: string): ToolResult {
  const image: ImageContent = { type: "image", data, mimeType };
  const content: (TextContent | ImageContent)[] = [{ type: "image", data: image.data, mimeType }];
  if (text !== undefined) content.unshift({ type: "text", text });
  return { content };
}

/** Build a tool-level error result that the model can inspect and recover from. */
export function toolError(text: string): ToolResult {
  return { content: [{ type: "text", text }], isError: true };
}
