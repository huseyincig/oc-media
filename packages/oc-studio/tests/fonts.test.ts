import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  DEFAULT_CONFIG,
  MAX_CATALOG_BYTES,
  MAX_CSS_BYTES,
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

function buildMinimalTtf(
  chars: string,
  family = "Studio Sans",
  subfamily = "Regular",
  meta: { fullName?: string; weight?: number; italic?: boolean; weightRange?: { min: number; max: number } } = {},
): Buffer {
  const entries = [
    [1, family],
    [2, subfamily],
    ...(meta.fullName ? [[4, meta.fullName] as [number, string]] : []),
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
  if (meta.weight !== undefined || meta.italic !== undefined) {
    const os2 = Buffer.alloc(64);
    os2.writeUInt16BE(4, 0);
    os2.writeUInt16BE(meta.weight ?? 400, 4);
    os2.writeUInt16BE(meta.italic ? 0x0001 : 0, 62);
    tables.push({ tag: "OS/2", data: os2 });
  }
  if (meta.weightRange) {
    const fvar = Buffer.alloc(36);
    fvar.writeUInt16BE(1, 0);
    fvar.writeUInt16BE(0, 2);
    fvar.writeUInt16BE(16, 4);
    fvar.writeUInt16BE(0, 6);
    fvar.writeUInt16BE(1, 8);
    fvar.writeUInt16BE(20, 10);
    fvar.writeUInt16BE(0, 12);
    fvar.writeUInt16BE(0, 14);
    fvar.write("wght", 16, 4, "ascii");
    fvar.writeInt32BE(Math.round(meta.weightRange.min * 65536), 20);
    fvar.writeInt32BE(400 * 65536, 24);
    fvar.writeInt32BE(Math.round(meta.weightRange.max * 65536), 28);
    tables.push({ tag: "fvar", data: fvar });
  }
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

  it("keeps format 12 coverage beyond 131,072 codepoints and skips .notdef", () => {
    const groups: Array<[number, number, number]> = [[0x41, 0x43, 0], [0x20000, 0x40000, 10], [0x100000, 0x100001, 200_000]];
    const sub = Buffer.alloc(16 + groups.length * 12);
    sub.writeUInt16BE(12, 0);
    sub.writeUInt32BE(sub.length, 4);
    sub.writeUInt32BE(groups.length, 12);
    groups.forEach((group, i) => group.forEach((value, j) => sub.writeUInt32BE(value, 16 + i * 12 + j * 4)));
    const font = Buffer.alloc(40 + sub.length);
    font.writeUInt32BE(0x00010000, 0);
    font.writeUInt16BE(1, 4);
    font.write("cmap", 12, 4, "ascii");
    font.writeUInt32BE(28, 20);
    font.writeUInt32BE(12 + sub.length, 24);
    font.writeUInt16BE(1, 30);
    font.writeUInt16BE(3, 32);
    font.writeUInt16BE(10, 34);
    font.writeUInt32BE(12, 36);
    sub.copy(font, 40);

    const { codePoints } = inspectFontBuffer(font);
    expect(codePoints.size).toBe(2 + (0x40000 - 0x20000 + 1) + 2);
    expect(checkTextGlyphs(codePoints, "BC\u{20000}\u{40000}\u{100001}").complete).toBe(true);
    expect(checkTextGlyphs(codePoints, "A\u{40001}").missingCodePoints).toEqual(["U+0041", "U+40001"]);
  });

  it("parses OS/2 weight, italic selection bit, and full font name", () => {
    const ttf = buildMinimalTtf("ABC", "Brand Sans", "Regular", {
      fullName: "Brand Sans Bold Italic",
      weight: 700,
      italic: true,
    });
    const parsed = inspectFontBuffer(ttf);
    expect(parsed.valid).toBe(true);
    expect(parsed.fullName).toBe("Brand Sans Bold Italic");
    expect(parsed.weight).toBe(700);
    expect(parsed.italic).toBe(true);
  });

  it("parses fvar wght ranges for variable fonts", () => {
    const ttf = buildMinimalTtf("ABC", "Variable Sans", "Regular", {
      weight: 400,
      weightRange: { min: 100, max: 900 },
    });
    const parsed = inspectFontBuffer(ttf);
    expect(parsed.valid).toBe(true);
    expect(parsed.weightRange).toEqual({ min: 100, max: 900 });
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
    expect(resolveUserFontsDir("linux", {}, "/home/alice")).toBe("/home/alice/.local/share/fonts/oc-studio");
    expect(resolveUserFontsDir("darwin", {}, "/Users/alice")).toBe("/Users/alice/Library/Fonts/oc-studio");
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

    expect(() => assertAllowedFontUrl("https://fonts.gstatic.com:444/s/test.ttf")).toThrow(/port/i);
    expect(() => assertAllowedFontUrl("https://user:pass@fonts.gstatic.com/s/test.ttf")).toThrow(/credentials/i);

    const fallbackCss = [
      `@font-face { font-family: 'Brand Sans'; font-style: normal; font-weight: 100 900; src: url(https://fonts.gstatic.com/s/brandsans/v1/variable.ttf) format('truetype'); }`,
      `@font-face { font-family: 'Brand Sans'; font-style: italic; font-weight: 100 900; src: url(https://fonts.gstatic.com/s/brandsans/v1/variable-italic.ttf) format('truetype'); }`,
      `@font-face { font-family: 'Brand Sans'; font-style: normal; font-weight: 500; src: url(https://fonts.gstatic.com/s/brandsans/v1/500.ttf) format('truetype'); }`,
    ].join("\n");
    const filtered = await resolveGoogleFontTtfUrls("Brand Sans", [432], {
      fetchImpl: (async () => new Response(fallbackCss, { status: 200 })) as typeof fetch,
    });
    expect(filtered).toEqual([{
      weight: 400,
      style: "normal",
      url: "https://fonts.gstatic.com/s/brandsans/v1/variable.ttf",
      weightRange: { min: 100, max: 900 },
    }]);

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

    const duplicateWeightCss = [
      `@font-face { font-family: 'Brand Sans'; font-style: normal; font-weight: 400; src: url(https://fonts.gstatic.com/s/brandsans/v1/400b.ttf) format('truetype'); }`,
      `@font-face { font-family: 'Brand Sans'; font-style: normal; font-weight: 700; src: url(https://fonts.gstatic.com/s/brandsans/v1/700b.ttf) format('truetype'); }`,
    ].join("\n");
    let duplicateWeightDownloads = 0;
    const duplicateWeightFetch = (async (input: string | URL | Request) => {
      const url = String(input);
      if (url.startsWith("https://fonts.googleapis.com/css2")) return new Response(duplicateWeightCss, { status: 200 });
      duplicateWeightDownloads += 1;
      return new Response(new Uint8Array(ttf400), { status: 200 });
    }) as typeof fetch;
    const homeDir2 = makeTempDir();
    const third = await installGoogleFont("Brand Sans", {
      platform: "linux",
      env: { XDG_DATA_HOME: join(homeDir2, ".local", "share") },
      homeDir: homeDir2,
      weights: [400, 700],
      fetchImpl: duplicateWeightFetch,
      refreshFontCache: async () => "cached",
    });
    expect(third.status).toBe("installed");
    const fourth = await installGoogleFont("Brand Sans", {
      platform: "linux",
      env: { XDG_DATA_HOME: join(homeDir2, ".local", "share") },
      homeDir: homeDir2,
      weights: [400, 700],
      fetchImpl: duplicateWeightFetch,
      refreshFontCache: async () => "cached",
    });
    expect(fourth.status).toBe("installed");
    expect(duplicateWeightDownloads).toBe(4);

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

  it("copies a workspace-only font into the user font directory", async () => {
    const homeDir = makeTempDir();
    const workspaceDir = makeTempDir();
    mkdirSync(join(workspaceDir, "assets", "fonts"), { recursive: true });
    writeFileSync(join(workspaceDir, "assets", "fonts", "Local.ttf"), buildMinimalTtf("ABC", "Local Sans", "Regular"));
    const options = {
      platform: "linux" as const,
      env: { XDG_DATA_HOME: "~/data" },
      homeDir,
      workspaceDir,
      weights: [400],
      fetchImpl: (async () => {
        throw new Error("must not download");
      }) as typeof fetch,
      refreshFontCache: async () => "cached",
    };
    const result = await installGoogleFont("Local Sans", options);
    expect(result.status).toBe("installed");
    expect(result.files[0]?.userPath).toBe(join(homeDir, "data", "fonts", "oc-studio", "Local.ttf"));
    expect(existsSync(result.files[0]!.userPath)).toBe(true);
    expect((await installGoogleFont("Local Sans", options)).status).toBe("already_installed");
  });

  it("deduplicates variable-range downloads and recognizes ranges on repeat install", async () => {
    const variableCss = "@font-face { font-family: 'Variable Sans'; font-style: normal; font-weight: 100 900; src: url(https://fonts.gstatic.com/s/variablesans/v1/VariableSans.ttf) format('truetype'); }";
    const ttf = buildMinimalTtf("ABC", "Variable Sans", "Regular", { weight: 400 });
    let binaryDownloads = 0;
    const fetchImpl = (async (input: string | URL | Request) => {
      const url = String(input);
      if (url.startsWith("https://fonts.googleapis.com/css2")) {
        return new Response(variableCss, { status: 200 });
      }
      binaryDownloads += 1;
      return new Response(new Uint8Array(ttf), { status: 200 });
    }) as typeof fetch;
    const resolved = await resolveGoogleFontTtfUrls("Variable Sans", [400, 700], { fetchImpl });
    expect(resolved).toHaveLength(1);
    expect(resolved[0]).toMatchObject({
      weight: 400,
      style: "normal",
      weightRange: { min: 100, max: 900 },
    });
    const homeDir = makeTempDir();
    const env = { XDG_DATA_HOME: join(homeDir, ".local", "share") };
    const first = await installGoogleFont("Variable Sans", {
      platform: "linux",
      env,
      homeDir,
      weights: [400, 700],
      fetchImpl,
      refreshFontCache: async () => "cached",
    });
    expect(first.status).toBe("installed");
    expect(first.files).toHaveLength(1);
    expect(first.files[0]?.weightRange).toEqual({ min: 100, max: 900 });
    expect(binaryDownloads).toBe(1);
    const second = await installGoogleFont("Variable Sans", {
      platform: "linux",
      env,
      homeDir,
      weights: [400, 700],
      fetchImpl,
      refreshFontCache: async () => "cached",
    });
    expect(second.status).toBe("already_installed");
    expect(second.files).toHaveLength(1);
    expect(binaryDownloads).toBe(1);
  });

  it("bounds catalog JSON and CSS response body reads", async () => {
    const oversizedCatalog = (async () =>
      new Response("[]", {
        status: 200,
        headers: { "content-length": String(MAX_CATALOG_BYTES + 1) },
      })) as typeof fetch;
    await expect(searchFontCatalog({ fetchImpl: oversizedCatalog })).rejects.toThrow(/byte limit/i);
    const oversizedCssStream = (async () =>
      new Response(new Uint8Array(MAX_CSS_BYTES + 16), { status: 200 })) as typeof fetch;
    await expect(resolveGoogleFontTtfUrls("Brand Sans", [400], { fetchImpl: oversizedCssStream }))
      .rejects.toThrow(/byte limit/i);
    const oversizedCssHeader = (async () =>
      new Response("x", {
        status: 200,
        headers: { "content-length": String(MAX_CSS_BYTES + 1) },
      })) as typeof fetch;
    await expect(resolveGoogleFontTtfUrls("Brand Sans", [400], { fetchImpl: oversizedCssHeader }))
      .rejects.toThrow(/byte limit/i);
  });

  it("refuses symlinked shared library mirror paths", async () => {
    const homeDir = makeTempDir();
    const sharedDir = makeTempDir();
    const outside = makeTempDir();
    symlinkSync(outside, join(sharedDir, "fonts"));
    const css = "@font-face { font-family: 'Shared Sans'; font-style: normal; font-weight: 400; src: url(https://fonts.gstatic.com/s/sharedsans/v1/SharedSans.ttf) format('truetype'); }";
    const ttf = buildMinimalTtf("ABC", "Shared Sans", "Regular");
    const fetchImpl = (async (input: string | URL | Request) => {
      const url = String(input);
      if (url.startsWith("https://fonts.googleapis.com/css2")) return new Response(css, { status: 200 });
      return new Response(new Uint8Array(ttf), { status: 200 });
    }) as typeof fetch;
    const result = await installGoogleFont("Shared Sans", {
      platform: "linux",
      env: { XDG_DATA_HOME: join(homeDir, ".local", "share") },
      homeDir,
      sharedLibraryDir: sharedDir,
      weights: [400],
      fetchImpl,
      refreshFontCache: async () => "cached",
    });
    expect(result.status).toBe("installed");
    expect(result.sharedFontsDir).toBeUndefined();
    expect(result.files[0]?.sharedPath).toBeUndefined();
    expect(existsSync(join(outside, "shared-sans"))).toBe(false);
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

  it("caps catalog and CSS streams, deduplicates variable ranges, and refuses symlinked shared mirrors", async () => {
    await expect(
      resolveGoogleFontTtfUrls("Brand Sans", [400], {
        fetchImpl: (async () =>
          new Response("a".repeat(MAX_CSS_BYTES + 1), { status: 200 })) as typeof fetch,
      }),
    ).rejects.toThrow(/byte limit/i);

    await expect(
      searchFontCatalog({
        fetchImpl: (async () =>
          new Response("[]", {
            status: 200,
            headers: { "content-length": String(MAX_CATALOG_BYTES + 1) },
          })) as typeof fetch,
      }),
    ).rejects.toThrow(/byte limit/i);

    const variableTtf = buildMinimalTtf("ABC", "Variable Sans", "Regular", { weight: 400 });
    const variableCss =
      `@font-face { font-family: 'Variable Sans'; font-style: normal; font-weight: 100 900; src: url(https://fonts.gstatic.com/s/variable/v1/v.ttf) format('truetype'); }`;
    let variableDownloads = 0;
    const variableFetch = (async (input: string | URL | Request) => {
      const url = String(input);
      if (url.startsWith("https://fonts.googleapis.com/css2")) return new Response(variableCss, { status: 200 });
      variableDownloads += 1;
      return new Response(new Uint8Array(variableTtf), { status: 200 });
    }) as typeof fetch;
    const resolvedVariable = await resolveGoogleFontTtfUrls("Variable Sans", [400, 700], {
      fetchImpl: variableFetch,
    });
    expect(resolvedVariable).toEqual([{
      weight: 400,
      style: "normal",
      url: "https://fonts.gstatic.com/s/variable/v1/v.ttf",
      weightRange: { min: 100, max: 900 },
    }]);
    const variableHome = makeTempDir();
    const variableEnv = { XDG_DATA_HOME: join(variableHome, "share") };
    const firstVariable = await installGoogleFont("Variable Sans", {
      platform: "linux",
      env: variableEnv,
      homeDir: variableHome,
      weights: [400, 700],
      fetchImpl: variableFetch,
      refreshFontCache: async () => "cached",
    });
    expect(firstVariable.status).toBe("installed");
    expect(firstVariable.files).toHaveLength(1);
    expect(firstVariable.files[0]?.weightRange).toEqual({ min: 100, max: 900 });
    expect(variableDownloads).toBe(1);
    const secondVariable = await installGoogleFont("Variable Sans", {
      platform: "linux",
      env: variableEnv,
      homeDir: variableHome,
      weights: [400, 700],
      fetchImpl: variableFetch,
      refreshFontCache: async () => "cached",
    });
    expect(secondVariable.status).toBe("already_installed");
    expect(secondVariable.files).toHaveLength(1);
    expect(variableDownloads).toBe(1);

    const sharedRoot = makeTempDir();
    const outsideDir = makeTempDir();
    symlinkSync(outsideDir, join(sharedRoot, "fonts"));
    const symlinkHome = makeTempDir();
    const symlinkTtf = buildMinimalTtf("ABC", "Sym Sans", "Regular", { weight: 400 });
    const symlinkCss =
      `@font-face { font-family: 'Sym Sans'; font-style: normal; font-weight: 400; src: url(https://fonts.gstatic.com/s/symsans/v1/400.ttf) format('truetype'); }`;
    const symlinkFetch = (async (input: string | URL | Request) => {
      const url = String(input);
      if (url.startsWith("https://fonts.googleapis.com/css2")) return new Response(symlinkCss, { status: 200 });
      return new Response(new Uint8Array(symlinkTtf), { status: 200 });
    }) as typeof fetch;
    const symlinkResult = await installGoogleFont("Sym Sans", {
      platform: "linux",
      env: { XDG_DATA_HOME: join(symlinkHome, "share") },
      homeDir: symlinkHome,
      sharedLibraryDir: sharedRoot,
      weights: [400],
      fetchImpl: symlinkFetch,
      refreshFontCache: async () => "cached",
    });
    expect(symlinkResult.status).toBe("installed");
    expect(symlinkResult.sharedFontsDir).toBeUndefined();
    expect(symlinkResult.files[0]?.sharedPath).toBeUndefined();
    expect(existsSync(join(outsideDir, "sym-sans"))).toBe(false);
  });
});
