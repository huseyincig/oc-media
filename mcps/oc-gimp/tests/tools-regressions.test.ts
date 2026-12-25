import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  createOcGimpServer, discoverSystemFonts, FONT_DISCOVERY_CACHE_TTL_MS, LATIN_EXT_REQUIRED_CHARS,
  type GimpBinary, type GimpCommandExecutor, type McpServer, type TextContent, type ToolResult,
} from "../src/index";

const tempDirs: string[] = [];
function makeTempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "oc-gimp-reg-"));
  tempDirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const BINARY: GimpBinary = {
  cliPath: "/opt/mock/gimp-console-3.0", guiPath: "/opt/mock/gimp-3.0", version: "3.0.4",
  versionParts: { major: 3, minor: 0, patch: 4, raw: "GIMP 3.0.4 (mock)" }, platform: "linux",
  source: "env", supported: true, pythonFuAvailable: true, rawVersion: "GIMP 3.0.4 (mock)",
};
function pngHeader(width = 1, height = 1): Buffer {
  const header = Buffer.alloc(24);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(header, 0);
  header.writeUInt32BE(13, 8);
  header.write("IHDR", 12, "ascii");
  header.writeUInt32BE(width, 16);
  header.writeUInt32BE(height, 20);
  return header;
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

function utf16be(text: string): Buffer {
  const out = Buffer.alloc(text.length * 2);
  for (let index = 0; index < text.length; index += 1) out.writeUInt16BE(text.charCodeAt(index), index * 2);
  return out;
}
function buildTtf(chars: string, family: string): Buffer {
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

describe("oc-gimp tool regressions", () => {
  it("repeats doc_save to session.savedPath without an overwrite flag", async () => {
    const workspaceRoot = makeTempDir();
    const { server, runtime } = createOcGimpServer({ workspaceRoot, binary: BINARY, fontDirs: [] });
    const session = runtime.store.createSession({ title: "Repeat Save", initialBuffer: Buffer.from("XCF-v1") });
    const first = data(await callTool(server, "doc_save", { docId: session.id, path: "exports/repeat.xcf" }));
    expect(first).toMatchObject({ ok: true, relativePath: "exports/repeat.xcf" });
    writeFileSync(session.workingPath, Buffer.from("XCF-v2"));
    const second = data(await callTool(server, "doc_save", { docId: session.id }));
    expect(second).toMatchObject({ ok: true, relativePath: "exports/repeat.xcf", sizeBytes: 6 });
    expect(readFileSync(second.savedPath)).toEqual(Buffer.from("XCF-v2"));
    const third = data(await callTool(server, "doc_save", { docId: session.id, path: "exports/repeat.xcf" }));
    expect(third.relativePath).toBe("exports/repeat.xcf");
  });

  it("detects new fonts in extra fontDirs without refresh and still supports refresh: true", async () => {
    const workspaceRoot = makeTempDir();
    const fontsDir = path.join(workspaceRoot, "fonts");
    mkdirSync(fontsDir, { recursive: true });
    const { server } = createOcGimpServer({ workspaceRoot, binary: BINARY, fontDirs: [fontsDir] });
    const before = data(await callTool(server, "gimp_status", { includeFonts: true, fontQuery: "Refresh Sans" }));
    expect(before.fontCount).toBe(0);
    writeFileSync(path.join(fontsDir, "RefreshSans-Regular.ttf"), buildTtf(FONT_CHARS, "Refresh Sans"));
    const cached = data(await callTool(server, "gimp_status", { includeFonts: true, fontQuery: "Refresh Sans" }));
    expect(cached.fontCount).toBe(1);
    const refreshed = data(await callTool(server, "gimp_status", { includeFonts: true, fontQuery: "Refresh Sans", refresh: true }));
    expect(refreshed.fontCount).toBe(1);
    expect(refreshed.fonts[0]).toMatchObject({ family: "Refresh Sans" });
  });

  it("discovers fonts from $XDG_DATA_HOME/fonts and refreshes cached system fonts after the TTL", () => {
    if (process.platform !== "linux") return;
    const previous = process.env.XDG_DATA_HOME;
    const xdg = makeTempDir();
    try {
      const fontsDir = path.join(xdg, "fonts"), nestedDir = path.join(fontsDir, "nested");
      const ocStudioDir = path.join(fontsDir, "oc-studio");
      mkdirSync(nestedDir, { recursive: true });
      mkdirSync(ocStudioDir, { recursive: true });
      writeFileSync(path.join(nestedDir, "First.ttf"), buildTtf(FONT_CHARS, "Xdg First"));
      process.env.XDG_DATA_HOME = xdg;
      const originalNow = Date.now;
      let now = 8_000_000;
      Date.now = () => now;
      try {
        const initial = discoverSystemFonts([], { forceRefresh: true });
        expect(initial.some((font) => font.family === "Xdg First")).toBe(true);
        writeFileSync(path.join(nestedDir, "Second.ttf"), buildTtf(FONT_CHARS, "Xdg Second"));
        const cached = discoverSystemFonts([]);
        expect(cached.some((font) => font.family === "Xdg Second")).toBe(false);
        now += FONT_DISCOVERY_CACHE_TTL_MS + 1;
        const expired = discoverSystemFonts([]);
        expect(expired.some((font) => font.family === "Xdg Second")).toBe(true);
        writeFileSync(path.join(ocStudioDir, "Third.ttf"), buildTtf(FONT_CHARS, "Xdg Third"));
        const ocStudioDiscovered = discoverSystemFonts([]);
        expect(ocStudioDiscovered.some((font) => font.family === "Xdg Third")).toBe(true);
      } finally {
        Date.now = originalNow;
      }
    } finally {
      if (previous === undefined) delete process.env.XDG_DATA_HOME; else process.env.XDG_DATA_HOME = previous;
    }
  });

  it("preserves an existing export when GIMP fails mid-export", async () => {
    const workspaceRoot = makeTempDir();
    const outputPath = path.join(workspaceRoot, "exports", "existing.png");
    mkdirSync(path.dirname(outputPath), { recursive: true });
    writeFileSync(outputPath, "GOOD-PREVIOUS-OUTPUT");
    const executor: GimpCommandExecutor = (invocation) => {
      const job = JSON.parse(readFileSync(String(invocation.env.OC_GIMP_JOB_FILE), "utf8"));
      writeFileSync(String(job.outputPath), "PARTIAL-NEW-OUTPUT");
      writeFileSync(String(invocation.env.OC_GIMP_RESULT_FILE), JSON.stringify({ ok: false, data: null, error: "boom", failedStep: null, steps: [], traceback: null }));
      return { exitCode: 0, stdout: "", stderr: "" };
    };
    const { server, runtime } = createOcGimpServer({ workspaceRoot, binary: BINARY, executor, fontDirs: [] });
    const session = runtime.store.createSession({ title: "atomic-export", initialBuffer: Buffer.from("XCF") });
    const result = await callTool(server, "doc_export", { docId: session.id, format: "png", outputPath: "exports/existing.png", overwrite: true });
    expect(result.isError).toBe(true);
    expect(readFileSync(outputPath, "utf8")).toBe("GOOD-PREVIOUS-OUTPUT");
    expect(readdirSync(path.dirname(outputPath))).toEqual(["existing.png"]);
  });

  it("enforces overwrite on every layers_png target before renaming any staged file", async () => {
    const workspaceRoot = makeTempDir();
    const layersDir = path.join(workspaceRoot, "exports", "layers");
    mkdirSync(layersDir, { recursive: true });
    const existingSecond = path.join(layersDir, "story-02-artwork.png");
    writeFileSync(existingSecond, "KEEP-EXISTING");
    const png = pngHeader();
    const executor: GimpCommandExecutor = (invocation) => {
      const job = JSON.parse(readFileSync(String(invocation.env.OC_GIMP_JOB_FILE), "utf8"));
      const out = String(job.outputPath);
      const base = out.endsWith(".png") ? out.slice(0, -4) : out;
      const files = ["01-background", "02-artwork"].map((name) => {
        const file = `${base}-${name}.png`;
        writeFileSync(file, png);
        return file;
      });
      writeFileSync(out, png);
      writeFileSync(String(invocation.env.OC_GIMP_RESULT_FILE), JSON.stringify({
        ok: true, data: { outputPath: out, profile: "layers_png", format: "png", files, sizeBytes: png.length * files.length },
        error: null, failedStep: null, steps: [], traceback: null,
      }));
      return { exitCode: 0, stdout: "", stderr: "" };
    };
    const { server, runtime } = createOcGimpServer({ workspaceRoot, binary: BINARY, executor, fontDirs: [] });
    const session = runtime.store.createSession({ title: "layers-overwrite", initialBuffer: Buffer.from("XCF") });
    const failed = await callTool(server, "doc_export", {
      docId: session.id, profile: "layers_png", outputPath: "exports/layers/story.png", overwrite: false,
    });
    expect(failed.isError).toBe(true);
    expect(textOf(failed)).toMatch(/overwrite|exists/i);
    expect(readFileSync(existingSecond, "utf8")).toBe("KEEP-EXISTING");
    expect(readdirSync(layersDir).sort()).toEqual(["story-02-artwork.png"]);
    const succeeded = data(await callTool(server, "doc_export", {
      docId: session.id, profile: "layers_png", outputPath: "exports/layers/story.png", overwrite: true,
    }));
    expect(succeeded).toMatchObject({ ok: true, profile: "layers_png", count: 2 });
    expect(succeeded.outputs.map((entry: { relativePath: string }) => entry.relativePath).sort()).toEqual([
      "exports/layers/story-01-background.png",
      "exports/layers/story-02-artwork.png",
    ]);
    expect(readdirSync(layersDir).sort()).toEqual(["story-01-background.png", "story-02-artwork.png"]);
  });

  it("exposes text spacing and justification fields on doc_edit_batch ops schema", async () => {
    const workspaceRoot = makeTempDir();
    const { server } = createOcGimpServer({ workspaceRoot, binary: BINARY, fontDirs: [] });
    const listed = await request(server, "tools/list");
    const edit = listed.tools.find((tool: { name: string }) => tool.name === "doc_edit_batch");
    expect(edit.inputSchema.properties.ops.items.properties).toMatchObject({
      lineSpacing: { type: "number" },
      justification: { type: "string" },
      letterSpacing: { type: "number" },
    });
  });
});
