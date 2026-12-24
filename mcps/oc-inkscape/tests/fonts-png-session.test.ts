import {
  existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { deflateSync } from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";
import {
  GERMAN_REQUIRED_CHARS, LATIN_EXT_REQUIRED_CHARS, NAMED_GLYPH_SETS, TURKISH_REQUIRED_CHARS,
  checkGlyphCoverage, findFontFamily, parseFontBuffer, parseFontFile,
} from "../src/fonts-cmap";
import {
  PNG_SIGNATURE, PREVIEW_GUIDES_GROUP_ID, buildPreviewOverlaySvg, inspectPngBuffer,
} from "../src/png-inspect";
import {
  SessionStore, WorkspacePathError, resolveSafeOutputPath, resolveWorkspacePath,
} from "../src/session-store";

function utf16be(text: string): Buffer {
  const out = Buffer.alloc(text.length * 2);
  for (let index = 0; index < text.length; index += 1) {
    out.writeUInt16BE(text.charCodeAt(index), index * 2);
  }
  return out;
}
function buildNameTable(family: string, subfamily: string, fullName: string, postScriptName: string): Buffer {
  const entries = [
    { id: 1, bytes: utf16be(family) },
    { id: 2, bytes: utf16be(subfamily) },
    { id: 4, bytes: utf16be(fullName) },
    { id: 6, bytes: utf16be(postScriptName) },
  ];
  const headerSize = 6 + entries.length * 12;
  const total = headerSize + entries.reduce((sum, entry) => sum + entry.bytes.length, 0);
  const table = Buffer.alloc(total);
  table.writeUInt16BE(0, 0);
  table.writeUInt16BE(entries.length, 2);
  table.writeUInt16BE(headerSize, 4);
  let stringOffset = 0;
  entries.forEach((entry, index) => {
    const record = 6 + index * 12;
    table.writeUInt16BE(3, record); // Windows platform
    table.writeUInt16BE(1, record + 2);
    table.writeUInt16BE(0x0409, record + 4); // en-US
    table.writeUInt16BE(entry.id, record + 6);
    table.writeUInt16BE(entry.bytes.length, record + 8);
    table.writeUInt16BE(stringOffset, record + 10);
    entry.bytes.copy(table, headerSize + stringOffset);
    stringOffset += entry.bytes.length;
  });
  return table;
}
function buildFormat4Subtable(chars: string): Buffer {
  const points = Array.from(new Set(Array.from(chars).map((char) => char.codePointAt(0) ?? 0)))
    .filter((codePoint) => codePoint > 0 && codePoint < 0xffff)
    .sort((a, b) => a - b);
  const segments: Array<{ start: number; end: number; delta: number }> = [];
  for (const codePoint of points) {
    const last = segments[segments.length - 1];
    if (last && codePoint === last.end + 1) last.end = codePoint;
    else segments.push({ start: codePoint, end: codePoint, delta: 0 });
  }
  segments.push({ start: 0xffff, end: 0xffff, delta: 1 });
  const segCount = segments.length;
  const endCodes = 14;
  const startCodes = 16 + segCount * 2;
  const idDeltas = startCodes + segCount * 2;
  const idRangeOffsets = idDeltas + segCount * 2;
  const length = idRangeOffsets + segCount * 2;
  const sub = Buffer.alloc(length);
  const power = Math.floor(Math.log2(segCount));
  const searchRange = 2 * (1 << power);
  sub.writeUInt16BE(4, 0);
  sub.writeUInt16BE(length, 2);
  sub.writeUInt16BE(segCount * 2, 6);
  sub.writeUInt16BE(searchRange, 8);
  sub.writeUInt16BE(power, 10);
  sub.writeUInt16BE(segCount * 2 - searchRange, 12);
  segments.forEach((segment, index) => {
    sub.writeUInt16BE(segment.end, endCodes + index * 2);
    sub.writeUInt16BE(segment.start, startCodes + index * 2);
    sub.writeInt16BE(segment.delta, idDeltas + index * 2);
    sub.writeUInt16BE(0, idRangeOffsets + index * 2);
  });
  return sub;
}
function buildCmapTable(chars: string): Buffer {
  const sub = buildFormat4Subtable(chars);
  const table = Buffer.alloc(12 + sub.length);
  table.writeUInt16BE(0, 0);
  table.writeUInt16BE(1, 2);
  table.writeUInt16BE(3, 4); // Windows platform
  table.writeUInt16BE(1, 6); // Unicode BMP encoding
  table.writeUInt32BE(12, 8);
  sub.copy(table, 12);
  return table;
}
function buildTtf(chars: string, family = "Test Sans"): Buffer {
  const maxp = Buffer.alloc(6);
  maxp.writeUInt32BE(0x00005000, 0);
  maxp.writeUInt16BE(4, 4);
  const tables = [
    { tag: "cmap", data: buildCmapTable(chars) },
    { tag: "maxp", data: maxp },
    { tag: "name", data: buildNameTable(family, "Regular", `${family} Regular`, `${family.replace(/\s+/g, "")}-Regular`) },
  ];
  let offset = 12 + tables.length * 16;
  const records = tables.map((table) => {
    const record = { ...table, offset };
    offset += table.data.length;
    while (offset % 4 !== 0) offset += 1;
    return record;
  });
  const font = Buffer.alloc(offset);
  font.writeUInt32BE(0x00010000, 0);
  font.writeUInt16BE(records.length, 4);
  records.forEach((record, index) => {
    const entry = 12 + index * 16;
    font.write(record.tag, entry, 4, "ascii");
    font.writeUInt32BE(record.offset, entry + 8);
    font.writeUInt32BE(record.data.length, entry + 12);
    record.data.copy(font, record.offset);
  });
  return font;
}

function buildTtc(chars: string, family: string): Buffer {
  const face = buildTtf(chars, family), faceOffset = 16, collection = Buffer.alloc(faceOffset + face.length);
  collection.write("ttcf", 0, 4, "ascii");
  collection.writeUInt32BE(0x00010000, 4); collection.writeUInt32BE(1, 8); collection.writeUInt32BE(faceOffset, 12);
  face.copy(collection, faceOffset);
  const tableCount = face.readUInt16BE(4);
  for (let index = 0; index < tableCount; index += 1) {
    const record = faceOffset + 12 + index * 16;
    collection.writeUInt32BE(collection.readUInt32BE(record + 8) + faceOffset, record + 8);
  }
  return collection;
}
function crc32(data: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ ((crc & 1) !== 0 ? 0xedb88320 : 0);
    }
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
function makePng(width: number, height: number, colorType: 0 | 2 | 4 | 6, raw: Buffer): Buffer {
  const bytesPerPixel = colorType === 6 ? 4 : colorType === 2 ? 3 : colorType === 4 ? 2 : 1;
  const rowBytes = width * bytesPerPixel;
  const scanlines = Buffer.alloc(height * (rowBytes + 1));
  for (let row = 0; row < height; row += 1) {
    scanlines[row * (rowBytes + 1)] = 0; // filter type None
    raw.copy(scanlines, row * (rowBytes + 1) + 1, row * rowBytes, (row + 1) * rowBytes);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = colorType;
  return Buffer.concat([
    Buffer.from([...PNG_SIGNATURE]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", deflateSync(scanlines)),
    pngChunk("IEND", Buffer.alloc(0)),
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

  it("reports missing ẞ accurately and 100% coverage when present", () => {
    const incomplete = parseFontBuffer(
      buildTtf(Array.from(GERMAN_REQUIRED_CHARS).filter((char) => char !== "ẞ").join("")),
      "/fonts/NoCapitalSharpS.ttf",
    );
    const missing = checkGlyphCoverage(incomplete, "german");
    expect(missing.text).toBe(GERMAN_REQUIRED_CHARS);
    expect(missing.missing).toEqual(["ẞ"]);
    expect(missing.missingCodePoints).toEqual([0x1e9e]);
    expect(missing.total).toBe(13);
    expect(missing.covered).toBe(12);
    expect(missing.coverage).toBeCloseTo(12 / 13);
    expect(missing.complete).toBe(false);
    expect(missing.ok).toBe(false);
    expect(missing.fontPath).toBe("/fonts/NoCapitalSharpS.ttf");
    expect(missing.fontFamily).toBe("Test Sans");

    const full = parseFontBuffer(buildTtf(LATIN_EXT_REQUIRED_CHARS), "/fonts/Full.ttf");
    for (const setName of ["german", "turkish", "latin_ext"] as const) {
      const result = checkGlyphCoverage(full, setName);
      expect(result).toMatchObject({ complete: true, ok: true, coverage: 1, missing: [], missingCodePoints: [] });
      expect(result.text).toBe(NAMED_GLYPH_SETS[setName]);
    }
    expect(checkGlyphCoverage(full, "ää")).toMatchObject({ total: 1, covered: 1, coverage: 1, complete: true });
    expect(checkGlyphCoverage(full, "ẞ")).toMatchObject({ total: 1, covered: 1, complete: true });
  });

  it("exposes the required German, Turkish, and pan-European latin_ext sets", () => {
    expect(GERMAN_REQUIRED_CHARS).toBe("äöüÄÖÜßẞ„“€–\u00A0");
    expect(TURKISH_REQUIRED_CHARS).toBe("ğüşöçıİĞÜŞÖÇ");
    expect(LATIN_EXT_REQUIRED_CHARS).toContain("ẞ");
    expect(LATIN_EXT_REQUIRED_CHARS).toContain("İ");
    expect(LATIN_EXT_REQUIRED_CHARS).toContain("€");
    expect(LATIN_EXT_REQUIRED_CHARS).toContain("«");
    expect(NAMED_GLYPH_SETS).toEqual({
      german: GERMAN_REQUIRED_CHARS, turkish: TURKISH_REQUIRED_CHARS, latin_ext: LATIN_EXT_REQUIRED_CHARS,
    });
  });

  it("rejects truncated or unsupported font buffers", () => {
    expect(() => parseFontBuffer(Buffer.from([0, 1, 0]), "/fonts/bad.ttf")).toThrow(/truncated/i);
    const unsupported = Buffer.alloc(12);
    unsupported.writeUInt32BE(0x01020304, 0);
    unsupported.writeUInt16BE(1, 4);
    expect(() => parseFontBuffer(unsupported, "/fonts/bad.ttf")).toThrow(/Unsupported sfnt scalar type/);
  });

  it("parses sparse font files and TTC collections from capped table slices", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "oc-inkscape-font-"));
    try {
      const ttfPath = path.join(dir, "Sparse.ttf"), ttcPath = path.join(dir, "Collection.ttc");
      const ttf = buildTtf(LATIN_EXT_REQUIRED_CHARS, "Sparse Sans"), ttc = buildTtc(GERMAN_REQUIRED_CHARS, "Collection Sans");
      writeFileSync(ttfPath, ttf); writeFileSync(ttcPath, ttc);
      const parsedTtf = parseFontFile(ttfPath);
      expect(parsedTtf).toMatchObject({ family: "Sparse Sans", glyphCount: 4, sizeBytes: ttf.length, format: "truetype" });
      expect(parsedTtf.ranges).toEqual(parseFontBuffer(ttf, ttfPath).ranges);
      const parsedTtc = parseFontFile(ttcPath);
      expect(parsedTtc).toMatchObject({ family: "Collection Sans", format: "collection", sizeBytes: ttc.length });
      expect(parsedTtc.faces).toHaveLength(1);
      expect(parsedTtc.faces[0].ranges).toEqual(parseFontBuffer(ttc, ttcPath).faces[0].ranges);
      expect(checkGlyphCoverage(parsedTtf, "latin_ext").complete).toBe(true);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});

describe("png-inspect", () => {
  it("classifies all-white, colorful, and transparent PNG buffers", () => {
    const white = makePng(8, 8, 2, Buffer.alloc(8 * 8 * 3, 255));
    const whiteInfo = inspectPngBuffer(white);
    expect(whiteInfo).toMatchObject({ width: 8, height: 8, bitDepth: 8, colorType: 2, allBlank: true, sizeBytes: white.length });
    expect(whiteInfo.nearWhiteRatio).toBeGreaterThanOrEqual(0.95);
    expect(whiteInfo.nearWhiteRatio).toBe(1);

    const colors = Buffer.alloc(8 * 8 * 3);
    for (let y = 0; y < 8; y += 1) {
      for (let x = 0; x < 8; x += 1) {
        const index = (y * 8 + x) * 3;
        colors[index] = 20 + x * 30;
        colors[index + 1] = 200 - y * 20;
        colors[index + 2] = 40 + ((x + y) % 3) * 80;
      }
    }
    const colorfulInfo = inspectPngBuffer(makePng(8, 8, 2, colors));
    expect(colorfulInfo.allBlank).toBe(false);
    expect(colorfulInfo.nearWhiteRatio).toBeLessThan(0.1);

    const transparentRaw = Buffer.alloc(8 * 8 * 4);
    for (let index = 0; index < transparentRaw.length; index += 4) {
      transparentRaw[index] = 255; transparentRaw[index + 1] = 255;
      transparentRaw[index + 2] = 255; transparentRaw[index + 3] = 0;
    }
    const transparentInfo = inspectPngBuffer(makePng(8, 8, 6, transparentRaw));
    expect(transparentInfo).toMatchObject({ width: 8, height: 8, colorType: 6, allBlank: true, nearWhiteRatio: 0 });
  });

  it("rejects malformed PNG buffers", () => {
    expect(() => inspectPngBuffer(Buffer.from("not a png"))).toThrow(/Invalid PNG signature/);
    const badDepth = makePng(2, 2, 2, Buffer.alloc(2 * 2 * 3, 255));
    badDepth[24] = 16;
    expect(() => inspectPngBuffer(badDepth)).toThrow(/bit depth/);
  });

  it("builds grid and ig_story_9x16 safe-zone preview overlays", () => {
    const story = buildPreviewOverlaySvg(1080, 1920, "0 0 1080 1920", { grid: true, safeZone: true });
    expect(story).toContain(`<g id="${PREVIEW_GUIDES_GROUP_ID}" pointer-events="none"`);
    expect(story).toContain('data-grid="major"');
    expect(story).toContain('data-grid="minor"');
    expect(story).toContain('data-oc-zone="story-top-250" x="0" y="0" width="1080" height="250"');
    expect(story).toContain('data-oc-zone="story-bottom-380" x="0" y="1540" width="1080" height="380"');
    expect(story).toContain('data-oc-zone="story-right-140" x="940" y="0" width="140" height="1920"');
    expect(story).toContain("Top UI zone: 250px");
    expect(story).toContain("Right action rail: 140px");

    const scaled = buildPreviewOverlaySvg(540, 960, { x: 10, y: 20, width: 1080, height: 1920 }, { safeZone: true });
    expect(scaled).toContain('data-oc-zone="story-top-250" x="10" y="20" width="1080" height="500"');
    expect(scaled).toContain('data-oc-zone="story-right-140" x="810" y="20" width="280" height="1920"');

    const margin = buildPreviewOverlaySvg(1080, 1350, { x: 0, y: 0, width: 1080, height: 1350 }, { safeZone: "ig_post_4x5" });
    expect(margin).not.toContain("data-grid=");
    expect(margin).toContain('data-oc-zone="safe-margin-5pct"');
    expect(margin).toContain("5% safe margin (ig_post_4x5)");
    expect(() => buildPreviewOverlaySvg(0, 100, "0 0 1 1")).toThrow(/positive width and height/);
  });
});

describe("session-store", () => {
  const roots: string[] = [];
  function makeWorkspace(): string {
    const dir = mkdtempSync(path.join(tmpdir(), "oc-inkscape-ws-"));
    roots.push(dir);
    return dir;
  }
  afterEach(() => {
    for (const dir of roots.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  it("resolves paths inside the workspace and blocks traversal", () => {
    const root = makeWorkspace(), canonicalRoot = realpathSync(root);
    const resolved = resolveWorkspacePath(root, "designs/final logo.svg");
    expect(resolved.absolutePath).toBe(path.join(canonicalRoot, "designs", "final logo.svg"));
    expect(resolved.relativePath).toBe(path.join("designs", "final logo.svg"));
    expect(() => resolveWorkspacePath(root, "../outside.svg")).toThrow(WorkspacePathError);
    expect(() => resolveWorkspacePath(root, path.join(root, "..", "outside.svg"))).toThrow(WorkspacePathError);
    expect(() => resolveWorkspacePath(root, "bad\0name.svg")).toThrow(/NUL bytes/);
    expect(() => new SessionStore(root, { sessionsDir: "../other" })).toThrow(WorkspacePathError);
    expect(() => new SessionStore("   ")).toThrow(/non-empty workspace root/);
  });

  it("creates sessions with an immutable original.svg and persisted metadata", () => {
    const root = makeWorkspace(), canonicalRoot = realpathSync(root);
    const store = new SessionStore(root, { now: () => new Date("2026-01-02T03:04:05.000Z") });
    const original = "<svg xmlns=\"http://www.w3.org/2000/svg\"><rect id=\"a\"/></svg>";
    const session = store.createSession({ id: "demo-1", title: "Demo", svg: original });
    expect(session).toMatchObject({
      id: "demo-1", title: "Demo", workspaceRoot: canonicalRoot, snapshotCount: 0,
      originalPath: path.join(canonicalRoot, ".oc-inkscape", "sessions", "demo-1", "original.svg"),
      workingPath: path.join(canonicalRoot, ".oc-inkscape", "sessions", "demo-1", "working.svg"),
      createdAt: "2026-01-02T03:04:05.000Z",
    });
    expect(readFileSync(session.originalPath, "utf8")).toBe(original);
    expect(readFileSync(session.workingPath, "utf8")).toBe(original);
    expect(existsSync(path.join(session.sessionDir, "session.json"))).toBe(true);
    if (process.platform !== "win32") expect(statSync(session.originalPath).mode & 0o222).toBe(0);
    expect(() => store.createSession({ id: "demo-1", svg: "x" })).toThrow(/already exists/);
    expect(() => store.getSession("../escape")).toThrow(/Invalid session id/);
    expect(() => store.getSession("missing")).toThrow(/Session not found/);
    store.writeWorkingCopy("demo-1", "<svg>mutated</svg>");
    expect(readFileSync(session.originalPath, "utf8")).toBe(original);
    expect(store.readWorkingCopy("demo-1")).toBe("<svg>mutated</svg>");
    expect(store.listSessions().map((entry) => entry.id)).toEqual(["demo-1"]);
  });

  it("records numbered snapshots and supports undo and restore", () => {
    const root = makeWorkspace();
    const store = new SessionStore(root);
    store.createSession({ id: "snap-1", svg: "v1" });
    store.writeWorkingCopy("snap-1", "v2", { label: "first edit" });
    store.writeWorkingCopy("snap-1", "v3", { label: "second edit" });
    const snapshots = store.listSnapshots("snap-1");
    expect(snapshots.map((snapshot) => snapshot.id)).toEqual(["0001", "0002"]);
    expect(snapshots.map((snapshot) => snapshot.fileName)).toEqual(["0001.svg", "0002.svg"]);
    expect(snapshots.map((snapshot) => snapshot.label)).toEqual(["first edit", "second edit"]);
    expect(readFileSync(snapshots[0].path, "utf8")).toBe("v1");
    expect(readFileSync(snapshots[1].path, "utf8")).toBe("v2");
    expect(store.readWorkingCopy("snap-1")).toBe("v3");

    const firstUndo = store.undo("snap-1", 1);
    expect(firstUndo.restoredSnapshot.id).toBe("0002");
    expect(firstUndo.preRestoreSnapshot.id).toBe("0003");
    expect(readFileSync(firstUndo.preRestoreSnapshot.path, "utf8")).toBe("v3");
    expect(store.readWorkingCopy("snap-1")).toBe("v2");
    const secondUndo = store.undo("snap-1", 3);
    expect(secondUndo.restoredSnapshot.id).toBe("0001");
    expect(secondUndo.preRestoreSnapshot.id).toBe("0004");
    expect(store.readWorkingCopy("snap-1")).toBe("v1");
    expect(() => store.undo("snap-1", 0)).toThrow(/positive integer/);
    expect(() => store.undo("snap-1", 5)).toThrow(/Cannot undo 5/);

    store.restore("snap-1", "0003");
    expect(store.readWorkingCopy("snap-1")).toBe("v3");
    store.restore("0002");
    expect(store.readWorkingCopy("snap-1")).toBe("v2");
    const latestRestore = store.restore("snap-1", "latest");
    expect(latestRestore.restoredSnapshot.id).toBe("0006");
    expect(store.readWorkingCopy("snap-1")).toBe("v3");
    store.restore("snap-1", "snapshot-1");
    expect(store.readWorkingCopy("snap-1")).toBe("v1");
    expect(() => store.restore("snap-1", "9999")).toThrow(/Snapshot not found/);

    const countBeforeNoSnap = store.listSnapshots("snap-1").length;
    store.writeWorkingCopy("snap-1", "v4", { snapshot: false });
    expect(store.readWorkingCopy("snap-1")).toBe("v4");
    expect(store.listSnapshots("snap-1")).toHaveLength(countBeforeNoSnap);
    store.undo(1);
    expect(store.readWorkingCopy("snap-1")).toBe("v3");
    expect(store.listSnapshots()[0].id).toBe("0001");
    expect(() => new SessionStore(root).listSnapshots()).toThrow(/no session is active/i);
  });

  it("saves atomically inside the workspace and blocks escapes", () => {
    const root = makeWorkspace(), canonicalRoot = realpathSync(root);
    const store = new SessionStore(root);
    store.createSession({ id: "save-1", svg: "<svg>save v1</svg>" });
    const saved = store.save("save-1", "exports/final.svg");
    expect(saved.relativePath).toBe("exports/final.svg");
    expect(saved.path).toBe(path.join(canonicalRoot, "exports", "final.svg"));
    expect(saved.sizeBytes).toBe(Buffer.byteLength("<svg>save v1</svg>", "utf8"));
    expect(readFileSync(saved.path, "utf8")).toBe("<svg>save v1</svg>");
    expect(readdirSync(path.join(root, "exports"))).toEqual(["final.svg"]);
    expect(store.getSession("save-1").savedPath).toBe("exports/final.svg");

    store.writeWorkingCopy("save-1", "<svg>save v2</svg>");
    const resaved = store.save("save-1");
    expect(resaved.path).toBe(saved.path);
    expect(readFileSync(saved.path, "utf8")).toBe("<svg>save v2</svg>");
    expect(() => store.save("save-1", "../escape.svg")).toThrow(WorkspacePathError);
    expect(() => store.save("save-1", path.join(root, "..", "escape.svg"))).toThrow(WorkspacePathError);
    expect(() => store.save("save-1", ".oc-inkscape/sessions/save-1/hack.svg")).toThrow(/internal session storage/);
    expect(() => store.save("save-1", ".git/config")).toThrow(/\.git/i);
    mkdirSync(path.join(root, "folder"), { recursive: true });
    expect(() => store.save("save-1", "folder")).toThrow(/directory/);
  });

  it("canonicalizes symlinked workspace roots for sessions, saves, and exports", () => {
    const base = makeWorkspace(), realRoot = path.join(base, "real-workspace"), linkedRoot = path.join(base, "linked-workspace");
    mkdirSync(realRoot, { recursive: true });
    let supported = true;
    try { symlinkSync(realRoot, linkedRoot, process.platform === "win32" ? "junction" : "dir"); } catch { supported = false; }
    if (!supported) return;
    const canonicalRoot = realpathSync(realRoot);
    const resolved = resolveWorkspacePath(linkedRoot, "nested/story.svg");
    expect(resolved).toMatchObject({
      absolutePath: path.join(canonicalRoot, "nested", "story.svg"), relativePath: path.join("nested", "story.svg"),
    });
    const absolute = resolveWorkspacePath(linkedRoot, path.join(linkedRoot, "nested", "story.svg"));
    expect(absolute).toMatchObject({
      absolutePath: path.join(canonicalRoot, "nested", "story.svg"), relativePath: path.join("nested", "story.svg"),
    });
    const directOutput = resolveSafeOutputPath(
      linkedRoot, path.join(linkedRoot, ".oc-inkscape", "sessions"), "exports/direct.png",
    );
    expect(directOutput).toEqual({
      absolutePath: path.join(canonicalRoot, "exports", "direct.png"), relativePath: path.join("exports", "direct.png"),
    });
    const store = new SessionStore(linkedRoot);
    expect(store.workspaceRoot).toBe(canonicalRoot);
    expect(store.sessionsDir).toBe(path.join(canonicalRoot, ".oc-inkscape", "sessions"));
    const session = store.createSession({ id: "symlink-1", svg: "<svg>linked</svg>" });
    expect(session.workspaceRoot).toBe(canonicalRoot);
    const saved = store.save("symlink-1", "exports/story.svg");
    expect(saved).toMatchObject({
      relativePath: "exports/story.svg", path: path.join(canonicalRoot, "exports", "story.svg"),
    });
    expect(store.getSession("symlink-1").savedPath).toBe("exports/story.svg");
    expect(readFileSync(path.join(canonicalRoot, "exports", "story.svg"), "utf8")).toBe("<svg>linked</svg>");
  });
});
