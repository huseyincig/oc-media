import {
  mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, utimesSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  clearDiscoveryCache, detectInkscape, pairCliAndGuiExecutable,
} from "../src/inkscape-discovery";
import {
  exportWithInkscape, resetRunnerState, type InkscapeCommandInvocation,
} from "../src/inkscape-runner";
import { discoverSystemFonts, findFontFamily, parseFontBuffer } from "../src/fonts-cmap";
import type { FontFileRecord, InkscapeBinary } from "../src/types";

const tempDirs: string[] = [];
function makeTempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "oc-inkscape-run-reg-"));
  tempDirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  clearDiscoveryCache();
  resetRunnerState();
});
const linuxBinary: InkscapeBinary = { cliPath: "/opt/fake/inkscape", guiPath: "/opt/fake/inkscape", platform: "linux", source: "env" };
function outputArg(args: string[]): string | undefined {
  return args.find((arg) => arg.startsWith("--export-filename="))?.slice("--export-filename=".length);
}

describe("output freshness and runner regressions", () => {
  it("writes exports through a sibling temp file and renames atomically", async () => {
    const root = makeTempDir(), outPath = path.join(root, "out.svg");
    writeFileSync(outPath, "<svg>old</svg>");
    const calls: InkscapeCommandInvocation[] = [];
    const result = await exportWithInkscape(linuxBinary, "/in.svg", outPath, {
      executor: (invocation) => {
        calls.push(invocation);
        const target = outputArg(invocation.args) as string;
        expect(target).not.toBe(outPath);
        expect(path.dirname(target)).toBe(path.dirname(outPath));
        writeFileSync(target, "<svg>new</svg>");
        return { exitCode: 0, stdout: "", stderr: "" };
      },
    });
    expect(calls).toHaveLength(1);
    expect(result).toMatchObject({ outputPath: outPath, format: "svg", sizeBytes: Buffer.byteLength("<svg>new</svg>") });
    expect(readFileSync(outPath, "utf8")).toBe("<svg>new</svg>");
  });

  it("checks output freshness before rejecting generic stderr markers", async () => {
    const root = makeTempDir(), freshPath = path.join(root, "fresh.svg");
    const result = await exportWithInkscape(linuxBinary, "/in.svg", freshPath, {
      executor: (invocation) => {
        writeFileSync(outputArg(invocation.args) as string, "<svg>fresh</svg>");
        return { exitCode: 0, stdout: "", stderr: "Failed to load document" };
      },
    });
    expect(result).toMatchObject({ outputPath: freshPath, format: "svg", stderr: "Failed to load document" });
    const rejected = path.join(root, "hard.svg");
    await expect(exportWithInkscape(linuxBinary, "/in.svg", rejected, {
      executor: (invocation) => {
        writeFileSync(outputArg(invocation.args) as string, "<svg>fresh</svg>");
        return { exitCode: 0, stdout: "", stderr: "Emergency save triggered" };
      },
    })).rejects.toThrow(/Emergency save/);
  });
});

describe("discovery regressions", () => {
  const probeFor = (actions: string) => (command: string, args: readonly string[]) => {
    void command;
    return args.includes("--version")
      ? { status: 0, stdout: "Inkscape 1.4.1", stderr: "" }
      : { status: 0, stdout: actions, stderr: "" };
  };
  const baseDetect = {
    platform: "linux" as const, skipRegistry: true, probeTag: "fixed-tag",
  };

  it("expands %VAR% in INKSCAPE_BIN and PATH candidates and rejects .bat/.cmd", async () => {
    const env = { INKSCAPE_HOME: "/opt/custom", INKSCAPE_BIN: "%INKSCAPE_HOME%/bin/inkscape", PATH: "" };
    const envInfo = await detectInkscape({
      ...baseDetect, env,
      existsSync: (candidate) => candidate === "/opt/custom/bin/inkscape",
      probe: probeFor("path-union: Union\n"),
    });
    expect(envInfo).toMatchObject({ cliPath: "/opt/custom/bin/inkscape", source: "env", actions: ["path-union"] });
    const pathInfo = await detectInkscape({
      ...baseDetect, env: { INKSCAPE_HOME: "/opt/custom", PATH: "%INKSCAPE_HOME%/pathbin" },
      existsSync: (candidate) => candidate === "/opt/custom/pathbin/inkscape",
      probe: probeFor("object-to-path\n"),
    });
    expect(pathInfo).toMatchObject({ cliPath: "/opt/custom/pathbin/inkscape", source: "path", actions: ["object-to-path"] });
    expect(pairCliAndGuiExecutable("C:\\Tools\\inkscape.bat", "win32")).toBeNull();
    expect(pairCliAndGuiExecutable("C:\\Tools\\inkscape.cmd", "win32")).toBeNull();
    expect(await detectInkscape({
      platform: "win32", env: { INKSCAPE_BIN: "C:\\Tools\\inkscape.bat", PATH: "" }, skipRegistry: true,
      existsSync: () => true, probe: () => { throw new Error("must not probe rejected scripts"); },
    })).toBeNull();
  });

  it("does not cache failed action-list probes and clears cache on demand", async () => {
    let failActions = true;
    const common = {
      ...baseDetect, env: { INKSCAPE_BIN: "/opt/probe/inkscape" },
      existsSync: (candidate: string) => candidate === "/opt/probe/inkscape",
    };
    const failing = await detectInkscape({
      ...common,
      probe: (command, args) => {
        void command;
        if (args.includes("--version")) return { status: 0, stdout: "Inkscape 1.4.1", stderr: "" };
        if (failActions) throw new Error("transient probe failure");
        return { status: 0, stdout: "path-union: Union\n", stderr: "" };
      },
    });
    expect(failing).toMatchObject({ actions: [], actionListSupported: false });
    failActions = false;
    const retried = await detectInkscape({ ...common, probe: probeFor("path-union: Union\n") });
    expect(retried).toMatchObject({ actions: ["path-union"], actionListSupported: true });
    clearDiscoveryCache();
    const refreshed = await detectInkscape({ ...common, probe: probeFor("object-to-path\n") });
    expect(refreshed).toMatchObject({ actions: ["object-to-path"], actionListSupported: true });
  });
});

