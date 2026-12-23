#!/usr/bin/env node
/**
 * Minimal, zero-dependency MCP stdio server template.
 *
 * Transport:
 *   - Newline-delimited JSON-RPC 2.0 on stdin/stdout, matching the MCP stdio
 *     transport. Both `\n` and `\r\n` line endings are accepted (Windows-safe).
 *   - Nothing except JSON-RPC messages may be written to stdout. Use
 *     `logStderr` for diagnostics.
 *
 * Implemented protocol surface:
 *   - `initialize` (with protocol version negotiation passthrough)
 *   - `notifications/initialized`, `notifications/cancelled`
 *   - `ping` (the standard MCP liveness request)
 *   - `tools/list`, `tools/call`
 *
 * Copy this directory to `mcps/<tool>/`, rename the package/bin, and replace
 * the example tools in the `tools` registry below.
 */

import { createInterface } from "node:readline";
import path from "node:path";
import process from "node:process";

// --- Server identity and constants -------------------------------------------

const SERVER_NAME = "@oc-media/mcp-template";
const SERVER_VERSION = "0.1.0";
const DEFAULT_PROTOCOL_VERSION = "2025-06-18";

const PARSE_ERROR = -32700;
const INVALID_REQUEST = -32600;
const METHOD_NOT_FOUND = -32601;
const INVALID_PARAMS = -32602;
const INTERNAL_ERROR = -32603;

// --- JSON-RPC 2.0 types ------------------------------------------------------

type JsonRpcId = string | number | null;

interface JsonRpcRequest {
  jsonrpc: "2.0";
  id?: JsonRpcId;
  method: string;
  params?: unknown;
}

interface JsonRpcSuccessResponse {
  jsonrpc: "2.0";
  id: JsonRpcId;
  result: unknown;
}

interface JsonRpcErrorObject {
  code: number;
  message: string;
  data?: unknown;
}

interface JsonRpcErrorResponse {
  jsonrpc: "2.0";
  id: JsonRpcId;
  error: JsonRpcErrorObject;
}

type JsonRpcResponse = JsonRpcSuccessResponse | JsonRpcErrorResponse;

// --- MCP tool types ----------------------------------------------------------

type JsonObject = Record<string, unknown>;

interface TextContent {
  type: "text";
  text: string;
}

interface ToolResult {
  content: TextContent[];
  isError?: boolean;
}

interface ToolContext {
  /** True when the client is waiting for a response (i.e. the call has an id). */
  requestId: JsonRpcId;
}

interface ToolDefinition {
  name: string;
  description: string;
  /** JSON Schema for the tool arguments; keep it accurate for the model. */
  inputSchema: JsonObject;
  handler: (args: JsonObject, context: ToolContext) => ToolResult | Promise<ToolResult>;
}

/** Protocol-level failure that becomes a JSON-RPC error response. */
class RpcFailure extends Error {
  constructor(readonly code: number, message: string) {
    super(message);
    this.name = "RpcFailure";
  }
}

// --- Helpers -----------------------------------------------------------------

function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function logStderr(message: string): void {
  process.stderr.write(`[${SERVER_NAME}] ${message}\n`);
}

/** Build a successful text tool result. */
function textResult(text: string): ToolResult {
  return { content: [{ type: "text", text }] };
}

/** Build a tool-level error result (the model sees this and can recover). */
function toolError(text: string): ToolResult {
  return { content: [{ type: "text", text }], isError: true };
}

// ---------------------------------------------------------------------------
// Tool registry
// ---------------------------------------------------------------------------
//
// To add a tool for a local app (Krita, GIMP, Inkscape, HyperFrames, FFmpeg,
// or any new CLI/IPC application):
//
//   1. Add an entry to the `tools` array below with a unique `name` and a
//      precise `inputSchema` (only JSON Schema features your client renders).
//   2. Inside `handler(args)` validate every field from `args` explicitly;
//      `args` comes from the model and is untrusted input.
//   3. Invoke the application:
//      - CLI: `spawn(executable, [...args], { shell: false, windowsHide: true })`
//        using an explicit executable path resolved for the host platform
//        (`where <exe>` / `Get-Command` on Windows, `which` on macOS/Linux).
//        Never build a shell command string from model-supplied text.
//      - IPC: connect to a Unix domain socket, or to a Windows named pipe
//        addressed as `\\.\pipe\<name>`. Normalize paths with `path.resolve`.
//   4. Return `textResult(...)` on success or `toolError(...)` on an expected
//      failure. Logging must go through `logStderr`, never `console.log`.
//
// The examples below intentionally use only Node built-ins.

