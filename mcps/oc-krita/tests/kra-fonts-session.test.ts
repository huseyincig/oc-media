import {
  existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { deflateRawSync, deflateSync } from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";
import { extractKraMergedPreview, inspectKraBuffer, sanitizeKritaSvg } from "../src/kra-inspect";
import {
  GERMAN_REQUIRED_CHARS, LATIN_EXT_REQUIRED_CHARS, NAMED_GLYPH_SETS, TURKISH_REQUIRED_CHARS,
  checkGlyphCoverage, parseFontBuffer,
} from "../src/fonts-cmap";
import { PNG_SIGNATURE, inspectPngBuffer, inspectPngFile } from "../src/png-inspect";
import {
  SessionStore, WorkspacePathError, resolveSafeOutputPath, resolveWorkspacePath,
} from "../src/session-store";

const tempDirs: string[] = [];
function makeTempDir(prefix = "oc-krita-test-"): string {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), prefix)));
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
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([length, body, crc]);
}
function ihdr(width: number, height: number, colorType: number, bitDepth = 8): Buffer {
  const data = Buffer.alloc(13);
  data.writeUInt32BE(width, 0);
  data.writeUInt32BE(height, 4);
  data[8] = bitDepth;
  data[9] = colorType;
  return data;
}
function makePng(width: number, height: number, colorType: 0 | 2 | 4 | 6, raw: Buffer): Buffer {
  const bytesPerPixel = colorType === 6 ? 4 : colorType === 2 ? 3 : colorType === 4 ? 2 : 1;
  const rowBytes = width * bytesPerPixel;
  const scanlines = Buffer.alloc(height * (rowBytes + 1));
  for (let row = 0; row < height; row += 1) {
    raw.copy(scanlines, row * (rowBytes + 1) + 1, row * rowBytes, (row + 1) * rowBytes);
  }
  return Buffer.concat([
    Buffer.from([...PNG_SIGNATURE]), pngChunk("IHDR", ihdr(width, height, colorType)),
    pngChunk("IDAT", deflateSync(scanlines)), pngChunk("IEND", Buffer.alloc(0)),
  ]);
}
function headerOnlyPng(width: number, height: number): Buffer {
  return Buffer.concat([
    Buffer.from([...PNG_SIGNATURE]), pngChunk("IHDR", ihdr(width, height, 2)),
    pngChunk("IDAT", deflateSync(Buffer.from([0]))), pngChunk("IEND", Buffer.alloc(0)),
  ]);
}
function colorfulRaw(width: number, height: number): Buffer {
  const raw = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = (y * width + x) * 3;
      raw[index] = 20 + x * 30;
      raw[index + 1] = 200 - y * 20;
      raw[index + 2] = 40 + ((x + y) % 3) * 80;
    }
  }
  return raw;
}
function buildZip(entries: Array<{ name: string; data: Buffer | string; method?: 0 | 8 }>): Buffer {
  const chunks: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name, "utf8");
    const raw = typeof entry.data === "string" ? Buffer.from(entry.data, "utf8") : entry.data;
    const method = entry.method ?? 8;
    const compressed = method === 8 ? deflateRawSync(raw) : raw;
    const crc = crc32(raw);
    const local = Buffer.alloc(30 + name.length);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc, 14); local.writeUInt32LE(compressed.length, 18); local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(name.length, 26); name.copy(local, 30);
    chunks.push(local, compressed);
    const central = Buffer.alloc(46 + name.length);
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6);
    central.writeUInt16LE(method, 10); central.writeUInt32LE(crc, 16); central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(raw.length, 24); central.writeUInt16LE(name.length, 28); central.writeUInt32LE(offset, 42);
    name.copy(central, 46); centrals.push(central);
    offset += local.length + compressed.length;
  }
  const directory = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(entries.length, 8); eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(directory.length, 12); eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...chunks, directory, eocd]);
}
const MAIN_DOC_XML = `<?xml version="1.0" encoding="UTF-8"?>
<image width="320" height="240" x-res="144" y-res="144" colorspacename="RGBA" colorspacedepth="U8" profile="sRGB-elle-V2-srgbtrc.icc">
  <stack>
    <layer name="Background" nodetype="paintlayer" visible="1" opacity="255" compositeop="normal"/>
    <layer name="Artwork" nodetype="grouplayer" visible="1" opacity="255" compositeop="normal">
      <layer name="Headline" nodetype="vectorlayer" visible="1" opacity="255" compositeop="normal" uuid="{abc-123}" channelFlags="+a"/>
    </layer>
  </stack>
  <animation framerate="12" range="0-23" currenttime="5"/>
</image>`;
const VECTOR_SVG = `<svg xmlns="http://www.w3.org/2000/svg"><text font-family="Brand Sans" font-size="32">Qualitätsversprechen ẞ</text></svg>`;
function makeKra(): { buffer: Buffer; png: Buffer } {
  const png = makePng(4, 4, 2, colorfulRaw(4, 4));
  const buffer = buildZip([
    { name: "mimetype", data: "application/x-krita", method: 0 },
    { name: "maindoc.xml", data: MAIN_DOC_XML, method: 8 },
    { name: "content.svg", data: VECTOR_SVG, method: 0 },
    { name: "mergedimage.png", data: png, method: 8 },
  ]);
  return { buffer, png };
}
function utf16be(text: string): Buffer {
  const out = Buffer.alloc(text.length * 2);
  for (let index = 0; index < text.length; index += 1) out.writeUInt16BE(text.charCodeAt(index), index * 2);
  return out;
}
function buildTtf(chars: string, family = "Test Sans"): Buffer {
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
    name.writeUInt16BE(stringOffset, record + 10); entry.bytes.copy(name, header + stringOffset);
    stringOffset += entry.bytes.length;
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
  const font = Buffer.alloc(offset);
  font.writeUInt32BE(0x00010000, 0); font.writeUInt16BE(records.length, 4);
  records.forEach((record, index) => {
    const entry = 12 + index * 16;
    font.write(record.tag, entry, 4, "ascii"); font.writeUInt32BE(record.offset, entry + 8);
    font.writeUInt32BE(record.data.length, entry + 12); record.data.copy(font, record.offset);
  });
  return font;
}

