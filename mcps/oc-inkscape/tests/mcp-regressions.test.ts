import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { deflateSync } from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";
import {
  DEFAULT_PROTOCOL_VERSION, INVALID_REQUEST, MAX_LINE_BYTES, McpServer,
  createOcInkscapeServer, type InkscapeCommandInvocation, type InkscapeInfo,
  type McpServer as ServerType, type TextContent, type ToolResult, type ToolDefinition,
  textResult,
} from "../src/index";
import { applyEditBatch } from "../src/svg-edit";
import { computePathBounds } from "../src/svg-path-bounds";
import { findById, parseSvg, walkNodes } from "../src/svg-xml";
import { PNG_SIGNATURE, buildPreviewOverlaySvg } from "../src/png-inspect";

const tempDirs: string[] = [];
function makeTempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "oc-inkscape-reg-"));
  tempDirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

async function waitFor(predicate: () => boolean, timeoutMs = 1000): Promise<void> {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) throw new Error("Timed out waiting for condition");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}
function textOf(result: ToolResult): string {
  return result.content.filter((item): item is TextContent => item.type === "text").map((item) => item.text).join("\n");
}
function data<T = Record<string, any>>(result: ToolResult): T {
  const text = textOf(result);
  if (result.isError) throw new Error(text);
  return JSON.parse(text) as T;
}
let rpcId = 0;
async function callTool(server: ServerType, name: string, args: Record<string, unknown> = {}): Promise<ToolResult> {
  const response = await server.handleMessage({ jsonrpc: "2.0", id: ++rpcId, method: "tools/call", params: { name, arguments: args } });
  if (!response || !("result" in response)) throw new Error(`RPC failed: ${JSON.stringify(response)}`);
  return response.result as ToolResult;
}

