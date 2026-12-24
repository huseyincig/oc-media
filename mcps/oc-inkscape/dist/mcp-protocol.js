/** JSON-RPC protocol constants, wire types and result builders shared by the MCP stdio server. */
import process from "node:process";
export const DEFAULT_PROTOCOL_VERSION = "2025-06-18";
export const SUPPORTED_PROTOCOL_VERSIONS = ["2024-11-05", "2025-03-26", "2025-06-18", "2025-11-25"];
export const MAX_LINE_BYTES = 16 * 1024 * 1024;
export const PARSE_ERROR = -32700;
export const INVALID_REQUEST = -32600;
export const METHOD_NOT_FOUND = -32601;
export const INVALID_PARAMS = -32602;
export const INTERNAL_ERROR = -32603;
/** Protocol-level failure mapped to a JSON-RPC error response. */
export class RpcFailure extends Error {
    code;
    data;
    constructor(code, message, data) {
        super(message);
        this.code = code;
        this.data = data;
        this.name = "RpcFailure";
    }
}
export function isObject(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}
export function errorMessage(error) {
    return error instanceof Error ? error.message : String(error);
}
export function logStderr(message, prefix = "oc-inkscape") {
    process.stderr.write(`[${prefix}] ${message}\n`);
}
/** Build a successful text tool result. */
export function textResult(text) {
    return { content: [{ type: "text", text }] };
}
/** Build a successful image tool result (base64 payload). */
export function imageResult(data, mimeType = "image/png", text) {
    const image = { type: "image", data, mimeType };
    const content = [{ type: "image", data: image.data, mimeType }];
    if (text !== undefined)
        content.unshift({ type: "text", text });
    return { content };
}
/** Build a tool-level error result that the model can inspect and recover from. */
export function toolError(text) {
    return { content: [{ type: "text", text }], isError: true };
}
//# sourceMappingURL=mcp-protocol.js.map