describe("kra-inspect", () => {
  it("inspects a synthesized .kra and extracts the valid merged preview PNG", () => {
    const { buffer, png } = makeKra();
    const info = inspectKraBuffer(buffer);
    expect(info).toMatchObject({
      source: "offline-kra", width: 320, height: 240, dpiX: 144, dpiY: 144,
      colorModel: "RGBA", colorDepth: "U8", colorProfile: "sRGB-elle-V2-srgbtrc.icc",
      layerCount: 3, fps: 12, startFrame: 0, endFrame: 23, currentFrame: 5,
      hasMergedPreview: true, fontFamiliesReferenced: ["Brand Sans"],
    });
    expect(info.layers).toHaveLength(2);
    expect(info.layers[0]).toMatchObject({ name: "Background", type: "paintlayer", visible: true, opacity: 1, blendMode: "normal" });
    expect(info.layers[1]).toMatchObject({ name: "Artwork", type: "grouplayer" });
    expect(info.layers[1].children).toHaveLength(1);
    expect(info.layers[1].children?.[0]).toMatchObject({ name: "Headline", type: "vectorlayer", uuid: "{abc-123}", inheritAlpha: true });
    expect(extractKraMergedPreview(buffer)).toEqual(png);
    expect(inspectPngBuffer(png)).toMatchObject({ width: 4, height: 4, allBlank: false });
  });
  it("rejects traversal entries and sanitizes active SVG content while keeping UTF-8 text", () => {
    const traversal = buildZip([{ name: "../evil", data: "boom", method: 0 }]);
    expect(() => inspectKraBuffer(traversal)).toThrow(/path traversal rejected/);
    expect(() => sanitizeKritaSvg("<!DOCTYPE svg><svg/>")).toThrow(/DOCTYPE and ENTITY/);
    const dirty = `<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>alert(1)</script><foreignObject><p>x</p></foreignObject><a href="javascript:alert(1)">x</a><image href="file:///etc/passwd"/><text>Qualitätsversprechen ẞ</text></svg>`;
    const clean = sanitizeKritaSvg(dirty);
    expect(clean).toContain("<text>Qualitätsversprechen ẞ</text>");
    expect(clean).not.toMatch(/<script|onload=|<foreignObject|javascript:|file:/i);
    expect(sanitizeKritaSvg(`<svg><a href="java&#x73;cript:alert(1)">x</a></svg>`)).not.toMatch(/javascript/i);
  });
  it("checks tags behind quotes in text content and local attribute names", () => {
    const quoted = sanitizeKritaSvg(`<svg><desc> a="</desc><image xlink:href="/home/u/private.png" width="9" height="9"/></svg>`);
    expect(quoted).toBe(`<svg><desc> a="</desc><image width="9" height="9"/></svg>`);
    const aliased = sanitizeKritaSvg(`<svg xmlns:x="http://www.w3.org/1999/xlink"><image x:href="/home/u/a.png"/><rect x:src="/home/u/b" x:data="/home/u/c" x:action="/home/u/d"/></svg>`);
    expect(aliased).not.toContain("/home/u");
    expect(() => sanitizeKritaSvg(`<svg><image href="/home/u/p.png"`)).toThrow(/malformed/);
  });
  it.each([
    ["split comment", "u<!---->rl(/home/u/p.png)"],
    ["hex escape", "u\\72l(/home/u/p.png)"],
    ["split CDATA", "u<![CDATA[rl(/home/u/p.png)]]>"],
    ["split import", "@imp<!---->ort '/home/u/p.png';"],
    ["unterminated url", "url(/home/u/p.png"],
    ["scheme removal rejoin", "ufile:rl(/home/u/p.png)"],
  ])("strips CSS bypass in <style>: %s", (_name, css) => {
    expect(sanitizeKritaSvg(`<svg><style>a{fill:${css}}</style></svg>`)).not.toContain("p.png");
  });
  it("keeps CDATA and attribute CSS from reintroducing references", () => {
    expect(sanitizeKritaSvg(`<svg><![CDATA[]]file:><image href="/home/u/p.png"/>]]></svg>`)).not.toContain("<image");
    const clean = sanitizeKritaSvg(`<svg><rect style="fill:u\\72l(/home/u/p.png)" fill="url(/home/u/p.png)" stroke="url(#g)"/></svg>`);
    expect(clean).not.toContain("p.png");
    expect(clean).toContain('stroke="url(#g)"');
  });
});

