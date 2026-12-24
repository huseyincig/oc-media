import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";
import {
  createOcKritaServer, detectKrita, LATIN_EXT_REQUIRED_CHARS, PNG_SIGNATURE,
  type KritaBinary, type KritaBridgeResponse, type KritaBridgeStatus, type KritaCommandExecutor,
  type KritaCommandInvocation, type McpServer, type OcKritaBridgeClient, type TextContent, type ToolResult,
} from "../src/index";

const tempDirs: string[] = [];
function makeTempDir(): string {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "oc-krita-mcp-")));
  tempDirs.push(dir);
  return dir;
}
afterEach(() => { for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });
function crc32(data: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of data) { crc ^= byte; for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ ((crc & 1) !== 0 ? 0xedb88320 : 0); }
  return (crc ^ 0xffffffff) >>> 0;
}
function pngChunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4), body = Buffer.concat([Buffer.from(type, "ascii"), data]), crc = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0); crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([length, body, crc]);
}
function testPng(): Buffer {
  const width = 16, height = 16, rowBytes = width * 3, raw = Buffer.alloc(height * (rowBytes + 1));
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const p = y * (rowBytes + 1) + 1 + x * 3;
    if (y === 0) { raw[p] = 255; raw[p + 1] = 255; raw[p + 2] = 255; }
    else if (y === 1) { raw[p] = 0; raw[p + 1] = 0; raw[p + 2] = 0; }
    else { raw[p] = (x * 17) % 256; raw[p + 1] = (y * 17) % 256; raw[p + 2] = 120; }
  }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([...PNG_SIGNATURE]), pngChunk("IHDR", ihdr), pngChunk("IDAT", deflateSync(raw)), pngChunk("IEND", Buffer.alloc(0))]);
}
function makeKra(width = 320, height = 240, revision = 1): Buffer {
  const maindoc = `<image width="${width}" height="${height}" x-res="144" y-res="144" colorspacename="RGBA" colorspacedepth="U8" profile="sRGB-elle-V2-srgbtrc.icc"><stack><layer name="Background-${revision}" nodetype="paintlayer" visible="1" opacity="255" compositeop="normal"/><layer name="Artwork" nodetype="grouplayer" visible="1" opacity="255" compositeop="normal"><layer name="Headline" nodetype="vectorlayer" visible="1" opacity="255" compositeop="normal"/></layer></stack><animation framerate="12" range="0-23" currenttime="5"/></image>`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg"><text font-family="Brand Sans">Qualitätsversprechen ẞ</text></svg>`;
  const entries: Array<[string, string | Buffer]> = [["mimetype", "application/x-krita"], ["maindoc.xml", maindoc], ["content.svg", svg], ["mergedimage.png", testPng()]];
  const chunks: Buffer[] = [], centrals: Buffer[] = []; let offset = 0;
  for (const [nameText, data] of entries) {
    const name = Buffer.from(nameText, "utf8"), raw = typeof data === "string" ? Buffer.from(data, "utf8") : data, crc = crc32(raw);
    const local = Buffer.alloc(30 + name.length);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt32LE(crc, 14); local.writeUInt32LE(raw.length, 18); local.writeUInt32LE(raw.length, 22); local.writeUInt16LE(name.length, 26); name.copy(local, 30);
    chunks.push(local, raw);
    const cd = Buffer.alloc(46 + name.length);
    cd.writeUInt32LE(0x02014b50, 0); cd.writeUInt16LE(20, 4); cd.writeUInt16LE(20, 6); cd.writeUInt32LE(crc, 16); cd.writeUInt32LE(raw.length, 20); cd.writeUInt32LE(raw.length, 24); cd.writeUInt16LE(name.length, 28); cd.writeUInt32LE(offset, 42); name.copy(cd, 46);
    centrals.push(cd); offset += local.length + raw.length;
  }
  const directory = Buffer.concat(centrals), eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(entries.length, 8); eocd.writeUInt16LE(entries.length, 10); eocd.writeUInt32LE(directory.length, 12); eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...chunks, directory, eocd]);
}
function utf16be(text: string): Buffer {
  const out = Buffer.alloc(text.length * 2);
  for (let index = 0; index < text.length; index += 1) out.writeUInt16BE(text.charCodeAt(index), index * 2);
  return out;
}
function buildTtf(chars: string, family = "Brand Sans"): Buffer {
  const entries = [[1, family], [2, "Regular"], [4, `${family} Regular`], [6, `${family.replace(/\s+/g, "")}-Regular`]].map(([id, text]) => ({ id: id as number, bytes: utf16be(text as string) }));
  const header = 6 + entries.length * 12, name = Buffer.alloc(header + entries.reduce((s, e) => s + e.bytes.length, 0));
  name.writeUInt16BE(0, 0); name.writeUInt16BE(entries.length, 2); name.writeUInt16BE(header, 4);
  let stringOffset = 0;
  entries.forEach((entry, index) => {
    const r = 6 + index * 12;
    name.writeUInt16BE(3, r); name.writeUInt16BE(1, r + 2); name.writeUInt16BE(0x0409, r + 4); name.writeUInt16BE(entry.id, r + 6);
    name.writeUInt16BE(entry.bytes.length, r + 8); name.writeUInt16BE(stringOffset, r + 10); entry.bytes.copy(name, header + stringOffset); stringOffset += entry.bytes.length;
  });
  const points = [...new Set(Array.from(chars).map((c) => c.codePointAt(0) ?? 0))].filter((cp) => cp > 0 && cp < 0xffff).sort((a, b) => a - b);
  const segments: Array<[number, number]> = [];
  for (const cp of points) { const last = segments[segments.length - 1]; if (last && cp === last[1] + 1) last[1] = cp; else segments.push([cp, cp]); }
  segments.push([0xffff, 0xffff]);
  const count = segments.length, sub = Buffer.alloc(16 + count * 8);
  sub.writeUInt16BE(4, 0); sub.writeUInt16BE(16 + count * 8, 2); sub.writeUInt16BE(count * 2, 6);
  const power = Math.floor(Math.log2(count)), searchRange = 2 * (1 << power);
  sub.writeUInt16BE(searchRange, 8); sub.writeUInt16BE(power, 10); sub.writeUInt16BE(count * 2 - searchRange, 12);
  segments.forEach(([start, end], i) => { sub.writeUInt16BE(end, 14 + i * 2); sub.writeUInt16BE(start, 16 + count * 2 + i * 2); sub.writeInt16BE(start === 0xffff ? 1 : 0, 16 + count * 4 + i * 2); });
  const cmap = Buffer.alloc(12 + sub.length); cmap.writeUInt16BE(0, 0); cmap.writeUInt16BE(1, 2); cmap.writeUInt16BE(3, 4); cmap.writeUInt16BE(1, 6); cmap.writeUInt32BE(12, 8); sub.copy(cmap, 12);
  const maxp = Buffer.alloc(6); maxp.writeUInt32BE(0x00005000, 0); maxp.writeUInt16BE(4, 4);
  const tables = [{ tag: "cmap", data: cmap }, { tag: "maxp", data: maxp }, { tag: "name", data: name }];
  let offset = 12 + tables.length * 16;
  const records = tables.map((t) => { const r = { ...t, offset }; offset += t.data.length; while (offset % 4 !== 0) offset += 1; return r; });
  const font = Buffer.alloc(offset); font.writeUInt32BE(0x00010000, 0); font.writeUInt16BE(records.length, 4);
  records.forEach((r, i) => { const e = 12 + i * 16; font.write(r.tag, e, 4, "ascii"); font.writeUInt32BE(r.offset, e + 8); font.writeUInt32BE(r.data.length, e + 12); r.data.copy(font, r.offset); });
  return font;
}
const FONT_CHARS = `${LATIN_EXT_REQUIRED_CHARS} ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-`;
const BINARY: KritaBinary = {
  executablePath: "/opt/mock/krita", version: "5.2.9", versionParts: { major: 5, minor: 2, patch: 9, raw: "krita 5.2.9" },
  platform: "linux", source: "env", supported: true, rawVersion: "krita 5.2.9",
};
const TOOL_NAMES = ["doc_animation_ops", "doc_create", "doc_filter_color", "doc_history", "doc_inspect", "doc_layer_ops", "doc_open", "doc_open_in_krita", "doc_paint_ops", "doc_render_export", "doc_save", "doc_vector_text", "krita_bridge_setup", "krita_status"];
let rpcId = 0;
async function request(server: McpServer, method: string, params?: unknown): Promise<any> {
  const response = await server.handleMessage({ jsonrpc: "2.0", id: ++rpcId, method, ...(params === undefined ? {} : { params }) });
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
function payloadOf(result: ToolResult): Record<string, any> {
  if (result.isError) throw new Error(textOf(result));
  return JSON.parse(textOf(result));
}

function createHarness() {
  const workspaceRoot = makeTempDir(), fontsDir = path.join(workspaceRoot, "fonts"), sourceDir = path.join(workspaceRoot, "sources");
  mkdirSync(fontsDir, { recursive: true }); mkdirSync(sourceDir, { recursive: true });
  writeFileSync(path.join(fontsDir, "BrandSans-Regular.ttf"), buildTtf(FONT_CHARS));
  writeFileSync(path.join(sourceDir, "import.kra"), makeKra());
  const png = testPng(), state = { running: true, installed: false, width: 1080, height: 1080, dpi: 144, revision: 0 };
  const calls: Array<{ op: string; args: Record<string, any> }> = [], cliCalls: KritaCommandInvocation[] = [];
  const installCalls: Array<{ confirmInstall?: boolean }> = [], guiCalls: Array<{ binary: KritaBinary; filePath: string }> = [];
  const status = (): KritaBridgeStatus => ({
    installed: state.installed, enabledInKritaRc: state.installed, running: state.running,
    pluginDir: "/mock/pykrita/oc_krita_bridge", desktopFilePath: "/mock/pykrita/oc_krita_bridge.desktop",
    kritaRcPath: "/mock/kritarc", discoveryPath: "/mock/oc_krita_bridge.json", url: "http://127.0.0.1:19797", port: 19797, pid: 4242, kritaVersion: "5.2.9",
  });
  const layers = () => [
    { name: "Background", type: "paintlayer", visible: true, opacity: 1, blendMode: "normal" },
    { name: "Artwork", type: "grouplayer", visible: true, opacity: 1, blendMode: "normal", children: [{ name: "Headline", type: "vectorlayer", visible: true, opacity: 1, blendMode: "normal" }] },
  ];
  const inspectData = () => ({ source: "bridge", width: state.width, height: state.height, dpiX: state.dpi, dpiY: state.dpi, colorModel: "RGBA", colorDepth: "U8", colorProfile: "sRGB-elle-V2-srgbtrc.icc", layers: layers(), layerCount: 3, fontFamiliesReferenced: ["Brand Sans"] });
  const writeWorking = (target: string) => { writeFileSync(target, makeKra(state.width, state.height, state.revision)); };
  const bridge: OcKritaBridgeClient = {
    status: async () => status(),
    install: async (options) => { installCalls.push(options ?? {}); state.installed = true; return { ok: true, ...status(), restartRequired: true, files: ["/mock/pykrita/oc_krita_bridge.desktop"] }; },
    uninstall: async () => ({ ok: true, ...status(), installed: false, removed: [] }),
    call: async (op, args): Promise<KritaBridgeResponse> => {
      calls.push({ op, args });
      if (op === "doc_create") {
        state.width = Number(args.width ?? 1080); state.height = Number(args.height ?? 1080); state.dpi = Number(args.dpi ?? 72); state.revision += 1;
        writeWorking(String(args.name)); return { ok: true, data: inspectData() };
      }
      if (op === "doc_open") return { ok: true, data: { ...inspectData(), width: 320, height: 240 } };
      if (op === "doc_inspect") return { ok: true, data: inspectData() };
      if (op === "doc_save") { writeWorking(String(args.path)); return { ok: true, data: { path: args.path, sizeBytes: readFileSync(String(args.path)).length } }; }
      if (op === "doc_render_export") {
        const out = String(args.outputPath), fmt = String(args.format ?? "png").toLowerCase(); mkdirSync(path.dirname(out), { recursive: true });
        const bytes = fmt === "png" ? png : fmt === "jpg" || fmt === "jpeg" ? Buffer.from([0xff, 0xd8, 0xff, 0xd9])
          : fmt === "webp" ? Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WEBPmock")]) : fmt === "pdf" ? Buffer.from("%PDF-1.4\nmock\n") : Buffer.from("mock");
        writeFileSync(out, bytes); return { ok: true, data: { outputPath: out, format: fmt, sizeBytes: bytes.length } };
      }
      if (op === "doc_layer_ops") { state.revision += 1; return { ok: true, data: { op: args.op, layer: { name: args.name ?? "hero-card" } } }; }
      if (op === "doc_paint_ops") {
        if (args.op === "list_brush_presets") return { ok: true, data: { presets: [{ name: "Basic-5 Size", fileName: "basic-5_size.gbr" }], count: 1, total: 1 } };
        state.revision += 1;
        return { ok: true, data: { op: args.op, layer: args.layer ?? "Headline", selected: true, points: Array.isArray(args.points) ? args.points.length : 0 } };
      }
      if (op === "doc_vector_text") { state.revision += 1; return { ok: true, data: { op: args.op, layer: args.layer ?? "Headline", normalized: true, svgLength: String(args.svg ?? "").length, shapeCount: 1 } }; }
      if (op === "doc_filter_color") { state.revision += 1; return { ok: true, data: { op: args.op, filter: "levels", layer: args.layer ?? "Background" } }; }
      if (op === "doc_animation_ops") {
        if (args.op === "export_frame_sequence") {
          mkdirSync(String(args.outputDir), { recursive: true });
          return { ok: true, data: { directory: args.outputDir, pattern: args.pattern, startFrame: 0, endFrame: 1, frames: [{ frame: 0, path: path.join(String(args.outputDir), "frame-0000.png") }], count: 1 } };
        }
        state.revision += 1; return { ok: true, data: { ...args, applied: true } };
      }
      throw new Error(`Unexpected bridge op ${op}`);
    },
  };
  const executor: KritaCommandExecutor = (invocation) => {
    cliCalls.push(invocation); writeFileSync(invocation.args[invocation.args.indexOf("--export-filename") + 1], png);
    return { exitCode: 0, stdout: "", stderr: "" };
  };
  const { server, runtime } = createOcKritaServer({
    workspaceRoot, binary: BINARY, bridgeClient: bridge, executor, fontDirs: [fontsDir],
    launchGui: (binary, filePath) => { guiCalls.push({ binary, filePath }); return { ok: true, pid: 6262, command: binary.executablePath, args: [filePath] }; },
  });
  return { workspaceRoot, server, runtime, state, calls, cliCalls, installCalls, guiCalls };
}

describe("oc-krita MCP tools", () => {
  it("exercises all 14 tools end-to-end with mock bridge, CLI, GUI launcher, German font and real KRA fixture", async () => {
    const { workspaceRoot, server, runtime, state, calls, cliCalls, installCalls, guiCalls } = createHarness();
    const initialized = await request(server, "initialize", { protocolVersion: "2025-03-26" });
    expect(initialized.instructions).toEqual(expect.stringContaining("closed loop"));
    expect(initialized.serverInfo).toMatchObject({ name: "oc-krita", version: "0.1.0" });
    const listed = await request(server, "tools/list");
    expect(listed.tools).toHaveLength(14);
    expect(listed.tools.map((tool: { name: string }) => tool.name).sort()).toEqual(TOOL_NAMES);
    const status = data(await callTool(server, "krita_status", { includeFonts: true, fontQuery: "Brand Sans", glyphSet: "german" }));
    expect(status).toMatchObject({ installed: true, available: true, supported: true, version: "5.2.9", cliPath: BINARY.executablePath, platform: "linux", fontCount: 1, glyphCheck: { glyphSet: "german", matchedFonts: 1, completeFonts: 1, incompleteFonts: 0 } });
    expect(status.fonts[0]).toMatchObject({ family: "Brand Sans", complete: true, missing: [], glyphCheck: { complete: true } });
    expect(status.installGuidance).toBeUndefined();
    expect(status.bridge).toMatchObject({ installed: false, running: true });
    expect(String(status.bridgeSetupHint)).toContain("confirmInstall: true");
    const setupStatus = data(await callTool(server, "krita_bridge_setup", { action: "status" }));
    expect(setupStatus).toMatchObject({ ok: true, action: "status", bridge: { installed: false, running: true } });
    const refusedInstall = await callTool(server, "krita_bridge_setup", { action: "install" });
    expect(refusedInstall.isError).toBe(true); expect(textOf(refusedInstall)).toMatch(/explicit user approval/i); expect(installCalls).toHaveLength(0);
    const installed = data(await callTool(server, "krita_bridge_setup", { action: "install", confirmInstall: true }));
    expect(installed).toMatchObject({ ok: true, action: "install", installed: true, restartRequired: true, bridge: { installed: true } });
    expect(installCalls).toEqual([{ confirmInstall: true }]);
    const created = data(await callTool(server, "doc_create", { preset: "ig_story_9x16", title: "Story Launch" }));
    expect(created).toMatchObject({ ok: true, width: 1080, height: 1920, preset: "ig_story_9x16", title: "Story Launch", layerCount: 3, safeMarginPx: 54, storySafeZone: { top: 250, bottom: 380, right: 140, left: 54 } });
    expect(created.layers[0].name).toBe("Background");
    expect(existsSync(created.workingPath)).toBe(true);
    const docId = created.docId as string;
    const inspected = data(await callTool(server, "doc_inspect", { docId, checkFonts: true, glyphSet: "german", includeHistogram: true }));
    expect(inspected).toMatchObject({ source: "bridge", width: 1080, height: 1920, fontFamiliesReferenced: ["Brand Sans"], glyphSet: "german", histogram: { width: 16, height: 16, allBlank: false } });
    expect(inspected.fontChecks[0]).toMatchObject({ family: "Brand Sans", installed: true, glyphSet: "german", complete: true, ok: true, missing: [] });
    expect(inspected.histogram.clippedHighlightsRatio).toBeGreaterThan(0); expect(inspected.histogram.clippedShadowsRatio).toBeGreaterThan(0);
    const opened = data(await callTool(server, "doc_open", { path: "sources/import.kra" }));
    expect(opened.docId).not.toBe(docId);
    expect(opened).toMatchObject({ mode: "bridge", offline: false, sourcePath: "sources/import.kra", width: 320, height: 240 });
    const layered = data(await callTool(server, "doc_layer_ops", { docId, op: "add_paint_layer", name: "hero-card", label: "add hero" }));
    expect(layered).toMatchObject({ ok: true, action: "doc_layer_ops", op: "add_paint_layer", applied: 1, opCount: 1, snapshot: { label: "add hero", id: "0001" }, snapshotCount: 1 });
    expect(layered.results[0].layer.name).toBe("hero-card");
    expect(calls.some((entry) => entry.op === "doc_layer_ops" && entry.args.name === "hero-card" && entry.args.document === created.workingPath)).toBe(true);
    const presets = data(await callTool(server, "doc_paint_ops", { docId, op: "list_brush_presets" }));
    expect(presets).toMatchObject({ ok: true, action: "doc_paint_ops", op: "list_brush_presets", applied: 1, snapshotId: null, snapshot: null });
    expect(presets.results[0].presets[0]).toMatchObject({ name: "Basic-5 Size" });
    const brush = data(await callTool(server, "doc_paint_ops", { docId, op: "set_brush", name: "Basic-5 Size", label: "choose brush" }));
    expect(brush).toMatchObject({ ok: true, op: "set_brush", snapshotCount: 2, snapshot: { label: "choose brush" } });
    expect(brush.results[0]).toMatchObject({ op: "set_brush", selected: true });
    const stroke = data(await callTool(server, "doc_paint_ops", { docId, op: "paint_stroke", points: [[10, 10], [100, 100, 0.8]], color: "#ffffff", size: 12, opacity: 0.9, label: "hero stroke" }));
    expect(stroke).toMatchObject({ ok: true, op: "paint_stroke", snapshotCount: 3, snapshot: { label: "hero stroke" } });
    expect(stroke.results[0]).toMatchObject({ op: "paint_stroke", points: 2, layer: "Headline" });
    const vector = data(await callTool(server, "doc_vector_text", { docId, text: "Qualitätsversprechen ẞ", fontFamily: "Brand Sans", fontSize: 48, x: 40, y: 144, glyphSet: "german", layerName: "Headline" }));
    expect(vector).toMatchObject({ ok: true, action: "doc_vector_text", op: "addShapesFromSvg", shapeCount: 1, fontCheck: { complete: true, ok: true, glyphSet: "german", fontChecks: [{ family: "Brand Sans", installed: true, complete: true }] } });
    expect(vector.svgLength).toBeGreaterThan(0);
    expect(vector.fontCheck.warnings).toEqual(expect.arrayContaining([expect.objectContaining({ code: "german_komposita", token: "Qualitätsversprechen" })]));
    const rejectedSvg = await callTool(server, "doc_vector_text", { docId, svg: "<script>alert(1)</script>" });
    expect(rejectedSvg.isError).toBe(true); expect(textOf(rejectedSvg)).toMatch(/empty after sanitization/i);
    const filtered = data(await callTool(server, "doc_filter_color", { docId, op: "levels", layer: "Background", levels: { lowInput: 5, highInput: 250 }, label: "tone levels" }));
    expect(filtered).toMatchObject({ ok: true, action: "doc_filter_color", op: "levels", nonDestructive: true, filter: "levels", layer: "Background", snapshot: { label: "tone levels" } });
    expect(calls.filter((entry) => entry.op === "doc_filter_color").pop()?.args).toMatchObject({ op: "levels", lowInput: 5, highInput: 250, nonDestructive: true });
    const timeline = data(await callTool(server, "doc_animation_ops", { docId, op: "configure_timeline", fps: 12, startFrame: 0, endFrame: 23 }));
    expect(timeline).toMatchObject({ ok: true, action: "doc_animation_ops", op: "configure_timeline", fps: 12, applied: true, snapshot: { label: "doc_animation_ops:configure_timeline" } });
    const blankFrame = data(await callTool(server, "doc_animation_ops", { docId, op: "add_blank_frame", frame: 5 }));
    expect(blankFrame).toMatchObject({ ok: true, op: "add_blank_frame", frame: 5, applied: true }); expect(blankFrame.snapshotId).toBeTruthy();
    const onion = data(await callTool(server, "doc_animation_ops", { docId, op: "toggle_onion_skin", enabled: true }));
    expect(onion).toMatchObject({ ok: true, op: "toggle_onion_skin", enabled: true, applied: true }); expect(onion.snapshotId).toBeUndefined();
    const frames = data(await callTool(server, "doc_animation_ops", { docId, op: "export_frame_sequence", outputDir: "anim/frames", pattern: "frame-%04d.png" }));
    expect(frames).toMatchObject({ ok: true, op: "export_frame_sequence", mode: "bridge", pattern: "frame-%04d.png", outputDir: path.join(workspaceRoot, "anim", "frames"), count: 1 });
    expect(frames.frames[0]).toMatchObject({ frame: 0 });
    const previewResult = await callTool(server, "doc_render_export", { docId, mode: "preview", filename: "inline-preview.png" });
    expect(previewResult.isError).toBeUndefined();
    const preview = payloadOf(previewResult);
    expect(preview).toMatchObject({ ok: true, mode: "preview", format: "png", source: "bridge", mimeType: "image/png", width: 16, height: 16, allBlank: false, relativePath: ".oc-krita/previews/inline-preview.png" });
    const previewImage = previewResult.content.find((item) => item.type === "image");
    expect(previewImage).toMatchObject({ type: "image", mimeType: "image/png" });
    const decodedPreview = Buffer.from(previewImage?.type === "image" ? previewImage.data : "", "base64");
    expect(decodedPreview.subarray(0, 8)).toEqual(Buffer.from(PNG_SIGNATURE)); expect(decodedPreview.equals(readFileSync(preview.outputPath))).toBe(true);
    for (const [format, outputPath] of [["png", "exports/live.png"], ["jpg", "exports/live.jpg"], ["webp", "exports/live.webp"], ["pdf", "exports/live.pdf"]] as const) {
      const exported = data(await callTool(server, "doc_render_export", { docId, mode: "export", format, outputPath }));
      expect(exported).toMatchObject({ ok: true, mode: "export", format, relativePath: outputPath, verified: true, source: "bridge" });
      const bytes = readFileSync(exported.outputPath);
      if (format === "png") expect(bytes.subarray(0, 8)).toEqual(Buffer.from(PNG_SIGNATURE));
      else if (format === "jpg") expect(bytes.subarray(0, 3)).toEqual(Buffer.from([0xff, 0xd8, 0xff]));
      else if (format === "webp") expect(bytes.toString("ascii", 0, 4)).toBe("RIFF");
      else expect(bytes.toString("ascii", 0, 5)).toBe("%PDF-");
    }
    state.running = false;
    const offlineInspect = data(await callTool(server, "doc_inspect", { docId, checkFonts: true, glyphSet: "german", includeHistogram: true }));
    expect(offlineInspect).toMatchObject({ source: "offline-kra", width: 1080, height: 1920, hasMergedPreview: true, fontFamiliesReferenced: ["Brand Sans"], glyphSet: "german", histogram: { width: 16, height: 16, allBlank: false } });
    expect(offlineInspect.fontChecks[0]).toMatchObject({ family: "Brand Sans", installed: true, glyphSet: "german", complete: true, ok: true });
    const cliExport = data(await callTool(server, "doc_render_export", { docId, mode: "export", format: "png", outputPath: "exports/cli-fallback.png" }));
    expect(cliExport).toMatchObject({ ok: true, mode: "export", format: "png", relativePath: "exports/cli-fallback.png", verified: true, source: "krita-cli" });
    expect(cliCalls).toHaveLength(1); expect(cliCalls[0]).toMatchObject({ shell: false, windowsHide: true }); expect(cliCalls[0].args).toContain("--export-filename");
    const saved = data(await callTool(server, "doc_save", { docId, path: "exports/final.kra", label: "final save" }));
    expect(saved).toMatchObject({ ok: true, docId, relativePath: "exports/final.kra", savedPath: path.join(workspaceRoot, "exports", "final.kra"), bridgeSaved: false, snapshot: { label: "final save" } });
    expect(runtime.store.getSession(docId).savedPath).toBe("exports/final.kra"); expect(existsSync(saved.savedPath)).toBe(true);
    writeFileSync(created.workingPath, makeKra(1080, 1920, 9));
    const resaved = data(await callTool(server, "doc_save", { docId, label: "repeat save" }));
    expect(resaved).toMatchObject({ ok: true, docId, relativePath: "exports/final.kra", savedPath: saved.savedPath });
    expect(readFileSync(saved.savedPath).length).toBeGreaterThan(0);
    const escapePath = `../${path.basename(workspaceRoot)}-escape.kra`;
    const blockedSave = await callTool(server, "doc_save", { docId, path: escapePath });
    expect(blockedSave.isError).toBe(true); expect(textOf(blockedSave)).toMatch(/outside workspace root/i); expect(existsSync(path.join(workspaceRoot, escapePath))).toBe(false);
    state.running = true;
    const historyList = data(await callTool(server, "doc_history", { docId, action: "list" }));
    expect(historyList.count).toBeGreaterThanOrEqual(5); expect(historyList.snapshots).toHaveLength(historyList.count);
    const checkpoint = data(await callTool(server, "doc_history", { docId, action: "snapshot", label: "checkpoint" }));
    expect(checkpoint).toMatchObject({ action: "snapshot", count: historyList.count + 1, snapshot: { label: "checkpoint" } });
    const checkpointWorking = readFileSync(created.workingPath);
    const postCheckpoint = data(await callTool(server, "doc_layer_ops", { docId, op: "add_paint_layer", name: "post-checkpoint", label: "post checkpoint" }));
    expect(postCheckpoint.snapshotCount).toBe(checkpoint.count + 1); expect(readFileSync(created.workingPath).equals(checkpointWorking)).toBe(false);
    const mutatedWorking = readFileSync(created.workingPath);
    const diff = data(await callTool(server, "doc_history", { docId, action: "diff", fromSnapshotId: checkpoint.snapshotId }));
    expect(diff).toMatchObject({ action: "diff", changed: true, delta: { sizeBytes: expect.any(Number) } });
    expect(diff.before.snapshotId).toBe(checkpoint.snapshotId); expect(diff.after.snapshotId).toBe("working"); expect(diff.before.sha256).not.toBe(diff.after.sha256);
    const undone = data(await callTool(server, "doc_history", { docId, action: "undo", steps: 1 }));
    expect(undone.action).toBe("undo"); expect(undone.preRestoreSnapshot.id).toBeTruthy();
    expect(readFileSync(undone.preRestoreSnapshot.path).equals(mutatedWorking)).toBe(true); expect(readFileSync(created.workingPath).equals(checkpointWorking)).toBe(true);
    const restored = data(await callTool(server, "doc_history", { docId, action: "restore", snapshotId: checkpoint.snapshotId }));
    expect(restored).toMatchObject({ action: "restore", restoredSnapshotId: checkpoint.snapshotId, snapshot: { id: checkpoint.snapshotId } }); expect(restored.preRestoreSnapshot.id).toBeTruthy();
    const launched = data(await callTool(server, "doc_open_in_krita", { docId, useSaved: true }));
    expect(launched).toMatchObject({ ok: true, docId, filePath: saved.savedPath, executablePath: BINARY.executablePath, pid: 6262, command: BINARY.executablePath, args: [saved.savedPath] });
    expect(guiCalls).toEqual([{ binary: BINARY, filePath: saved.savedPath }]);
  });

  it("reports install guidance without Krita while offline .kra open, inspect and preview still work", async () => {
    const workspaceRoot = makeTempDir(), fontsDir = path.join(workspaceRoot, "fonts"), sourceDir = path.join(workspaceRoot, "sources");
    mkdirSync(fontsDir, { recursive: true }); mkdirSync(sourceDir, { recursive: true });
    writeFileSync(path.join(fontsDir, "BrandSans-Regular.ttf"), buildTtf(FONT_CHARS));
    writeFileSync(path.join(sourceDir, "offline.kra"), makeKra(320, 240, 1));
    const bridge: OcKritaBridgeClient = {
      status: async () => ({ installed: false, enabledInKritaRc: false, running: false, pluginDir: "/mock/plugin", desktopFilePath: "/mock/plugin.desktop", kritaRcPath: "/mock/kritarc", discoveryPath: "/mock/discovery.json" }),
      call: async () => ({ ok: false, error: "offline" }),
      install: async () => ({ ok: false } as any),
      uninstall: async () => ({ ok: false } as any),
    };
    const { server } = createOcKritaServer({ workspaceRoot, detect: async () => null, bridgeClient: bridge, fontDirs: [fontsDir] });
    const status = data(await callTool(server, "krita_status"));
    expect(status).toMatchObject({ installed: false, available: false, supported: false, binary: null, installGuidance: { required: true, requiresUserApproval: true, recommendedCommand: expect.any(String), downloadUrl: "https://krita.org/en/download/" } });
    expect(status.installGuidance.availableWithoutKrita).toEqual(expect.arrayContaining(["krita_status", "doc_open", "doc_inspect", "doc_save", "doc_history", "doc_render_export"]));
    expect(status.installGuidance.requiresKrita).toEqual(expect.arrayContaining(["doc_create", "doc_layer_ops", "doc_paint_ops"]));
    expect(status.installGuidance.requiresKrita).not.toContain("doc_render_export");
    const opened = data(await callTool(server, "doc_open", { path: "sources/offline.kra" }));
    expect(opened).toMatchObject({ mode: "offline-kra", offline: true, sourcePath: "sources/offline.kra", width: 320, height: 240, hasMergedPreview: true });
    const inspected = data(await callTool(server, "doc_inspect", { docId: opened.docId, checkFonts: true, glyphSet: "german", includeHistogram: true }));
    expect(inspected).toMatchObject({ source: "offline-kra", width: 320, height: 240, layerCount: 3, hasMergedPreview: true, fontFamiliesReferenced: ["Brand Sans"], glyphSet: "german", histogram: { width: 16, height: 16, allBlank: false } });
    expect(inspected.fontChecks[0]).toMatchObject({ family: "Brand Sans", installed: true, glyphSet: "german", complete: true, ok: true, missing: [] });
    const previewResult = await callTool(server, "doc_render_export", { docId: opened.docId, mode: "preview" });
    expect(previewResult.isError).toBeUndefined();
    const preview = payloadOf(previewResult);
    expect(preview).toMatchObject({ ok: true, mode: "preview", format: "png", source: "offline-merged", width: 16, height: 16, allBlank: false, mimeType: "image/png" });
    const image = previewResult.content.find((item) => item.type === "image");
    expect(image).toMatchObject({ type: "image", mimeType: "image/png" });
    expect(Buffer.from(image?.type === "image" ? image.data : "", "base64").subarray(0, 8)).toEqual(Buffer.from(PNG_SIGNATURE));
    expect(existsSync(preview.outputPath)).toBe(true);
  });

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
      { jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "krita_status", arguments: {} } },
    ];
    child.stdin.write(requests.map((item) => `${JSON.stringify(item)}\n`).join("")); child.stdin.end();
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

  it("runs a live Krita 5.x smoke check when installed", async (ctx) => {
    const binary = await detectKrita();
    if (!binary || !binary.supported) { ctx.skip("Krita 5.x is not installed on this host."); return; }
    const workspaceRoot = makeTempDir();
    const { server } = createOcKritaServer({ workspaceRoot, binary });
    const status = data(await callTool(server, "krita_status"));
    expect(status).toMatchObject({ installed: true, supported: true, version: binary.version, cliPath: binary.executablePath });
    expect(status.installGuidance).toBeUndefined();
  }, 30000);
});
