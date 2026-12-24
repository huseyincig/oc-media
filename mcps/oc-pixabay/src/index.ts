#!/usr/bin/env node
/**
 * Zero-dependency NDJSON stdio MCP server for oc-pixabay.
 * The transport starts only when this module is executed directly.
 */
import { realpathSync } from "node:fs";
import { createInterface, type Interface } from "node:readline";
import path from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { scrubSecret } from "./config.js";
import {
  createPixabayRuntime,
  createPixabayTools,
  type PixabayRuntime,
  type RuntimeOptions,
  type ToolContext,
  type ToolDefinition,
  type ToolResult,
} from "./tools.js";

export * from "./config.js";
export * from "./client.js";
export * from "./cache.js";
export * from "./projections.js";
export * from "./search.js";
export * from "./library.js";
export * from "./tools.js";

export const SERVER_NAME = "oc-pixabay";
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
type JsonObject = Record<string, unknown>;

interface JsonRpcRequest {
  jsonrpc: "2.0";
  id?: JsonRpcId;
  method: string;
  params?: unknown;
}

interface JsonRpcErrorObject {
  code: number;
  message: string;
  data?: unknown;
}

type JsonRpcResponse =
  | { jsonrpc: "2.0"; id: JsonRpcId; result: unknown }
  | { jsonrpc: "2.0"; id: JsonRpcId; error: JsonRpcErrorObject };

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

export interface PixabayServer {
  runtime: PixabayRuntime;
  tools: ToolDefinition[];
}

/** Create an in-memory server runtime and tool registry without touching stdio. */
export function createPixabayServer(options: RuntimeOptions = {}): PixabayServer {
  const runtime = createPixabayRuntime(options);
  return { runtime, tools: createPixabayTools(runtime) };
}

let defaultServer: PixabayServer | undefined;
let defaultToolsByName: Map<string, ToolDefinition> | undefined;

function getServer(): PixabayServer {
  if (!defaultServer) defaultServer = createPixabayServer();
  return defaultServer;
}

function getToolsByName(): Map<string, ToolDefinition> {
  if (!defaultToolsByName) {
    const map = new Map<string, ToolDefinition>();
    for (const tool of getServer().tools) {
      if (map.has(tool.name)) throw new Error(`Duplicate tool name in registry: ${tool.name}`);
      map.set(tool.name, tool);
    }
    defaultToolsByName = map;
  }
  return defaultToolsByName;
}

function redact(text: string): string {
  return defaultServer ? scrubSecret(text, defaultServer.runtime.config.apiKey) : text;
}

function logStderr(message: string): void {
  process.stderr.write(`[${SERVER_NAME}] ${redact(message)}\n`);
}

function toolError(text: string): ToolResult {
  return { content: [{ type: "text", text: redact(text) }], isError: true };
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
    instructions:
      "Pixabay media search and library server. Search with pixabay_search_images or pixabay_search_videos, page cached results with pixabay_paginate, inspect with pixabay_get_detail, download with pixabay_download_asset (exports under assets/ or projects/<slug>/assets/, updates that root's stock/ATTRIBUTION.md), manage stored assets with pixabay_library_list and pixabay_library_remove, and check configuration with pixabay_status. Preserve attribution notices in delivered work.",
  };
}

export function handleToolsList(): unknown {
  return {
    tools: getServer().tools.map((tool) => ({
      name: tool.name,
      description: tool.description,
      inputSchema: tool.inputSchema,
    })),
  };
}

const inFlight = new Map<JsonRpcId, Set<AbortController>>();
const cancelledRequestIds = new Set<JsonRpcId>();
const MAX_CANCELLED_REQUEST_IDS = 256;

function abortRequest(requestId: JsonRpcId, reason = "cancelled"): boolean {
  const controllers = inFlight.get(requestId);
  if (!controllers || controllers.size === 0) return false;
  for (const controller of [...controllers]) controller.abort(new Error(reason));
  return true;
}

function rememberCancelledRequest(requestId: JsonRpcId): void {
  cancelledRequestIds.delete(requestId);
  cancelledRequestIds.add(requestId);
  while (cancelledRequestIds.size > MAX_CANCELLED_REQUEST_IDS) {
    const oldest = cancelledRequestIds.values().next();
    if (oldest.done) break;
    cancelledRequestIds.delete(oldest.value);
  }
}