describe("font matching, discovery refresh and cmap format-12 bounds", () => {
  function fontRecord(family: string, fullName: string, postScriptName: string): FontFileRecord {
    return {
      path: "/fonts/f.ttf", filePath: "/fonts/f.ttf", fileName: "f.ttf", format: "truetype",
      family, subfamily: "Regular", fullName, postScriptName, glyphCount: 4, ranges: [], faces: [], sizeBytes: 16,
    };
  }
  function buildFormat12Ttf(glyphCount: number, start: number, finish: number, startGlyph: number): Buffer {
    const group = Buffer.alloc(12);
    group.writeUInt32BE(start, 0); group.writeUInt32BE(finish, 4); group.writeUInt32BE(startGlyph, 8);
    const sub = Buffer.alloc(28);
    sub.writeUInt16BE(12, 0); sub.writeUInt32BE(28, 4); sub.writeUInt32BE(1, 12); group.copy(sub, 16);
    const cmap = Buffer.alloc(12 + sub.length);
    cmap.writeUInt16BE(1, 2); cmap.writeUInt16BE(3, 4); cmap.writeUInt16BE(10, 6); cmap.writeUInt32BE(12, 8); sub.copy(cmap, 12);
    const maxp = Buffer.alloc(6);
    maxp.writeUInt32BE(0x00005000, 0); maxp.writeUInt16BE(glyphCount, 4);
    const tables = [{ tag: "cmap", data: cmap }, { tag: "maxp", data: maxp }];
    let offset = 12 + tables.length * 16;
    const records = tables.map((table) => {
      const record = { ...table, offset };
      offset += table.data.length;
      while (offset % 4 !== 0) offset += 1;
      return record;
    });
    const font = Buffer.alloc(offset);
    font.writeUInt32BE(0x00010000, 0); font.writeUInt16BE(records.length, 4);
    records.forEach((record, index) => {
      const entry = 12 + index * 16;
      font.write(record.tag, entry, 4, "ascii"); font.writeUInt32BE(record.offset, entry + 8); font.writeUInt32BE(record.data.length, entry + 12);
      record.data.copy(font, record.offset);
    });
    return font;
  }

  it("matches comma-separated fallback font lists and fullName/postScriptName", () => {
    const brand = fontRecord("Brand Sans", "Brand Sans Display", "BrandSans-Display");
    expect(findFontFamily([brand], 'Missing Sans, "Brand Sans", sans-serif')).toBe(brand);
    expect(findFontFamily([brand], "Brand Sans Display")).toBe(brand);
    expect(findFontFamily([brand], "BrandSans-Display")).toBe(brand);
    expect(findFontFamily([brand], "Missing Sans")).toBeUndefined();
  });

  it("discovers fonts from $XDG_DATA_HOME/fonts and expires cached font lists after the TTL", () => {
    if (process.platform !== "linux") return;
    const previous = process.env.XDG_DATA_HOME;
    const xdg = makeTempDir();
    try {
      const fontsDir = path.join(xdg, "fonts"), nestedDir = path.join(fontsDir, "nested");
      const ocStudioDir = path.join(fontsDir, "oc-studio");
      mkdirSync(nestedDir, { recursive: true });
      mkdirSync(ocStudioDir, { recursive: true });
      writeFileSync(path.join(nestedDir, "a.ttf"), Buffer.from([1]));
      process.env.XDG_DATA_HOME = xdg;
      const originalNow = Date.now;
      let now = 5_000_000;
      Date.now = () => now;
      try {
        const initial = discoverSystemFonts([], { forceRefresh: true });
        expect(initial.some((font) => font.filePath === path.join(nestedDir, "a.ttf"))).toBe(true);
        writeFileSync(path.join(nestedDir, "b.ttf"), Buffer.from([2]));
        const cached = discoverSystemFonts([]);
        expect(cached.some((font) => font.filePath === path.join(nestedDir, "b.ttf"))).toBe(false);
        now += 10_001;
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
    }
  });

  it("auto-invalidates discovered fonts when extraDirs change and still supports forceRefresh", () => {
    const fontDir = makeTempDir(), first = path.join(fontDir, "a.ttf"), second = path.join(fontDir, "b.ttf");
    writeFileSync(first, Buffer.from([1]));
    const initial = discoverSystemFonts([fontDir]);
    expect(initial.some((font) => font.filePath === first)).toBe(true);
    unlinkSync(first);
    writeFileSync(second, Buffer.from([2]));
    const cached = discoverSystemFonts([fontDir]);
    expect(cached.some((font) => font.filePath === first)).toBe(false);
    expect(cached.some((font) => font.filePath === second)).toBe(true);
    const refreshed = discoverSystemFonts([fontDir], { forceRefresh: true });
    expect(refreshed.some((font) => font.filePath === second)).toBe(true);
    expect(refreshed.some((font) => font.filePath === first)).toBe(false);
  });

  it("bounds cmap format-12 coverage by maxp glyphCount", () => {
    const font = parseFontBuffer(buildFormat12Ttf(4, 0x41, 0x51, 1), "/fonts/Format12.ttf");
    expect(font.glyphCount).toBe(4);
    expect(font.ranges).toEqual([{ start: 0x41, end: 0x43 }]);
    expect(font.ranges.some((range) => range.end >= 0x44)).toBe(false);
  });
});
