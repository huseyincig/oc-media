/** Cross-OS user-level font installation (zero admin/sudo) and local font discovery. */
import { execFile } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import {
  existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync,
  statSync, unlinkSync, writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { basename, extname, isAbsolute, join, posix, relative, win32 } from "node:path";
import { promisify } from "node:util";
import { checkTextGlyphs, inspectFontBuffer } from "./fonts-cmap.js";
import type { TextGlyphCoverage } from "./fonts-cmap.js";
import {
  downloadFontBinary, normalizeInstallWeights, resolveGoogleFontTtfUrls,
} from "./fonts-catalog.js";
import { resolveWindowsSystemBinary, scrubSecretEnv } from "../doctor/doctor-proc.js";

const execFileAsync = promisify(execFile);
const FONT_EXTS = new Set([".ttf", ".otf", ".ttc"]);
const MAX_TTC_FACES = 64;
const MAX_SCAN_FILES = 1500;
const MAX_FONT_PARSE_CACHE = 2_000;

interface CachedFontFaces {
  mtimeMs: number;
  size: number;
  faces: ReturnType<typeof inspectFontFaces>;
}
const fontParseCache = new Map<string, CachedFontFaces>();

function readParsedFontFaces(filePath: string): ReturnType<typeof inspectFontFaces> {
  let stat: ReturnType<typeof statSync>;
  try {
    stat = statSync(filePath);
  } catch {
    return [];
  }
  const cached = fontParseCache.get(filePath);
  if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
    return cached.faces;
  }
  let buf: Buffer;
  try {
    buf = readFileSync(filePath);
  } catch {
    return [];
  }
  const faces = inspectFontFaces(buf);
  if (fontParseCache.size >= MAX_FONT_PARSE_CACHE) {
    const oldest = fontParseCache.keys().next().value;
    if (oldest !== undefined) fontParseCache.delete(oldest);
  }
  fontParseCache.set(filePath, { mtimeMs: stat.mtimeMs, size: stat.size, faces });
  return faces;
}

export interface LocalFontRecord {
  family: string;
  subfamily: string;
  fullName?: string;
  weight: number;
  weightRange?: { min: number; max: number };
  italic: boolean;
  path: string;
  format: "ttf" | "otf" | "ttc";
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
  existsSync?: (candidatePath: string) => boolean;
  refreshFontCache?: (installedFiles: InstalledFontFile[]) => Promise<string | undefined>;
}

export interface InstalledFontFile {
  family: string;
  fullName?: string;
  weight: number;
  weightRange?: { min: number; max: number };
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
    return posix.join(home, "Library", "Fonts", "oc-studio");
  }
  return posix.join(xdgDataHome(env, home), "fonts", "oc-studio");
}

function xdgDataHome(env: NodeJS.ProcessEnv, home: string): string {
  const value = getEnv(env, "XDG_DATA_HOME")?.trim();
  if (!value) return posix.join(home, ".local", "share");
  if (value === "~") return home;
  return value.startsWith("~/") ? posix.join(home, value.slice(2)) : value;
}

