#!/usr/bin/env node
/**
 * Minimal, zero-dependency MCP stdio server template (NDJSON JSON-RPC 2.0 on
 * stdin/stdout; diagnostics go to stderr; `\n` and `\r\n` accepted). Copy to
 * `mcps/<module-name>/`, rename package/bin/`SERVER_NAME` consistently, and
 * replace the example tools. Supports initialize, ping, tools/list, tools/call,
 * and notifications/cancelled with AbortSignal propagation.
 */

import { realpathSync } from "node:fs";
import { createInterface, type Interface } from "node:readline";
import path from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";

export const SERVER_NAME = "oc-template";
export const SERVER_VERSION = "0.1.0";
export const DEFAULT_PROTOCOL_VERSION = "2025-06-18";
export const SUPPORTED_PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"] as const;
export const MAX_LINE_BYTES = 16 * 1024 * 1024;

const PARSE_ERROR = -32700;
const INVALID_REQUEST = -32600;
const METHOD_NOT_FOUND = -32601;
const INVALID_PARAMS = -32602;
const INTERNAL_ERROR = -32603;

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
type JsonObject = Record<string, unknown>;

export interface TextContent {
  type: "text";
  text: string;
}

export interface ImageContent {
  type: "image";
  data: string;
  mimeType: string;
}

export type ToolContent = TextContent | ImageContent;

export interface ToolResult {
  content: ToolContent[];
  isError?: boolean;
}

interface ToolContext {
  requestId: JsonRpcId;
  signal?: AbortSignal;
}