function crc32(data: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ ((crc & 1) !== 0 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function pngChunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4); length.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]), crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([length, body, crc]);
}
function pngBytes(width: number, height: number, bitDepth = 8, colorType = 2): Buffer {
  const rows = colorType === 2 ? width * 3 : 1;
  const raw = Buffer.alloc(height * (rows + 1));
  for (let y = 0; y < height; y += 1) for (let x = 0; x < rows; x += 1) raw[y * (rows + 1) + 1 + x] = 255;
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = bitDepth; ihdr[9] = colorType;
  return Buffer.concat([
    Buffer.from(PNG_SIGNATURE), pngChunk("IHDR", ihdr),
    ...(bitDepth === 8 ? [pngChunk("IDAT", deflateSync(raw))] : []), pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

const BINARY: InkscapeInfo = {
  cliPath: "/opt/mock/inkscape", guiPath: "/opt/mock/inkscape-gui", platform: "linux", source: "env",
  version: "1.4.2", versionParts: [1, 4, 2], actions: ["object-to-path"], actionListSupported: true, rawVersion: "Inkscape 1.4.2",
};

function createDocServer(options: { binary?: InkscapeInfo | null; png?: Buffer; onRunner?: (invocation: InkscapeCommandInvocation) => void } = {}) {
  const workspaceRoot = makeTempDir();
  const runner = (invocation: InkscapeCommandInvocation) => {
    options.onRunner?.(invocation);
    const output = invocation.args.find((arg) => arg.startsWith("--export-filename="))?.slice("--export-filename=".length);
    if (output) {
      if (output.toLowerCase().endsWith(".png") || invocation.args.includes("--export-type=png")) {
        writeFileSync(output, options.png ?? pngBytes(8, 8));
      } else {
        const input = invocation.args[invocation.args.length - 1];
        writeFileSync(output, readFileSync(input, "utf8"));
      }
    }
    return { exitCode: 0, stdout: "", stderr: "" };
  };
  const { server, runtime } = createOcInkscapeServer({
    workspaceRoot, runner,
    ...(options.binary === null ? { detect: async () => null } : { binary: options.binary ?? BINARY }),
  });
  return { workspaceRoot, server, runtime };
}

describe("mcp-stdio regressions", () => {
  it("serves ping, tools/list and initialize without waiting for a slow tool call", async () => {
    let release = (): void => {};
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const server = new McpServer({
      name: "srv", version: "1.0.0", logger: () => {},
      tools: [{ name: "slow", description: "slow", inputSchema: {}, handler: async () => { await gate; return textResult("done"); } }],
    });
    const input = new PassThrough(), output = new PassThrough();
    let written = "";
    output.on("data", (chunk: Buffer | string) => { written += chunk.toString(); });
    const served = server.serve(input, output);
    input.write([
      JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "slow" } }),
      JSON.stringify({ jsonrpc: "2.0", id: 2, method: "ping" }),
      JSON.stringify({ jsonrpc: "2.0", id: 3, method: "tools/list" }),
      JSON.stringify({ jsonrpc: "2.0", id: 4, method: "initialize", params: { protocolVersion: "2025-03-26" } }),
    ].join("\n") + "\n");
    await waitFor(() => written.includes('"id":2') && written.includes('"id":3') && written.includes('"id":4'));
    expect(written).not.toContain('"id":1');
    release();
    input.end();
    await served;
    const responses = written.trim().split(/\r?\n/).map((line) => JSON.parse(line));
    expect(responses.find((response) => response.id === 1).result.content[0].text).toBe("done");
    expect(responses.find((response) => response.id === 2).result).toEqual({});
    expect(responses.find((response) => response.id === 4).result.protocolVersion).toBe("2025-03-26");
  });

  it("discards a late completion after cancellation and isolates duplicate request ids", async () => {
    const resolvers: Array<(result: ToolResult) => void> = [], signals: AbortSignal[] = [];
    const server = new McpServer({
      name: "srv", version: "1.0.0", logger: () => {},
      tools: [{
        name: "late", description: "late", inputSchema: {},
        handler: (_args, context) => new Promise<ToolResult>((resolve) => {
          signals.push(context.signal as AbortSignal);
          resolvers.push(resolve);
        }),
      }],
    });
    const first = server.handleMessage({ jsonrpc: "2.0", id: 7, method: "tools/call", params: { name: "late" } });
    await waitFor(() => resolvers.length === 1);
    expect(server.abortRequest(7)).toBe(true);
    resolvers[0](textResult("completed anyway"));
    expect(await first).toEqual({
      jsonrpc: "2.0", id: 7,
      result: { content: [{ type: "text", text: 'Tool "late" was cancelled.' }], isError: true },
    });
    const second = server.handleMessage({ jsonrpc: "2.0", id: 8, method: "tools/call", params: { name: "late" } });
    const third = server.handleMessage({ jsonrpc: "2.0", id: 8, method: "tools/call", params: { name: "late" } });
    await waitFor(() => resolvers.length === 3);
    expect(server.abortRequest(8)).toBe(true);
    expect(signals.slice(1).every((signal) => signal.aborted)).toBe(true);
    resolvers[1](textResult("second"));
    resolvers[2](textResult("third"));
    for (const pending of [second, third]) {
      expect(await pending).toMatchObject({ id: 8, result: { isError: true, content: [{ text: 'Tool "late" was cancelled.' }] } });
    }
    expect(server.abortRequest(8)).toBe(false);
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

  it("caps NDJSON lines at 16 MiB and validates initialize protocol versions", async () => {
    const server = new McpServer({ name: "srv", version: "1.0.0", logger: () => {}, tools: [] });
    const oversized = " ".repeat(MAX_LINE_BYTES + 1);
    const capped = JSON.parse((await server.handleLine(oversized)) ?? "{}");
    expect(capped).toMatchObject({ id: null, error: { code: INVALID_REQUEST, message: expect.stringMatching(/maximum size/i) } });
    expect(await server.handleMessage({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-11-25" } }))
      .toMatchObject({ result: { protocolVersion: "2025-11-25" } });
    expect(await server.handleMessage({ jsonrpc: "2.0", id: 2, method: "initialize", params: { protocolVersion: "1999-01-01" } }))
      .toMatchObject({ result: { protocolVersion: DEFAULT_PROTOCOL_VERSION } });
  });

  it("aborts all in-flight controllers and drains on close", async () => {
    let observed: AbortSignal | undefined;
    const server = new McpServer({
      name: "srv", version: "1.0.0", logger: () => {},
      tools: [{
        name: "hang", description: "hang", inputSchema: {},
        handler: (_args, context) => new Promise<ToolResult>((resolve) => {
          observed = context.signal;
          context.signal?.addEventListener("abort", () => resolve(textResult("late")));
        }),
      }],
    });
    const input = new PassThrough(), output = new PassThrough();
    output.resume();
    const served = server.serve(input, output);
    input.write(JSON.stringify({ jsonrpc: "2.0", id: 9, method: "tools/call", params: { name: "hang" } }) + "\n");
    await waitFor(() => observed !== undefined);
    await server.close(0);
    expect(observed?.aborted).toBe(true);
    await served;
  });
});

describe("oc-inkscape tool regressions", () => {
  it("requires explicit mode and non-empty targetIds for doc_align_distribute", async () => {
    const { server } = createDocServer({ binary: null });
    const created = data(await callTool(server, "doc_create", { width: 200, height: 100 }));
    const tool = server.getTool("doc_align_distribute");
    expect(tool?.inputSchema.required).toEqual(["docId", "mode", "targetIds"]);
    const missing = await callTool(server, "doc_align_distribute", { docId: created.docId, mode: "left" });
    expect(missing.isError).toBe(true);
    expect(textOf(missing)).toMatch(/targetIds/);
    const empty = await callTool(server, "doc_align_distribute", { docId: created.docId, mode: "left", targetIds: [] });
    expect(empty.isError).toBe(true);
    expect(textOf(empty)).toMatch(/targetIds/);
    const noMode = await callTool(server, "doc_align_distribute", { docId: created.docId, targetIds: ["x"] });
    expect(noMode.isError).toBe(true);
    expect(textOf(noMode)).toMatch(/mode/);
  });

  it("allows repeat doc_save to the session savedPath without overwrite but protects other files", async () => {
    const { server, workspaceRoot } = createDocServer({ binary: null });
    const created = data(await callTool(server, "doc_create", { width: 100, height: 100 }));
    const docId = created.docId as string;
    const first = data(await callTool(server, "doc_save", { docId, path: "exports/repeat.svg" }));
    expect(first).toMatchObject({ ok: true, relativePath: "exports/repeat.svg" });
    await callTool(server, "doc_edit_batch", { docId, ops: [{ op: "create_shape", shape: "rect", id: "box", x: 1, y: 2, width: 10, height: 10 }] });
    const second = data(await callTool(server, "doc_save", { docId }));
    expect(second).toMatchObject({ ok: true, relativePath: "exports/repeat.svg" });
    expect(readFileSync(path.join(workspaceRoot, "exports", "repeat.svg"), "utf8")).toContain('id="box"');
    const third = data(await callTool(server, "doc_save", { docId, path: "exports/repeat.svg" }));
    expect(third.relativePath).toBe("exports/repeat.svg");
    writeFileSync(path.join(workspaceRoot, "exports", "existing.svg"), "<svg>keep</svg>");
    const blocked = await callTool(server, "doc_save", { docId, path: "exports/existing.svg" });
    expect(blocked.isError).toBe(true);
    expect(textOf(blocked)).toMatch(/overwrite/i);
    expect(readFileSync(path.join(workspaceRoot, "exports", "existing.svg"), "utf8")).toBe("<svg>keep</svg>");
    const allowed = data(await callTool(server, "doc_save", { docId, path: "exports/existing.svg", overwrite: true }));
    expect(allowed).toMatchObject({ ok: true, relativePath: "exports/existing.svg" });
    expect(readFileSync(path.join(workspaceRoot, "exports", "existing.svg"), "utf8")).toContain('id="box"');
  });

  it("allocates fresh ids for duplicated descendants and remaps internal references", () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 100 100"><g id="grp"><rect id="child" width="10" height="10"/><use id="u" xlink:href="#child" fill="url(#child)"/></g></svg>`;
    const result = applyEditBatch(svg, [{ op: "duplicate", targetId: "grp", id: "grp-copy" }]);
    const root = parseSvg(result.svg), ids: string[] = [];
    walkNodes(root, (node) => { if (node.type === "element" && node.attrs.id) ids.push(node.attrs.id); });
    expect(new Set(ids).size).toBe(ids.length);
    const copy = findById(root, "grp-copy");
    expect(copy).not.toBeNull();
    const raw = result.svg;
    const childIds = ids.filter((id) => id.startsWith("child-"));
    expect(childIds).toHaveLength(1);
    expect(raw).toContain(`xlink:href="#${childIds[0]}"`);
    expect(raw).toContain(`fill="url(#${childIds[0]})"`);
    expect(findById(root, "child")).not.toBeNull();
  });

  it("accepts a benign DOCTYPE while rejecting XXE, internal subsets and SYSTEM", () => {
    const benign = `<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd">\n<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect id="r" width="10" height="10"/></svg>`;
    expect(findById(parseSvg(benign), "r")).not.toBeNull();
    expect(parseSvg("<!DOCTYPE svg><svg/>").name).toBe("svg");
    for (const unsafe of [
      `<!DOCTYPE svg [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><svg/>`,
      `<!DOCTYPE svg [<!ELEMENT svg ANY>]><svg/>`,
      `<!DOCTYPE svg SYSTEM "http://evil.example/evil.dtd"><svg/>`,
      `<!ENTITY xxe SYSTEM "file:///etc/passwd"><svg/>`,
    ]) expect(() => parseSvg(unsafe)).toThrow(/DOCTYPE and ENTITY/);
  });

  it("keeps only defs/metadata and the target layer for layers_png", async () => {
    const captured: Array<{ exportId: string; svg: string }> = [];
    const { server } = createDocServer({
      onRunner: (invocation) => {
        const exportArg = invocation.args.find((arg) => arg.startsWith("--export-id="));
        if (exportArg) captured.push({ exportId: exportArg.slice("--export-id=".length), svg: readFileSync(invocation.args[invocation.args.length - 1], "utf8") });
      },
    });
    const created = data(await callTool(server, "doc_create", { width: 100, height: 100 }));
    const docId = created.docId as string;
    await callTool(server, "doc_write_svg", {
      docId,
      svg: `<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" width="100" height="100" viewBox="0 0 100 100"><title>drop-me</title><metadata id="meta">keep</metadata><defs><linearGradient id="grad"><stop offset="0" stop-color="#fff"/></linearGradient></defs><rect id="loose" width="5" height="5"/><g id="layer-01-background" inkscape:groupmode="layer" inkscape:label="01-background"><rect id="bg" width="100" height="100"/></g><g id="layer-02-artwork" inkscape:groupmode="layer" inkscape:label="02-artwork"><rect id="art" width="10" height="10"/></g></svg>`,
    });
    const exported = data(await callTool(server, "doc_export", { docId, profile: "layers_png", outputPath: "exports/layers/slice.png" }));
    expect(exported.count).toBe(2);
    expect(captured).toHaveLength(2);
    for (const entry of captured) {
      expect(entry.svg).toContain("<metadata");
      expect(entry.svg).toContain("<defs");
      expect(entry.svg).toContain(`id="${entry.exportId}"`);
      expect(entry.svg).not.toContain("<title");
      expect(entry.svg).not.toContain('id="loose"');
      for (const other of captured.filter((candidate) => candidate.exportId !== entry.exportId)) {
        expect(entry.svg).not.toContain(`id="${other.exportId}"`);
      }
    }
  });

  it("handles unsupported PNG previews gracefully and validates grid options", async () => {
    const { server } = createDocServer({ png: pngBytes(24, 18, 16, 2) });
    const created = data(await callTool(server, "doc_create", { width: 100, height: 100 }));
    const docId = created.docId as string;
    const preview = await callTool(server, "doc_render_preview", { docId, outputPath: "previews/unsupported.png", inlineImage: false });
    expect(preview.isError).toBeUndefined();
    const meta = data(preview);
    expect(meta).toMatchObject({ width: 24, height: 18, bitDepth: 16, colorType: 2 });
    expect(meta.warning).toMatch(/Unsupported PNG bit depth/);
    for (const [args, pattern] of [
      [{ majorStep: 0 }, /majorStep/], [{ minorStep: -2 }, /minorStep/], [{ safeMarginRatio: 0.6 }, /safeMarginRatio/], [{ safeMarginRatio: -0.1 }, /safeMarginRatio/],
    ] as const) {
      const result = await callTool(server, "doc_render_preview", { docId, grid: true, ...args });
      expect(result.isError).toBe(true);
      expect(textOf(result)).toMatch(pattern);
    }
  });

  it("falls back to a finite grid step when majorStep/minorStep are non-positive", () => {
    const overlay = buildPreviewOverlaySvg(100, 100, "0 0 100 100", { grid: true, majorStep: 0, minorStep: -1 });
    const majorLines = overlay.match(/data-grid="major"/g) ?? [];
    expect(majorLines.length).toBeGreaterThan(0);
    expect(majorLines.length).toBeLessThanOrEqual(400);
    const dense = buildPreviewOverlaySvg(100, 100, "0 0 100 100", { grid: true, majorStep: 0.0001, minorGrid: false });
    expect((dense.match(/data-grid="major"/g) ?? []).length).toBeLessThanOrEqual(400);
  });

  it("parses relative and curved path command bounding boxes analytically", async () => {
    expect(computePathBounds("m 20 30 h 40 v 20 h -40 z")).toEqual({ x: 20, y: 30, width: 40, height: 20 });
    expect(computePathBounds("M 10 10 l 20 0 l 0 10")).toEqual({ x: 10, y: 10, width: 20, height: 10 });
    const cubic = computePathBounds("M0 0 C 0 50 50 50 50 0");
    expect(cubic).toMatchObject({ x: 0, y: 0, width: 50 });
    expect(cubic?.height).toBeCloseTo(37.5, 5);
    const arc = computePathBounds("M0 0 A 50 50 0 0 1 100 0");
    expect(arc).toMatchObject({ x: 0, y: -50, width: 100, height: 50 });
    const { server } = createDocServer({ binary: null });
    const created = data(await callTool(server, "doc_create", { width: 200, height: 100 }));
    const docId = created.docId as string;
    await callTool(server, "doc_write_svg", {
      docId,
      svg: `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100" viewBox="0 0 200 100"><g id="layer-02-artwork" inkscape:groupmode="layer" inkscape:label="02-artwork"><path id="rel" d="m 20 30 h 40 v 20 h -40 z" fill="#000"/></g></svg>`,
    });
    const aligned = data(await callTool(server, "doc_align_distribute", { docId, mode: "center_x", relativeTo: "canvas", targetIds: ["rel"] }));
    expect(aligned).toMatchObject({ changed: true, mode: "center_x", geometrySource: "analytical", moves: [{ id: "rel", dx: 60, dy: 0 }] });
  });

  it("merges existing LPE attributes on update and preserves shared defs on remove", async () => {
    const { server, runtime } = createDocServer({ binary: null });
    const created = data(await callTool(server, "doc_create", { width: 100, height: 100 }));
    const docId = created.docId as string;
    await callTool(server, "doc_write_svg", {
      docId,
      svg: `<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" width="100" height="100" viewBox="0 0 100 100"><defs><inkscape:path-effect id="pe-update" effect="roughen" is_visible="true" lpeversion="1" roughness="2" iterations="3"/></defs><g id="layer-02-artwork" inkscape:groupmode="layer" inkscape:label="02-artwork"><path id="p-update" d="M0 0 L10 10" inkscape:path-effect="#pe-update"/></g></svg>`,
    });
    const updated = data(await callTool(server, "doc_lpe", { docId, targetId: "p-update", action: "update", lpe: "roughen", params: { roughness: 7 } }));
    expect(updated.changed).toBe(true);
    expect(updated.effectId).toBeTruthy();
    const updatedRoot = parseSvg(runtime.store.readWorkingCopy(docId));
    expect(findById(updatedRoot, "pe-update")).toBeNull();
    const def = findById(updatedRoot, updated.effectId as string);
    expect(def?.attrs).toMatchObject({ effect: "roughen", roughness: "7", iterations: "3" });
    expect(findById(updatedRoot, "p-update")?.attrs["inkscape:path-effect"]).toBe(`#${updated.effectId}`);

    await callTool(server, "doc_write_svg", {
      docId,
      svg: `<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" width="100" height="100" viewBox="0 0 100 100"><defs><inkscape:path-effect id="pe-shared" effect="roughen" is_visible="true" lpeversion="1"/></defs><g id="layer-02-artwork" inkscape:groupmode="layer" inkscape:label="02-artwork"><path id="pa" d="M0 0 L5 5" inkscape:path-effect="#pe-shared"/><path id="pb" d="M0 0 L6 6" inkscape:path-effect="#pe-shared"/></g></svg>`,
    });
    await callTool(server, "doc_lpe", { docId, targetId: "pa", action: "remove" });
    const sharedRoot = parseSvg(runtime.store.readWorkingCopy(docId));
    expect(findById(sharedRoot, "pe-shared")).not.toBeNull();
    expect(findById(sharedRoot, "pa")?.attrs["inkscape:path-effect"]).toBeUndefined();
    expect(findById(sharedRoot, "pb")?.attrs["inkscape:path-effect"]).toBe("#pe-shared");
    await callTool(server, "doc_lpe", { docId, targetId: "pb", action: "remove" });
    expect(findById(parseSvg(runtime.store.readWorkingCopy(docId)), "pe-shared")).toBeNull();
    expect(existsSync(runtime.store.getSession(docId).workingPath)).toBe(true);
  });
});