const tools: ToolDefinition[] = [
  {
    name: "ping",
    description:
      "Health check that echoes an optional message. Use it to verify that the MCP server is running and responsive.",
    inputSchema: {
      type: "object",
      properties: {
        message: {
          type: "string",
          description: "Optional text echoed back in the reply.",
        },
      },
      additionalProperties: false,
    },
    handler(args) {
      const message = args.message;
      if (message !== undefined && typeof message !== "string") {
        return toolError("`message` must be a string when provided.");
      }
      return textResult(message === undefined ? "pong" : `pong: ${message}`);
    },
  },
  {
    name: "describe_environment",
    description:
      "Describe the runtime environment of this MCP server (server version, Node version, platform, working directory, path settings) and optionally resolve paths against the working directory.",
    inputSchema: {
      type: "object",
      properties: {
        paths: {
          type: "array",
          items: { type: "string" },
          description:
            "Optional list of absolute or relative paths to resolve against the server working directory.",
        },
      },
      additionalProperties: false,
    },
    handler(args) {
      const paths = args.paths;
      if (
        paths !== undefined &&
        (!Array.isArray(paths) || !paths.every((entry) => typeof entry === "string"))
      ) {
        return toolError("`paths` must be an array of strings when provided.");
      }

      const cwd = path.resolve(process.cwd());
      const payload = {
        server: { name: SERVER_NAME, version: SERVER_VERSION },
        runtime: {
          node: process.version,
          platform: process.platform,
          arch: process.arch,
        },
        cwd,
        pathSeparator: path.sep,
        pathDelimiter: path.delimiter,
        resolvedPaths: ((paths as string[] | undefined) ?? []).map((entry) =>
          path.resolve(cwd, entry),
        ),
      };
      return textResult(JSON.stringify(payload, null, 2));
    },
  },
];

const toolsByName = new Map<string, ToolDefinition>();
for (const tool of tools) {
  if (toolsByName.has(tool.name)) {
    throw new Error(`Duplicate tool name in registry: ${tool.name}`);
  }
  toolsByName.set(tool.name, tool);
}

// --- Output ------------------------------------------------------------------

