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
import { type JsonRpcId, type JsonRpcResponse, type McpServerOptions } from "./mcp-protocol.js";
import type { ToolDefinition } from "./types.js";
export * from "./mcp-protocol.js";
export declare class McpServer {
    private readonly cancelledRequestIds;
    readonly name: string;
    readonly version: string;
    readonly instructions: string;
    readonly defaultProtocolVersion: string;
    private readonly toolList;
    private readonly toolsByName;
    private readonly inFlight;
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
    private abortAllInFlight;
    private errorResponse;
    private successResponse;
    /** Handle one decoded JSON-RPC message. Notifications return `null`. */
    handleMessage(message: unknown): Promise<JsonRpcResponse | null>;
    /**
     * Process one raw input line and return the serialized JSON-RPC response,
     * or `null` for blank lines, notifications and cancelled notifications.
     */
    handleLine(line: string): Promise<string | null>;
    private handleInitialize;
    private handleToolsList;
    private handleCancellation;
    private rememberCancelledRequest;
    private handleToolsCall;
    private dispatch;
    private writeLine;
    private drain;
    private drainBounded;
    /**
     * Attach to readable/writable streams and handle newline-delimited messages.
     * Resolves once the input stream closes and all queued responses are drained.
     */
    serve(input?: NodeJS.ReadableStream, output?: NodeJS.WritableStream): Promise<void>;
    private handleImmediateLine;
    /** Start the stdio server on process.stdin/process.stdout. */
    start(): void;
    /** Stop reading input, release stdin, and wait for queued responses. */
    close(exitCode?: number): Promise<void>;
}
//# sourceMappingURL=mcp-stdio.d.ts.map