describe("fonts-cmap", () => {
  it("covers German with ẞ, Turkish dotted/dotless I and latin_ext or reports missing glyphs", () => {
    expect(GERMAN_REQUIRED_CHARS).toBe("äöüÄÖÜßẞ„“€–\u00A0");
    expect(Array.from(GERMAN_REQUIRED_CHARS)).toHaveLength(13);
    expect(TURKISH_REQUIRED_CHARS).toBe("ğüşöçıİĞÜŞÖÇ");
    expect(LATIN_EXT_REQUIRED_CHARS).toEqual(expect.stringContaining("«»"));
    const germanFont = parseFontBuffer(buildTtf(GERMAN_REQUIRED_CHARS, "Brand Sans"), "/fonts/BrandSans-Regular.ttf");
    expect(germanFont).toMatchObject({
      family: "Brand Sans", subfamily: "Regular", fullName: "Brand Sans Regular",
      postScriptName: "BrandSans-Regular", format: "truetype", glyphCount: 4,
    });
    expect(checkGlyphCoverage(germanFont, "german")).toMatchObject({
      total: 13, covered: 13, coverage: 1, complete: true, ok: true, missing: [], missingCodePoints: [],
    });
    const missingSharpS = parseFontBuffer(
      buildTtf(Array.from(GERMAN_REQUIRED_CHARS).filter((char) => char !== "ẞ").join("")), "/fonts/NoCapitalSharpS.ttf",
    );
    const missing = checkGlyphCoverage(missingSharpS, "german");
    expect(missing).toMatchObject({ total: 13, covered: 12, complete: false, ok: false, missing: ["ẞ"], missingCodePoints: [0x1e9e] });
    expect(missing.coverage).toBeCloseTo(12 / 13);
    const turkish = parseFontBuffer(buildTtf(TURKISH_REQUIRED_CHARS), "/fonts/Turkish.ttf");
    expect(checkGlyphCoverage(turkish, "turkish")).toMatchObject({ total: 12, covered: 12, complete: true, missing: [] });
    const full = parseFontBuffer(buildTtf(LATIN_EXT_REQUIRED_CHARS), "/fonts/Full.ttf");
    for (const setName of ["german", "turkish", "latin_ext"] as const) {
      expect(checkGlyphCoverage(full, setName)).toMatchObject({ complete: true, ok: true, coverage: 1, text: NAMED_GLYPH_SETS[setName] });
    }
  });
});