/** Faces of a font file; TTC members are rebuilt as standalone SFNT buffers for inspection. */
function inspectFontFaces(buf: Buffer): Array<ReturnType<typeof inspectFontBuffer>> {
  if (buf.length < 12 || buf.toString("ascii", 0, 4) !== "ttcf") return [inspectFontBuffer(buf)];
  const faces: Array<ReturnType<typeof inspectFontBuffer>> = [];
  const count = Math.min(buf.readUInt32BE(8), MAX_TTC_FACES);
  for (let index = 0; index < count && 16 + index * 4 <= buf.length; index += 1) {
    const offset = buf.readUInt32BE(12 + index * 4);
    if (offset + 12 > buf.length) continue;
    const directorySize = 12 + buf.readUInt16BE(offset + 4) * 16;
    if (offset + directorySize > buf.length) continue;
    const directory = Buffer.from(buf.subarray(offset, offset + directorySize));
    const tables: Buffer[] = [];
    let cursor = directorySize;
    for (let record = 12; record < directorySize; record += 16) {
      const start = directory.readUInt32BE(record + 8);
      const table = buf.subarray(start, start + directory.readUInt32BE(record + 12));
      directory.writeUInt32BE(cursor, record + 8);
      tables.push(table);
      cursor += table.length;
      if (cursor > buf.length + directorySize) return faces;
    }
    faces.push(inspectFontBuffer(Buffer.concat([directory, ...tables])));
  }
  return faces;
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
    dirs.push(
      { dir: posix.join(xdgDataHome(env, home), "fonts"), source: "user" },
      { dir: posix.join(home, ".fonts"), source: "user" },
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
      const collection = extname(filePath).toLowerCase() === ".ttc";
      for (const parsed of readParsedFontFaces(filePath)) {
      if (!parsed.valid || parsed.format === "unknown") continue;
      const family = parsed.family ?? basename(filePath, extname(filePath));
      const fullName = parsed.fullName ?? "";
      const queryNorm = normalizeFontName(query);
      const matchesQuery = !query ||
        family.toLowerCase().includes(query) ||
        basename(filePath).toLowerCase().includes(query) ||
        fullName.toLowerCase().includes(query) ||
        (queryNorm.length > 0 && (
          normalizeFontName(family).includes(queryNorm) ||
          normalizeFontName(fullName).includes(queryNorm) ||
          normalizeFontName(basename(filePath, extname(filePath))).includes(queryNorm)
        ));
      if (!matchesQuery) continue;
      const coverage = options.checkText ? checkTextGlyphs(parsed.codePoints, options.checkText) : undefined;
      const weightRange = parsed.weightRange ?? parseWeightRangeFromFilename(filePath);
      results.push({
        family,
        subfamily: parsed.subfamily ?? "Regular",
        ...(fullName ? { fullName } : {}),
        weight: parsed.weight,
        ...(weightRange ? { weightRange } : {}),
        italic: parsed.italic,
        path: filePath,
        format: collection ? "ttc" : parsed.format,
        source: root.source,
        glyphCount: parsed.glyphCount,
        ...(coverage ? { glyphCoverage: coverage } : {}),
      });
      if (results.length >= limit) return results;
      }
    }
  }
  return results;
}

function slugifyFamily(family: string): string {
  return family.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "font";
}

const STYLE_TOKEN_PATTERN =
  /^(?:thin|hairline|extralight|ultralight|light|regular|normal|book|roman|medium|semibold|demibold|bold|extrabold|ultrabold|black|heavy|italic|oblique|[1-9]00)+$/;

function normalizeFontName(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "");
}

function isStyleSuffix(rest: string): boolean {
  return rest.length === 0 || STYLE_TOKEN_PATTERN.test(rest);
}

function matchesRequestedFamily(item: LocalFontRecord, family: string): boolean {
  const target = normalizeFontName(family);
  if (!target) return false;
  if (normalizeFontName(item.family) === target) return true;
  if (item.fullName) {
    const full = normalizeFontName(item.fullName);
    if (full === target) return true;
    if (full.startsWith(target) && isStyleSuffix(full.slice(target.length))) return true;
  }
  const fileSlug = normalizeFontName(basename(item.path, extname(item.path)));
  if (fileSlug === target) return true;
  return fileSlug.startsWith(target) && isStyleSuffix(fileSlug.slice(target.length));
}

function parseWeightRangeFromFilename(filePath: string): { min: number; max: number } | undefined {
  const stem = basename(filePath, extname(filePath));
  const match = stem.match(/(?:^|[-_])(\d{3})[-_](\d{3})(?:[-_]|$)/);
  if (match) {
    const min = Number(match[1]);
    const max = Number(match[2]);
    if (Number.isFinite(min) && Number.isFinite(max) && min >= 1 && max <= 1000 && max > min) {
      return { min, max };
    }
  }
  if (/variable/i.test(stem)) return { min: 100, max: 900 };
  return undefined;
}

