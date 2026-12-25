import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_PROTOCOL_VERSION, INVALID_REQUEST, MAX_LINE_BYTES, McpServer, SUPPORTED_PROTOCOL_VERSIONS,
  textResult,
} from "../src/mcp-stdio";
import type { ToolResult } from "../src/types";

describe("mcp-stdio hardening", () => {
  it("bypasses the serial queue for ping, tools/list and initialize", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const server = new McpServer({
      name: "srv", version: "1.0.0", logger: () => {},
      tools: [{
        name: "slow", description: "slow", inputSchema: {},
        handler: async () => { await gate; return textResult("done"); },
      }],
    });
    const input = new PassThrough(), output = new PassThrough(), responses: Array<{ id: number }> = [];
    output.on("data", (chunk: Buffer | string) => {
      for (const line of chunk.toString().split("\n").filter(Boolean)) responses.push(JSON.parse(line) as { id: number });
    });
    const served = server.serve(input, output);
    input.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "slow" } })}\n`);
    input.write(`${JSON.stringify({ jsonrpc: "2.0", id: 2, method: "ping" })}\n`);
    input.write(`${JSON.stringify({ jsonrpc: "2.0", id: 3, method: "tools/list" })}\n`);
    input.write(`${JSON.stringify({ jsonrpc: "2.0", id: 4, method: "initialize" })}\n`);
    const deadline = Date.now() + 500;
    while (responses.length < 3 && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 5));
    expect(responses.map((entry) => entry.id).sort()).toEqual([2, 3, 4]);
    release();
    input.end();
    await served;
    expect(responses.map((entry) => entry.id).sort((a, b) => a - b)).toEqual([1, 2, 3, 4]);
  });

  it("cancels a queued tools/call before it ever starts", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    let queuedRuns = 0;
    const server = new McpServer({
      name: "srv", version: "1.0.0", logger: () => {},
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
    await new Promise((resolve) => setTimeout(resolve, 10));
    release();
    input.end();
    await served;
    expect(queuedRuns).toBe(0);
    expect(lines.map((line) => JSON.parse(line)).find((entry) => entry.id === 2))
      .toMatchObject({ result: { isError: true, content: [{ text: 'Tool "queued" was cancelled.' }] } });
  });

  it("discards a late handler result after cancellation and returns the cancellation error", async () => {
    let finish!: () => void;
    let captured: AbortSignal | undefined;
    const server = new McpServer({
      name: "srv", version: "1.0.0", logger: () => {},
      tools: [{
        name: "late", description: "late", inputSchema: {},
        handler: (_args, context) => new Promise<ToolResult>((resolve) => {
          captured = context.signal;
          finish = () => resolve(textResult("late success"));
        }),
      }],
    });
    const pending = server.handleMessage({ jsonrpc: "2.0", id: 42, method: "tools/call", params: { name: "late" } });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(captured?.aborted).toBe(false);
    expect(server.abortRequest(42, "stop")).toBe(true);
    expect(captured?.aborted).toBe(true);
    finish();
    expect(await pending).toEqual({
      jsonrpc: "2.0", id: 42,
      result: { content: [{ type: "text", text: 'Tool "late" was cancelled.' }], isError: true },
    });
  });

  it("aborts in-flight controllers on close and bounds drain for hung tools", async () => {
    let captured: AbortSignal | undefined;
    const server = new McpServer({
      name: "srv", version: "1.0.0", logger: () => {},
      tools: [{
        name: "hang", description: "hang", inputSchema: {},
        handler: (_args, context) => new Promise<ToolResult>(() => { captured = context.signal; }),
      }],
    });
    void server.handleMessage({ jsonrpc: "2.0", id: 7, method: "tools/call", params: { name: "hang" } });
    await new Promise((resolve) => setTimeout(resolve, 0));
    const started = Date.now();
    await server.close();
    expect(captured?.aborted).toBe(true);
    expect(Date.now() - started).toBeLessThan(2500);
  });

  it("allowlists initialize protocol versions, clarifies oversize lines and rejects unknown versions", async () => {
    expect(SUPPORTED_PROTOCOL_VERSIONS).toEqual(["2024-11-05", "2025-03-26", "2025-06-18", "2025-11-25"]);
    const server = new McpServer({ name: "srv", version: "1.0.0", logger: () => {} });
    expect(await server.handleMessage({
      jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-11-25" },
    })).toMatchObject({ result: { protocolVersion: "2025-11-25" } });
    expect(await server.handleMessage({
      jsonrpc: "2.0", id: 2, method: "initialize", params: { protocolVersion: "1999-01-01" },
    })).toMatchObject({ result: { protocolVersion: DEFAULT_PROTOCOL_VERSION } });
    expect(JSON.parse((await server.handleLine("x".repeat(MAX_LINE_BYTES + 1))) ?? "")).toMatchObject({
      error: { code: INVALID_REQUEST, message: expect.stringContaining("16 MiB") },
    });
  });
});