describe("png-inspect", () => {
  it("classifies white, black, colorful and transparent PNG buffers", () => {
    const white = makePng(8, 8, 2, Buffer.alloc(8 * 8 * 3, 255));
    const whiteInfo = inspectPngBuffer(white);
    expect(whiteInfo).toMatchObject({
      width: 8, height: 8, bitDepth: 8, colorType: 2, allBlank: true, sizeBytes: white.length,
      nearWhiteRatio: 1, hasAlpha: false, transparentRatio: 0, clippedShadowsRatio: 0, clippedHighlightsRatio: 1,
    });
    expect(whiteInfo.meanLuma).toBeCloseTo(255, 3);
    const blackInfo = inspectPngBuffer(makePng(8, 8, 2, Buffer.alloc(8 * 8 * 3, 0)));
    expect(blackInfo).toMatchObject({
      allBlank: true, nearWhiteRatio: 0, clippedShadowsRatio: 1, clippedHighlightsRatio: 0, meanLuma: 0, transparentRatio: 0,
    });
    const colorfulInfo = inspectPngBuffer(makePng(8, 8, 2, colorfulRaw(8, 8)));
    expect(colorfulInfo.allBlank).toBe(false);
    expect(colorfulInfo.nearWhiteRatio).toBeLessThan(0.1);
    expect(colorfulInfo.meanLuma).toBeGreaterThan(20);
    expect(colorfulInfo.meanLuma).toBeLessThan(240);
    const transparentRaw = Buffer.alloc(8 * 8 * 4);
    for (let index = 0; index < transparentRaw.length; index += 4) {
      transparentRaw[index] = 255;
      transparentRaw[index + 1] = 255;
      transparentRaw[index + 2] = 255;
      transparentRaw[index + 3] = 0;
    }
    const transparentInfo = inspectPngBuffer(makePng(8, 8, 6, transparentRaw));
    expect(transparentInfo).toMatchObject({
      width: 8, height: 8, colorType: 6, hasAlpha: true, allBlank: true, transparentRatio: 1,
      nearWhiteRatio: 0, meanLuma: 0, clippedHighlightsRatio: 0, clippedShadowsRatio: 0,
    });
    const root = makeTempDir("oc-krita-png-");
    const filePath = path.join(root, "white.png");
    writeFileSync(filePath, white);
    expect(inspectPngFile(filePath)).toEqual(whiteInfo);
  });
  it("enforces PNG signature, bit depth and decompression-bomb caps", () => {
    expect(() => inspectPngBuffer(Buffer.from("not a png"))).toThrow(/Invalid PNG signature/);
    expect(() => inspectPngBuffer(Buffer.from([1, 2, 3]))).toThrow(/too short/);
    const badDepth = makePng(2, 2, 2, Buffer.alloc(2 * 2 * 3, 255));
    badDepth[24] = 16;
    expect(() => inspectPngBuffer(badDepth)).toThrow(/bit depth/);
    expect(() => inspectPngBuffer(headerOnlyPng(20000, 2))).toThrow(/exceed 16384x16384px limit/);
    expect(() => inspectPngBuffer(headerOnlyPng(10000, 10000))).toThrow(/pixel count 100000000 exceeds 64000000/);
  });
});

