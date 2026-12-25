import {
  existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync,
} from "node:fs";
import { spawn } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";
import {
  createOcInkscapeServer, detectInkscape, LATIN_EXT_REQUIRED_CHARS, PNG_SIGNATURE,
  type InkscapeCommandInvocation, type InkscapeInfo, type McpServer, type TextContent, type ToolResult,
} from "../src/index";
import { buildInkscapeInstallGuidance } from "../src/tools-doc";

const tempDirs: string[] = [];
function makeTempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "oc-inkscape-mcp-"));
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
function pngBuffer(width: number, height: number, [red, green, blue]: [number, number, number]): Buffer {
  const row = Buffer.alloc(width * 3);
  for (let x = 0; x < width; x += 1) { row[x * 3] = red; row[x * 3 + 1] = green; row[x * 3 + 2] = blue; }
  const stride = width * 3 + 1, raw = Buffer.alloc(height * stride);
  for (let y = 0; y < height; y += 1) row.copy(raw, y * stride + 1);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from(PNG_SIGNATURE), pngChunk("IHDR", ihdr),
    pngChunk("IDAT", deflateSync(raw)), pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

function utf16be(text: string): Buffer {
  const out = Buffer.alloc(text.length * 2);
  for (let i = 0; i < text.length; i += 1) out.writeUInt16BE(text.charCodeAt(i), i * 2);
  return out;
}
function nameTable(family: string): Buffer {
  const entries = [[1, family], [2, "Regular"], [4, `${family} Regular`], [6, `${family.replace(/\s+/g, "")}-Regular`]]
    .map(([id, text]) => ({ id: id as number, bytes: utf16be(text as string) }));
  const header = 6 + entries.length * 12;
  const table = Buffer.alloc(header + entries.reduce((sum, entry) => sum + entry.bytes.length, 0));
  table.writeUInt16BE(0, 0); table.writeUInt16BE(entries.length, 2); table.writeUInt16BE(header, 4);
  let offset = 0;
  entries.forEach((entry, index) => {
    const record = 6 + index * 12;
    table.writeUInt16BE(3, record); table.writeUInt16BE(1, record + 2); table.writeUInt16BE(0x0409, record + 4);
    table.writeUInt16BE(entry.id, record + 6); table.writeUInt16BE(entry.bytes.length, record + 8);
    table.writeUInt16BE(offset, record + 10); entry.bytes.copy(table, header + offset); offset += entry.bytes.length;
  });
  return table;
}
function cmapTable(chars: string): Buffer {
  const points = [...new Set(Array.from(chars).map((char) => char.codePointAt(0) ?? 0))].filter((cp) => cp > 0 && cp < 0xffff).sort((a, b) => a - b);
  const segments: Array<[number, number]> = [];
  for (const codePoint of points) {
    const last = segments[segments.length - 1];
    if (last && codePoint === last[1] + 1) last[1] = codePoint; else segments.push([codePoint, codePoint]);
  }
  segments.push([0xffff, 0xffff]);
  const count = segments.length, length = 16 + count * 8, sub = Buffer.alloc(length);
  sub.writeUInt16BE(4, 0); sub.writeUInt16BE(length, 2); sub.writeUInt16BE(count * 2, 6);
  const power = Math.floor(Math.log2(count)), searchRange = 2 * (1 << power);
  sub.writeUInt16BE(searchRange, 8); sub.writeUInt16BE(power, 10); sub.writeUInt16BE(count * 2 - searchRange, 12);
  segments.forEach(([start, end], index) => {
    sub.writeUInt16BE(end, 14 + index * 2);
    sub.writeUInt16BE(start, 16 + count * 2 + index * 2);
    sub.writeInt16BE(start === 0xffff ? 1 : 0, 16 + count * 4 + index * 2);
  });
  const table = Buffer.alloc(12 + length);
  table.writeUInt16BE(0, 0); table.writeUInt16BE(1, 2); table.writeUInt16BE(3, 4);
  table.writeUInt16BE(1, 6); table.writeUInt32BE(12, 8); sub.copy(table, 12);
  return table;
}
function buildTtf(chars: string, family = "Brand Sans"): Buffer {
  const maxp = Buffer.alloc(6); maxp.writeUInt32BE(0x00005000, 0); maxp.writeUInt16BE(4, 4);
  const tables = [{ tag: "cmap", data: cmapTable(chars) }, { tag: "maxp", data: maxp }, { tag: "name", data: nameTable(family) }];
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

const TOOL_NAMES = [
  "doc_align_distribute", "doc_create", "doc_edit_batch", "doc_export", "doc_history", "doc_inspect",
  "doc_lpe", "doc_open", "doc_open_in_inkscape", "doc_path_ops", "doc_render_preview", "doc_save",
  "doc_write_svg", "inkscape_status",
];
const BINARY: InkscapeInfo = {
  cliPath: "/opt/mock/inkscape", guiPath: "/opt/mock/inkscape-gui", platform: "linux", source: "env",
  version: "1.4.2", versionParts: [1, 4, 2], actions: ["object-to-path", "path-union"], actionListSupported: true,
  rawVersion: "Inkscape 1.4.2 (mock)",
};

function createHarness() {
  const workspaceRoot = makeTempDir();
  const fontsDir = path.join(workspaceRoot, "fonts");
  mkdirSync(fontsDir, { recursive: true });
  const fontChars = `${LATIN_EXT_REQUIRED_CHARS} ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz`;
  writeFileSync(path.join(fontsDir, "BrandSans-Regular.ttf"), buildTtf(fontChars, "Brand Sans"));
  const calls: InkscapeCommandInvocation[] = [];
  const runner = (invocation: InkscapeCommandInvocation) => {
    calls.push(invocation);
    const { args } = invocation;
    const output = args.find((arg) => arg.startsWith("--export-filename="))?.slice("--export-filename=".length);
    if (args.includes("--query-all")) return { exitCode: 0, stdout: "", stderr: "" };
    if (output) {
      if (args.some((arg) => arg.startsWith("--actions="))) {
        writeFileSync(output, readFileSync(args[args.length - 1], "utf8"));
      } else if (args.includes("--export-type=png")) {
        const preview = output.includes("previews"), darkRetry = args.includes("--export-background=#333333");
        const color: [number, number, number] = preview && !darkRetry ? [252, 252, 252] : darkRetry ? [51, 51, 51] : [24, 120, 190];
        writeFileSync(output, pngBuffer(16, 16, color));
      } else if (args.includes("--export-type=pdf")) {
        writeFileSync(output, "%PDF-1.4\n% mock export\n");
      } else {
        writeFileSync(output, '<svg xmlns="http://www.w3.org/2000/svg"/>');
      }
    }
    return { exitCode: 0, stdout: "", stderr: "" };
  };
  const { server, runtime } = createOcInkscapeServer({
    workspaceRoot, binary: BINARY, runner, fontDirs: [fontsDir],
    launchGui: (binary, svgPath) => ({ pid: 4343, command: binary.guiPath, args: [svgPath] }),
  });
  return { workspaceRoot, fontsDir, calls, server, runtime };
}

describe("oc-inkscape MCP tools", () => {
  it("exercises all 14 tools end-to-end with a mock Inkscape runner", async () => {
    const { workspaceRoot, calls, server } = createHarness();

    const initialized = await request(server, "initialize", { protocolVersion: "2025-03-26" });
    expect(initialized.instructions).toEqual(expect.stringContaining("closed loop"));
    expect(initialized.serverInfo).toMatchObject({ name: "oc-inkscape", version: "0.1.0" });
    const listed = await request(server, "tools/list");
    expect(listed.tools).toHaveLength(14);
    expect(listed.tools.map((tool: { name: string }) => tool.name).sort()).toEqual(TOOL_NAMES);

    const status = data(await callTool(server, "inkscape_status", {
      fontQuery: "Brand Sans", glyphSet: "german", checkText: "Qualitätsversprechen ẞ",
    }));
    expect(status).toMatchObject({
      installed: true, version: "1.4.2", cliPath: BINARY.cliPath, binary: { cliPath: BINARY.cliPath, version: "1.4.2" },
      fontCount: 1, glyphCheck: { matchedFonts: 1, completeFonts: 1, incompleteFonts: 0 },
    });
    expect(status.fonts[0]).toMatchObject({ family: "Brand Sans", complete: true, missing: [], glyphCheck: { complete: true } });

    const created = data(await callTool(server, "doc_create", {
      preset: "ig_story_9x16", background: "#0f172a", title: "Story Launch",
    }));
    expect(created).toMatchObject({ width: 1080, height: 1920, preset: "ig_story_9x16", title: "Story Launch" });
    expect(created.layerIds).toEqual(["layer-01-background", "layer-02-artwork", "layer-03-typography", "layer-04-accents"]);
    expect(created.layers.map((layer: { label: string }) => layer.label))
      .toEqual(["01-background", "02-artwork", "03-typography", "04-accents"]);
    const docId = created.docId as string;

    const ops = [
      { op: "create_shape", shape: "rect", id: "hero-card", parentId: "layer-02-artwork", x: 120, y: 420, width: 840, height: 260, style: { fill: "#111827" } },
      { op: "create_gradient", id: "brand-gradient", type: "linear", targetId: "$0", stops: [{ offset: 0, color: "#2563eb" }, { offset: 1, color: "#db2777" }] },
      { op: "create_shape", shape: "path", id: "path-a", d: "M 200 800 H 400 V 1000 H 200 Z", style: { fill: "#ffffff" } },
      { op: "create_shape", shape: "path", id: "path-b", d: "M 300 850 H 500 V 1050 H 300 Z", style: { fill: "#f59e0b" } },
      { op: "create_shape", shape: "rect", id: "top-accent", x: 100, y: 90, width: 80, height: 80, style: { fill: "#f59e0b" } },
      { op: "create_text", id: "headline", parentId: "layer-03-typography", text: "Qualitätsversprechen ẞ", x: 140, y: 720, fontFamily: "Brand Sans", fontSize: 56, fontWeight: 700, fill: "#ffffff" },
    ];
    const edited = data(await callTool(server, "doc_edit_batch", { docId, ops, label: "hero batch" }));
    expect(edited).toMatchObject({ changed: true, dryRun: false });
    expect(edited.created).toEqual(expect.arrayContaining(["hero-card", "brand-gradient", "path-a", "path-b", "headline"]));
    expect(edited.modified).toContain("hero-card");
    const afterEdit = readFileSync(created.workingPath, "utf8");
    expect(afterEdit).toContain("url(#brand-gradient)");
    expect(afterEdit).toContain("Qualitätsversprechen ẞ");
    const noop = data(await callTool(server, "doc_edit_batch", {
      docId, ops: [{ op: "update_style", targetId: "headline", style: { fill: "#ffffff" } }],
    }));
    expect(noop).toMatchObject({ changed: false, snapshotId: null });

    const lpe = data(await callTool(server, "doc_lpe", {
      docId, targetId: "path-a", lpe: "fillet_chamfer", params: { radius: 12 },
    }));
    expect(lpe).toMatchObject({ changed: true, lpe: "fillet_chamfer" });
    expect(lpe.effectId).toMatch(/^path-effect-/);
    const afterLpe = readFileSync(created.workingPath, "utf8");
    expect(afterLpe).toContain('effect="fillet_chamfer"');
    expect(afterLpe).toContain("inkscape:original-d");

    const aligned = data(await callTool(server, "doc_align_distribute", {
      docId, mode: "left", relativeTo: "safe_zone", targetIds: ["path-a"], preset: "ig_story_9x16",
    }));
    expect(aligned).toMatchObject({ changed: true, mode: "left", relativeTo: "safe_zone", geometrySource: "analytical" });
    expect(aligned.moves).toEqual([{ id: "path-a", dx: -200, dy: 0 }]);
    expect(calls.some((call) => call.args.includes("--query-all"))).toBe(true);

    const inspected = data(await callTool(server, "doc_inspect", { docId, glyphSet: "german", checkFonts: true }));
    expect(inspected.summary).toMatchObject({ width: 1080, height: 1920 });
    expect(inspected.summary.layers.map((layer: { id: string }) => layer.id))
      .toEqual(["layer-01-background", "layer-02-artwork", "layer-03-typography", "layer-04-accents"]);
    expect(inspected.summary.texts.map((entry: { text: string }) => entry.text)).toContain("Qualitätsversprechen ẞ");
    expect(inspected.audit).toMatchObject({ passed: true, summary: { errors: 0 } });
    expect(inspected.issues.map((issue: { code: string }) => issue.code)).toContain("safe_zone_violation");
    expect(inspected.issues.map((issue: { code: string }) => issue.code)).not.toContain("missing_glyphs");
    expect(inspected.glyphSet).toBe("german");
    expect(inspected.fontChecks[0]).toMatchObject({ family: "Brand Sans", installed: true, complete: true, missing: [] });

    const preview = await callTool(server, "doc_render_preview", {
      docId, outputPath: "previews/story-preview.png", grid: true, safeZone: true,
    });
    expect(preview.isError).toBeUndefined();
    const previewMeta = data(preview);
    expect(previewMeta).toMatchObject({
      width: 16, height: 16, autoDarkBackdrop: true, background: "#333333", grid: true, safeZone: true,
    });
    const previewCalls = calls.filter((call) => call.args.some((arg) => arg.includes("story-preview.png")));
    expect(previewCalls).toHaveLength(2);
    expect(previewCalls[0].args).not.toContain("--export-background=#333333");
    expect(previewCalls[1].args).toContain("--export-background=#333333");
    const image = preview.content.find((item) => item.type === "image");
    expect(image).toMatchObject({ type: "image", mimeType: "image/png" });
    expect(image?.type === "image" ? image.data.length : 0).toBeGreaterThan(100);
    expect(Buffer.from(image?.type === "image" ? image.data : "", "base64").subarray(0, 8))
      .toEqual(Buffer.from(PNG_SIGNATURE));

    const png = data(await callTool(server, "doc_export", { docId, format: "png", outputPath: "exports/story.png" }));
    expect(png).toMatchObject({ ok: true, format: "png", relativePath: "exports/story.png", verified: true, width: 16, height: 16 });
    expect(existsSync(png.outputPath)).toBe(true);
    const pdf = data(await callTool(server, "doc_export", { docId, format: "pdf", outputPath: "exports/story.pdf" }));
    expect(pdf).toMatchObject({ ok: true, format: "pdf", relativePath: "exports/story.pdf", verified: true });
    expect(readFileSync(pdf.outputPath, "utf8")).toContain("%PDF-1.4");
    const plainSvg = data(await callTool(server, "doc_export", { docId, format: "plain-svg", outputPath: "exports/story-plain.svg" }));
    expect(plainSvg).toMatchObject({ ok: true, format: "plain-svg", relativePath: "exports/story-plain.svg", verified: true });
    expect(readFileSync(plainSvg.outputPath, "utf8")).toContain("<svg");
    const layers = data(await callTool(server, "doc_export", {
      docId, profile: "layers_png", outputPath: "exports/layers/story.png",
    }));
    expect(layers).toMatchObject({ ok: true, format: "png", profile: "layers_png", count: 4 });
    expect(layers.outputs.map((entry: { layerId: string }) => entry.layerId))
      .toEqual(["layer-01-background", "layer-02-artwork", "layer-03-typography", "layer-04-accents"]);
    for (const entry of layers.outputs as Array<{ outputPath: string; relativePath: string; width: number; height: number; sizeBytes: number }>) {
      expect(entry.relativePath).toMatch(/^exports\/layers\/story-layer-/);
      expect(entry).toMatchObject({ width: 16, height: 16 });
      expect(entry.sizeBytes).toBeGreaterThan(0);
      expect(readFileSync(entry.outputPath).subarray(0, 8)).toEqual(Buffer.from(PNG_SIGNATURE));
    }

    const pathOp = data(await callTool(server, "doc_path_ops", { docId, op: "union", targetIds: ["path-a", "path-b"] }));
    expect(pathOp).toMatchObject({ op: "union", verified: true, outputPath: path.join(realpathSync(workspaceRoot), ".oc-inkscape", "sessions", docId, "working.svg") });
    expect(pathOp.sizeBytes).toBeGreaterThan(0);
    const actionCall = [...calls].reverse().find((call) => call.args.some((arg) => arg.startsWith("--actions=")));
    expect(actionCall?.args.find((arg) => arg.startsWith("--actions=")))
      .toBe("--actions=select-by-id:path-a,path-b;object-to-path;path-union");

    const saved = data(await callTool(server, "doc_save", { docId, path: "exports/final.svg" }));
    expect(saved).toMatchObject({ ok: true, relativePath: "exports/final.svg", savedPath: path.join(realpathSync(workspaceRoot), "exports", "final.svg") });
    expect(existsSync(saved.savedPath)).toBe(true);
    const escapePath = `../${path.basename(workspaceRoot)}-escape.svg`;
    const blockedSave = await callTool(server, "doc_save", { docId, path: escapePath });
    expect(blockedSave.isError).toBe(true);
    expect(textOf(blockedSave)).toMatch(/outside workspace root/i);
    expect(existsSync(path.join(workspaceRoot, escapePath))).toBe(false);
    const opened = data(await callTool(server, "doc_open", { path: "exports/final.svg" }));
    expect(opened.docId).not.toBe(docId);
    expect(opened).toMatchObject({ sourcePath: "exports/final.svg", summary: { width: 1080, height: 1920 } });
    expect(opened.summary.layers).toHaveLength(4);
    const gui = data(await callTool(server, "doc_open_in_inkscape", { docId, useSaved: true }));
    expect(gui).toMatchObject({ ok: true, filePath: saved.savedPath, guiPath: BINARY.guiPath, pid: 4343 });
    expect(gui.args).toEqual([saved.savedPath]);

    const historyList = data(await callTool(server, "doc_history", { docId, action: "list" }));
    expect(historyList.count).toBeGreaterThan(0);
    expect(historyList.snapshots).toHaveLength(historyList.count);
    const checkpoint = data(await callTool(server, "doc_history", { docId, action: "snapshot", label: "checkpoint" }));
    expect(checkpoint.snapshot.label).toBe("checkpoint");
    expect(checkpoint.count).toBe(historyList.count + 1);
    const replacement = `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1920" viewBox="0 0 1080 1920"><title>Replaced</title><g id="layer-02-artwork" inkscape:groupmode="layer" inkscape:label="02-artwork"><rect id="flat" x="100" y="300" width="200" height="100" fill="#ff0000"/></g></svg>`;
    const written = data(await callTool(server, "doc_write_svg", { docId, svg: replacement, label: "replace" }));
    expect(written).toMatchObject({ changed: true, summary: { width: 1080, height: 1920 } });
    expect(written.summary.layers).toHaveLength(1);
    expect(written.snapshotId).toBeTruthy();
    const scriptRejected = await callTool(server, "doc_write_svg", {
      docId, svg: '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
    });
    expect(scriptRejected.isError).toBe(true);
    expect(textOf(scriptRejected)).toMatch(/script/i);
    const xxeRejected = await callTool(server, "doc_write_svg", {
      docId, svg: '<!DOCTYPE svg [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><svg/>',
    });
    expect(xxeRejected.isError).toBe(true);
    expect(textOf(xxeRejected)).toMatch(/DOCTYPE|ENTITY/i);
    const diff = data(await callTool(server, "doc_history", {
      docId, action: "diff", fromSnapshotId: checkpoint.snapshotId,
    }));
    expect(diff.changed).toBe(true);
    expect(diff.delta).toMatchObject({ textCount: -1, layerCount: -3 });
    const undone = data(await callTool(server, "doc_history", { docId, action: "undo", steps: 1 }));
    expect(undone.workingPath).toBe(created.workingPath);
    expect(readFileSync(created.workingPath, "utf8")).toContain("Qualitätsversprechen ẞ");
    await callTool(server, "doc_write_svg", { docId, svg: replacement, label: "replace again" });
    expect(readFileSync(created.workingPath, "utf8")).toContain("<title>Replaced</title>");
    const restored = data(await callTool(server, "doc_history", {
      docId, action: "restore", snapshotId: checkpoint.snapshotId,
    }));
    expect(restored.snapshotId).toBe(checkpoint.snapshotId);
    expect(readFileSync(created.workingPath, "utf8")).toContain("Qualitätsversprechen ẞ");
  });

  it("serves JSON-RPC over stdio from the built dist entrypoint", async () => {
    const workspace = makeTempDir();
    const entry = fileURLToPath(new URL("../dist/index.js", import.meta.url));
    const child = spawn(process.execPath, [entry], { cwd: workspace, stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "", stderr = "";
    child.stdout.on("data", (chunk: Buffer) => { stdout += chunk.toString("utf8"); });
    child.stderr.on("data", (chunk: Buffer) => { stderr += chunk.toString("utf8"); });
    const requests = [
      { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26" } },
      { jsonrpc: "2.0", method: "notifications/initialized" },
      { jsonrpc: "2.0", id: 2, method: "ping" },
      { jsonrpc: "2.0", id: 3, method: "tools/list" },
      { jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "doc_create", arguments: { preset: "ig_story_9x16" } } },
    ];
    child.stdin.write(requests.map((item) => `${JSON.stringify(item)}\n`).join(""));
    child.stdin.end();
    const code = await new Promise<number | null>((resolve, reject) => {
      child.on("error", reject);
      child.on("close", resolve);
    });
    expect(code, stderr).toBe(0);
    const responses = stdout.trim().split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
    expect(responses).toHaveLength(4);
    const byId = new Map(responses.map((response) => [response.id, response]));
    expect(byId.get(1).result.instructions).toEqual(expect.stringContaining("closed loop"));
    expect(byId.get(2).result).toEqual({});
    expect(byId.get(3).result.tools).toHaveLength(14);
    expect(byId.get(3).result.tools.map((tool: { name: string }) => tool.name).sort()).toEqual(TOOL_NAMES);
    const created = JSON.parse(byId.get(4).result.content[0].text);
    expect(byId.get(4).result.isError).toBeUndefined();
    expect(created).toMatchObject({ width: 1080, height: 1920, preset: "ig_story_9x16" });
    expect(existsSync(path.join(workspace, ".oc-inkscape", "sessions", created.docId, "working.svg"))).toBe(true);
  }, 15000);

  it("runs live Inkscape when installed", async (ctx) => {
    const binary = await detectInkscape();
    if (!binary) {
      ctx.skip("Inkscape is not installed on this host.");
      return;
    }
    const workspaceRoot = makeTempDir();
    const { server } = createOcInkscapeServer({ workspaceRoot, binary });
    const status = data(await callTool(server, "inkscape_status"));
    expect(status).toMatchObject({ installed: true, version: binary.version, cliPath: binary.cliPath });
    expect(status.installGuidance).toBeUndefined();
  });

  it("returns actionable installGuidance when Inkscape is missing while keeping SVG tools usable", async () => {
    const workspaceRoot = makeTempDir();
    const { server } = createOcInkscapeServer({ workspaceRoot, detect: async () => null });
    const status = data(await callTool(server, "inkscape_status"));
    expect(status).toMatchObject({
      installed: false,
      available: false,
      binary: null,
      installGuidance: {
        required: true,
        requiresUserApproval: true,
        downloadUrl: "https://inkscape.org/release/",
      },
    });
    expect(typeof status.installGuidance.recommendedCommand).toBe("string");
    expect(status.installGuidance.availableWithoutInkscape).toContain("doc_create");
    expect(status.installGuidance.requiresInkscape).toContain("doc_render_preview");
    expect(buildInkscapeInstallGuidance("win32")).toMatchObject({
      platform: "win32",
      recommendedCommand: "winget install --id Inkscape.Inkscape -e",
      requiresUserApproval: true,
    });
    const created = data(await callTool(server, "doc_create", { preset: "ig_square_1x1" }));
    const saved = data(await callTool(server, "doc_save", { docId: created.docId, path: "exports/no-inkscape.svg" }));
    expect(saved).toMatchObject({ ok: true, relativePath: "exports/no-inkscape.svg" });
    const renderErr = await callTool(server, "doc_render_preview", { docId: created.docId });
    expect(renderErr.isError).toBe(true);
    expect(textOf(renderErr)).toMatch(/inkscape_status.*approval/i);
  });
});
