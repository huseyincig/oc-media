import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  DEFAULT_CONFIG,
  MAX_WEIGHTS_PER_INSTALL,
  OC_FONTS_TOOL_NAME,
  assertAllowedFontUrl,
  checkTextGlyphs,
  clearFontCatalogCache,
  detectRequiredSubsets,
  inspectFontBuffer,
  installGoogleFont,
  listLocalFonts,
  normalizeInstallWeights,
  registerFontsTool,
  resolveGoogleFontTtfUrls,
  resolveUserFontsDir,
  searchFontCatalog,
} from "../src/index.js";

const tempDirs: string[] = [];
function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "oc-fonts-test-"));
  tempDirs.push(dir);
  return dir;
}
afterEach(() => {
  clearFontCatalogCache();
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function utf16be(text: string): Buffer {
  const out = Buffer.alloc(text.length * 2);
  for (let i = 0; i < text.length; i += 1) out.writeUInt16BE(text.charCodeAt(i), i * 2);
  return out;
}

function buildMinimalTtf(chars: string, family = "Studio Sans", subfamily = "Regular"): Buffer {
  const entries = [
    [1, family],
    [2, subfamily],
  ].map(([id, text]) => ({ id: id as number, bytes: utf16be(text as string) }));
  const nameHeader = 6 + entries.length * 12;
  const name = Buffer.alloc(nameHeader + entries.reduce((sum, e) => sum + e.bytes.length, 0));
  name.writeUInt16BE(0, 0);
  name.writeUInt16BE(entries.length, 2);
  name.writeUInt16BE(nameHeader, 4);
  let strOff = 0;
  entries.forEach((entry, idx) => {
    const rec = 6 + idx * 12;
    name.writeUInt16BE(3, rec);
    name.writeUInt16BE(1, rec + 2);
    name.writeUInt16BE(0x0409, rec + 4);
    name.writeUInt16BE(entry.id, rec + 6);
    name.writeUInt16BE(entry.bytes.length, rec + 8);
    name.writeUInt16BE(strOff, rec + 10);
    entry.bytes.copy(name, nameHeader + strOff);
    strOff += entry.bytes.length;
  });

  const points = [...new Set(Array.from(chars).map((c) => c.codePointAt(0) ?? 0))]
    .filter((cp) => cp > 0 && cp < 0xffff)
    .sort((a, b) => a - b);
  const segs: Array<[number, number]> = [];
  for (const cp of points) {
    const last = segs[segs.length - 1];
    if (last && cp === last[1] + 1) last[1] = cp;
    else segs.push([cp, cp]);
  }
  segs.push([0xffff, 0xffff]);
  const count = segs.length;
  const sub = Buffer.alloc(16 + count * 8);
  sub.writeUInt16BE(4, 0);
  sub.writeUInt16BE(16 + count * 8, 2);
  sub.writeUInt16BE(count * 2, 6);
  const power = Math.floor(Math.log2(count));
  const searchRange = 2 * (1 << power);
  sub.writeUInt16BE(searchRange, 8);
  sub.writeUInt16BE(power, 10);
  sub.writeUInt16BE(count * 2 - searchRange, 12);
  segs.forEach(([start, end], i) => {
    sub.writeUInt16BE(end, 14 + i * 2);
    sub.writeUInt16BE(start, 16 + count * 2 + i * 2);
    sub.writeInt16BE(start === 0xffff ? 1 : 0, 16 + count * 4 + i * 2);
  });
  const cmap = Buffer.alloc(12 + sub.length);
  cmap.writeUInt16BE(0, 0);
  cmap.writeUInt16BE(1, 2);
  cmap.writeUInt16BE(3, 4);
  cmap.writeUInt16BE(1, 6);
  cmap.writeUInt32BE(12, 8);
  sub.copy(cmap, 12);

  const maxp = Buffer.alloc(6);
  maxp.writeUInt32BE(0x00005000, 0);
  maxp.writeUInt16BE(points.length + 1, 4);

  const tables = [
    { tag: "cmap", data: cmap },
    { tag: "maxp", data: maxp },
    { tag: "name", data: name },
  ];
  let offset = 12 + tables.length * 16;
  const records = tables.map((t) => {
    const r = { ...t, offset };
    offset += t.data.length;
    while (offset % 4 !== 0) offset += 1;
    return r;
  });
  const font = Buffer.alloc(offset);
  font.writeUInt32BE(0x00010000, 0);
  font.writeUInt16BE(records.length, 4);
  records.forEach((r, i) => {
    const rec = 12 + i * 16;
    font.write(r.tag, rec, 4, "ascii");
    font.writeUInt32BE(r.offset, rec + 8);
    font.writeUInt32BE(r.data.length, rec + 12);
    r.data.copy(font, r.offset);
  });
  return font;
}

describe("universal Unicode font cmap & script detection", () => {
  it("detects required Unicode scripts across Latin, Latin-Ext, Cyrillic, Greek, Arabic, and CJK", () => {
    expect(detectRequiredSubsets("Hello world")).toEqual(["latin"]);
    expect(detectRequiredSubsets("Café İstanbul Größe Łódź")).toEqual(["latin", "latin-ext"]);
    expect(detectRequiredSubsets("Привет мир")).toEqual(["cyrillic"]);
    expect(detectRequiredSubsets("Καλημέρα")).toEqual(["greek"]);
    expect(detectRequiredSubsets("مرحبا")).toEqual(["arabic"]);
    expect(detectRequiredSubsets("こんにちは")).toEqual(["japanese"]);
    expect(detectRequiredSubsets("안녕하세요")).toEqual(["korean"]);
  });

  it("validates SFNT binaries and checks arbitrary Unicode text glyphs", () => {
    expect(inspectFontBuffer(Buffer.from("<html>not a font</html>")).valid).toBe(false);
    const ttf = buildMinimalTtf("ABCabcçğıİöşüäöüßéñПривет", "Multi Sans", "Regular");
    const parsed = inspectFontBuffer(ttf);
    expect(parsed.valid).toBe(true);
    expect(parsed.family).toBe("Multi Sans");
    expect(checkTextGlyphs(parsed.codePoints, "ABC çğıİ äöüß éñ Привет").complete).toBe(true);
    const partial = checkTextGlyphs(parsed.codePoints, "ABC مرحبا");
    expect(partial.complete).toBe(false);
    expect(partial.missing.length).toBeGreaterThan(0);
  });
});

describe("font catalog security, search, bounded weights, and cross-OS paths", () => {
  it("enforces host allowlist and bounded weight caps", () => {
    expect(() => assertAllowedFontUrl("https://evil.example.com/font.ttf")).toThrow(/allowlisted/i);
    expect(() => assertAllowedFontUrl("http://fonts.gstatic.com/font.ttf")).toThrow(/allowlisted/i);
    expect(assertAllowedFontUrl("https://fonts.gstatic.com/s/test.ttf").hostname).toBe("fonts.gstatic.com");
    expect(normalizeInstallWeights(undefined)).toEqual([400, 700]);
    expect(normalizeInstallWeights([700, 400, 400])).toEqual([400, 700]);
    expect(() => normalizeInstallWeights([100, 200, 300, 400, 500])).toThrow(
      new RegExp(`At most ${MAX_WEIGHTS_PER_INSTALL} weights`),
    );
  });

  it("resolves user-level font directories for Linux, macOS, and Windows without admin paths", () => {
    expect(resolveUserFontsDir("linux", {}, "/home/alice")).toBe("/home/alice/.local/share/fonts/oc-media");
    expect(resolveUserFontsDir("darwin", {}, "/Users/alice")).toBe("/Users/alice/Library/Fonts/oc-media");
    expect(resolveUserFontsDir("win32", { LOCALAPPDATA: "C:\\Users\\Alice\\AppData\\Local" }, "C:\\Users\\Alice"))
      .toBe("C:\\Users\\Alice\\AppData\\Local\\Microsoft\\Windows\\Fonts");
  });

  it("searches catalog with auto-inferred subsets and zero binary downloads", async () => {
    const fakeCatalog = [
      { id: "montserrat", family: "Montserrat", subsets: ["cyrillic", "latin", "latin-ext"], weights: [400, 700], styles: ["normal"], category: "sans-serif", variable: true },
      { id: "roboto-mono", family: "Roboto Mono", subsets: ["latin"], weights: [400], styles: ["normal"], category: "monospace", variable: false },
      { id: "noto-sans-arabic", family: "Noto Sans Arabic", subsets: ["arabic", "latin"], weights: [400, 700], styles: ["normal"], category: "sans-serif", variable: true },
    ];
    let fetchCalls = 0;
    const fetchImpl = (async () => {
      fetchCalls += 1;
      return new Response(JSON.stringify(fakeCatalog), { status: 200 });
    }) as typeof fetch;

    const arabic = await searchFontCatalog({ checkText: "مرحبا بالعالم", fetchImpl });
    expect(fetchCalls).toBe(1);
    expect(arabic.inferredSubsets).toEqual(["arabic"]);
    expect(arabic.entries.map((e) => e.family)).toEqual(["Noto Sans Arabic"]);

    const cyr = await searchFontCatalog({ query: "mont", checkText: "Привет", fetchImpl });
    expect(cyr.entries.map((e) => e.family)).toEqual(["Montserrat"]);
  });

  it("resolves Google Fonts TTF URLs, installs atomically, mirrors to shared library, and skips re-download when present", async () => {
    const homeDir = makeTempDir();
    const sharedDir = makeTempDir();
    const ttf400 = buildMinimalTtf("ABCabcçğıİöşüäöüßéñ", "Brand Sans", "Regular");
    const ttf700 = buildMinimalTtf("ABCabcçğıİöşüäöüßéñ", "Brand Sans", "Bold");
    const css = [
      `@font-face { font-family: 'Brand Sans'; font-style: normal; font-weight: 400; src: url(https://fonts.gstatic.com/s/brandsans/v1/400.ttf) format('truetype'); }`,
      `@font-face { font-family: 'Brand Sans'; font-style: normal; font-weight: 700; src: url(https://fonts.gstatic.com/s/brandsans/v1/700.ttf) format('truetype'); }`,
    ].join("\n");

    let downloads = 0;
    const fetchImpl = (async (input: string | URL | Request) => {
      const url = String(input);
      if (url.startsWith("https://fonts.googleapis.com/css2")) return new Response(css, { status: 200 });
      downloads += 1;
      return new Response(new Uint8Array(url.includes("700") ? ttf700 : ttf400), { status: 200 });
    }) as typeof fetch;

    const resolved = await resolveGoogleFontTtfUrls("Brand Sans", [400, 700], { fetchImpl });
    expect(resolved.map((r) => r.weight)).toEqual([400, 700]);

    const first = await installGoogleFont("Brand Sans", {
      platform: "linux",
      env: { XDG_DATA_HOME: join(homeDir, ".local", "share") },
      homeDir,
      sharedLibraryDir: sharedDir,
      weights: [400, 700],
      checkText: "ABC çğıİ äöüß éñ",
      fetchImpl,
      refreshFontCache: async () => "cached",
    });
    expect(first.status).toBe("installed");
    expect(first.files).toHaveLength(2);
    expect(downloads).toBe(2);
    expect(first.glyphCoverage?.complete).toBe(true);
    expect(existsSync(first.files[0]!.userPath)).toBe(true);
    expect(existsSync(first.files[0]!.sharedPath!)).toBe(true);

    // Second install must detect local files and skip downloading!
    const second = await installGoogleFont("Brand Sans", {
      platform: "linux",
      env: { XDG_DATA_HOME: join(homeDir, ".local", "share") },
      homeDir,
      sharedLibraryDir: sharedDir,
      weights: [400, 700],
      fetchImpl,
      refreshFontCache: async () => "cached",
    });
    expect(second.status).toBe("already_installed");
    expect(downloads).toBe(2);

    const listed = listLocalFonts({
      platform: "linux",
      env: { XDG_DATA_HOME: join(homeDir, ".local", "share") },
      homeDir,
      query: "Brand Sans",
      checkText: "çğıİ",
    });
    expect(listed.length).toBeGreaterThanOrEqual(2);
    expect(listed[0]?.glyphCoverage?.complete).toBe(true);
  });

  it("registers and executes the native oc_fonts tool", async () => {
    const workspaceDir = makeTempDir();
    const homeDir = makeTempDir();
    mkdirSync(join(workspaceDir, "assets", "fonts"), { recursive: true });
    writeFileSync(join(workspaceDir, "assets", "fonts", "LocalBrand.ttf"), buildMinimalTtf("Hello World", "Local Brand"));
    let registeredTool: Parameters<Parameters<typeof registerFontsTool>[0]["add"]>[0] | undefined;
    const name = registerFontsTool(
      { add: (tool) => { registeredTool = tool; } },
      {
        workspaceDir,
        config: DEFAULT_CONFIG,
        envOptions: { platform: "linux", env: { XDG_DATA_HOME: join(homeDir, ".local", "share") }, homeDir },
      },
    );
    expect(name).toBe(OC_FONTS_TOOL_NAME);
    const res = (await registeredTool!.execute({ action: "list", query: "Local Brand", checkText: "Hello" })) as {
      content: string;
      output: { count: number };
    };
    expect(res.output.count).toBe(1);
    expect(res.content).toContain("Local Brand");
    expect(res.content).toContain("[glyphs: OK]");
  });
});