function atomicWriteBuffer(targetPath: string, data: Buffer): void {
  const dir = targetPath.includes("/") || targetPath.includes("\\")
    ? targetPath.slice(0, Math.max(targetPath.lastIndexOf("/"), targetPath.lastIndexOf("\\")))
    : ".";
  mkdirSync(dir, { recursive: true });
  const tmpPath = `${targetPath}.${process.pid}.${randomBytes(8).toString("hex")}.tmp`;
  let created = false;
  try {
    writeFileSync(tmpPath, data, { flag: "wx" });
    created = true;
    renameSync(tmpPath, targetPath);
  } catch (error) {
    if (created) {
      try { unlinkSync(tmpPath); } catch { /* ignore */ }
    }
    throw error;
  }
}

function lstatIfExists(candidatePath: string) {
  try {
    return lstatSync(candidatePath);
  } catch {
    return undefined;
  }
}

function isRealContained(rootReal: string, candidateReal: string): boolean {
  const rel = relative(rootReal, candidateReal);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

interface SharedMirror {
  root: string;
  rootReal: string;
}

function prepareSharedMirror(sharedRoot: string | undefined): SharedMirror | undefined {
  if (!sharedRoot) return undefined;
  const rootStat = lstatIfExists(sharedRoot);
  if (!rootStat || rootStat.isSymbolicLink() || !rootStat.isDirectory()) return undefined;
  try {
    const rootReal = realpathSync(sharedRoot);
    return { root: sharedRoot, rootReal };
  } catch {
    return undefined;
  }
}

function ensureSharedSubdir(mirror: SharedMirror, parts: readonly string[]): string | undefined {
  let current = mirror.root;
  for (const part of parts) {
    if (!part || part === "." || part === ".." || /[\\/]/.test(part) || part.includes("\0")) {
      return undefined;
    }
    current = join(current, part);
    let stat = lstatIfExists(current);
    if (!stat) {
      try {
        mkdirSync(current);
      } catch {
        return undefined;
      }
      stat = lstatIfExists(current);
    }
    if (!stat || stat.isSymbolicLink() || !stat.isDirectory()) return undefined;
  }
  try {
    const dirReal = realpathSync(current);
    return isRealContained(mirror.rootReal, dirReal) ? current : undefined;
  } catch {
    return undefined;
  }
}

function prepareSharedDestination(
  mirror: SharedMirror,
  slug: string,
  fileName: string,
): string | undefined {
  if (!fileName || /[\\/]/.test(fileName) || fileName === "." || fileName === "..") return undefined;
  const dir = ensureSharedSubdir(mirror, ["fonts", slug]);
  if (!dir) return undefined;
  const destination = join(dir, fileName);
  const stat = lstatIfExists(destination);
  if (stat) {
    if (stat.isSymbolicLink() || !stat.isFile()) return undefined;
  }
  try {
    const dirReal = realpathSync(dir);
    if (!isRealContained(mirror.rootReal, dirReal)) return undefined;
  } catch {
    return undefined;
  }
  return destination;
}

function quotePowerShell(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

async function registerWindowsFontResources(
  paths: readonly string[],
  env: NodeJS.ProcessEnv,
  existsSyncFn: (candidatePath: string) => boolean = existsSync,
): Promise<void> {
  if (paths.length === 0) return;
  const powershell = resolveWindowsSystemBinary(
    ["System32", "WindowsPowerShell", "v1.0", "powershell.exe"],
    { env, existsSync: existsSyncFn },
  );
  if (!powershell) return;
  const signature = [
    "[DllImport(\"gdi32.dll\", CharSet=CharSet.Unicode)] public static extern int AddFontResourceW(string lpFileName);",
    "[DllImport(\"user32.dll\", CharSet=CharSet.Unicode)] public static extern IntPtr SendMessageTimeoutW(IntPtr hWnd, uint Msg, UIntPtr wParam, IntPtr lParam, uint fuFlags, uint uTimeout, out UIntPtr lpdwResult);",
  ].join(" ");
  const script = [
    `$sig='${signature}'`,
    "$api=Add-Type -MemberDefinition $sig -Name FontApi -Namespace OcStudio -PassThru",
    `$paths=@(${paths.map(quotePowerShell).join(",")})`,
    "foreach($p in $paths){if($p){[void]$api::AddFontResourceW($p)}}",
    "$WM_FONTCHANGE=0x001D",
    "$result=[UIntPtr]::Zero",
    "[void]$api::SendMessageTimeoutW([IntPtr]0xffff,$WM_FONTCHANGE,[UIntPtr]::Zero,[IntPtr]::Zero,2,1000,[ref]$result)",
  ].join("; ");
  const encoded = Buffer.from(script, "utf16le").toString("base64");
  await execFileAsync(
    powershell,
    ["-NoProfile", "-NonInteractive", "-EncodedCommand", encoded],
    { env, timeout: 10_000, windowsHide: true },
  );
}

async function defaultRefreshFontCache(
  platform: NodeJS.Platform,
  env: NodeJS.ProcessEnv,
  installDir: string,
  installedFiles: InstalledFontFile[],
  existsSyncFn: (candidatePath: string) => boolean = existsSync,
): Promise<string | undefined> {
  const safeEnv = scrubSecretEnv(env);
  if (platform === "linux") {
    try {
      await execFileAsync("fc-cache", ["-f", installDir], { env: safeEnv, timeout: 15_000 });
      return "Refreshed fontconfig cache (fc-cache -f).";
    } catch {
      return "Installed to user font directory (fc-cache unavailable; restart apps if needed).";
    }
  }
  if (platform === "win32") {
    const regExe = resolveWindowsSystemBinary(["System32", "reg.exe"], {
      env,
      existsSync: existsSyncFn,
    });
    if (regExe) {
      for (const file of installedFiles) {
        const displayName = file.fullName?.trim() ||
          `${file.family} ${file.weight}${file.style === "italic" ? " Italic" : ""}`;
        const valueName = `${displayName} (TrueType)`;
        try {
          await execFileAsync(
            regExe,
            ["add", "HKCU\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Fonts", "/v", valueName, "/t", "REG_SZ", "/d", file.userPath, "/f"],
            { env: safeEnv, timeout: 8_000, windowsHide: true },
          );
        } catch { /* best effort */ }
      }
    }
    try {
      await registerWindowsFontResources(
        installedFiles.map((file) => file.userPath),
        safeEnv,
        existsSyncFn,
      );
    } catch { /* best effort */ }
    return "Registered font in per-user Windows registry (HKCU) and broadcast font change.";
  }
  return "Installed to ~/Library/Fonts/oc-studio (available immediately to macOS apps).";
}

/** Workspace and shared-library files are not visible to applications until copied. */
function isLibraryOnly(font: LocalFontRecord): boolean {
  return font.source === "workspace" || font.source === "shared";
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
  const requestedStyles: Array<"normal" | "italic"> = options.italic ? ["normal", "italic"] : ["normal"];
  const requestedTuples = weights.flatMap((weight) =>
    requestedStyles.map((style) => ({ weight, style })),
  );
  const installDir = resolveUserFontsDir(platform, env, home);
  const slug = slugifyFamily(cleanFamily);
  const sharedRoot = options.sharedLibraryDir;
  const sharedMirror = prepareSharedMirror(sharedRoot);
  const sharedFontsDir = sharedMirror ? join(sharedMirror.root, "fonts", slug) : undefined;
  const mirrorExistingToShared = (sourcePath: string): string | undefined => {
    if (!sharedMirror || !sharedFontsDir) return undefined;
    const destination = prepareSharedDestination(sharedMirror, slug, basename(sourcePath));
    if (!destination) return undefined;
    try {
      if (!lstatIfExists(destination)) {
        atomicWriteBuffer(destination, readFileSync(sourcePath));
      }
      return destination;
    } catch {
      return undefined;
    }
  };

  if (!options.force) {
    const local = listLocalFonts({
      ...options,
      query: cleanFamily,
      ...(options.checkText ? { checkText: options.checkText } : {}),
      limit: 200,
    }).filter((item) => matchesRequestedFamily(item, cleanFamily))
      // Prefer copies that applications can already load over workspace/shared ones.
      .sort((a, b) => Number(isLibraryOnly(a)) - Number(isLibraryOnly(b)));
    const faceKey = (face: LocalFontRecord): string => `${face.path}\0${face.weight}\0${face.italic}`;
    const chosen = new Map<string, {
      match: LocalFontRecord;
      style: "normal" | "italic";
      weights: number[];
    }>();
    let covered = true;
    for (const tuple of requestedTuples) {
      const italic = tuple.style === "italic";
      let selection: { match: LocalFontRecord; style: "normal" | "italic"; weights: number[] } | undefined;
      for (const existing of chosen.values()) {
        const range = existing.match.weightRange;
        if (
          existing.style === tuple.style &&
          existing.match.italic === italic &&
          range &&
          tuple.weight >= range.min &&
          tuple.weight <= range.max
        ) {
          selection = existing;
          break;
        }
      }
      if (!selection) {
        const exact = local.find((candidate) =>
          !chosen.has(faceKey(candidate)) && candidate.italic === italic && candidate.weight === tuple.weight,
        );
        const ranged = local.find((candidate) => {
          const range = candidate.weightRange;
          return !chosen.has(faceKey(candidate)) &&
            candidate.italic === italic &&
            range !== undefined &&
            tuple.weight >= range.min &&
            tuple.weight <= range.max;
        });
        const match = exact ?? ranged;
        if (match) {
          selection = { match, style: tuple.style, weights: [] };
          chosen.set(faceKey(match), selection);
        }
      }
      if (!selection) {
        covered = false;
        break;
      }
      selection.weights.push(tuple.weight);
    }
    if (covered) {
      const copies = new Map<string, string>();
      for (const { match } of chosen.values()) {
        if (!isLibraryOnly(match) || copies.has(match.path)) continue;
        const sourceBytes = readFileSync(match.path);
        const fileName = basename(match.path);
        let userPath = platform === "win32" ? win32.join(installDir, fileName) : join(installDir, fileName);
        if (existsSync(userPath)) {
          try {
            const existingBytes = readFileSync(userPath);
            if (Buffer.compare(existingBytes, sourceBytes) !== 0) {
              const ext = extname(fileName);
              const stem = ext ? fileName.slice(0, -ext.length) : fileName;
              const hash = createHash("sha256").update(sourceBytes).digest("hex").slice(0, 8);
              const uniqueName = `${stem}-${hash}${ext}`;
              userPath = platform === "win32" ? win32.join(installDir, uniqueName) : join(installDir, uniqueName);
            }
          } catch {
            // If existing target cannot be read, fall through to hashed name below.
            const ext = extname(fileName);
            const stem = ext ? fileName.slice(0, -ext.length) : fileName;
            const hash = createHash("sha256").update(sourceBytes).digest("hex").slice(0, 8);
            const uniqueName = `${stem}-${hash}${ext}`;
            userPath = platform === "win32" ? win32.join(installDir, uniqueName) : join(installDir, uniqueName);
          }
        }
        atomicWriteBuffer(userPath, sourceBytes);
        copies.set(match.path, userPath);
      }
      const files: InstalledFontFile[] = [...chosen.values()].map((selection) => {
        const sharedPath = mirrorExistingToShared(selection.match.path);
        const coveredWeights = [...selection.weights].sort((a, b) => a - b);
        return {
          family: selection.match.family,
          ...(selection.match.fullName ? { fullName: selection.match.fullName } : {}),
          weight: coveredWeights[0] ?? selection.match.weight,
          ...(selection.match.weightRange ? { weightRange: selection.match.weightRange } : {}),
          style: selection.style,
          userPath: copies.get(selection.match.path) ?? selection.match.path,
          ...(sharedPath ? { sharedPath } : {}),
          bytes: 0,
          glyphCount: selection.match.glyphCount,
          ...(selection.match.glyphCoverage ? { glyphCoverage: selection.match.glyphCoverage } : {}),
        };
      });
      const copied = files.filter((file) => [...copies.values()].includes(file.userPath));
      const cacheRefreshNote = copied.length === 0
        ? undefined
        : options.refreshFontCache
          ? await options.refreshFontCache(copied)
          : await defaultRefreshFontCache(platform, env, installDir, copied, options.existsSync ?? existsSync);
      return {
        status: copied.length > 0 ? "installed" : "already_installed",
        ...(cacheRefreshNote ? { cacheRefreshNote } : {}),
        family: files[0]?.family ?? local[0]?.family ?? cleanFamily,
        installDir,
        ...(files.some((file) => file.sharedPath) && sharedFontsDir ? { sharedFontsDir } : {}),
        files,
        ...(files[0]?.glyphCoverage ? { glyphCoverage: files[0].glyphCoverage } : {}),
      };
    }
  }

  const downloads = await resolveGoogleFontTtfUrls(cleanFamily, weights, {
    ...(options.italic ? { italic: true } : {}),
    ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
    ...(options.signal ? { signal: options.signal } : {}),
  });

  const installedFiles: InstalledFontFile[] = [];
  const coverageSets: Array<ReturnType<typeof inspectFontBuffer>["codePoints"]> = [];

  for (const dl of downloads) {
    const buf = await downloadFontBinary(dl.url, {
      ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
      ...(options.signal ? { signal: options.signal } : {}),
    });
    const parsed = inspectFontBuffer(buf);
    if (!parsed.valid || parsed.format === "unknown") {
      throw new Error(`Downloaded file for "${cleanFamily}" (${dl.weight}) is not a valid TTF/OTF font.`);
    }
    coverageSets.push(parsed.codePoints);
    const weightRange = dl.weightRange ?? parsed.weightRange;
    const suffix = weightRange
      ? `${weightRange.min}-${weightRange.max}${dl.style === "italic" ? "-italic" : ""}`
      : dl.style === "italic" ? `${dl.weight}-italic` : String(dl.weight);
    const fileName = `${slug}-${suffix}.${parsed.format}`;
    const userPath = platform === "win32" ? win32.join(installDir, fileName) : join(installDir, fileName);
    atomicWriteBuffer(userPath, buf);

    let sharedPath: string | undefined;
    if (sharedMirror) {
      const destination = prepareSharedDestination(sharedMirror, slug, fileName);
      if (destination) {
        try {
          atomicWriteBuffer(destination, buf);
          sharedPath = destination;
        } catch {
          sharedPath = undefined;
        }
      }
    }
    const coverage = options.checkText ? checkTextGlyphs(parsed.codePoints, options.checkText) : undefined;
    const fullName = parsed.fullName?.trim();
    installedFiles.push({
      family: parsed.family ?? cleanFamily,
      ...(fullName ? { fullName } : {}),
      weight: dl.weight,
      ...(weightRange ? { weightRange } : {}),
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
    : await defaultRefreshFontCache(
      platform,
      env,
      installDir,
      installedFiles,
      options.existsSync ?? existsSync,
    );
  const overallCoverage = options.checkText ? checkTextGlyphs({ has: (cp) => coverageSets.some((set) => set.has(cp)) }, options.checkText) : undefined;

  return {
    status: "installed",
    family: installedFiles[0]?.family ?? cleanFamily,
    installDir,
    ...(installedFiles.some((file) => file.sharedPath) && sharedFontsDir ? { sharedFontsDir } : {}),
    files: installedFiles,
    ...(cacheRefreshNote ? { cacheRefreshNote } : {}),
    ...(overallCoverage ? { glyphCoverage: overallCoverage } : {}),
  };
}
