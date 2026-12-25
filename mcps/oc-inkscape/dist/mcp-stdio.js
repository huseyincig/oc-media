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
import { DEFAULT_PROTOCOL_VERSION, INTERNAL_ERROR, INVALID_PARAMS, INVALID_REQUEST, MAX_LINE_BYTES, METHOD_NOT_FOUND, PARSE_ERROR, RpcFailure, SUPPORTED_PROTOCOL_VERSIONS, errorMessage, isObject, logStderr, toolError, } from "./mcp-protocol.js";
export * from "./mcp-protocol.js";
const MAX_CANCELLED_REQUEST_IDS = 256;
export class McpServer {
    cancelledRequestIds = new Set();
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
    /** Abort all in-flight tool calls associated with `requestId`. */
    abortRequest(requestId, reason = "cancelled") {
        const controllers = this.inFlight.get(requestId);
        if (!controllers || controllers.size === 0) {
            return false;
        }
        for (const controller of [...controllers]) {
            controller.abort(new Error(reason));
        }
        return true;
    }
    abortAllInFlight(reason) {
        for (const controllers of this.inFlight.values()) {
            for (const controller of controllers) {
                if (!controller.signal.aborted)
                    controller.abort(new Error(reason));
            }
        }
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
        if (Buffer.byteLength(line, "utf8") > MAX_LINE_BYTES) {
            return JSON.stringify(this.errorResponse(null, INVALID_REQUEST, `Input line exceeds maximum size of 16 MiB (${MAX_LINE_BYTES} bytes).`));
        }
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
        const supported = requested !== undefined && SUPPORTED_PROTOCOL_VERSIONS.includes(requested);
        return {
            protocolVersion: supported ? requested : this.defaultProtocolVersion,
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
        if (!this.abortRequest(requestId, reason))
            this.rememberCancelledRequest(requestId);
    }
    rememberCancelledRequest(requestId) {
        this.cancelledRequestIds.delete(requestId);
        this.cancelledRequestIds.add(requestId);
        while (this.cancelledRequestIds.size > MAX_CANCELLED_REQUEST_IDS) {
            const oldest = this.cancelledRequestIds.values().next();
            if (oldest.done)
                break;
            this.cancelledRequestIds.delete(oldest.value);
        }
    }
    async handleToolsCall(params, requestId, isNotification) {
        if (requestId !== null && this.cancelledRequestIds.delete(requestId)) {
            const name = isObject(params) && typeof params.name === "string" ? params.name : "unknown";
            this.log(`tool "${name}" cancelled before execution`);
            return toolError(`Tool "${name}" was cancelled.`);
        }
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
            let controllers = this.inFlight.get(requestId);
            if (!controllers) {
                controllers = new Set();
                this.inFlight.set(requestId, controllers);
            }
            controllers.add(controller);
        }
        try {
            const context = {
                requestId,
                ...(controller ? { signal: controller.signal } : {}),
            };
            const result = await tool.handler(rawArgs ?? {}, context);
            if (controller?.signal.aborted) {
                this.log(`tool "${tool.name}" cancelled: completed after cancellation`);
                return toolError(`Tool "${tool.name}" was cancelled.`);
            }
            return result;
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
                const controllers = this.inFlight.get(requestId);
                if (controllers) {
                    controllers.delete(controller);
                    if (controllers.size === 0)
                        this.inFlight.delete(requestId);
                }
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
    async drainBounded(timeoutMs = 2000) {
        let timer;
        await Promise.race([
            this.drain(),
            new Promise((resolve) => { timer = setTimeout(resolve, timeoutMs); }),
        ]);
        if (timer)
            clearTimeout(timer);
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
                if (Buffer.byteLength(line, "utf8") > MAX_LINE_BYTES) {
                    this.writeLine(output, JSON.stringify(this.errorResponse(null, INVALID_REQUEST, `Input line exceeds maximum size of 16 MiB (${MAX_LINE_BYTES} bytes).`)));
                    return;
                }
                const trimmed = line.replace(/^\uFEFF/, "").trim();
                if (trimmed.length === 0) {
                    return;
                }
                if (this.handleImmediateLine(trimmed, output)) {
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
                void this.drainBounded().then(resolve);
            });
        });
    }
    handleImmediateLine(line, output) {
        try {
            const parsed = JSON.parse(line);
            if (!isObject(parsed) || parsed.jsonrpc !== "2.0")
                return false;
            if (parsed.method === "notifications/cancelled" && parsed.id === undefined) {
                this.handleCancellation(parsed.params);
                return true;
            }
            if (parsed.method === "ping" || parsed.method === "tools/list" || parsed.method === "initialize") {
                void this.handleMessage(parsed).then((response) => {
                    if (response !== null)
                        this.writeLine(output, JSON.stringify(response));
                }).catch((error) => this.log(`unexpected error: ${errorMessage(error)}`));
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
        this.abortAllInFlight("server shutting down");
        this.input?.close();
        if (this.stdinIsProcess && process.stdin.readable) {
            process.stdin.destroy();
        }
        await this.drainBounded();
    }
}
//# sourceMappingURL=mcp-stdio.js.map