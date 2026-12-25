import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { discoverSystemFonts, FONT_DISCOVERY_CACHE_TTL_MS, findFontFamily, parseFontBuffer, parseFontFileFaces } from "../src/fonts-cmap";
import { findInstalledFont } from "../src/tools-runtime";
import type { FontFaceRecord } from "../src/types";

const font = (family: string, overrides: Partial<FontFaceRecord> = {}): FontFaceRecord => ({
  path: `/fonts/${family}.ttf`, filePath: `/fonts/${family}.ttf`, fileName: `${family}.ttf`,
  format: "truetype", family, subfamily: "Regular", fullName: `${family} Regular`,
  postScriptName: `${family.replace(/\s+/g, "")}-Regular`, glyphCount: 12, sizeBytes: 100,
  faceIndex: 0, ranges: [{ start: 0x20, end: 0x7e }], ...overrides,
});
function u16(value: number): Buffer { const b = Buffer.alloc(2); b.writeUInt16BE(value, 0); return b; }
function u32(value: number): Buffer { const b = Buffer.alloc(4); b.writeUInt32BE(value >>> 0, 0); return b; }
function tableDirectory(tables: Array<{ tag: string; body: Buffer }>): Buffer {
  const header = Buffer.alloc(12);
  header.writeUInt32BE(0x00010000, 0); header.writeUInt16BE(tables.length, 4);
  let offset = 12 + tables.length * 16;
  const records: Buffer[] = [], bodies: Buffer[] = [];
  for (const table of tables) {
    const record = Buffer.alloc(16);
    record.write(table.tag, 0, 4, "ascii"); record.writeUInt32BE(0, 4);
    record.writeUInt32BE(offset, 8); record.writeUInt32BE(table.body.length, 12);
    records.push(record, bodyPad(table.body));
    offset += bodyPad(table.body).length;
  }
  return Buffer.concat([header, ...records, ...bodies]);
}
function bodyPad(body: Buffer): Buffer {
  return Buffer.concat([body, Buffer.alloc((4 - (body.length % 4)) % 4)]);
}
function makeFormat12Font(glyphCount: number, groups: Array<[number, number, number]>): Buffer {
  const nameTable = Buffer.concat([u16(0), u16(0), u16(6)]);
  const maxpTable = Buffer.concat([u32(0x00010000), u16(glyphCount)]);
  const header = Buffer.concat([u16(0), u16(1), u16(3), u16(10), u32(12)]);
  const subtable = Buffer.concat([
    u16(12), u16(0), u32(16 + groups.length * 12), u32(0), u32(groups.length),
    ...groups.flatMap(([start, end, glyph]) => [u32(start), u32(end), u32(glyph)]),
  ]);
  const cmapTable = Buffer.concat([header, subtable]);
  // Rebuild cleanly: directory records need table bodies at absolute offsets.
  const tables = [{ tag: "name", body: nameTable }, { tag: "maxp", body: maxpTable }, { tag: "cmap", body: cmapTable }];
  let offset = 12 + tables.length * 16;
  const records: Buffer[] = [], bodies: Buffer[] = [];
  for (const table of tables) {
    const record = Buffer.alloc(16), padded = bodyPad(table.body);
    record.write(table.tag, 0, 4, "ascii"); record.writeUInt32BE(0, 4);
    record.writeUInt32BE(offset, 8); record.writeUInt32BE(table.body.length, 12);
    records.push(record); bodies.push(padded); offset += padded.length;
  }
  const headerBytes = Buffer.alloc(12);
  headerBytes.writeUInt32BE(0x00010000, 0); headerBytes.writeUInt16BE(tables.length, 4);
  return Buffer.concat([headerBytes, ...records, ...bodies]);
}
describe("font hardening", () => {
  it("bounds cmap format 12 groups and ranges by maxp glyphCount", () => {
    const buffer = makeFormat12Font(2, [[0x100, 0x10ffff, 1], [0x200, 0x200, 1], [0x300, 0x300, 1]]);
    const parsed = parseFontBuffer(buffer, "/fonts/bounded.ttf");
    expect(parsed.glyphCount).toBe(2);
    expect(parsed.ranges).toEqual([{ start: 0x100, end: 0x100 }, { start: 0x200, end: 0x200 }]);
  });
  it("supports comma-separated fallback font lists in order", () => {
    const fonts = [font("Arial"), font("Brand Sans")];
    expect(findFontFamily(fonts, 'Missing Face, "Brand Sans", sans-serif')?.family).toBe("Brand Sans");
    expect(findInstalledFont(fonts, "Missing, Arial, Brand Sans")?.family).toBe("Arial");
    expect(findInstalledFont(fonts, "Missing Face, Brand Sans Regular")?.fullName).toBe("Brand Sans Regular");
  });
  it("parses font files through targeted header/table slice reads", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "oc-krita-font-"));
    try {
      const buffer = makeFormat12Font(2, [[0x100, 0x10ffff, 1], [0x200, 0x200, 1], [0x300, 0x300, 1]]);
      const file = path.join(dir, "bounded.ttf");
      writeFileSync(file, buffer);
      const fromFile = parseFontFileFaces(file);
      expect(fromFile).toEqual([parseFontBuffer(buffer, file)]);
      expect(fromFile[0].sizeBytes).toBe(buffer.length);
      const padded = path.join(dir, "padded.ttf");
      writeFileSync(padded, Buffer.concat([buffer, Buffer.alloc(1024 * 1024)]));
      expect(parseFontFileFaces(padded)[0]).toMatchObject({ ranges: [{ start: 0x100, end: 0x100 }, { start: 0x200, end: 0x200 }] });
      const truncated = path.join(dir, "truncated.ttf");
      writeFileSync(truncated, Buffer.from([0x00, 0x01, 0x00, 0x00, 0x00]));
      expect(() => parseFontFileFaces(truncated)).toThrow(/truncated|Malformed/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
  it("discovers $XDG_DATA_HOME/fonts on Linux and expires cached system font lists after the TTL", () => {
    if (process.platform !== "linux") return;
    const previous = process.env.XDG_DATA_HOME;
    const xdg = mkdtempSync(path.join(tmpdir(), "oc-krita-xdg-fonts-"));
    try {
      const fontsDir = path.join(xdg, "fonts"), nestedDir = path.join(fontsDir, "nested");
      const ocStudioDir = path.join(fontsDir, "oc-studio");
      mkdirSync(nestedDir, { recursive: true });
      mkdirSync(ocStudioDir, { recursive: true });
      writeFileSync(path.join(nestedDir, "a.ttf"), Buffer.from([1]));
      process.env.XDG_DATA_HOME = xdg;
      const originalNow = Date.now;
      let now = 2_000_000;
      Date.now = () => now;
      try {
        const initial = discoverSystemFonts([], { forceRefresh: true });
        expect(initial.some((font) => font.filePath === path.join(nestedDir, "a.ttf"))).toBe(true);
        writeFileSync(path.join(nestedDir, "b.ttf"), Buffer.from([2]));
        const cached = discoverSystemFonts([]);
        expect(cached.some((font) => font.filePath === path.join(nestedDir, "b.ttf"))).toBe(false);
        now += FONT_DISCOVERY_CACHE_TTL_MS + 1;
        const expired = discoverSystemFonts([]);
        expect(expired.some((font) => font.filePath === path.join(nestedDir, "b.ttf"))).toBe(true);
        writeFileSync(path.join(ocStudioDir, "c.ttf"), Buffer.from([3]));
        const ocStudioDiscovered = discoverSystemFonts([]);
        expect(ocStudioDiscovered.some((font) => font.filePath === path.join(ocStudioDir, "c.ttf"))).toBe(true);
      } finally {
        Date.now = originalNow;
      }
    } finally {
      if (previous === undefined) delete process.env.XDG_DATA_HOME; else process.env.XDG_DATA_HOME = previous;
      rmSync(xdg, { recursive: true, force: true });
    }
  });
  it("fails closed when SFNT name or cmap tables exceed their slice caps", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "oc-krita-font-cap-"));
    try {
      const cases: Array<[string, number]> = [["name", 4 * 1024 * 1024 + 1], ["cmap", 16 * 1024 * 1024 + 1]];
      for (const [tag, length] of cases) {
        const body = Buffer.alloc(length);
        body.writeUInt16BE(0, 0); body.writeUInt16BE(0, 2);
        if (tag === "name") body.writeUInt16BE(6, 4);
        const buffer = tableDirectory([{ tag, body }]);
        expect(() => parseFontBuffer(buffer, `/fonts/${tag}-oversize.ttf`)).toThrow(/exceeds the \d+-byte limit/);
        const file = path.join(dir, `${tag}-oversize.ttf`);
        writeFileSync(file, buffer);
        expect(() => parseFontFileFaces(file)).toThrow(/exceeds the \d+-byte limit/);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
