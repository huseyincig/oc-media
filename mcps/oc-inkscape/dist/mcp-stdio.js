/**
 * Zero-dependency newline-delimited JSON-RPC 2.0 MCP stdio server.
 *
 * Transport rules:
 *   - Only JSON-RPC responses are written to stdout, one line per message.
 *   - Diagnostics go to stderr only (or an injected logger for tests).
 *   - Both LF and CRLF input line endings are accepted.
 *   - The exported {@link McpServer} can be driven in-memory via `handleLine`
 *     or `handleMessage`, without spawning a child process.
 */
import { createInterface } from "node:readline";
import process from "node:process";
export const DEFAULT_PROTOCOL_VERSION = "2025-06-18";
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
    if (text !== undefined) {
        content.unshift({ type: "text", text });
    }
    return { content };
}
/** Build a tool-level error result that the model can inspect and recover from. */
export function toolError(text) {
    return { content: [{ type: "text", text }], isError: true };
}
export class McpServer {
    name;
    version;
    instructions;
    defaultProtocolVersion;
    toolList;
    toolsByName = new Map();
    inFlight = new Map();
    log;
    input;
    queue = Promise.resolve();
    shuttingDown = false;
    stdinIsProcess = false;
    constructor(options) {
        if (!options || typeof options.name !== "string" || options.name.length === 0) {
            throw new Error("McpServer requires a non-empty `name`.");
        }
        if (typeof options.version !== "string" || options.version.length === 0) {
            throw new Error("McpServer requires a non-empty `version`.");
        }
        this.name = options.name;
        this.version = options.version;
        this.defaultProtocolVersion = options.defaultProtocolVersion ?? DEFAULT_PROTOCOL_VERSION;
        this.instructions =
            typeof options.instructions === "string"
                ? options.instructions
                : "Vector design MCP server powered by local Inkscape.";
        this.log = options.logger ?? ((message) => logStderr(message, this.name));
        this.toolList = [...(options.tools ?? [])];
        for (const tool of this.toolList) {
            if (!tool || typeof tool.name !== "string" || tool.name.length === 0) {
                throw new Error("Every registered tool requires a non-empty name.");
            }
            if (this.toolsByName.has(tool.name)) {
                throw new Error(`Duplicate tool name in registry: ${tool.name}`);
            }
            this.toolsByName.set(tool.name, tool);
        }
    }
    /** Return a shallow copy of registered tool definitions. */
    listTools() {
        return [...this.toolList];
    }
    /** Look up a registered tool by exact name. */
    getTool(name) {
        return this.toolsByName.get(name);
    }
    /** Abort an in-flight tool call associated with `requestId`. */
    abortRequest(requestId, reason = "cancelled") {
        const controller = this.inFlight.get(requestId);
        if (!controller) {
            return false;
        }
        controller.abort(new Error(reason));
        return true;
    }
    errorResponse(id, code, message, data) {
        const error = data === undefined ? { code, message } : { code, message, data };
        return { jsonrpc: "2.0", id, error };
    }
    successResponse(id, result) {
        return { jsonrpc: "2.0", id, result };
    }
    /** Handle one decoded JSON-RPC message. Notifications return `null`. */
    async handleMessage(message) {
        if (!isObject(message) || message.jsonrpc !== "2.0" || typeof message.method !== "string") {
            const candidateId = isObject(message) && (typeof message.id === "string" || typeof message.id === "number")
                ? message.id
                : null;
            return this.errorResponse(candidateId, INVALID_REQUEST, "Invalid Request.");
        }
        const rawId = message.id;
        let requestId;
        if (rawId === undefined) {
            requestId = null;
        }
        else if (typeof rawId === "string" || typeof rawId === "number" || rawId === null) {
            requestId = rawId;
        }
        else {
            return this.errorResponse(null, INVALID_REQUEST, "Invalid Request: `id` must be a string or number.");
        }
        const request = message;
        const isNotification = rawId === undefined;
        try {
            const result = await this.dispatch(request.method, request.params, requestId, isNotification);
            if (isNotification || result === undefined) {
                return null;
            }
            return this.successResponse(requestId, result ?? {});
        }
        catch (error) {
            if (error instanceof RpcFailure) {
                if (isNotification) {
                    this.log(`notification "${request.method}" failed: ${error.message}`);
                    return null;
                }
                return this.errorResponse(requestId, error.code, error.message, error.data);
            }
            if (isNotification) {
                this.log(`notification "${request.method}" failed: ${errorMessage(error)}`);
                return null;
            }
            this.log(`request "${request.method}" failed: ${errorMessage(error)}`);
            return this.errorResponse(requestId, INTERNAL_ERROR, "Internal error.");
        }
    }
    /**
     * Process one raw input line and return the serialized JSON-RPC response,
     * or `null` for blank lines, notifications and cancelled notifications.
     */
    async handleLine(line) {
        const trimmed = line.replace(/^\uFEFF/, "").trim();
        if (trimmed.length === 0) {
            return null;
        }
        let parsed;
        try {
            parsed = JSON.parse(trimmed);
        }
        catch {
            return JSON.stringify(this.errorResponse(null, PARSE_ERROR, "Parse error: invalid JSON."));
        }
        const response = await this.handleMessage(parsed);
        return response === null ? null : JSON.stringify(response);
    }
    handleInitialize(params) {
        const requested = isObject(params) && typeof params.protocolVersion === "string"
            ? params.protocolVersion
            : undefined;
        return {
            protocolVersion: requested ?? this.defaultProtocolVersion,
            capabilities: { tools: { listChanged: false } },
            serverInfo: { name: this.name, version: this.version },
            instructions: this.instructions,
        };
    }
    handleToolsList() {
        return {
            tools: this.toolList.map((tool) => ({
                name: tool.name,
                description: tool.description,
                inputSchema: tool.inputSchema,
            })),
        };
    }
    handleCancellation(params) {
        if (!isObject(params) || params.requestId === undefined) {
            return;
        }
        const requestId = params.requestId;
        if (typeof requestId !== "string" && typeof requestId !== "number" && requestId !== null) {
            return;
        }
        const reason = typeof params.reason === "string" ? params.reason : "cancelled";
        this.abortRequest(requestId, reason);
    }
    async handleToolsCall(params, requestId, isNotification) {
        if (!isObject(params) || typeof params.name !== "string") {
            throw new RpcFailure(INVALID_PARAMS, "`tools/call` requires a string `name` parameter.");
        }
        const tool = this.toolsByName.get(params.name);
        if (!tool) {
            throw new RpcFailure(INVALID_PARAMS, `Unknown tool: ${params.name}`);
        }
        const rawArgs = params.arguments;
        if (rawArgs !== undefined && !isObject(rawArgs)) {
            throw new RpcFailure(INVALID_PARAMS, "`arguments` must be an object when provided.");
        }
        const controller = isNotification ? undefined : new AbortController();
        if (controller && requestId !== null) {
            this.inFlight.set(requestId, controller);
        }
        try {
            const context = {
                requestId,
                ...(controller ? { signal: controller.signal } : {}),
            };
            return await tool.handler(rawArgs ?? {}, context);
        }
        catch (error) {
            if (controller?.signal.aborted) {
                this.log(`tool "${tool.name}" cancelled: ${errorMessage(error)}`);
                return toolError(`Tool "${tool.name}" was cancelled.`);
            }
            this.log(`tool "${tool.name}" failed: ${errorMessage(error)}`);
            return toolError(`Tool "${tool.name}" failed: ${errorMessage(error)}`);
        }
        finally {
            if (controller && requestId !== null) {
                this.inFlight.delete(requestId);
            }
        }
    }
    async dispatch(method, params, requestId, isNotification) {
        switch (method) {
            case "initialize":
                return this.handleInitialize(params);
            case "notifications/initialized":
                return undefined;
            case "notifications/cancelled":
                this.handleCancellation(params);
                return undefined;
            case "ping":
                return {};
            case "tools/list":
                return this.handleToolsList();
            case "tools/call":
                return this.handleToolsCall(params, requestId, isNotification);
            default:
                if (isNotification) {
                    return undefined;
                }
                throw new RpcFailure(METHOD_NOT_FOUND, `Method not found: ${method}`);
        }
    }
    writeLine(output, line) {
        output.write(`${line}\n`);
    }
    async drain() {
        try {
            await this.queue;
        }
        catch (error) {
            this.log(`shutdown error: ${errorMessage(error)}`);
        }
    }
    /**
     * Attach to readable/writable streams and handle newline-delimited messages.
     * Resolves once the input stream closes and all queued responses are drained.
     */
    serve(input = process.stdin, output = process.stdout) {
        return new Promise((resolve) => {
            this.shuttingDown = false;
            this.stdinIsProcess = input === process.stdin;
            const rl = createInterface({ input, crlfDelay: Infinity });
            this.input = rl;
            rl.on("line", (line) => {
                const trimmed = line.replace(/^\uFEFF/, "").trim();
                if (trimmed.length === 0) {
                    return;
                }
                // Cancellation notifications bypass the queue so an in-flight tool can abort.
                if (this.handleImmediateCancellation(trimmed)) {
                    return;
                }
                this.queue = this.queue
                    .then(async () => {
                    const response = await this.handleLine(trimmed);
                    if (response !== null) {
                        this.writeLine(output, response);
                    }
                })
                    .catch((error) => {
                    this.log(`unexpected error: ${errorMessage(error)}`);
                });
            });
            rl.on("close", () => {
                void this.drain().then(resolve);
            });
        });
    }
    handleImmediateCancellation(line) {
        try {
            const parsed = JSON.parse(line);
            if (isObject(parsed) && parsed.jsonrpc === "2.0" &&
                parsed.method === "notifications/cancelled" && parsed.id === undefined) {
                this.handleCancellation(parsed.params);
                return true;
            }
        }
        catch {
            // Let handleLine produce the standard parse error response.
        }
        return false;
    }
    /** Start the stdio server on process.stdin/process.stdout. */
    start() {
        process.on("SIGINT", () => void this.close(0));
        process.on("SIGTERM", () => void this.close(0));
        process.on("unhandledRejection", (reason) => {
            this.log(`unhandled rejection: ${errorMessage(reason)}`);
        });
        void this.serve(process.stdin, process.stdout);
    }
    /** Stop reading input, release stdin, and wait for queued responses. */
    async close(exitCode = 0) {
        if (this.shuttingDown) {
            return;
        }
        this.shuttingDown = true;
        process.exitCode = exitCode;
        this.input?.close();
        if (this.stdinIsProcess && process.stdin.readable) {
            process.stdin.destroy();
        }
        await this.drain();
    }
}
//# sourceMappingURL=mcp-stdio.js.map