function cancelRequest(params: unknown): void {
  if (!isObject(params) || params.requestId === undefined) return;
  const requestId = params.requestId;
  if (typeof requestId !== "string" && typeof requestId !== "number" && requestId !== null) return;
  const reason = typeof params.reason === "string" ? params.reason : "cancelled";
  if (!abortRequest(requestId, reason)) rememberCancelledRequest(requestId);
}

async function handleToolsCall(
  params: unknown,
  requestId: JsonRpcId,
  isNotification: boolean,
): Promise<ToolResult> {
  if (requestId !== null && cancelledRequestIds.delete(requestId)) {
    const name = isObject(params) && typeof params.name === "string" ? params.name : "unknown";
    logStderr(`tool "${name}" cancelled before execution`);
    return toolError(`Tool "${name}" was cancelled.`);
  }
  if (!isObject(params) || typeof params.name !== "string") {
    throw new RpcFailure(INVALID_PARAMS, "`tools/call` requires a string `name` parameter.");
  }
  const tool = getToolsByName().get(params.name);
  if (tool === undefined) throw new RpcFailure(INVALID_PARAMS, `Unknown tool: ${params.name}`);
  const rawArgs = params.arguments;
  if (rawArgs !== undefined && !isObject(rawArgs)) {
    throw new RpcFailure(INVALID_PARAMS, "`arguments` must be an object when provided.");
  }
  const controller = isNotification ? undefined : new AbortController();
  if (controller && requestId !== null) {
    let controllers = inFlight.get(requestId);
    if (!controllers) {
      controllers = new Set();
      inFlight.set(requestId, controllers);
    }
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
      isObject(parsed) && (typeof parsed.id === "string" || typeof parsed.id === "number") ? parsed.id : null;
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

let input: Interface | undefined;
let queue: Promise<void> = Promise.resolve();
let shuttingDown = false;

function enqueue(line: string): void {
  queue = queue
    .then(() => handleLine(line))
    .catch((error: unknown) => logStderr(`unexpected error: ${errorMessage(error)}`));
}

async function drainBounded(timeoutMs = 2000): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    queue.catch((error: unknown) => logStderr(`shutdown error: ${errorMessage(error)}`)),
    new Promise<void>((resolve) => {
      timer = setTimeout(resolve, timeoutMs);
    }),
  ]);
  if (timer !== undefined) clearTimeout(timer);
}

async function shutdown(exitCode: number): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  process.exitCode = exitCode;
  for (const controllers of inFlight.values()) {
    for (const controller of controllers) {
      if (!controller.signal.aborted) controller.abort(new Error("server shutting down"));
    }
  }
  input?.close();
  if (process.stdin.readable) process.stdin.destroy();
  await drainBounded();
}

const FAST_METHODS = new Set(["ping", "tools/list"]);

export function isFastMethodLine(line: string): boolean {
  try {
    const parsed: unknown = JSON.parse(line);
    return (
      isObject(parsed) && parsed.jsonrpc === "2.0" && typeof parsed.method === "string" && FAST_METHODS.has(parsed.method)
    );
  } catch {
    // Let handleLine emit the parse error.
  }
  return false;
}

function handleImmediateCancellation(line: string): boolean {
  try {
    const parsed: unknown = JSON.parse(line);
    if (
      isObject(parsed) &&
      parsed.jsonrpc === "2.0" &&
      parsed.method === "notifications/cancelled" &&
      parsed.id === undefined
    ) {
      cancelRequest(parsed.params);
      return true;
    }
  } catch {
    // Let handleLine emit the parse error.
  }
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
    if (isFastMethodLine(trimmed)) {
      void handleLine(trimmed);
      return;
    }
    enqueue(trimmed);
  });
  input.on("close", () => {
    void shutdown(0);
  });
  process.on("SIGINT", () => {
    void shutdown(0);
  });
  process.on("SIGTERM", () => {
    void shutdown(0);
  });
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
  } catch {
    // Fall back to lexical URL comparison.
  }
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