interface ToolDefinition {
  name: string;
  description: string;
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

function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function logStderr(message: string): void {
  process.stderr.write(`[${SERVER_NAME}] ${message}\n`);
}

function textResult(text: string): ToolResult {
  return { content: [{ type: "text", text }] };
}

function toolError(text: string): ToolResult {
  return { content: [{ type: "text", text }], isError: true };
}

function isInside(root: string, candidate: string): boolean {
  const relative = path.relative(root, candidate);
  return relative === "" || (!path.isAbsolute(relative) && relative !== ".." && !relative.startsWith(".." + path.sep));
}

function isConfinedPath(cwd: string, realCwd: string, resolved: string): boolean {
  if (!isInside(cwd, resolved)) return false;
  let probe = resolved;
  while (true) {
    try {
      const real = realpathSync(probe);
      return isInside(realCwd, path.join(real, path.relative(probe, resolved)));
    } catch {
      const parent = path.dirname(probe);
      if (parent === probe) return true;
      probe = parent;
    }
  }
}

// ---------------------------------------------------------------------------
// Tool registry: add precise schemas and handlers here. Never build shell
// command strings from model-supplied text; validate every argument explicitly.
// ---------------------------------------------------------------------------

const tools: ToolDefinition[] = [
  {
    name: "ping",
    description:
      "Health check that echoes an optional message. Use it to verify that the MCP server is running and responsive.",
    inputSchema: {
      type: "object",
      properties: {
        message: { type: "string", description: "Optional text echoed back in the reply." },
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
      "Describe the runtime environment of this MCP server (server version, Node version, platform, working directory, path settings) and optionally resolve paths confined to the working directory.",
    inputSchema: {
      type: "object",
      properties: {
        paths: {
          type: "array",
          items: { type: "string" },
          description:
            "Optional list of absolute or relative paths to resolve and verify inside the server working directory.",
        },
      },
      additionalProperties: false,
    },
    handler(args) {
      const paths = args.paths;
      if (paths !== undefined && (!Array.isArray(paths) || !paths.every((entry) => typeof entry === "string"))) {
        return toolError("`paths` must be an array of strings when provided.");
      }
      const cwd = path.resolve(process.cwd());
      let realCwd = cwd;
      try { realCwd = realpathSync(cwd); } catch { /* cwd may not be realpath-resolvable yet */ }
      const resolvedPaths: string[] = [];
      for (const entry of (paths as string[] | undefined) ?? []) {
        if (entry.includes("\0")) return toolError("Paths must not contain NUL bytes.");
        const resolved = path.resolve(cwd, entry);
        if (!isConfinedPath(cwd, realCwd, resolved)) {
          return toolError(`Path escapes the working directory: ${entry}`);
        }
        resolvedPaths.push(resolved);
      }
      const payload = {
        server: { name: SERVER_NAME, version: SERVER_VERSION },
        runtime: { node: process.version, platform: process.platform, arch: process.arch },
        cwd,
        pathSeparator: path.sep,
        pathDelimiter: path.delimiter,
        resolvedPaths,
      };
      return textResult(JSON.stringify(payload, null, 2));
    },
  },
];

const toolsByName = new Map<string, ToolDefinition>();
for (const tool of tools) {
  if (toolsByName.has(tool.name)) throw new Error(`Duplicate tool name in registry: ${tool.name}`);
  toolsByName.set(tool.name, tool);
}

// --- JSON-RPC transport helpers ---------------------------------------------

function send(message: JsonRpcResponse): void {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

function sendResult(id: JsonRpcId, result: unknown): void {
  send({ jsonrpc: "2.0", id, result });
}

function sendError(id: JsonRpcId, code: number, message: string, data?: unknown): void {
  const error: JsonRpcErrorObject = data === undefined ? { code, message } : { code, message, data };
  send({ jsonrpc: "2.0", id, error });
}

export function handleInitialize(params: unknown): unknown {
  const requested =
    isObject(params) && typeof params.protocolVersion === "string" ? params.protocolVersion : undefined;
  const protocolVersion =
    requested && (SUPPORTED_PROTOCOL_VERSIONS as readonly string[]).includes(requested)
      ? requested
      : DEFAULT_PROTOCOL_VERSION;
  return {
    protocolVersion,
    capabilities: { tools: { listChanged: false } },
    serverInfo: { name: SERVER_NAME, version: SERVER_VERSION },
    instructions: "Template MCP server exposing `ping` and `describe_environment` example tools.",
  };
}

export function handleToolsList(): unknown {
  return {
    tools: tools.map((tool) => ({
      name: tool.name,
      description: tool.description,
      inputSchema: tool.inputSchema,
    })),
  };
}

const inFlight = new Map<JsonRpcId, Set<AbortController>>();

function abortRequest(requestId: JsonRpcId, reason = "cancelled"): boolean {
  const controllers = inFlight.get(requestId);
  if (!controllers || controllers.size === 0) return false;
  for (const controller of [...controllers]) controller.abort(new Error(reason));
  return true;
}

function cancelRequest(params: unknown): void {
  if (!isObject(params) || params.requestId === undefined) return;
  const requestId = params.requestId;
  if (typeof requestId !== "string" && typeof requestId !== "number" && requestId !== null) return;
  abortRequest(requestId, typeof params.reason === "string" ? params.reason : "cancelled");
}

async function handleToolsCall(
  params: unknown,
  requestId: JsonRpcId,
  isNotification: boolean,
): Promise<ToolResult> {
  if (!isObject(params) || typeof params.name !== "string") {
    throw new RpcFailure(INVALID_PARAMS, "`tools/call` requires a string `name` parameter.");
  }
  const tool = toolsByName.get(params.name);
  if (tool === undefined) throw new RpcFailure(INVALID_PARAMS, `Unknown tool: ${params.name}`);
  const rawArgs = params.arguments;
  if (rawArgs !== undefined && !isObject(rawArgs)) {
    throw new RpcFailure(INVALID_PARAMS, "`arguments` must be an object when provided.");
  }
  const controller = isNotification ? undefined : new AbortController();
  if (controller && requestId !== null) {
    let controllers = inFlight.get(requestId);
    if (!controllers) { controllers = new Set(); inFlight.set(requestId, controllers); }
    controllers.add(controller);
  }
  try {
    const context: ToolContext = { requestId, ...(controller ? { signal: controller.signal } : {}) };
    const result = await tool.handler(rawArgs ?? {}, context);
    if (controller?.signal.aborted) {
      logStderr(`tool "${tool.name}" cancelled: completed after cancellation`);
      return toolError(`Tool "${tool.name}" was cancelled.`);
    }
    return result;
  } catch (error) {
    if (controller?.signal.aborted) {
      logStderr(`tool "${tool.name}" cancelled: ${errorMessage(error)}`);
      return toolError(`Tool "${tool.name}" was cancelled.`);
    }
    logStderr(`tool "${tool.name}" failed: ${errorMessage(error)}`);
    return toolError(`Tool "${tool.name}" failed: ${errorMessage(error)}`);
  } finally {
    if (controller && requestId !== null) {
      const controllers = inFlight.get(requestId);
      if (controllers) {
        controllers.delete(controller);
        if (controllers.size === 0) inFlight.delete(requestId);
      }
    }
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
      return undefined;
    case "notifications/cancelled":
      cancelRequest(params);
      return undefined;
    case "ping":
      return {};
    case "tools/list":
      return handleToolsList();
    case "tools/call":
      return handleToolsCall(params, requestId, isNotification);
    default:
      if (isNotification) return undefined;
      throw new RpcFailure(METHOD_NOT_FOUND, `Method not found: ${method}`);
  }
}

export async function handleLine(line: string): Promise<void> {
  if (Buffer.byteLength(line, "utf8") > MAX_LINE_BYTES) {
    sendError(null, INVALID_REQUEST, `Input line exceeds maximum size of 16 MiB (${MAX_LINE_BYTES} bytes).`);
    return;
  }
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
  if (rawId === undefined) requestId = null;
  else if (typeof rawId === "string" || typeof rawId === "number" || rawId === null) requestId = rawId;
  else {
    sendError(null, INVALID_REQUEST, "Invalid Request: `id` must be a string or number.");
    return;
  }
  const request = parsed as unknown as JsonRpcRequest;
  const isNotification = rawId === undefined;
  try {
    const result = await dispatch(request.method, request.params, requestId, isNotification);
    if (!isNotification) sendResult(requestId, result ?? {});
  } catch (error) {
    if (isNotification) {
      logStderr(`notification "${request.method}" failed: ${errorMessage(error)}`);
      return;
    }
    if (error instanceof RpcFailure) sendError(requestId, error.code, error.message);
    else {
      logStderr(`request "${request.method}" failed: ${errorMessage(error)}`);
      sendError(requestId, INTERNAL_ERROR, "Internal error.");
    }
  }
}

// --- Transport lifecycle -----------------------------------------------------

let input: Interface | undefined;
let queue: Promise<void> = Promise.resolve();
let shuttingDown = false;

function enqueue(line: string): void {
  queue = queue
    .then(() => handleLine(line))
    .catch((error: unknown) => logStderr(`unexpected error: ${errorMessage(error)}`));
}

async function drainBounded(timeoutMs = 2000): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  await Promise.race([
    queue.catch((error: unknown) => logStderr(`shutdown error: ${errorMessage(error)}`)),
    new Promise<void>((resolve) => { timer = setTimeout(resolve, timeoutMs); }),
  ]);
  if (timer) clearTimeout(timer);
}

async function shutdown(exitCode: number): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  process.exitCode = exitCode;
  for (const controllers of inFlight.values()) {
    for (const controller of controllers) if (!controller.signal.aborted) controller.abort(new Error("server shutting down"));
  }
  input?.close();
  if (process.stdin.readable) process.stdin.destroy();
  await drainBounded();
}

const FAST_METHODS = new Set(["ping", "tools/list"]);

export function isFastMethodLine(line: string): boolean {
  try {
    const parsed: unknown = JSON.parse(line);
    return isObject(parsed) && parsed.jsonrpc === "2.0" && typeof parsed.method === "string" && FAST_METHODS.has(parsed.method);
  } catch { /* let handleLine produce the parse error */ }
  return false;
}

function handleImmediateCancellation(line: string): boolean {
  try {
    const parsed: unknown = JSON.parse(line);
    if (
      isObject(parsed) && parsed.jsonrpc === "2.0" &&
      parsed.method === "notifications/cancelled" && parsed.id === undefined
    ) {
      cancelRequest(parsed.params);
      return true;
    }
  } catch { /* let handleLine produce the parse error */ }
  return false;
}

function startTransport(): void {
  shuttingDown = false;
  input = createInterface({ input: process.stdin, crlfDelay: Infinity });
  input.on("line", (line: string) => {
    if (Buffer.byteLength(line, "utf8") > MAX_LINE_BYTES) {
      enqueue(line);
      return;
    }
    const trimmed = line.trim();
    if (trimmed.length === 0) return;
    if (handleImmediateCancellation(trimmed)) return;
    if (isFastMethodLine(trimmed)) { void handleLine(trimmed); return; }
    enqueue(trimmed);
  });
  input.on("close", () => { void shutdown(0); });
  process.on("SIGINT", () => void shutdown(0));
  process.on("SIGTERM", () => void shutdown(0));
  process.on("unhandledRejection", (reason: unknown) => {
    logStderr(`unhandled rejection: ${errorMessage(reason)}`);
  });
}

export function isMainModule(argv: string[] = process.argv, moduleUrl: string = import.meta.url): boolean {
  const entry = argv[1];
  if (!entry) return false;
  const fold = (value: string): string => (process.platform === "win32" ? value.toLowerCase() : value);
  try {
    const realEntry = fold(realpathSync(path.resolve(entry)));
    const realModule = fold(realpathSync(fileURLToPath(moduleUrl)));
    if (realEntry === realModule) return true;
  } catch { /* fall back to lexical URL comparison */ }
  try {
    const entryHref = fold(pathToFileURL(path.resolve(entry)).href);
    return entryHref === fold(moduleUrl) || fold(fileURLToPath(moduleUrl)) === fold(path.resolve(entry));
  } catch {
    return false;
  }
}

if (isMainModule()) {
  startTransport();
}
