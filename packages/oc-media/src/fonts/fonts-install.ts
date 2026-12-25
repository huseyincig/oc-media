/** Cross-OS user-level font installation (zero admin/sudo) and local font discovery. */
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, extname, join, posix, win32 } from "node:path";
import { promisify } from "node:util";
import { checkTextGlyphs, inspectFontBuffer } from "./fonts-cmap.js";
import type { TextGlyphCoverage } from "./fonts-cmap.js";
import {
  downloadFontBinary, normalizeInstallWeights, resolveGoogleFontTtfUrls,
} from "./fonts-catalog.js";

const execFileAsync = promisify(execFile);
const FONT_EXTS = new Set([".ttf", ".otf"]);
const MAX_SCAN_FILES = 1500;

export interface LocalFontRecord {
  family: string;
  subfamily: string;
  path: string;
  format: "ttf" | "otf";
  source: "user" | "shared" | "workspace" | "system";
  glyphCount: number;
  glyphCoverage?: TextGlyphCoverage;
}

export interface FontEnvOptions {
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  homeDir?: string;
  workspaceDir?: string;
  sharedLibraryDir?: string;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
  refreshFontCache?: (installedFiles: InstalledFontFile[]) => Promise<string | undefined>;
}

export interface InstalledFontFile {
  family: string;
  weight: number;
  style: "normal" | "italic";
  userPath: string;
  sharedPath?: string;
  bytes: number;
  glyphCount: number;
  glyphCoverage?: TextGlyphCoverage;
}

export interface InstallFontResult {
  status: "installed" | "already_installed";
  family: string;
  installDir: string;
  sharedFontsDir?: string;
  files: InstalledFontFile[];
  cacheRefreshNote?: string;
  glyphCoverage?: TextGlyphCoverage;
}

function getEnv(env: NodeJS.ProcessEnv, key: string): string | undefined {
  if (env[key]) return env[key];
  const lower = key.toLowerCase();
  for (const [k, v] of Object.entries(env)) {
    if (k.toLowerCase() === lower && v) return v;
  }
  return undefined;
}

/** Returns the user-writable font directory that desktop apps scan without admin/sudo. */
export function resolveUserFontsDir(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  home: string = homedir(),
): string {
  if (platform === "win32") {
    const localAppData = getEnv(env, "LOCALAPPDATA")?.trim() || win32.join(home, "AppData", "Local");
    return win32.join(localAppData, "Microsoft", "Windows", "Fonts");
  }
  if (platform === "darwin") {
    return posix.join(home, "Library", "Fonts", "oc-media");
  }
  const xdgData = getEnv(env, "XDG_DATA_HOME")?.trim() || posix.join(home, ".local", "share");
  return posix.join(xdgData, "fonts", "oc-media");
}

function systemFontDirs(platform: NodeJS.Platform, env: NodeJS.ProcessEnv, home: string): Array<{ dir: string; source: LocalFontRecord["source"] }> {
  const dirs: Array<{ dir: string; source: LocalFontRecord["source"] }> = [
    { dir: resolveUserFontsDir(platform, env, home), source: "user" },
  ];
  if (platform === "win32") {
    const sysRoot = getEnv(env, "SystemRoot")?.trim() || "C:\\Windows";
    dirs.push({ dir: win32.join(sysRoot, "Fonts"), source: "system" });
  } else if (platform === "darwin") {
    dirs.push(
      { dir: posix.join(home, "Library", "Fonts"), source: "user" },
      { dir: "/Library/Fonts", source: "system" },
      { dir: "/System/Library/Fonts", source: "system" },
    );
  } else {
    const xdgData = getEnv(env, "XDG_DATA_HOME")?.trim() || posix.join(home, ".local", "share");
    dirs.push(
      { dir: posix.join(xdgData, "fonts"), source: "user" },
      { dir: "/usr/local/share/fonts", source: "system" },
      { dir: "/usr/share/fonts", source: "system" },
    );
  }
  return dirs;
}