function send(message: JsonRpcResponse): void {
  // Newline-delimited JSON; a single trailing "\n" works on all platforms.
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

function sendResult(id: JsonRpcId, result: unknown): void {
  send({ jsonrpc: "2.0", id, result });
}

function sendError(id: JsonRpcId, code: number, message: string, data?: unknown): void {
  const error: JsonRpcErrorObject = data === undefined ? { code, message } : { code, message, data };
  send({ jsonrpc: "2.0", id, error });
}

// --- MCP method handlers -----------------------------------------------------

function handleInitialize(params: unknown): unknown {
  // Echo the client's requested revision when it provides one. Replace this
  // with an explicit allow-list if the server must pin a protocol version.
  const requested =
    isObject(params) && typeof params.protocolVersion === "string"
      ? params.protocolVersion
      : undefined;

  return {
    protocolVersion: requested ?? DEFAULT_PROTOCOL_VERSION,
    capabilities: {
      tools: { listChanged: false },
    },
    serverInfo: {
      name: SERVER_NAME,
      version: SERVER_VERSION,
    },
    instructions:
      "Template MCP server exposing `ping` and `describe_environment` example tools.",
  };
}

function handleToolsList(): unknown {
  return {
    tools: tools.map((tool) => ({
      name: tool.name,
      description: tool.description,
      inputSchema: tool.inputSchema,
    })),
  };
}

async function handleToolsCall(params: unknown, requestId: JsonRpcId): Promise<ToolResult> {
  if (!isObject(params) || typeof params.name !== "string") {
    throw new RpcFailure(INVALID_PARAMS, "`tools/call` requires a string `name` parameter.");
  }

  const tool = toolsByName.get(params.name);
  if (tool === undefined) {
    throw new RpcFailure(INVALID_PARAMS, `Unknown tool: ${params.name}`);
  }

  const rawArgs = params.arguments;
  if (rawArgs !== undefined && !isObject(rawArgs)) {
    throw new RpcFailure(INVALID_PARAMS, "`arguments` must be an object when provided.");
  }

  try {
    return await tool.handler(rawArgs ?? {}, { requestId });
  } catch (error) {
    // Unexpected handler failures are reported to the model as tool errors so
    // the session can continue instead of terminating with a protocol error.
    logStderr(`tool "${tool.name}" failed: ${errorMessage(error)}`);
    return toolError(`Tool "${tool.name}" failed: ${errorMessage(error)}`);
  }
}

async function dispatch(
  method: string,
  params: unknown,
  requestId: JsonRpcId,
  isNotification: boolean,
): Promise<unknown> {
  switch (method) {
    case "initialize":
      return handleInitialize(params);
    case "notifications/initialized":
    case "notifications/cancelled":
      // Notifications never receive a response. Add state changes here if needed.
      return undefined;
    case "ping":
      return {};
    case "tools/list":
      return handleToolsList();
    case "tools/call":
      return handleToolsCall(params, requestId);
    default:
      if (isNotification) {
        return undefined;
      }
      throw new RpcFailure(METHOD_NOT_FOUND, `Method not found: ${method}`);
  }
}

// --- Inbound message handling ------------------------------------------------

async function handleLine(line: string): Promise<void> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    sendError(null, PARSE_ERROR, "Parse error: invalid JSON.");
    return;
  }

  if (!isObject(parsed) || parsed.jsonrpc !== "2.0" || typeof parsed.method !== "string") {
    const candidateId =
      isObject(parsed) && (typeof parsed.id === "string" || typeof parsed.id === "number")
        ? parsed.id
        : null;
    sendError(candidateId, INVALID_REQUEST, "Invalid Request.");
    return;
  }

  const rawId = parsed.id;
  let requestId: JsonRpcId;
  if (rawId === undefined) {
    // Notification: no id, so no response is ever sent.
    requestId = null;
  } else if (typeof rawId === "string" || typeof rawId === "number" || rawId === null) {
    requestId = rawId;
  } else {
    sendError(null, INVALID_REQUEST, "Invalid Request: `id` must be a string or number.");
    return;
  }

  const request = parsed as unknown as JsonRpcRequest;
  const isNotification = rawId === undefined;

  try {
    const result = await dispatch(request.method, request.params, requestId, isNotification);
    if (!isNotification) {
      sendResult(requestId, result ?? {});
    }
  } catch (error) {
    if (isNotification) {
      logStderr(`notification "${request.method}" failed: ${errorMessage(error)}`);
      return;
    }
    if (error instanceof RpcFailure) {
      sendError(requestId, error.code, error.message);
    } else {
      logStderr(`request "${request.method}" failed: ${errorMessage(error)}`);
      sendError(requestId, INTERNAL_ERROR, "Internal error.");
    }
  }
}

// --- Transport lifecycle (Windows-safe line parsing, clean shutdown) ---------

const input = createInterface({
  input: process.stdin,
  // Treat "\r\n" as a single line break; a bare "\n" still works.
  crlfDelay: Infinity,
});

// Serialize message handling so tool calls and responses stay in order.
let queue: Promise<void> = Promise.resolve();
let shuttingDown = false;

function enqueue(line: string): void {
  queue = queue
    .then(() => handleLine(line))
    .catch((error: unknown) => {
      logStderr(`unexpected error: ${errorMessage(error)}`);
    });
}

async function shutdown(exitCode: number): Promise<void> {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;
  process.exitCode = exitCode;
  // Stop reading new lines, release stdin, then let queued responses drain.
  input.close();
  process.stdin.destroy();
  try {
    await queue;
  } catch (error) {
    logStderr(`shutdown error: ${errorMessage(error)}`);
  }
}

input.on("line", (line: string) => {
  const trimmed = line.trim();
  if (trimmed.length === 0) {
    return;
  }
  enqueue(trimmed);
});

input.on("close", () => {
  void shutdown(0);
});
process.on("SIGINT", () => void shutdown(0));
process.on("SIGTERM", () => void shutdown(0));

// Guard against stray rejections so the server exits cleanly with a log line.
process.on("unhandledRejection", (reason: unknown) => {
  logStderr(`unhandled rejection: ${errorMessage(reason)}`);
});
