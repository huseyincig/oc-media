import {
  existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it } from "vitest";
import {
  DEFAULT_PROTOCOL_VERSION, MAX_NDJSON_LINE_BYTES, McpServer, PARSE_ERROR, textResult,
} from "../src/mcp-stdio";
import { atomicWriteFileSync } from "../src/krita-bridge-install";
import { SessionStore, WorkspacePathError, resolveSafeOutputPath, resolveWorkspacePath } from "../src/session-store";
import type { ToolDefinition } from "../src/types";

const tempDirs: string[] = [];
function makeTempDir(prefix = "oc-krita-mcp-session-"): string {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), prefix)));
  tempDirs.push(dir);
  return dir;
}
afterEach(() => { for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });
const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
async function waitFor(check: () => boolean, timeoutMs = 1500): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() > deadline) throw new Error("Timed out waiting for condition.");
    await wait(5);
  }
}

describe("MCP stdio hardening", () => {
  it("bypasses the serial queue for ping, tools/list and initialize while a slow tool runs", async () => {
    let release!: () => void, started = false;
    const slow = new Promise<void>((resolve) => { release = resolve; });
    const tools: ToolDefinition[] = [{
      name: "slow", description: "slow", inputSchema: {},
      handler: async () => { started = true; await slow; return textResult("slow-done"); },
    }];
    const server = new McpServer({ name: "test", version: "1.0.0", tools, logger: () => {} });
    const input = new PassThrough(), output = new PassThrough(), lines: string[] = [];
    output.on("data", (chunk: Buffer | string) => { lines.push(...chunk.toString().split("\n").filter(Boolean)); });
    const served = server.serve(input, output);
    input.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "slow" } })}\n`);
    await waitFor(() => started);
    input.write(`${JSON.stringify({ jsonrpc: "2.0", id: 2, method: "ping" })}\n`);
    input.write(`${JSON.stringify({ jsonrpc: "2.0", id: 3, method: "tools/list" })}\n`);
    input.write(`${JSON.stringify({ jsonrpc: "2.0", id: 4, method: "initialize", params: { protocolVersion: "2025-11-25" } })}\n`);
    await waitFor(() => lines.length >= 3);
    const early = new Map(lines.map((line) => { const item = JSON.parse(line) as { id: number }; return [item.id, item]; }));
    expect(early.get(2)).toMatchObject({ id: 2, result: {} });
    expect(early.get(3)).toMatchObject({ id: 3, result: { tools: [expect.objectContaining({ name: "slow" })] } });
    expect(early.get(4)).toMatchObject({ id: 4, result: { protocolVersion: "2025-11-25" } });
    expect(early.has(1)).toBe(false);
    release();
    input.end();
    await served;
    const all = lines.map((line) => JSON.parse(line) as { id: number });
    expect(all.find((item) => item.id === 1)).toMatchObject({ result: { content: [{ type: "text", text: "slow-done" }] } });
  });
  it("cancels a queued tools/call before it ever starts", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    let queuedRuns = 0;
    const server = new McpServer({
      name: "test", version: "1.0.0", logger: () => {},
      tools: [
        { name: "slow", description: "slow", inputSchema: {}, handler: async () => { await gate; return textResult("done"); } },
        { name: "queued", description: "queued", inputSchema: {}, handler: async () => { queuedRuns += 1; return textResult("ran"); } },
      ],
    });
    const input = new PassThrough(), output = new PassThrough(), lines: string[] = [];
    output.on("data", (chunk: Buffer | string) => { lines.push(...chunk.toString().split("\n").filter(Boolean)); });
    const served = server.serve(input, output);
    input.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "slow" } })}\n`);
    input.write(`${JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "queued" } })}\n`);
    input.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: 2 } })}\n`);
    await wait(10);
    release();
    input.end();
    await served;
    expect(queuedRuns).toBe(0);
    expect(lines.map((line) => JSON.parse(line)).find((entry) => entry.id === 2))
      .toMatchObject({ result: { isError: true, content: [{ text: 'Tool "queued" was cancelled.' }] } });
  });
  it("gives cancellation precedence over late completion and aborts all controllers for a requestId", async () => {
    let release!: () => void;
    const tools: ToolDefinition[] = [{
      name: "slow", description: "slow", inputSchema: {},
      handler: () => new Promise((resolve) => { release = () => resolve(textResult("late-success")); }),
    }];
    const server = new McpServer({ name: "test", version: "1.0.0", tools, logger: () => {} });
    const pending = server.handleMessage({ jsonrpc: "2.0", id: 9, method: "tools/call", params: { name: "slow" } });
    await wait(0);
    expect(server.abortRequest(9)).toBe(true);
    release();
    expect(await pending).toEqual({
      jsonrpc: "2.0", id: 9,
      result: { content: [{ type: "text", text: 'Tool "slow" was cancelled.' }], isError: true },
    });
    const resolvers: Array<(value: ReturnType<typeof textResult>) => void> = [], signals: AbortSignal[] = [];
    const duplicateServer = new McpServer({
      name: "test", version: "1.0.0", logger: () => {},
      tools: [{
        name: "dup", description: "dup", inputSchema: {},
        handler: (_args, context) => new Promise((resolve) => {
          resolvers.push(resolve);
          if (context.signal) signals.push(context.signal);
        }),
      }],
    });
    const p1 = duplicateServer.handleMessage({ jsonrpc: "2.0", id: 20, method: "tools/call", params: { name: "dup" } });
    const p2 = duplicateServer.handleMessage({ jsonrpc: "2.0", id: 20, method: "tools/call", params: { name: "dup" } });
    await wait(0);
    expect(signals).toHaveLength(2);
    expect(duplicateServer.abortRequest(20)).toBe(true);
    expect(signals.every((signal) => signal.aborted)).toBe(true);
    for (const resolve of resolvers) resolve(textResult("ok"));
    for (const response of await Promise.all([p1, p2])) {
      expect(response).toMatchObject({ id: 20, result: { isError: true } });
    }
    let resolveDone!: (value: ReturnType<typeof textResult>) => void;
    const completionServer = new McpServer({
      name: "test", version: "1.0.0", logger: () => {},
      tools: [{
        name: "finite", description: "finite", inputSchema: {},
        handler: () => new Promise((resolve) => { resolveDone = resolve; }),
      }],
    });
    const completion = completionServer.handleMessage({ jsonrpc: "2.0", id: 30, method: "tools/call", params: { name: "finite" } });
    await wait(0);
    resolveDone(textResult("done-first"));
    expect(await completion).toMatchObject({ id: 30, result: { content: [{ type: "text", text: "done-first" }] } });
    expect(completionServer.abortRequest(30)).toBe(false);
  });
  it("aborts in-flight work on close, enforces the 16 MiB line cap and allowlists initialize versions", async () => {
    let captured: AbortSignal | undefined;
    const server = new McpServer({
      name: "test", version: "1.0.0", logger: () => {},
      tools: [{
        name: "hang", description: "hang", inputSchema: {},
        handler: (_args, context) => new Promise((resolve) => {
          captured = context.signal;
          context.signal?.addEventListener("abort", () => resolve(textResult("aborted")), { once: true });
        }),
      }],
    });
    const pending = server.handleMessage({ jsonrpc: "2.0", id: 40, method: "tools/call", params: { name: "hang" } });
    await wait(0);
    await server.close(0);
    expect(captured?.aborted).toBe(true);
    expect(await pending).toMatchObject({ id: 40, result: { isError: true } });
    const oversized = await server.handleLine("a".repeat(MAX_NDJSON_LINE_BYTES + 1));
    expect(JSON.parse(oversized ?? "{}")).toMatchObject({ id: null, error: { code: PARSE_ERROR, message: expect.stringMatching(/16 MiB/) } });
    expect(await server.handleMessage({ jsonrpc: "2.0", id: 41, method: "initialize", params: { protocolVersion: "1999-01-01" } }))
      .toMatchObject({ id: 41, result: { protocolVersion: DEFAULT_PROTOCOL_VERSION } });
    expect(await server.handleMessage({ jsonrpc: "2.0", id: 42, method: "initialize", params: { protocolVersion: "2025-03-26" } }))
      .toMatchObject({ id: 42, result: { protocolVersion: "2025-03-26" } });
    expect(await server.handleMessage({ jsonrpc: "2.0", id: 43, method: "initialize", params: { protocolVersion: "2026-07-28" } }))
      .toMatchObject({ id: 43, result: { protocolVersion: DEFAULT_PROTOCOL_VERSION } });
  });
});

describe("session-store and path hardening", () => {
  it("rejects symlink lexical .. cancellation bypass and Windows ADS/short-name segments", () => {
    const root = makeTempDir(), outside = makeTempDir("oc-krita-outside-");
    symlinkSync(outside, path.join(root, "link"), "dir");
    expect(() => resolveWorkspacePath(root, "link/../escape.kra")).toThrow(WorkspacePathError);
    expect(() => resolveSafeOutputPath(root, path.join(root, ".oc-krita", "sessions"), "link/../escape.kra", { overwrite: true }))
      .toThrow(/outside workspace root/i);
    expect(() => resolveWorkspacePath(root, "art.kra:stream")).toThrow(/ADS|:/i);
    expect(() => resolveWorkspacePath(root, "ART~1.kra")).toThrow(/short-name/i);
  });
  it("rejects chained symlink targets whose .. cancels lexically after expansion", () => {
    const root = makeTempDir(), outside = makeTempDir("oc-krita-outside-");
    symlinkSync(outside, path.join(root, "b"), "dir");
    symlinkSync("b/../escape", path.join(root, "a"));
    expect(() => resolveWorkspacePath(root, "a/file.kra")).toThrow(WorkspacePathError);
  });
  it("accepts canonical-alias absolute target paths and absolute sessionsDir", () => {
    const realRoot = makeTempDir("oc-krita-real-ws-");
    const aliasParent = makeTempDir("oc-krita-alias-");
    const aliasRoot = path.join(aliasParent, "workspace");
    symlinkSync(realRoot, aliasRoot, process.platform === "win32" ? "junction" : "dir");
    expect(resolveWorkspacePath(realRoot, path.join(aliasRoot, "designs", "card.kra"))).toEqual({
      absolutePath: path.join(realRoot, "designs", "card.kra"), relativePath: path.join("designs", "card.kra"),
    });
    expect(resolveSafeOutputPath(
      realRoot, path.join(aliasRoot, ".oc-krita", "sessions"), path.join(aliasRoot, "exports", "card.kra"),
    )).toEqual({
      absolutePath: path.join(realRoot, "exports", "card.kra"), relativePath: path.join("exports", "card.kra"),
    });
    const store = new SessionStore(realRoot, { sessionsDir: path.join(aliasRoot, ".oc-krita", "sessions") });
    expect(store.sessionsDir).toBe(path.join(realRoot, ".oc-krita", "sessions"));
  });
  it("cleans atomic temp files on failure, sweeps startup orphans and writes 0o400 immutable files", () => {
    const root = makeTempDir(), targetDir = path.join(root, "targetdir");
    mkdirSync(targetDir);
    expect(() => atomicWriteFileSync(targetDir, Buffer.from("x"))).toThrow();
    expect(readdirSync(root).some((name) => name.endsWith(".tmp"))).toBe(false);
    const sessionsDir = path.join(root, ".oc-krita", "sessions"), orphanDir = path.join(sessionsDir, "keep", "snapshots");
    mkdirSync(orphanDir, { recursive: true });
    const staleFiles = [
      path.join(sessionsDir, ".session.json.123.abc.tmp"),
      path.join(orphanDir, ".0001.kra.4.ff.tmp"),
    ];
    for (const file of staleFiles) writeFileSync(file, "orphan");
    const old = new Date(Date.now() - 10 * 60_000);
    for (const file of staleFiles) utimesSync(file, old, old);
    const fresh = path.join(sessionsDir, ".fresh.1.2.tmp");
    writeFileSync(fresh, "live");
    writeFileSync(path.join(sessionsDir, "keep.txt"), "keep");
    const store = new SessionStore(root);
    expect(existsSync(staleFiles[0])).toBe(false);
    expect(existsSync(staleFiles[1])).toBe(false);
    expect(existsSync(fresh)).toBe(true);
    expect(existsSync(path.join(sessionsDir, "keep.txt"))).toBe(true);
    const session = store.createSession({ title: "immutable", initialBuffer: Buffer.from("KRA") });
    const snapshot = store.snapshotWorkingCopy(session.id, "snap");
    if (process.platform !== "win32") {
      expect(statSync(session.originalPath).mode & 0o777).toBe(0o400);
      expect(statSync(snapshot.path).mode & 0o777).toBe(0o400);
    }
    expect(statSync(snapshot.path).size).toBe(3);
  });
  it("does not mutate activeSessionId from getSession() or listSessions()", () => {
    const root = makeTempDir(), store = new SessionStore(root);
    const first = store.createSession({ title: "first", initialBuffer: Buffer.from("A") });
    store.snapshotWorkingCopy(first.id, "first-snap");
    const second = store.createSession({ title: "second", initialBuffer: Buffer.from("B") });
    store.snapshotWorkingCopy(second.id, "second-snap");
    store.getSession(first.id);
    expect(store.listSnapshots().map((snapshot) => snapshot.label)).toEqual(["second-snap"]);
    store.listSessions();
    expect(store.listSnapshots().map((snapshot) => snapshot.label)).toEqual(["second-snap"]);
    expect(store.getSession(second.id).savedPath).toBeNull();
  });
});