function collectFontFiles(rootDir: string, out: string[], maxFiles: number, depth = 0): void {
  if (depth > 4 || out.length >= maxFiles || !existsSync(rootDir)) return;
  let entries;
  try {
    entries = readdirSync(rootDir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (out.length >= maxFiles) break;
    if (entry.name.startsWith(".")) continue;
    const full = join(rootDir, entry.name);
    if (entry.isDirectory()) {
      collectFontFiles(full, out, maxFiles, depth + 1);
    } else if (entry.isFile() && FONT_EXTS.has(extname(entry.name).toLowerCase())) {
      out.push(full);
    }
  }
}

/** Scans user, shared library, workspace, and OS system fonts with optional query and universal glyph check. */
export function listLocalFonts(options: FontEnvOptions & { query?: string; checkText?: string; limit?: number } = {}): LocalFontRecord[] {
  const platform = options.platform ?? process.platform;
  const env = options.env ?? process.env;
  const home = options.homeDir ?? homedir();
  const scanRoots: Array<{ dir: string; source: LocalFontRecord["source"] }> = [];
  if (options.workspaceDir) {
    scanRoots.push({ dir: join(options.workspaceDir, "assets", "fonts"), source: "workspace" });
  }
  if (options.sharedLibraryDir) {
    scanRoots.push({ dir: join(options.sharedLibraryDir, "fonts"), source: "shared" });
  }
  scanRoots.push(...systemFontDirs(platform, env, home));

  const query = options.query?.trim().toLowerCase() ?? "";
  const limit = Math.min(200, Math.max(1, Math.round(options.limit ?? 50)));
  const seenPaths = new Set<string>();
  const results: LocalFontRecord[] = [];

  for (const root of scanRoots) {
    const files: string[] = [];
    collectFontFiles(root.dir, files, MAX_SCAN_FILES);
    for (const filePath of files) {
      const key = platform === "win32" ? filePath.toLowerCase() : filePath;
      if (seenPaths.has(key)) continue;
      seenPaths.add(key);
      let buf: Buffer;
      try { buf = readFileSync(filePath); } catch { continue; }
      const parsed = inspectFontBuffer(buf);
      if (!parsed.valid || parsed.format === "unknown") continue;
      const family = parsed.family ?? basename(filePath, extname(filePath));
      if (query && !family.toLowerCase().includes(query) && !basename(filePath).toLowerCase().includes(query)) {
        continue;
      }
      const coverage = options.checkText ? checkTextGlyphs(parsed.codePoints, options.checkText) : undefined;
      results.push({
        family,
        subfamily: parsed.subfamily ?? "Regular",
        path: filePath,
        format: parsed.format,
        source: root.source,
        glyphCount: parsed.glyphCount,
        ...(coverage ? { glyphCoverage: coverage } : {}),
      });
      if (results.length >= limit) return results;
    }
  }
  return results;
}

function slugifyFamily(family: string): string {
  return family.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "font";
}

function atomicWriteBuffer(targetPath: string, data: Buffer): void {
  const dir = targetPath.includes("/") || targetPath.includes("\\")
    ? targetPath.slice(0, Math.max(targetPath.lastIndexOf("/"), targetPath.lastIndexOf("\\")))
    : ".";
  mkdirSync(dir, { recursive: true });
  const tmpPath = `${targetPath}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
  try {
    writeFileSync(tmpPath, data);
    renameSync(tmpPath, targetPath);
  } catch (error) {
    try { unlinkSync(tmpPath); } catch { /* ignore */ }
    throw error;
  }
}

async function defaultRefreshFontCache(
  platform: NodeJS.Platform,
  env: NodeJS.ProcessEnv,
  installDir: string,
  installedFiles: InstalledFontFile[],
): Promise<string | undefined> {
  if (platform === "linux") {
    try {
      await execFileAsync("fc-cache", ["-f", installDir], { env, timeout: 15_000 });
      return "Refreshed fontconfig cache (fc-cache -f).";
    } catch {
      return "Installed to user font directory (fc-cache unavailable; restart apps if needed).";
    }
  }
  if (platform === "win32") {
    const sysRoot = getEnv(env, "SystemRoot")?.trim() || "C:\\Windows";
    const regExe = win32.join(sysRoot, "System32", "reg.exe");
    for (const file of installedFiles) {
      const valueName = `${file.family} ${file.weight}${file.style === "italic" ? " Italic" : ""} (TrueType)`;
      try {
        await execFileAsync(
          regExe,
          ["add", "HKCU\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Fonts", "/v", valueName, "/t", "REG_SZ", "/d", file.userPath, "/f"],
          { env, timeout: 8_000, windowsHide: true },
        );
      } catch { /* best effort */ }
    }
    return "Registered font in per-user Windows registry (HKCU).";
  }
  return "Installed to ~/Library/Fonts/oc-media (available immediately to macOS apps).";
}

/** Installs one Google Font family (bounded weights) locally if not already installed. */
export async function installGoogleFont(
  family: string,
  options: FontEnvOptions & { weights?: readonly number[]; italic?: boolean; checkText?: string; force?: boolean } = {},
): Promise<InstallFontResult> {
  const cleanFamily = family.trim();
  if (!cleanFamily) throw new Error("Font family is required.");
  const platform = options.platform ?? process.platform;
  const env = options.env ?? process.env;
  const home = options.homeDir ?? homedir();
  const weights = normalizeInstallWeights(options.weights);
  const installDir = resolveUserFontsDir(platform, env, home);
  const sharedFontsDir = options.sharedLibraryDir ? join(options.sharedLibraryDir, "fonts", slugifyFamily(cleanFamily)) : undefined;

  if (!options.force) {
    const local = listLocalFonts({
      ...options,
      query: cleanFamily,
      ...(options.checkText ? { checkText: options.checkText } : {}),
      limit: 20,
    }).filter((item) => item.family.toLowerCase() === cleanFamily.toLowerCase());
    if (local.length >= weights.length) {
      const files: InstalledFontFile[] = local.slice(0, weights.length).map((item, idx) => ({
        family: item.family,
        weight: weights[idx] ?? 400,
        style: item.subfamily.toLowerCase().includes("italic") ? "italic" : "normal",
        userPath: item.path,
        bytes: 0,
        glyphCount: item.glyphCount,
        ...(item.glyphCoverage ? { glyphCoverage: item.glyphCoverage } : {}),
      }));
      return {
        status: "already_installed",
        family: local[0]!.family,
        installDir,
        ...(sharedFontsDir ? { sharedFontsDir } : {}),
        files,
        ...(local[0]?.glyphCoverage ? { glyphCoverage: local[0].glyphCoverage } : {}),
      };
    }
  }

  const downloads = await resolveGoogleFontTtfUrls(cleanFamily, weights, {
    ...(options.italic ? { italic: true } : {}),
    ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
    ...(options.signal ? { signal: options.signal } : {}),
  });

  const slug = slugifyFamily(cleanFamily);
  const installedFiles: InstalledFontFile[] = [];
  const mergedCodePoints = new Set<number>();

  for (const dl of downloads) {
    const buf = await downloadFontBinary(dl.url, {
      ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
      ...(options.signal ? { signal: options.signal } : {}),
    });
    const parsed = inspectFontBuffer(buf);
    if (!parsed.valid || parsed.format === "unknown") {
      throw new Error(`Downloaded file for "${cleanFamily}" (${dl.weight}) is not a valid TTF/OTF font.`);
    }
    for (const cp of parsed.codePoints) mergedCodePoints.add(cp);
    const suffix = dl.style === "italic" ? `${dl.weight}-italic` : String(dl.weight);
    const fileName = `${slug}-${suffix}.${parsed.format}`;
    const userPath = platform === "win32" ? win32.join(installDir, fileName) : join(installDir, fileName);
    atomicWriteBuffer(userPath, buf);

    let sharedPath: string | undefined;
    if (sharedFontsDir && options.sharedLibraryDir && existsSync(options.sharedLibraryDir)) {
      sharedPath = join(sharedFontsDir, fileName);
      atomicWriteBuffer(sharedPath, buf);
    }
    const coverage = options.checkText ? checkTextGlyphs(parsed.codePoints, options.checkText) : undefined;
    installedFiles.push({
      family: parsed.family ?? cleanFamily,
      weight: dl.weight,
      style: dl.style,
      userPath,
      ...(sharedPath ? { sharedPath } : {}),
      bytes: buf.length,
      glyphCount: parsed.glyphCount,
      ...(coverage ? { glyphCoverage: coverage } : {}),
    });
  }

  const cacheRefreshNote = options.refreshFontCache
    ? await options.refreshFontCache(installedFiles)
    : await defaultRefreshFontCache(platform, env, installDir, installedFiles);
  const overallCoverage = options.checkText ? checkTextGlyphs(mergedCodePoints, options.checkText) : undefined;

  return {
    status: "installed",
    family: installedFiles[0]?.family ?? cleanFamily,
    installDir,
    ...(sharedFontsDir ? { sharedFontsDir } : {}),
    files: installedFiles,
    ...(cacheRefreshNote ? { cacheRefreshNote } : {}),
    ...(overallCoverage ? { glyphCoverage: overallCoverage } : {}),
  };
}
