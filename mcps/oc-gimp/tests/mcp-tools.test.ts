import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";
import {
  createOcGimpServer, detectGimp, LATIN_EXT_REQUIRED_CHARS, PNG_SIGNATURE,
  type GimpBinary, type GimpCommandExecutor, type GimpCommandInvocation, type McpServer, type TextContent, type ToolResult,
} from "../src/index";
const tempDirs: string[] = [];
function makeTempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "oc-gimp-mcp-"));
  tempDirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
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
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([length, body, crc]);
}
function testPng(width = 16, height = 16): Buffer {
  const rowBytes = width * 3, raw = Buffer.alloc(height * (rowBytes + 1));
  for (let y = 0; y < height; y += 1) {
    const start = y * (rowBytes + 1) + 1;
    for (let x = 0; x < width; x += 1) {
      const p = start + x * 3;
      if (y === 0) { raw[p] = 255; raw[p + 1] = 255; raw[p + 2] = 255; }
      else if (y === 1) { raw[p] = 0; raw[p + 1] = 0; raw[p + 2] = 0; }
      else { raw[p] = (x * 17) % 256; raw[p + 1] = (y * 17) % 256; raw[p + 2] = 120; }
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([...PNG_SIGNATURE]), pngChunk("IHDR", ihdr), pngChunk("IDAT", deflateSync(raw)), pngChunk("IEND", Buffer.alloc(0)),
  ]);
}
function utf16be(text: string): Buffer {
  const out = Buffer.alloc(text.length * 2);
  for (let index = 0; index < text.length; index += 1) out.writeUInt16BE(text.charCodeAt(index), index * 2);
  return out;
}
function buildTtf(chars: string, family = "Brand Sans"): Buffer {
  const entries = [[1, family], [2, "Regular"], [4, `${family} Regular`], [6, `${family.replace(/\s+/g, "")}-Regular`]]
    .map(([id, text]) => ({ id: id as number, bytes: utf16be(text as string) }));
  const header = 6 + entries.length * 12;
  const name = Buffer.alloc(header + entries.reduce((sum, entry) => sum + entry.bytes.length, 0));
  name.writeUInt16BE(0, 0); name.writeUInt16BE(entries.length, 2); name.writeUInt16BE(header, 4);
  let stringOffset = 0;
  entries.forEach((entry, index) => {
    const record = 6 + index * 12;
    name.writeUInt16BE(3, record); name.writeUInt16BE(1, record + 2); name.writeUInt16BE(0x0409, record + 4);
    name.writeUInt16BE(entry.id, record + 6); name.writeUInt16BE(entry.bytes.length, record + 8);
    name.writeUInt16BE(stringOffset, record + 10); entry.bytes.copy(name, header + stringOffset); stringOffset += entry.bytes.length;
  });
  const points = [...new Set(Array.from(chars).map((char) => char.codePointAt(0) ?? 0))]
    .filter((codePoint) => codePoint > 0 && codePoint < 0xffff).sort((a, b) => a - b);
  const segments: Array<[number, number]> = [];
  for (const codePoint of points) {
    const last = segments[segments.length - 1];
    if (last && codePoint === last[1] + 1) last[1] = codePoint; else segments.push([codePoint, codePoint]);
  }
  segments.push([0xffff, 0xffff]);
  const count = segments.length, sub = Buffer.alloc(16 + count * 8);
  sub.writeUInt16BE(4, 0); sub.writeUInt16BE(16 + count * 8, 2); sub.writeUInt16BE(count * 2, 6);
  const power = Math.floor(Math.log2(count)), searchRange = 2 * (1 << power);
  sub.writeUInt16BE(searchRange, 8); sub.writeUInt16BE(power, 10); sub.writeUInt16BE(count * 2 - searchRange, 12);
  segments.forEach(([start, end], index) => {
    sub.writeUInt16BE(end, 14 + index * 2); sub.writeUInt16BE(start, 16 + count * 2 + index * 2);
    sub.writeInt16BE(start === 0xffff ? 1 : 0, 16 + count * 4 + index * 2);
  });
  const cmap = Buffer.alloc(12 + sub.length);
  cmap.writeUInt16BE(0, 0); cmap.writeUInt16BE(1, 2); cmap.writeUInt16BE(3, 4); cmap.writeUInt16BE(1, 6);
  cmap.writeUInt32BE(12, 8); sub.copy(cmap, 12);
  const maxp = Buffer.alloc(6); maxp.writeUInt32BE(0x00005000, 0); maxp.writeUInt16BE(4, 4);
  const tables = [{ tag: "cmap", data: cmap }, { tag: "maxp", data: maxp }, { tag: "name", data: name }];
  let offset = 12 + tables.length * 16;
  const records = tables.map((table) => {
    const record = { ...table, offset }; offset += table.data.length; while (offset % 4 !== 0) offset += 1; return record;
  });
  const font = Buffer.alloc(offset); font.writeUInt32BE(0x00010000, 0); font.writeUInt16BE(records.length, 4);
  records.forEach((record, index) => {
    const entry = 12 + index * 16;
    font.write(record.tag, entry, 4, "ascii"); font.writeUInt32BE(record.offset, entry + 8);
    font.writeUInt32BE(record.data.length, entry + 12); record.data.copy(font, record.offset);
  });
  return font;
}
const FONT_CHARS = `${LATIN_EXT_REQUIRED_CHARS} ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-`;
const TEXT_CONTENT = "Qualitätsversprechen Kunden-Service ẞ";
const BINARY: GimpBinary = {
  cliPath: "/opt/mock/gimp-console-3.0", guiPath: "/opt/mock/gimp-3.0", version: "3.0.4",
  versionParts: { major: 3, minor: 0, patch: 4, raw: "GIMP 3.0.4 (mock)" }, platform: "linux",
  source: "env", supported: true, pythonFuAvailable: true, rawVersion: "GIMP 3.0.4 (mock)",
};
const TOOL_NAMES = [
  "doc_color_grade", "doc_create", "doc_edit_batch", "doc_export", "doc_filter_ops", "doc_history",
  "doc_inspect", "doc_mask_ops", "doc_open", "doc_open_in_gimp", "doc_render_preview", "doc_save",
  "doc_selection_ops", "gimp_status",
];
function layer(id: number, name: string, text?: string): Record<string, unknown> {
  return { name, id, visible: true, opacity: 100, blendMode: "normal", width: 1080, height: 1920, offsetX: 0, offsetY: 0,
    hasAlpha: true, hasMask: id === 2, isText: text !== undefined, isGroup: false,
    filters: id === 3 ? [{ name: "Drop Shadow", operation: "gegl:dropshadow", visible: true }] : [],
    ...(text !== undefined ? { text, font: "Brand Sans", fontSize: 48, language: "de" } : {}) };
}
const defaultLayers = () => [layer(1, "01-background"), layer(2, "02-artwork"), layer(3, "03-typography", TEXT_CONTENT), layer(4, "04-accents")];
function inspectPayload(width: number, height: number, dpi: number, layers = defaultLayers()) {
  return { width, height, dpiX: dpi, dpiY: dpi, baseType: "RGB", precision: "u8", layerCount: layers.length, layers, hasSelection: false, selectionBounds: null };
}
interface MockJob { action: string; workingXcfPath: string; outputPath?: string; sourcePath?: string; params: Record<string, any>; }
function createHarness() {
  const workspaceRoot = makeTempDir();
  const fontsDir = path.join(workspaceRoot, "fonts"); mkdirSync(fontsDir, { recursive: true });
  writeFileSync(path.join(fontsDir, "BrandSans-Regular.ttf"), buildTtf(FONT_CHARS));
  const calls: GimpCommandInvocation[] = [];
  const png = testPng();
  const executor: GimpCommandExecutor = (invocation) => {
    calls.push(invocation);
    const job = JSON.parse(readFileSync(String(invocation.env.OC_GIMP_JOB_FILE), "utf8")) as MockJob;
    const params = job.params ?? {};
    const resultFile = String(invocation.env.OC_GIMP_RESULT_FILE);
    let data: Record<string, unknown>;
    const mutate = (tag: string) => {
      const prior = existsSync(job.workingXcfPath) ? readFileSync(job.workingXcfPath) : Buffer.alloc(0);
      writeFileSync(job.workingXcfPath, Buffer.concat([prior, Buffer.from(`|${tag}`)]));
    };
    if (job.action === "create") {
      const width = Number(params.width ?? 1080), height = Number(params.height ?? 1080), dpi = Number(params.dpi ?? 72);
      writeFileSync(job.workingXcfPath, Buffer.from(`XCF-CREATE:${width}x${height}`));
      const layers = params.semanticLayers === false ? [layer(1, "01-background")] : defaultLayers();
      data = { ...inspectPayload(width, height, dpi, layers), workingXcfPath: job.workingXcfPath };
    } else if (job.action === "open") {
      writeFileSync(job.workingXcfPath, Buffer.concat([Buffer.from("XCF-OPEN:"), readFileSync(String(job.sourcePath))]));
      data = { ...inspectPayload(1080, 1920, 144), sourcePath: job.sourcePath, workingXcfPath: job.workingXcfPath };
    } else if (job.action === "inspect") {
      data = inspectPayload(1080, 1920, 144);
    } else if (["edit_batch", "mask_ops", "selection_ops", "color_grade", "filter_ops"].includes(job.action)) {
      const tag = job.action === "edit_batch" ? `ops:${Array.isArray(params.ops) ? params.ops.length : 0}` : `${job.action}:${String(params.op)}`;
      mutate(tag);
      data = { ...inspectPayload(1080, 1920, 144), applied: job.action === "edit_batch" ? (params.ops?.length ?? 0) : 1,
        results: [], ...(params.op ? { op: params.op } : {}) };
    } else if (job.action === "render_preview") {
      writeFileSync(String(job.outputPath), png);
      data = { outputPath: job.outputPath, format: "png", width: 16, height: 16, sizeBytes: png.length };
    } else if (job.action === "export") {
      const out = String(job.outputPath);
      if (params.profile === "layers_png") {
        const base = out.endsWith(".png") ? out.slice(0, -4) : out;
        const files = ["01-background", "02-artwork", "03-typography", "04-accents"]
          .map((name) => { const file = `${base}-${name}.png`; writeFileSync(file, png); return file; });
        writeFileSync(out, png);
        data = { outputPath: out, profile: "layers_png", format: "png", files, sizeBytes: png.length * files.length };
      } else {
        const format = String(params.format ?? "png");
        const bytes = format === "png" ? png
          : format === "webp" ? Buffer.from("RIFF\0\0\0\0WEBPmock")
            : format === "jpg" || format === "jpeg" ? Buffer.from([0xff, 0xd8, 0xff, 0xd9])
              : Buffer.from(`MOCK-${format}`);
        writeFileSync(out, bytes);
        data = { outputPath: out, format: format === "jpeg" ? "jpg" : format, sizeBytes: bytes.length };
      }
    } else throw new Error(`Unexpected action ${job.action}`);
    writeFileSync(resultFile, JSON.stringify({ ok: true, data, error: null, failedStep: null, steps: [], traceback: null }));
    return { exitCode: 0, stdout: "", stderr: "" };
  };
  const { server, runtime } = createOcGimpServer({
    workspaceRoot, binary: BINARY, executor, fontDirs: [fontsDir],
    launchGui: (binary, filePath) => ({ ok: true, pid: 5151, command: binary.guiPath, args: [filePath] }),
  });
  return { workspaceRoot, calls, server, runtime };
}
let rpcId = 0;
async function request(server: McpServer, method: string, params?: unknown): Promise<any> {
  const message = { jsonrpc: "2.0", id: ++rpcId, method, ...(params === undefined ? {} : { params }) };
  const response = await server.handleMessage(message);
  if (!response || !("result" in response)) throw new Error(`RPC ${method} failed: ${JSON.stringify(response)}`);
  return response.result;
}
async function callTool(server: McpServer, name: string, args: Record<string, unknown> = {}): Promise<ToolResult> {
  return await request(server, "tools/call", { name, arguments: args }) as ToolResult;
}
function textOf(result: ToolResult): string {
  return result.content.filter((item): item is TextContent => item.type === "text").map((item) => item.text).join("\n");
}
function data<T = Record<string, any>>(result: ToolResult): T {
  const text = textOf(result);
  if (result.isError) throw new Error(text);
  return JSON.parse(text) as T;
}
describe("oc-gimp MCP tools", () => {
  it("exercises all 14 tools end-to-end with a mock executor and German-capable font", async () => {
    const { workspaceRoot, calls, server, runtime } = createHarness();
    const initialized = await request(server, "initialize", { protocolVersion: "2025-03-26" });
    expect(initialized.instructions).toEqual(expect.stringContaining("closed loop"));
    expect(initialized.serverInfo).toMatchObject({ name: "oc-gimp", version: "0.1.0" });
    const listed = await request(server, "tools/list");
    expect(listed.tools).toHaveLength(14);
    expect(listed.tools.map((tool: { name: string }) => tool.name).sort()).toEqual(TOOL_NAMES);
    const status = data(await callTool(server, "gimp_status", { includeFonts: true, fontQuery: "Brand Sans", glyphSet: "german" }));
    expect(status).toMatchObject({
      installed: true, available: true, supported: true, version: "3.0.4", cliPath: BINARY.cliPath, platform: "linux",
      fontCount: 1, glyphCheck: { glyphSet: "german", matchedFonts: 1, completeFonts: 1, incompleteFonts: 0 },
    });
    expect(status.fonts[0]).toMatchObject({ family: "Brand Sans", complete: true, missing: [], glyphCheck: { complete: true } });
    expect(status.installGuidance).toBeUndefined();
    const created = data(await callTool(server, "doc_create", { preset: "ig_story_9x16", background: "#0f172a", title: "Story Launch" }));
    expect(created).toMatchObject({ width: 1080, height: 1920, preset: "ig_story_9x16", title: "Story Launch", layerCount: 4 });
    expect(created.layers.map((entry: { name: string }) => entry.name)).toEqual(["01-background", "02-artwork", "03-typography", "04-accents"]);
    const docId = created.docId as string;
    expect(existsSync(created.workingPath)).toBe(true);

    const sourcesDir = path.join(workspaceRoot, "sources"); mkdirSync(sourcesDir, { recursive: true });
    writeFileSync(path.join(sourcesDir, "input.png"), testPng());
    const opened = data(await callTool(server, "doc_open", { path: "sources/input.png" }));
    expect(opened.docId).not.toBe(docId);
    expect(opened).toMatchObject({ sourcePath: "sources/input.png", inspect: { width: 1080, height: 1920 } });

    const inspected = data(await callTool(server, "doc_inspect", { docId, checkFonts: true, glyphSet: "german", includeHistogram: true }));
    expect(inspected.layers).toHaveLength(4);
    expect(inspected.layers.find((entry: { id: number }) => entry.id === 3)).toMatchObject({
      name: "03-typography", isText: true, text: TEXT_CONTENT, font: "Brand Sans", language: "de",
      filters: [{ name: "Drop Shadow", operation: "gegl:dropshadow", visible: true }],
    });
    expect(inspected.fontChecks[0]).toMatchObject({ family: "Brand Sans", installed: true, glyphSet: "german", complete: true, ok: true, missing: [] });
    expect(inspected.warnings.map((entry: { code: string }) => entry.code)).toEqual(expect.arrayContaining(["german_komposita"]));
    expect(inspected.warnings.some((entry: { token?: string }) => entry.token === "Qualitätsversprechen")).toBe(true);
    expect(inspected.glyphSet).toBe("german");
    expect(inspected.histogram).toMatchObject({ width: 16, height: 16, allBlank: false });
    expect(inspected.histogram.clippedHighlightsRatio).toBeGreaterThan(0); expect(inspected.histogram.clippedShadowsRatio).toBeGreaterThan(0);
    const beforeEdit = readFileSync(created.workingPath);
    const edited = data(await callTool(server, "doc_edit_batch", {
      docId,
      ops: [
        { kind: "add_layer", name: "hero-card", width: 840, height: 260, color: "#111827" },
        { kind: "add_text_layer", name: "headline", text: TEXT_CONTENT, font: "Brand Sans", fontSize: 56, language: "de", x: 120, y: 700 },
      ],
      label: "hero batch",
    }));
    expect(edited).toMatchObject({ ok: true, action: "edit_batch", applied: 2, opCount: 2, label: "hero batch", snapshotId: "0001", snapshotCount: 1 });
    expect(edited.snapshot).toMatchObject({ id: "0001", label: "hero batch" });
    expect(readFileSync(created.workingPath).equals(beforeEdit)).toBe(false);

    const masked = data(await callTool(server, "doc_mask_ops", { docId, op: "add_mask", layer: "02-artwork", maskType: "white", label: "artwork mask" }));
    expect(masked).toMatchObject({ ok: true, action: "mask_ops", op: "add_mask", label: "artwork mask", snapshotCount: 2 });
    const selected = data(await callTool(server, "doc_selection_ops", { docId, op: "select_rect", geometry: { x: 10, y: 20, width: 100, height: 50 } }));
    expect(selected).toMatchObject({ ok: true, action: "selection_ops", op: "select_rect", snapshotCount: 3 });
    const graded = data(await callTool(server, "doc_color_grade", { docId, op: "levels", layer: 1, levels: { lowInput: 5, highInput: 250 } }));
    expect(graded).toMatchObject({ ok: true, action: "color_grade", op: "levels", merge: false, snapshotCount: 4 });
    const filtered = data(await callTool(server, "doc_filter_ops", { docId, op: "add_filter", layer: 1, filter: "gegl:unsharp-mask", props: { std_dev: 1.2 } }));
    expect(filtered).toMatchObject({ ok: true, action: "filter_ops", op: "add_filter", filter: "gegl:unsharp-mask", snapshotCount: 5 });
    const badFilter = await callTool(server, "doc_filter_ops", { docId, op: "add_filter", filter: "bad:filter" });
    expect(badFilter.isError).toBe(true); expect(textOf(badFilter)).toMatch(/Unsupported filter operation/i);
    const saveFilter = await callTool(server, "doc_filter_ops", { docId, op: "add_filter", filter: "gegl:save", props: { path: "/etc/passwd" } });
    expect(saveFilter.isError).toBe(true); expect(textOf(saveFilter)).toMatch(/Unsupported filter operation/i);
    const badProp = await callTool(server, "doc_filter_ops", { docId, op: "add_filter", filter: "gegl:unsharp-mask", props: { path: "/etc/passwd" } });
    expect(badProp.isError).toBe(true); expect(textOf(badProp)).toMatch(/Disallowed filter property|path/i);
    const previewResult = await callTool(server, "doc_render_preview", { docId, outputPath: "previews/story.png", grid: true, safeZone: true, maxDimension: 800 });
    expect(previewResult.isError).toBeUndefined();
    const preview = data(previewResult);
    expect(preview).toMatchObject({
      docId, relativePath: "previews/story.png", width: 16, height: 16, mimeType: "image/png",
      allBlank: false, grid: true, safeZone: true, maxDimension: 800,
    });
    expect(preview.clippedHighlightsRatio).toBeGreaterThan(0); expect(preview.clippedShadowsRatio).toBeGreaterThan(0);
    const image = previewResult.content.find((item) => item.type === "image");
    expect(image).toMatchObject({ type: "image", mimeType: "image/png" });
    const decoded = Buffer.from(image?.type === "image" ? image.data : "", "base64");
    expect(decoded.subarray(0, 8)).toEqual(Buffer.from(PNG_SIGNATURE));
    expect(decoded.equals(readFileSync(preview.previewPath))).toBe(true);
    const png = data(await callTool(server, "doc_export", { docId, format: "png", outputPath: "exports/story.png" }));
    expect(png).toMatchObject({ ok: true, format: "png", relativePath: "exports/story.png", verified: true, width: 16, height: 16 });
    expect(readFileSync(png.outputPath).subarray(0, 8)).toEqual(Buffer.from(PNG_SIGNATURE));
    const jpg = data(await callTool(server, "doc_export", { docId, format: "jpg", outputPath: "exports/story.jpg", quality: 82 }));
    expect(jpg).toMatchObject({ ok: true, format: "jpg", relativePath: "exports/story.jpg", verified: true, quality: 82 });
    expect(readFileSync(jpg.outputPath).subarray(0, 2)).toEqual(Buffer.from([0xff, 0xd8]));
    const webp = data(await callTool(server, "doc_export", { docId, format: "webp", outputPath: "exports/story.webp" }));
    expect(webp).toMatchObject({ ok: true, format: "webp", relativePath: "exports/story.webp", verified: true });
    expect(readFileSync(webp.outputPath).subarray(0, 4).toString("ascii")).toBe("RIFF");
    const layers = data(await callTool(server, "doc_export", { docId, profile: "layers_png", outputPath: "exports/layers/story.png" }));
    expect(layers).toMatchObject({ ok: true, format: "png", profile: "layers_png", count: 4, relativePath: "exports/layers/story.png" });
    expect(layers.outputs.map((entry: { relativePath: string }) => entry.relativePath)).toEqual([
      "exports/layers/story-01-background.png", "exports/layers/story-02-artwork.png",
      "exports/layers/story-03-typography.png", "exports/layers/story-04-accents.png",
    ]);
    for (const entry of layers.outputs as Array<{ outputPath: string; width: number; height: number; sizeBytes: number }>) {
      expect(entry).toMatchObject({ width: 16, height: 16 });
      expect(entry.sizeBytes).toBeGreaterThan(0);
      expect(readFileSync(entry.outputPath).subarray(0, 8)).toEqual(Buffer.from(PNG_SIGNATURE));
    }
    expect(new Set([png.outputPath, jpg.outputPath, webp.outputPath, layers.outputPath]).size).toBe(4);

    const saved = data(await callTool(server, "doc_save", { docId, path: "exports/final.xcf" }));
    expect(saved).toMatchObject({ ok: true, relativePath: "exports/final.xcf", savedPath: path.join(realpathSync(workspaceRoot), "exports", "final.xcf") });
    expect(runtime.store.getSession(docId).savedPath).toBe("exports/final.xcf");
    expect(readFileSync(saved.savedPath).equals(readFileSync(created.workingPath))).toBe(true);
    const escapePath = `../${path.basename(workspaceRoot)}-escape.xcf`;
    const blockedSave = await callTool(server, "doc_save", { docId, path: escapePath });
    expect(blockedSave.isError).toBe(true); expect(textOf(blockedSave)).toMatch(/outside workspace root/i);
    expect(existsSync(path.join(workspaceRoot, escapePath))).toBe(false);

    const historyList = data(await callTool(server, "doc_history", { docId, action: "list" }));
    expect(historyList.count).toBeGreaterThanOrEqual(5);
    expect(historyList.snapshots).toHaveLength(historyList.count);
    const checkpoint = data(await callTool(server, "doc_history", { docId, action: "snapshot", label: "checkpoint" }));
    expect(checkpoint).toMatchObject({ action: "snapshot", count: historyList.count + 1, snapshot: { label: "checkpoint" } });
    const checkpointWorking = readFileSync(created.workingPath);
    const postCheckpoint = data(await callTool(server, "doc_edit_batch", { docId, ops: [{ kind: "fill_layer", layer: 1, color: "#000000" }], label: "post checkpoint" }));
    expect(postCheckpoint.snapshotCount).toBe(checkpoint.count + 1);
    expect(readFileSync(created.workingPath).equals(checkpointWorking)).toBe(false);
    const diff = data(await callTool(server, "doc_history", { docId, action: "diff", fromSnapshotId: checkpoint.snapshotId }));
    expect(diff).toMatchObject({ action: "diff", changed: true });
    expect(diff.before.snapshotId).toBe(checkpoint.snapshotId);
    expect(diff.after.snapshotId).toBe("working");
    expect(diff.delta.sizeBytes).toBeGreaterThan(0);
    const postEditWorking = readFileSync(created.workingPath);
    const undone = data(await callTool(server, "doc_history", { docId, action: "undo", steps: 1 }));
    expect(undone.action).toBe("undo");
    expect(undone.preRestoreSnapshot.id).toBeTruthy();
    expect(readFileSync(undone.preRestoreSnapshot.path).equals(postEditWorking)).toBe(true);
    expect(readFileSync(created.workingPath).equals(checkpointWorking)).toBe(true);
    const mutated = data(await callTool(server, "doc_edit_batch", { docId, ops: [{ kind: "crop", width: 500, height: 500 }], label: "mutate before restore" }));
    expect(mutated.ok).toBe(true);
    const mutatedWorking = readFileSync(created.workingPath);
    expect(mutatedWorking.equals(checkpointWorking)).toBe(false);
    const restored = data(await callTool(server, "doc_history", { docId, action: "restore", snapshotId: checkpoint.snapshotId }));
    expect(restored).toMatchObject({ action: "restore", restoredSnapshotId: checkpoint.snapshotId, snapshotId: checkpoint.snapshotId });
    expect(restored.preRestoreSnapshot.id).toBeTruthy();
    expect(readFileSync(restored.preRestoreSnapshot.path).equals(mutatedWorking)).toBe(true);
    expect(readFileSync(created.workingPath).equals(checkpointWorking)).toBe(true);

    const gui = data(await callTool(server, "doc_open_in_gimp", { docId, useSaved: true }));
    expect(gui).toMatchObject({ ok: true, docId, filePath: saved.savedPath, guiPath: BINARY.guiPath, pid: 5151, command: BINARY.guiPath });
    expect(gui.args).toEqual([saved.savedPath]);
    expect(calls.length).toBeGreaterThan(0);
    expect(calls.every((call) => call.shell === false && call.windowsHide === true)).toBe(true);
    expect(calls[0].input).toContain('gi.require_version("Gimp", "3.0")');
  });

  it("reports install guidance when GIMP is missing and fails raster tools with actionable approval guidance", async () => {
    const workspaceRoot = makeTempDir();
    const { server, runtime } = createOcGimpServer({ workspaceRoot, detect: async () => null });
    const status = data(await callTool(server, "gimp_status"));
    expect(status).toMatchObject({
      installed: false, available: false, supported: false, binary: null,
      installGuidance: { required: true, requiresUserApproval: true, downloadUrl: "https://www.gimp.org/downloads/" },
    });
    expect(typeof status.installGuidance.recommendedCommand).toBe("string");
    expect(status.installGuidance.recommendedCommand.length).toBeGreaterThan(0);
    expect(status.installGuidance.availableWithoutGimp).toEqual(expect.arrayContaining(["gimp_status", "doc_history", "doc_save"]));
    expect(status.installGuidance.requiresGimp).toEqual(expect.arrayContaining(["doc_create", "doc_render_preview"]));
    const createErr = await callTool(server, "doc_create", { preset: "ig_square_1x1" });
    expect(createErr.isError).toBe(true);
    expect(textOf(createErr)).toMatch(/gimp_status/i); expect(textOf(createErr)).toMatch(/approval/i);
    const session = runtime.store.createSession({ title: "No GIMP" });
    const previewErr = await callTool(server, "doc_render_preview", { docId: session.id });
    expect(previewErr.isError).toBe(true);
    expect(textOf(previewErr)).toMatch(/gimp_status/i); expect(textOf(previewErr)).toMatch(/approval/i);
    const saved = data(await callTool(server, "doc_save", { docId: session.id, path: "exports/no-gimp.xcf" }));
    expect(saved).toMatchObject({ ok: true, relativePath: "exports/no-gimp.xcf" });
  });

  it("runs a live GIMP 3.x smoke check when installed", async (ctx) => {
    const binary = await detectGimp();
    if (!binary || !binary.supported) { ctx.skip("GIMP 3.x is not installed on this host."); return; }
    const workspaceRoot = makeTempDir();
    const { server } = createOcGimpServer({ workspaceRoot, binary });
    const status = data(await callTool(server, "gimp_status"));
    expect(status).toMatchObject({ installed: true, supported: true, version: binary.version, cliPath: binary.cliPath });
    expect(status.installGuidance).toBeUndefined();
    const created = data(await callTool(server, "doc_create", { width: 64, height: 48, dpi: 72, title: "Live Smoke", semanticLayers: false, background: "#ffffff" }));
    expect(created).toMatchObject({ docId: expect.any(String), width: 64, height: 48 });
  }, 90000);

  it("serves JSON-RPC over stdio from the built dist entrypoint when present", async (ctx) => {
    const entry = fileURLToPath(new URL("../dist/index.js", import.meta.url));
    if (!existsSync(entry)) { ctx.skip("dist/index.js is not built yet."); return; }
    const workspace = makeTempDir();
    const child = spawn(process.execPath, [entry], { cwd: workspace, stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "", stderr = "";
    child.stdout.on("data", (chunk: Buffer) => { stdout += chunk.toString("utf8"); });
    child.stderr.on("data", (chunk: Buffer) => { stderr += chunk.toString("utf8"); });
    const requests = [
      { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26" } },
      { jsonrpc: "2.0", method: "notifications/initialized" },
      { jsonrpc: "2.0", id: 2, method: "ping" },
      { jsonrpc: "2.0", id: 3, method: "tools/list" },
      { jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "gimp_status", arguments: {} } },
    ];
    child.stdin.write(requests.map((item) => `${JSON.stringify(item)}\n`).join(""));
    child.stdin.end();
    const code = await new Promise<number | null>((resolve, reject) => { child.on("error", reject); child.on("close", resolve); });
    expect(code, stderr).toBe(0);
    const responses = stdout.trim().split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
    expect(responses).toHaveLength(4);
    const byId = new Map(responses.map((response) => [response.id, response]));
    expect(byId.get(1).result.instructions).toEqual(expect.stringContaining("closed loop"));
    expect(byId.get(2).result).toEqual({});
    expect(byId.get(3).result.tools).toHaveLength(14);
    expect(byId.get(3).result.tools.map((tool: { name: string }) => tool.name).sort()).toEqual(TOOL_NAMES);
    const statusResponse = byId.get(4).result as ToolResult;
    expect(statusResponse.isError).toBeUndefined();
    const status = JSON.parse(textOf(statusResponse));
    expect(typeof status.installed).toBe("boolean");
    if (!status.installed) expect(status.installGuidance.requiresUserApproval).toBe(true);
  }, 15000);
});