describe("session-store", () => {
  it("resolves confined paths and creates binary .kra sessions with immutable originals", () => {
    const root = makeTempDir("oc-krita-ws-");
    const resolved = resolveWorkspacePath(root, "designs/final logo.kra");
    expect(resolved.absolutePath).toBe(path.join(root, "designs", "final logo.kra"));
    expect(resolved.relativePath).toBe(path.join("designs", "final logo.kra"));
    expect(() => resolveWorkspacePath(root, "../outside.kra")).toThrow(WorkspacePathError);
    expect(() => resolveWorkspacePath(root, path.join(root, "..", "outside.kra"))).toThrow(WorkspacePathError);
    expect(() => resolveWorkspacePath(root, "bad\0name.kra")).toThrow(/NUL bytes/);
    expect(() => resolveWorkspacePath(root, ".")).toThrow(WorkspacePathError);
    expect(() => new SessionStore(root, { sessionsDir: "../other" })).toThrow(WorkspacePathError);
    expect(() => new SessionStore("   ")).toThrow(/non-empty workspace root/);
    const existing = path.join(root, "existing.kra");
    writeFileSync(existing, "x");
    expect(() => resolveSafeOutputPath(root, path.join(root, ".oc-krita", "sessions"), "existing.kra")).toThrow(/overwrite/i);
    expect(resolveSafeOutputPath(root, path.join(root, ".oc-krita", "sessions"), "existing.kra", { overwrite: true }).relativePath).toBe("existing.kra");
    const store = new SessionStore(root, { now: () => new Date("2026-01-02T03:04:05.000Z") });
    const original = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00, 0x6b, 0x72, 0x61, 0xff, 0x10]);
    const session = store.createSession({ id: "snap-1", title: "Binary KRA", initialBuffer: original });
    expect(session).toMatchObject({
      id: "snap-1", title: "Binary KRA", workspaceRoot: root, snapshotCount: 0, savedPath: null,
      originalPath: path.join(root, ".oc-krita", "sessions", "snap-1", "original.kra"),
      workingPath: path.join(root, ".oc-krita", "sessions", "snap-1", "working.kra"),
      createdAt: "2026-01-02T03:04:05.000Z",
    });
    expect(store.readOriginalCopy("snap-1")).toEqual(original);
    expect(store.readWorkingCopy("snap-1")).toEqual(original);
    expect(existsSync(path.join(session.sessionDir, "session.json"))).toBe(true);
    if (process.platform !== "win32") expect(statSync(session.originalPath).mode & 0o222).toBe(0);
    expect(() => store.createSession({ id: "snap-1", title: "Dup", initialBuffer: original })).toThrow(/already exists/);
    expect(() => store.getSession("../escape")).toThrow(/Invalid session id/);
    expect(() => store.getSession("missing")).toThrow(/Session not found/);
    expect(() => store.commitWorkingFile("snap-1", session.originalPath)).toThrow(/original\.kra/);
    expect(store.listSessions().map((entry) => entry.id)).toEqual(["snap-1"]);
  });
  it("canonicalizes symlinked workspace roots and session output paths consistently", () => {
    const realRoot = makeTempDir("oc-krita-real-ws-");
    const aliasParent = makeTempDir("oc-krita-alias-");
    const aliasRoot = path.join(aliasParent, "workspace");
    symlinkSync(realRoot, aliasRoot, process.platform === "win32" ? "junction" : "dir");
    const resolved = resolveWorkspacePath(aliasRoot, "designs/card.kra");
    expect(resolved.absolutePath).toBe(path.join(realRoot, "designs", "card.kra"));
    expect(resolved.relativePath).toBe(path.join("designs", "card.kra"));
    const store = new SessionStore(aliasRoot);
    expect(store.workspaceRoot).toBe(realRoot);
    const session = store.createSession({ id: "symlink-1", title: "Symlink", initialBuffer: Buffer.from("KRA") });
    expect(session.workingPath.startsWith(realRoot + path.sep)).toBe(true);
    const saved = store.save("symlink-1", "exports/symlink.kra");
    expect(saved.path).toBe(path.join(realRoot, "exports", "symlink.kra"));
    expect(saved.relativePath).toBe("exports/symlink.kra");
    const out = resolveSafeOutputPath(
      aliasRoot, path.join(aliasRoot, ".oc-krita", "sessions"), "exports/symlink.kra", { overwrite: true },
    );
    expect(out.absolutePath).toBe(saved.path);
    expect(out.relativePath).toBe(path.join("exports", "symlink.kra"));
  });
  it("supports reversible undo/restore with preRestoreSnapshot and safe atomic saves", () => {
    const root = makeTempDir("oc-krita-ws-");
    const store = new SessionStore(root);
    const original = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0xaa, 0xbb]);
    const session = store.createSession({ id: "edit-1", title: "Edit", initialBuffer: original });
    const commit = (name: string, bytes: Buffer, options?: { label?: string; snapshot?: boolean }) => {
      const temp = path.join(session.sessionDir, name);
      writeFileSync(temp, bytes);
      return store.commitWorkingFile("edit-1", temp, options);
    };
    const v2 = Buffer.from("KRA-v2", "binary");
    const v3 = Buffer.from("KRA-v3", "binary");
    commit("next-1.kra", v2, { label: "first edit" });
    commit("next-2.kra", v3, { label: "second edit" });
    const snapshots = store.listSnapshots("edit-1");
    expect(snapshots.map((snapshot) => snapshot.id)).toEqual(["0001", "0002"]);
    expect(snapshots.map((snapshot) => snapshot.fileName)).toEqual(["0001.kra", "0002.kra"]);
    expect(snapshots.map((snapshot) => snapshot.label)).toEqual(["first edit", "second edit"]);
    expect(readFileSync(snapshots[0].path)).toEqual(original);
    expect(readFileSync(snapshots[1].path)).toEqual(v2);
    expect(store.readWorkingCopy("edit-1")).toEqual(v3);
    expect(store.readOriginalCopy("edit-1")).toEqual(original);
    const firstUndo = store.undo("edit-1", 1);
    expect(firstUndo.restoredSnapshot.id).toBe("0002");
    expect(firstUndo.preRestoreSnapshot.id).toBe("0003");
    expect(readFileSync(firstUndo.preRestoreSnapshot.path)).toEqual(v3);
    expect(store.readWorkingCopy("edit-1")).toEqual(v2);
    const secondUndo = store.undo("edit-1", 3);
    expect(secondUndo.restoredSnapshot.id).toBe("0001");
    expect(secondUndo.preRestoreSnapshot.id).toBe("0004");
    expect(readFileSync(secondUndo.preRestoreSnapshot.path)).toEqual(v2);
    expect(store.readWorkingCopy("edit-1")).toEqual(original);
    expect(() => store.undo("edit-1", 0)).toThrow(/positive integer/);
    expect(() => store.undo("edit-1", 5)).toThrow(/Cannot undo 5/);
    const restored3 = store.restore("edit-1", "0003");
    expect(restored3.restoredSnapshot.id).toBe("0003");
    expect(restored3.preRestoreSnapshot.id).toBe("0005");
    expect(readFileSync(restored3.preRestoreSnapshot.path)).toEqual(original);
    expect(store.readWorkingCopy("edit-1")).toEqual(v3);
    store.restore("edit-1", "0002");
    expect(store.readWorkingCopy("edit-1")).toEqual(v2);
    const latestRestore = store.restore("edit-1", "latest");
    expect(latestRestore.restoredSnapshot.id).toBe("0006");
    expect(readFileSync(latestRestore.preRestoreSnapshot.path)).toEqual(v2);
    expect(store.readWorkingCopy("edit-1")).toEqual(v3);
    store.restore("edit-1", "snapshot-1");
    expect(store.readWorkingCopy("edit-1")).toEqual(original);
    expect(() => store.restore("edit-1", "9999")).toThrow(/Snapshot not found/);
    const countBeforeNoSnap = store.listSnapshots("edit-1").length;
    const v4 = Buffer.from("KRA-v4", "binary");
    commit("next-4.kra", v4, { snapshot: false });
    expect(store.readWorkingCopy("edit-1")).toEqual(v4);
    expect(store.listSnapshots("edit-1")).toHaveLength(countBeforeNoSnap);
    store.undo(1);
    expect(store.readWorkingCopy("edit-1")).toEqual(v3);
    expect(store.listSnapshots()[0].id).toBe("0001");

    const saveRoot = makeTempDir("oc-krita-ws-");
    const saver = new SessionStore(saveRoot);
    const content = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00, 0x01, 0xff]);
    saver.createSession({ id: "save-1", title: "Save", initialBuffer: content });
    const saved = saver.save("save-1", "exports/final.kra");
    expect(saved.relativePath).toBe("exports/final.kra");
    expect(saved.path).toBe(path.join(saveRoot, "exports", "final.kra"));
    expect(saved.sizeBytes).toBe(content.length);
    expect(readFileSync(saved.path)).toEqual(content);
    expect(saved.session.savedPath).toBe("exports/final.kra");
    expect(saver.getSession("save-1").savedPath).toBe("exports/final.kra");
    expect(readdirSync(path.join(saveRoot, "exports"))).toEqual(["final.kra"]);
    const updated = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00, 0x02]);
    const temp = path.join(saver.getSession("save-1").sessionDir, "next-save.kra");
    writeFileSync(temp, updated);
    saver.commitWorkingFile("save-1", temp, { snapshot: false });
    const resaved = saver.save("save-1");
    expect(resaved).toMatchObject({ path: saved.path, relativePath: "exports/final.kra" });
    expect(readFileSync(saved.path)).toEqual(updated);
    expect(saver.getSession("save-1").savedPath).toBe("exports/final.kra");
    for (const blocked of [
      "../escape.kra", path.join(saveRoot, "..", "escape.kra"), ".git/config.kra", ".oc-krita/sessions/save-1/hack.kra",
    ]) {
      expect(() => saver.save("save-1", blocked)).toThrow(WorkspacePathError);
    }
    expect(existsSync(path.join(saveRoot, "..", "escape.kra"))).toBe(false);
    expect(() => saver.save("save-1", "bad\0name.kra")).toThrow(/NUL bytes/);
    expect(() => saver.save("save-1", "exports/final.png")).toThrow(/must use the \.kra extension/);
    mkdirSync(path.join(saveRoot, "folder"), { recursive: true });
    expect(() => saver.save("save-1", "folder")).toThrow(/directory/);
  });
});
