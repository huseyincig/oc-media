import {
  existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, truncateSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { deflateSync } from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";
import {
  GERMAN_REQUIRED_CHARS, LATIN_EXT_REQUIRED_CHARS, NAMED_GLYPH_SETS, TURKISH_REQUIRED_CHARS,
  checkGlyphCoverage, findFontFamily, parseFontBuffer,
} from "../src/fonts-cmap";
import { PNG_SIGNATURE, inspectPngBuffer, inspectPngFile } from "../src/png-inspect";
import { parseFontFileFaces } from "../src/fonts-sfnt-file";
import { MAX_FONT_BYTES, parseFontBuffer as parseSfntBuffer } from "../src/fonts-sfnt";
import {
  SessionStore, WorkspacePathError, resolveSafeOutputPath, resolveWorkspacePath,
} from "../src/session-store";

const tempDirs: string[] = [];
function makeTempDir(prefix = "oc-gimp-test-"): string {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function utf16be(text: string): Buffer {
  const out = Buffer.alloc(text.length * 2);
  for (let index = 0; index < text.length; index += 1) out.writeUInt16BE(text.charCodeAt(index), index * 2);
  return out;
}
function buildNameTable(family: string): Buffer {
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
function buildFormat4Subtable(chars: string): Buffer {
  const points = [...new Set(Array.from(chars).map((char) => char.codePointAt(0) ?? 0))]
    .filter((codePoint) => codePoint > 0 && codePoint < 0xffff).sort((a, b) => a - b);
  const segments: Array<[number, number]> = [];
  for (const codePoint of points) {
    const last = segments[segments.length - 1];
    if (last && codePoint === last[1] + 1) last[1] = codePoint; else segments.push([codePoint, codePoint]);
  }
  segments.push([0xffff, 0xffff]);
  const segCount = segments.length, length = 16 + segCount * 8, sub = Buffer.alloc(length);
  sub.writeUInt16BE(4, 0); sub.writeUInt16BE(length, 2); sub.writeUInt16BE(segCount * 2, 6);
  const power = Math.floor(Math.log2(segCount)), searchRange = 2 * (1 << power);
  sub.writeUInt16BE(searchRange, 8); sub.writeUInt16BE(power, 10); sub.writeUInt16BE(segCount * 2 - searchRange, 12);
  segments.forEach(([start, end], index) => {
    sub.writeUInt16BE(end, 14 + index * 2);
    sub.writeUInt16BE(start, 16 + segCount * 2 + index * 2);
    sub.writeInt16BE(start === 0xffff ? 1 : 0, 16 + segCount * 4 + index * 2);
  });
  return sub;
}
function buildTtf(chars: string, family = "Test Sans"): Buffer {
  const maxp = Buffer.alloc(6); maxp.writeUInt32BE(0x00005000, 0); maxp.writeUInt16BE(4, 4);
  const sub = buildFormat4Subtable(chars);
  const cmap = Buffer.alloc(12 + sub.length);
  cmap.writeUInt16BE(0, 0); cmap.writeUInt16BE(1, 2); cmap.writeUInt16BE(3, 4); cmap.writeUInt16BE(1, 6);
  cmap.writeUInt32BE(12, 8); sub.copy(cmap, 12);
  const tables = [
    { tag: "cmap", data: cmap }, { tag: "maxp", data: maxp }, { tag: "name", data: buildNameTable(family) },
  ];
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
function buildTtcFromTtf(ttf: Buffer): Buffer {
  const padding = 16, out = Buffer.alloc(padding + ttf.length);
  out.writeUInt32BE(0x74746366, 0); out.writeUInt32BE(0x00010000, 4);
  out.writeUInt32BE(1, 8); out.writeUInt32BE(padding, 12);
  ttf.copy(out, padding);
  const numTables = ttf.readUInt16BE(4);
  for (let index = 0; index < numTables; index += 1) {
    const recordOffset = padding + 12 + index * 16;
    out.writeUInt32BE(ttf.readUInt32BE(12 + index * 16 + 8) + padding, recordOffset + 8);
  }
  return out;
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
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([length, body, crc]);
}
function ihdr(width: number, height: number, colorType: number, bitDepth = 8): Buffer {
  const data = Buffer.alloc(13);
  data.writeUInt32BE(width, 0); data.writeUInt32BE(height, 4); data[8] = bitDepth; data[9] = colorType;
  return data;
}
function makePng(width: number, height: number, colorType: 0 | 2 | 4 | 6, raw: Buffer): Buffer {
  const bytesPerPixel = colorType === 6 ? 4 : colorType === 2 ? 3 : colorType === 4 ? 2 : 1;
  const rowBytes = width * bytesPerPixel, scanlines = Buffer.alloc(height * (rowBytes + 1));
  for (let row = 0; row < height; row += 1) raw.copy(scanlines, row * (rowBytes + 1) + 1, row * rowBytes, (row + 1) * rowBytes);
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

describe("fonts-cmap", () => {
  it("parses synthesized TrueType name, glyph count, and cmap ranges", () => {
    const font = parseFontBuffer(buildTtf(GERMAN_REQUIRED_CHARS, "Brand Sans"), "/fonts/BrandSans-Regular.ttf");
    expect(font).toMatchObject({
      path: "/fonts/BrandSans-Regular.ttf", fileName: "BrandSans-Regular.ttf", format: "truetype",
      family: "Brand Sans", subfamily: "Regular", fullName: "Brand Sans Regular",
      postScriptName: "BrandSans-Regular", glyphCount: 4,
    });
    expect(font.ranges.length).toBeGreaterThan(0);
    expect(findFontFamily([font], "  brand sans ")).toBe(font);
    expect(findFontFamily([font], "Missing Font")).toBeUndefined();
  });
  it("covers German with ẞ, Turkish dotted/dotless I, and latin_ext or reports missing glyphs", () => {
    expect(GERMAN_REQUIRED_CHARS).toBe("äöüÄÖÜßẞ„“€–\u00A0");
    expect(Array.from(GERMAN_REQUIRED_CHARS)).toHaveLength(13);
    expect(TURKISH_REQUIRED_CHARS).toBe("ğüşöçıİĞÜŞÖÇ");
    expect(LATIN_EXT_REQUIRED_CHARS).toEqual(expect.stringContaining("«»"));
    const incomplete = parseFontBuffer(
      buildTtf(Array.from(GERMAN_REQUIRED_CHARS).filter((char) => char !== "ẞ").join("")), "/fonts/NoCapitalSharpS.ttf",
    );
    const missing = checkGlyphCoverage(incomplete, "german");
    expect(missing.text).toBe(GERMAN_REQUIRED_CHARS);
    expect(missing.missing).toEqual(["ẞ"]);
    expect(missing.missingCodePoints).toEqual([0x1e9e]);
    expect(missing).toMatchObject({ total: 13, covered: 12, complete: false, ok: false, fontPath: "/fonts/NoCapitalSharpS.ttf", fontFamily: "Test Sans" });
    expect(missing.coverage).toBeCloseTo(12 / 13);

    const turkish = parseFontBuffer(buildTtf(TURKISH_REQUIRED_CHARS), "/fonts/Turkish.ttf");
    expect(checkGlyphCoverage(turkish, "turkish")).toMatchObject({ total: 12, covered: 12, coverage: 1, complete: true, missing: [] });
    const full = parseFontBuffer(buildTtf(LATIN_EXT_REQUIRED_CHARS), "/fonts/Full.ttf");
    for (const setName of ["german", "turkish", "latin_ext"] as const) {
      const result = checkGlyphCoverage(full, setName);
      expect(result).toMatchObject({ complete: true, ok: true, coverage: 1, missing: [], missingCodePoints: [] });
      expect(result.text).toBe(NAMED_GLYPH_SETS[setName]);
    }
    expect(checkGlyphCoverage(full, "ää")).toMatchObject({ total: 1, covered: 1, coverage: 1, complete: true });
    expect(checkGlyphCoverage(full, "ẞ")).toMatchObject({ total: 1, covered: 1, complete: true });
  });
  it("reads sfnt header, table directory and name/maxp/cmap slices from a font file", () => {
    const root = makeTempDir("oc-gimp-font-");
    const filePath = path.join(root, "TurkishSans-Regular.ttf");
    const fontBuffer = buildTtf(TURKISH_REQUIRED_CHARS, "Turkish Sans");
    writeFileSync(filePath, fontBuffer);
    const faces = parseFontFileFaces(filePath);
    expect(faces).toHaveLength(1);
    expect(faces[0]).toMatchObject({
      path: filePath, fileName: "TurkishSans-Regular.ttf", format: "truetype",
      family: "Turkish Sans", subfamily: "Regular", glyphCount: 4, faceIndex: 0,
      sizeBytes: fontBuffer.length,
    });
    expect(faces[0]).toEqual(parseFontBuffer(fontBuffer, filePath));
    expect(checkGlyphCoverage(faces[0], "turkish")).toMatchObject({ complete: true, missing: [] });
    const truncatedPath = path.join(root, "truncated.ttf"); writeFileSync(truncatedPath, Buffer.from([0, 1]));
    expect(() => parseFontFileFaces(truncatedPath)).toThrow(/truncated/i);
  });
  it("caps single-face files at MAX_FONT_BYTES while allowing large TTC collections and rejecting oversized tables", () => {
    const root = makeTempDir("oc-gimp-font-limits-");
    const ttcPath = path.join(root, "Collection.ttc");
    const ttcBuffer = buildTtcFromTtf(buildTtf(TURKISH_REQUIRED_CHARS, "Collection Sans"));
    writeFileSync(ttcPath, ttcBuffer);
    expect(parseFontFileFaces(ttcPath)[0]).toMatchObject({
      format: "ttc", family: "Collection Sans", faceIndex: 0, sizeBytes: ttcBuffer.length,
    });
    truncateSync(ttcPath, MAX_FONT_BYTES + 4096);
    expect(parseFontFileFaces(ttcPath)[0]).toMatchObject({ format: "ttc", family: "Collection Sans", sizeBytes: MAX_FONT_BYTES + 4096 });

    const largeTtfPath = path.join(root, "large.ttf");
    writeFileSync(largeTtfPath, buildTtf("ab", "Large Sans"));
    truncateSync(largeTtfPath, MAX_FONT_BYTES + 1);
    expect(() => parseFontFileFaces(largeTtfPath)).toThrow(/exceeds.*byte limit/i);

    const oversizedPath = path.join(root, "oversizedName.ttf");
    const oversized = Buffer.alloc(28);
    oversized.writeUInt32BE(0x00010000, 0); oversized.writeUInt16BE(1, 4);
    oversized.write("name", 12, 4, "ascii"); oversized.writeUInt32BE(28, 20);
    oversized.writeUInt32BE(4 * 1024 * 1024 + 1, 24);
    writeFileSync(oversizedPath, oversized);
    truncateSync(oversizedPath, 28 + 4 * 1024 * 1024 + 1);
    expect(() => parseFontFileFaces(oversizedPath)).toThrow(/name.*exceeds.*scan limit/i);
    const oversizedBuffer = Buffer.alloc(28 + 4 * 1024 * 1024 + 1);
    oversized.copy(oversizedBuffer);
    expect(() => parseSfntBuffer(oversizedBuffer, oversizedPath)).toThrow(/name.*exceeds.*scan limit/i);
  });
  it("rejects truncated, unsupported, out-of-bounds and invalid-face font buffers", () => {
    expect(() => parseFontBuffer(Buffer.from([0, 1, 0]), "/fonts/bad.ttf")).toThrow(/truncated/i);
    const unsupported = Buffer.alloc(12); unsupported.writeUInt32BE(0x01020304, 0); unsupported.writeUInt16BE(1, 4);
    expect(() => parseFontBuffer(unsupported, "/fonts/bad.ttf")).toThrow(/Unsupported sfnt scalar type/);
    const zeroTables = Buffer.alloc(12); zeroTables.writeUInt32BE(0x00010000, 0); zeroTables.writeUInt16BE(0, 4);
    expect(() => parseFontBuffer(zeroTables, "/fonts/bad.ttf")).toThrow(/invalid table count/);
    const outOfBounds = Buffer.alloc(28);
    outOfBounds.writeUInt32BE(0x00010000, 0); outOfBounds.writeUInt16BE(1, 4);
    outOfBounds.write("cmap", 12, 4, "ascii"); outOfBounds.writeUInt32BE(500, 20); outOfBounds.writeUInt32BE(10, 24);
    expect(() => parseFontBuffer(outOfBounds, "/fonts/bad.ttf")).toThrow(/out-of-bounds/);
    expect(() => parseFontBuffer(buildTtf("ab"), "/fonts/ab.ttf", 1)).toThrow(/out of range/);
  });
});

describe("png-inspect", () => {
  it("classifies all-white, all-black, colorful and transparent PNG buffers", () => {
    const white = makePng(8, 8, 2, Buffer.alloc(8 * 8 * 3, 255));
    const whiteInfo = inspectPngBuffer(white);
    expect(whiteInfo).toMatchObject({
      width: 8, height: 8, bitDepth: 8, colorType: 2, allBlank: true, sizeBytes: white.length,
      hasAlpha: false, transparentRatio: 0, clippedShadowsRatio: 0,
    });
    expect(whiteInfo.nearWhiteRatio).toBe(1);
    expect(whiteInfo.clippedHighlightsRatio).toBe(1);
    expect(whiteInfo.meanLuma).toBeCloseTo(255, 3);

    const blackInfo = inspectPngBuffer(makePng(8, 8, 2, Buffer.alloc(8 * 8 * 3, 0)));
    expect(blackInfo).toMatchObject({
      allBlank: true, nearWhiteRatio: 0, clippedShadowsRatio: 1, clippedHighlightsRatio: 0, meanLuma: 0, transparentRatio: 0,
    });

    const colors = Buffer.alloc(8 * 8 * 3);
    for (let y = 0; y < 8; y += 1) {
      for (let x = 0; x < 8; x += 1) {
        const index = (y * 8 + x) * 3;
        colors[index] = 20 + x * 30; colors[index + 1] = 200 - y * 20; colors[index + 2] = 40 + ((x + y) % 3) * 80;
      }
    }
    const colorfulInfo = inspectPngBuffer(makePng(8, 8, 2, colors));
    expect(colorfulInfo.allBlank).toBe(false);
    expect(colorfulInfo.nearWhiteRatio).toBeLessThan(0.1);
    expect(colorfulInfo.meanLuma).toBeGreaterThan(20);
    expect(colorfulInfo.meanLuma).toBeLessThan(240);

    const transparentRaw = Buffer.alloc(8 * 8 * 4);
    for (let index = 0; index < transparentRaw.length; index += 4) {
      transparentRaw[index] = 255; transparentRaw[index + 1] = 255;
      transparentRaw[index + 2] = 255; transparentRaw[index + 3] = 0;
    }
    const transparentInfo = inspectPngBuffer(makePng(8, 8, 6, transparentRaw));
    expect(transparentInfo).toMatchObject({
      width: 8, height: 8, colorType: 6, hasAlpha: true, allBlank: true,
      transparentRatio: 1, nearWhiteRatio: 0, meanLuma: 0, clippedHighlightsRatio: 0, clippedShadowsRatio: 0,
    });

    const root = makeTempDir("oc-gimp-png-");
    const filePath = path.join(root, "white.png"); writeFileSync(filePath, white);
    expect(inspectPngFile(filePath)).toEqual(whiteInfo);
  });
  it("rejects bad signatures, bad bit depths and dimension bombs", () => {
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
  it("resolves workspace paths and blocks traversal, escapes and internal storage writes", () => {
    const root = makeTempDir("oc-gimp-ws-");
    const canonicalRoot = realpathSync(root);
    const resolved = resolveWorkspacePath(root, "designs/final logo.xcf");
    expect(resolved.absolutePath).toBe(path.join(canonicalRoot, "designs", "final logo.xcf"));
    expect(resolved.relativePath).toBe(path.join("designs", "final logo.xcf"));
    expect(() => resolveWorkspacePath(root, "../outside.xcf")).toThrow(WorkspacePathError);
    expect(() => resolveWorkspacePath(root, path.join(root, "..", "outside.xcf"))).toThrow(WorkspacePathError);
    expect(() => resolveWorkspacePath(root, "bad\0name.xcf")).toThrow(/NUL bytes/);
    expect(() => resolveWorkspacePath(root, ".")).toThrow(WorkspacePathError);
    expect(() => new SessionStore(root, { sessionsDir: "../other" })).toThrow(WorkspacePathError);
    expect(() => new SessionStore("   ")).toThrow(/non-empty workspace root/);
    const existing = path.join(root, "existing.xcf"); writeFileSync(existing, "x");
    expect(() => resolveSafeOutputPath(root, path.join(root, ".oc-gimp", "sessions"), "existing.xcf")).toThrow(/overwrite/i);
    expect(resolveSafeOutputPath(root, path.join(root, ".oc-gimp", "sessions"), "existing.xcf", { overwrite: true }).relativePath).toBe("existing.xcf");
  });
  it("creates binary .xcf sessions with immutable original and reversible snapshots", () => {
    const root = makeTempDir("oc-gimp-ws-");
    const canonicalRoot = realpathSync(root);
    const store = new SessionStore(root, { now: () => new Date("2026-01-02T03:04:05.000Z") });
    const original = Buffer.from([0x67, 0x69, 0x6d, 0x70, 0x00, 0x78, 0x63, 0x66, 0xff, 0x10]);
    const session = store.createSession({ id: "snap-1", title: "Binary XCF", initialBuffer: original });
    expect(session).toMatchObject({
      id: "snap-1", title: "Binary XCF", workspaceRoot: canonicalRoot, snapshotCount: 0, savedPath: null,
      originalPath: path.join(canonicalRoot, ".oc-gimp", "sessions", "snap-1", "original.xcf"),
      workingPath: path.join(canonicalRoot, ".oc-gimp", "sessions", "snap-1", "working.xcf"),
      createdAt: "2026-01-02T03:04:05.000Z",
    });
    expect(store.readOriginalCopy("snap-1")).toEqual(original);
    expect(store.readWorkingCopy("snap-1")).toEqual(original);
    expect(existsSync(path.join(session.sessionDir, "session.json"))).toBe(true);
    if (process.platform !== "win32") expect(statSync(session.originalPath).mode & 0o222).toBe(0);
    expect(() => store.createSession({ id: "snap-1", title: "Dup", initialBuffer: original })).toThrow(/already exists/);
    expect(() => store.getSession("../escape")).toThrow(/Invalid session id/);
    expect(() => store.getSession("missing")).toThrow(/Session not found/);
    expect(() => store.commitWorkingFile("snap-1", session.originalPath)).toThrow(/original\.xcf/);
    expect(store.listSessions().map((entry) => entry.id)).toEqual(["snap-1"]);

    const commit = (name: string, bytes: Buffer, options?: { label?: string; snapshot?: boolean }) => {
      const temp = path.join(session.sessionDir, name);
      writeFileSync(temp, bytes);
      return store.commitWorkingFile("snap-1", temp, options);
    };
    const v2 = Buffer.from("XCF\x00-v2", "binary"), v3 = Buffer.from("XCF\x00-v3", "binary");
    commit("next-1.xcf", v2, { label: "first edit" });
    commit("next-2.xcf", v3, { label: "second edit" });
    const snapshots = store.listSnapshots("snap-1");
    expect(snapshots.map((snapshot) => snapshot.id)).toEqual(["0001", "0002"]);
    expect(snapshots.map((snapshot) => snapshot.fileName)).toEqual(["0001.xcf", "0002.xcf"]);
    expect(snapshots.map((snapshot) => snapshot.label)).toEqual(["first edit", "second edit"]);
    expect(readFileSync(snapshots[0].path)).toEqual(original);
    expect(readFileSync(snapshots[1].path)).toEqual(v2);
    expect(store.readWorkingCopy("snap-1")).toEqual(v3);
    expect(store.readOriginalCopy("snap-1")).toEqual(original);

    const firstUndo = store.undo("snap-1", 1);
    expect(firstUndo.restoredSnapshot.id).toBe("0002");
    expect(firstUndo.preRestoreSnapshot.id).toBe("0003");
    expect(readFileSync(firstUndo.preRestoreSnapshot.path)).toEqual(v3);
    expect(store.readWorkingCopy("snap-1")).toEqual(v2);
    const secondUndo = store.undo("snap-1", 3);
    expect(secondUndo.restoredSnapshot.id).toBe("0001");
    expect(secondUndo.preRestoreSnapshot.id).toBe("0004");
    expect(readFileSync(secondUndo.preRestoreSnapshot.path)).toEqual(v2);
    expect(store.readWorkingCopy("snap-1")).toEqual(original);
    expect(() => store.undo("snap-1", 0)).toThrow(/positive integer/);
    expect(() => store.undo("snap-1", 5)).toThrow(/Cannot undo 5/);

    const restored3 = store.restore("snap-1", "0003");
    expect(restored3.restoredSnapshot.id).toBe("0003");
    expect(restored3.preRestoreSnapshot.id).toBe("0005");
    expect(readFileSync(restored3.preRestoreSnapshot.path)).toEqual(original);
    expect(store.readWorkingCopy("snap-1")).toEqual(v3);
    store.restore("0002");
    expect(store.readWorkingCopy("snap-1")).toEqual(v2);
    const latestRestore = store.restore("snap-1", "latest");
    expect(latestRestore.restoredSnapshot.id).toBe("0006");
    expect(readFileSync(latestRestore.preRestoreSnapshot.path)).toEqual(v2);
    expect(store.readWorkingCopy("snap-1")).toEqual(v3);
    store.restore("snap-1", "snapshot-1");
    expect(store.readWorkingCopy("snap-1")).toEqual(original);
    expect(() => store.restore("snap-1", "9999")).toThrow(/Snapshot not found/);

    const countBeforeNoSnap = store.listSnapshots("snap-1").length;
    const v4 = Buffer.from("XCF\x00-v4", "binary");
    commit("next-4.xcf", v4, { snapshot: false });
    expect(store.readWorkingCopy("snap-1")).toEqual(v4);
    expect(store.listSnapshots("snap-1")).toHaveLength(countBeforeNoSnap);
    store.undo(1);
    expect(store.readWorkingCopy("snap-1")).toEqual(v3);
    expect(store.listSnapshots()[0].id).toBe("0001");
    expect(() => new SessionStore(root).listSnapshots()).toThrow(/no session is active|provide a session id/i);
  });
  it("saves atomically inside the workspace with POSIX relativePath and blocks escapes", () => {
    const root = makeTempDir("oc-gimp-ws-");
    const canonicalRoot = realpathSync(root);
    const store = new SessionStore(root);
    const content = Buffer.from([0x78, 0x63, 0x66, 0x00, 0x01, 0xff]);
    store.createSession({ id: "save-1", title: "Save", initialBuffer: content });
    const saved = store.save("save-1", "exports/final.xcf");
    expect(saved.relativePath).toBe("exports/final.xcf");
    expect(saved.path).toBe(path.join(canonicalRoot, "exports", "final.xcf"));
    expect(saved.sizeBytes).toBe(content.length);
    expect(readFileSync(saved.path)).toEqual(content);
    expect(saved.session.savedPath).toBe("exports/final.xcf");
    expect(store.getSession("save-1").savedPath).toBe("exports/final.xcf");
    expect(readdirSync(path.join(root, "exports"))).toEqual(["final.xcf"]);

    const updated = Buffer.from([0x78, 0x63, 0x66, 0x00, 0x02]);
    const temp = path.join(store.getSession("save-1").sessionDir, "next-save.xcf");
    writeFileSync(temp, updated);
    store.commitWorkingFile("save-1", temp, { snapshot: false });
    const resaved = store.save("save-1");
    expect(resaved.path).toBe(saved.path);
    expect(resaved.relativePath).toBe("exports/final.xcf");
    expect(store.getSession("save-1").savedPath).toBe("exports/final.xcf");
    expect(readFileSync(saved.path)).toEqual(updated);

    for (const blocked of ["../escape.xcf", path.join(root, "..", "escape.xcf"), ".git/config.xcf", ".oc-gimp/sessions/save-1/hack.xcf"]) {
      expect(() => store.save("save-1", blocked)).toThrow(WorkspacePathError);
    }
    expect(existsSync(path.join(root, "..", "escape.xcf"))).toBe(false);
    expect(() => store.save("save-1", "bad\0name.xcf")).toThrow(/NUL bytes/);
    expect(() => store.save("save-1", "exports/final.png")).toThrow(/must use the \.xcf extension/);
    mkdirSync(path.join(root, "folder"), { recursive: true });
    expect(() => store.save("save-1", "folder")).toThrow(/directory/);
  });
});
