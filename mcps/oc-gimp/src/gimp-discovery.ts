/** Cross-platform GIMP 3.x discovery and install guidance for oc-gimp. */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import type { GimpBinary, GimpVersionParts, JsonObject } from "./types.js";

export interface GimpProbeCommandResult { status: number | null; exitCode?: number | null; stdout: string; stderr: string; error?: string; errorCode?: string; timedOut?: boolean; truncated?: boolean; }
export interface GimpProbeCommandOptions { timeoutMs: number; env: NodeJS.ProcessEnv; platform: NodeJS.Platform; }
export type GimpProbeCommandRunner = (command: string, args: string[], options: GimpProbeCommandOptions) => GimpProbeCommandResult | Promise<GimpProbeCommandResult>;
export type GimpRegistryQuery = (key: string, valueName?: string) => string | null;
export interface GimpExecutablePair { cliPath: string; guiPath: string; }
export interface DetectGimpOptions {
  platform?: NodeJS.Platform; env?: NodeJS.ProcessEnv; existsSync?: (candidatePath: string) => boolean; fileExists?: (candidatePath: string) => boolean;
  probe?: GimpProbeCommandRunner; runCommand?: GimpProbeCommandRunner; registryQuery?: GimpRegistryQuery; skipRegistry?: boolean;
  timeoutMs?: number; log?: (message: string) => void;
}
interface Candidate { path: string; source: GimpBinary["source"]; prefix?: string[]; }
const SECRET_ENV_KEY = /(?:TOKEN|SECRET|API_KEY|PASSWORD|PASSWD|PRIVATE_KEY|CREDENTIAL|AUTH)/i, MAX_PROBE_OUTPUT_BYTES = 1024 * 1024;
const UNIX_CLI_NAMES = ["gimp-console-3.2", "gimp-console-3.0", "gimp-console-3", "gimp-console", "gimp-3.2", "gimp-3.0", "gimp"];
const WINDOWS_CLI_NAMES = ["gimp-console-3.2.exe", "gimp-console-3.0.exe", "gimp-console-3.exe", "gimp-console.exe", "gimp-3.2.exe", "gimp-3.0.exe", "gimp.exe"];
function getEnv(env: NodeJS.ProcessEnv, name: string): string | undefined {
  if (env[name] !== undefined) return env[name];
  const lower = name.toLowerCase();
  for (const [key, value] of Object.entries(env)) if (key.toLowerCase() === lower) return value;
  return undefined;
}
function stripQuotes(value: string): string { return value.trim().replace(/^"(.*)"$/, "$1"); }
function isAbsoluteFor(platform: NodeJS.Platform, candidate: string): boolean {
  if (!candidate || candidate.includes("\0")) return false;
  return platform === "win32" ? path.win32.isAbsolute(candidate) && /^(?:[A-Za-z]:[\\/]|[\\/]{2}[^\\/])/.test(candidate) : path.posix.isAbsolute(candidate);
}
function safeExists(fileExists: (candidatePath: string) => boolean, candidatePath: string): boolean { try { return fileExists(candidatePath); } catch { return false; } }
function sanitizeEnvCandidate(raw: string | undefined, platform: NodeJS.Platform): string | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  const cleaned = stripQuotes(raw);
  if (!cleaned || cleaned.includes("\0") || /[\r\n]/.test(cleaned) || cleaned.startsWith("-")) return null;
  return isAbsoluteFor(platform, cleaned) ? cleaned : null;
}

/** Parse `gimp-console --version` output (GIMP 2.x and 3.x formats). */
export function parseGimpVersion(output: string): GimpVersionParts | null {
  if (typeof output !== "string") return null;
  const clean = output.replace(/^\uFEFF/, "").replace(/\r/g, "");
  const patterns = [
    /GIMP\s+(?:version\s+)?v?(\d+)\.(\d+)(?:\.(\d+))?/i,
    /GNU\s+Image\s+Manipulation\s+Program[^\n]*?v?(\d+)\.(\d+)(?:\.(\d+))?/i,
    /(?:^|\n)\s*version\s+v?(\d+)\.(\d+)(?:\.(\d+))?/i,
    /(?:^|\n)\s*v?(\d+)\.(\d+)(?:\.(\d+))?\s*(?:\(|$)/m,
  ];
  for (const pattern of patterns) {
    const match = clean.match(pattern);
    if (!match) continue;
    const major = Number.parseInt(match[1], 10), minor = Number.parseInt(match[2], 10);
    const patch = match[3] === undefined ? 0 : Number.parseInt(match[3], 10);
    if (!Number.isFinite(major) || !Number.isFinite(minor) || !Number.isFinite(patch)) continue;
    return { major, minor, patch, raw: clean.trim() };
  }
  return null;
}

function parseRegOutput(output: string, valueName?: string): string | null {
  let fallback: string | null = null;
  for (const raw of output.split(/\r?\n/)) {
    const match = raw.match(/^\s*(.+?)\s+REG_(?:SZ|EXPAND_SZ|MULTI_SZ)\s+(.*)$/i);
    if (!match) continue;
    const name = match[1].trim(), value = match[2].trim();
    const wanted = valueName === undefined || valueName === "" || valueName === "(Default)";
    if (wanted && (name === "(Default)" || name.toLowerCase() === "default" || name.length === 0)) return value;
    if (!wanted && name.toLowerCase() === valueName.toLowerCase()) return value;
    if (fallback === null) fallback = value;
  }
  return valueName === undefined ? fallback : null;
}
function safeWindowsRoot(value: string | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || !isAbsoluteFor("win32", trimmed) || trimmed.split(/[\\/]+/).some((segment) => segment === "..")) return null;
  try { return existsSync(trimmed) ? trimmed : null; } catch { return null; }
}
function makeDefaultRegistryQuery(platform: NodeJS.Platform, env: NodeJS.ProcessEnv): GimpRegistryQuery {
  if (platform !== "win32") return () => null;
  const systemRoot = getEnv(env, "SystemRoot"), windir = getEnv(env, "WINDIR");
  let root: string | null = null;
  for (const raw of [systemRoot, windir]) {
    if (raw === undefined) continue;
    root = safeWindowsRoot(raw);
    if (root) break;
  }
  if (!root && systemRoot === undefined && windir === undefined) root = safeWindowsRoot("C:\\Windows");
  if (!root) return () => null;
  const regExe = path.win32.join(root, "System32", "reg.exe");
  try { if (!existsSync(regExe)) return () => null; } catch { return () => null; }
  return (key: string, valueName?: string): string | null => {
    const args = ["query", key];
    if (valueName !== undefined && valueName !== "" && valueName !== "(Default)") args.push("/v", valueName);
    else args.push("/ve");
    try {
      const result = spawnSync(regExe, args, { encoding: "utf8", windowsHide: true, shell: false, timeout: 3000 });
      if (result.error || result.status !== 0 || typeof result.stdout !== "string") return null;
      return parseRegOutput(result.stdout, valueName);
    } catch { return null; }
  };
}
function stripRegistryPath(value: string, env: NodeJS.ProcessEnv): string {
  let text = value.trim().replace(/%([^%]+)%/g, (whole, name: string) => getEnv(env, name) ?? whole);
  const quoted = text.match(/^"([^"]+)"(?:,\s*-?\d+)?$/);
  if (quoted) text = quoted[1];
  else text = text.replace(/,\s*-?\d+$/, "").replace(/^"(.*)"$/, "$1");
  return text.trim();
}
function registryBinCandidates(value: string, env: NodeJS.ProcessEnv, fileExists: (candidatePath: string) => boolean): string[] {
  const cleaned = stripRegistryPath(value, env);
  if (!cleaned) return [];
  const win = path.win32, out: string[] = [];
  if (/\.exe$/i.test(cleaned)) {
    out.push(cleaned);
    const base = win.basename(cleaned).toLowerCase();
    if (/^gimp(?:-console)?(?:[-.]3(?:\.\d+)*)?\.exe$/.test(base)) {
      const pair = pairCliAndGuiExecutable(cleaned, "win32", fileExists);
      if (pair?.cliPath) out.push(pair.cliPath);
    }
    return out;
  }
  const dirs = /[\\/]bin$/i.test(cleaned) ? [cleaned] : [win.join(cleaned, "bin"), cleaned];
  for (const dir of dirs) for (const name of WINDOWS_CLI_NAMES) {
    const full = win.join(dir, name);
    if (safeExists(fileExists, full)) out.push(full);
  }
  return out;
}
function collectWindowsRegistryCandidates(
  env: NodeJS.ProcessEnv, fileExists: (candidatePath: string) => boolean, query: GimpRegistryQuery,
  add: (candidatePath: string, source: GimpBinary["source"]) => void,
): void {
  const hives = ["HKCU", "HKLM", "HKLM\\Software\\WOW6432Node"];
  const uninstallIds = ["GIMP-3.2", "GIMP-3.0", "GIMP-3", "GIMP 3.2", "GIMP 3.0", "GIMP 3"];
  for (const hive of hives) {
    const uninstallBase = hive.startsWith("HKLM\\Software\\WOW6432Node")
      ? `${hive}\\Microsoft\\Windows\\CurrentVersion\\Uninstall`
      : `${hive}\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall`;
    for (const id of uninstallIds) for (const valueName of ["InstallLocation", "DisplayIcon", "UninstallString"]) {
      let value: string | null = null;
      try { value = query(`${uninstallBase}\\${id}`, valueName); } catch { value = null; }
      if (value) for (const c of registryBinCandidates(value, env, fileExists)) add(c, "registry");
    }
    const appPathsBase = hive.startsWith("HKLM\\Software\\WOW6432Node")
      ? `${hive}\\Microsoft\\Windows\\CurrentVersion\\App Paths`
      : `${hive}\\Software\\Microsoft\\Windows\\CurrentVersion\\App Paths`;
    for (const exeName of WINDOWS_CLI_NAMES) {
      const key = `${appPathsBase}\\${exeName}`;
      for (const valueName of ["(Default)", undefined]) {
        let value: string | null = null;
        try { value = query(key, valueName); } catch { value = null; }
        if (value) {
          for (const c of registryBinCandidates(value, env, fileExists)) add(c, "registry");
          break;
        }
      }
    }
  }
}

export function pairCliAndGuiExecutable(
  candidatePath: string, platform: NodeJS.Platform = process.platform,
  fileExists: (candidatePath: string) => boolean = existsSync,
): GimpExecutablePair | null {
  const trimmed = stripQuotes(candidatePath);
  if (!trimmed) return null;
  if (platform !== "win32") return { cliPath: trimmed, guiPath: trimmed };
  const win = path.win32, dir = win.dirname(trimmed), base = win.basename(trimmed).toLowerCase();
  const match = base.match(/^(gimp)(-console)?(-3(?:\.\d+)*)?\.exe$/);
  if (!match) return { cliPath: trimmed, guiPath: trimmed };
  const isCli = Boolean(match[2]), suffix = match[3] ?? "";
  const versionedGui = `gimp${suffix}.exe`, versionedCli = `gimp-console${suffix}.exe`;
  const firstExisting = (names: string[], fallback: string): string => {
    for (const name of names) {
      const full = win.join(dir, name);
      if (safeExists(fileExists, full)) return full;
    }
    return win.join(dir, fallback);
  };
  if (isCli) {
    const guiCandidates = suffix
      ? [versionedGui, "gimp.exe", "gimp-3.2.exe", "gimp-3.0.exe", "gimp-3.exe"]
      : ["gimp.exe", "gimp-3.2.exe", "gimp-3.0.exe", "gimp-3.exe"];
    const guiPath = firstExisting(guiCandidates, versionedGui);
    return { cliPath: trimmed, guiPath };
  }
  const cliCandidates = suffix
    ? [versionedCli, "gimp-console.exe", "gimp-console-3.2.exe", "gimp-console-3.0.exe", "gimp-console-3.exe"]
    : ["gimp-console.exe", "gimp-console-3.2.exe", "gimp-console-3.0.exe", "gimp-console-3.exe"];
  const cliPath = firstExisting(cliCandidates, versionedCli);
  return { cliPath, guiPath: trimmed };
}

function windowsDefaultBinDirs(env: NodeJS.ProcessEnv): Array<{ dir: string; source: GimpBinary["source"] }> {
  const win = path.win32, dirs: Array<{ dir: string; source: GimpBinary["source"] }> = [];
  const programRoots = [getEnv(env, "ProgramFiles"), getEnv(env, "ProgramW6432"), getEnv(env, "ProgramFiles(x86)")]
    .filter((value): value is string => typeof value === "string" && value.trim().length > 0);
  if (programRoots.length === 0) programRoots.push("C:\\Program Files");
  for (const root of programRoots) {
    if (!isAbsoluteFor("win32", root)) continue;
    dirs.push({ dir: win.join(root, "GIMP 3", "bin"), source: "windows-default" });
    dirs.push({ dir: win.join(root, "GIMP 2", "bin"), source: "windows-default" });
  }
  const local = getEnv(env, "LOCALAPPDATA");
  if (local && isAbsoluteFor("win32", local)) {
    dirs.push({ dir: win.join(local, "Programs", "GIMP 3", "bin"), source: "windows-default" });
    dirs.push({ dir: win.join(local, "Programs", "GIMP 2", "bin"), source: "windows-default" });
    dirs.push({ dir: win.join(local, "Microsoft", "WindowsApps"), source: "windows-default" });
  }
  return dirs;
}
function scanVersionedConsoleNames(dir: string): string[] {
  try {
    return readdirSync(dir).filter((name) => /^gimp-console-3(?:\.\d+)*\.exe$/i.test(name)).sort().reverse();
  } catch { return []; }
}

function collectCandidates(
  platform: NodeJS.Platform, env: NodeJS.ProcessEnv, fileExists: (candidatePath: string) => boolean,
  registryQuery: GimpRegistryQuery | undefined, skipRegistry: boolean,
): Candidate[] {
  const win = path.win32, posix = path.posix, p = platform === "win32" ? win : posix;
  const candidates: Candidate[] = [], seen = new Set<string>();
  const add = (candidatePath: string, source: GimpBinary["source"], prefix?: string[]): void => {
    const cleaned = stripQuotes(candidatePath);
    if (!cleaned || !isAbsoluteFor(platform, cleaned)) return;
    const key = `${platform === "win32" ? win.normalize(cleaned).toLowerCase() : posix.normalize(cleaned)}::${(prefix ?? []).join(" ")}`;
    if (seen.has(key)) return;
    seen.add(key);
    candidates.push({ path: cleaned, source, ...(prefix ? { prefix } : {}) });
  };
  for (const envName of ["GIMP_BIN", "GIMP_CONSOLE_PATH"]) {
    const cleaned = sanitizeEnvCandidate(getEnv(env, envName), platform);
    if (cleaned) add(cleaned, "env");
  }
  const pathValue = getEnv(env, "PATH") ?? getEnv(env, "Path") ?? "";
  const delimiter = platform === "win32" ? ";" : ":";
  const pathNames = platform === "win32" ? WINDOWS_CLI_NAMES : UNIX_CLI_NAMES;
  for (const rawDir of pathValue.split(delimiter)) {
    const dir = stripQuotes(rawDir);
    if (!dir || dir === "." || !isAbsoluteFor(platform, dir)) continue;
    for (const name of pathNames) {
      const candidatePath = p.join(dir, name);
      if (safeExists(fileExists, candidatePath)) add(candidatePath, "path");
    }
  }
  if (platform === "win32") {
    const query = registryQuery ?? makeDefaultRegistryQuery(platform, env);
    if (!skipRegistry) collectWindowsRegistryCandidates(env, fileExists, query, add);
    for (const { dir, source } of windowsDefaultBinDirs(env)) {
      const names = [...scanVersionedConsoleNames(dir), ...WINDOWS_CLI_NAMES];
      for (const name of names) {
        const candidatePath = win.join(dir, name);
        if (safeExists(fileExists, candidatePath)) add(candidatePath, source);
      }
    }
  } else if (platform === "darwin") {
    const appBases = ["/Applications/GIMP.app/Contents/MacOS", "/Applications/GIMP-3.app/Contents/MacOS"];
    const home = getEnv(env, "HOME");
    if (home && isAbsoluteFor("darwin", home)) appBases.push(posix.join(home, "Applications", "GIMP.app", "Contents", "MacOS"));
    for (const base of appBases) for (const name of UNIX_CLI_NAMES) {
      const candidatePath = posix.join(base, name);
      if (safeExists(fileExists, candidatePath)) add(candidatePath, "macos-app");
    }
  } else {
    const binDirs = ["/usr/bin", "/usr/local/bin", "/snap/bin"];
    for (const dir of binDirs) for (const name of UNIX_CLI_NAMES) {
      const candidatePath = posix.join(dir, name);
      if (safeExists(fileExists, candidatePath)) add(candidatePath, "path");
    }
    for (const flatpakPath of ["/usr/bin/flatpak", "/usr/local/bin/flatpak"]) {
      if (!safeExists(fileExists, flatpakPath)) continue;
      for (const consoleName of ["gimp-console-3.2", "gimp-console-3.0", "gimp-console-3", "gimp-console"]) {
        add(flatpakPath, "flatpak", ["run", `--command=${consoleName}`, "org.gimp.GIMP"]);
      }
    }
  }
  return candidates;
}

function sanitizeProbeEnv(platform: NodeJS.Platform, env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const copy: NodeJS.ProcessEnv = { ...env };
  for (const key of Object.keys(copy)) {
    if (SECRET_ENV_KEY.test(key)) { delete copy[key]; continue; }
    if (platform === "win32" && /^(?:LANG|LC_ALL)$/i.test(key)) delete copy[key];
  }
  if (platform === "linux") copy.DBUS_SESSION_BUS_ADDRESS = "disabled:";
  return copy;
}
function defaultProbe(command: string, args: string[], options: GimpProbeCommandOptions): Promise<GimpProbeCommandResult> {
  return new Promise((resolve) => {
    let stdout = "", stderr = "", captured = 0, truncated = false, settled = false, timedOut = false;
    let child: ChildProcess;
    try {
      child = spawn(command, args, { shell: false, windowsHide: true, env: options.env, stdio: ["ignore", "pipe", "pipe"] });
    } catch (error) { resolve({ status: null, stdout, stderr, error: error instanceof Error ? error.message : String(error) }); return; }
    const cut = (): void => { if (truncated) return; truncated = true; try { child.kill("SIGKILL"); } catch { /* gone */ } };
    const timer = setTimeout(() => { timedOut = true; try { child.kill("SIGKILL"); } catch { /* gone */ } }, Math.max(100, options.timeoutMs));
    const collect = (chunk: Buffer, stream: "stdout" | "stderr"): void => {
      if (truncated) return;
      const left = MAX_PROBE_OUTPUT_BYTES - captured;
      if (left <= 0) { cut(); return; }
      const part = chunk.length > left ? chunk.subarray(0, left) : chunk;
      if (stream === "stdout") stdout += part.toString("utf8"); else stderr += part.toString("utf8");
      captured += part.length;
      if (part.length < chunk.length) cut();
    };
    child.stdout?.on("data", (chunk: Buffer) => collect(chunk, "stdout"));
    child.stderr?.on("data", (chunk: Buffer) => collect(chunk, "stderr"));
    child.on("error", (error: NodeJS.ErrnoException) => { if (settled) return; settled = true; clearTimeout(timer); resolve({ status: null, stdout, stderr, error: error.message, errorCode: error.code, ...(truncated ? { truncated: true } : {}) }); });
    child.on("close", (code) => { if (settled) return; settled = true; clearTimeout(timer); resolve({ status: code, stdout, stderr, timedOut, ...(truncated ? { truncated: true } : {}) }); });
  });
}
function exitCodeOf(result: GimpProbeCommandResult): number | null {
  return typeof result.status === "number" ? result.status : (typeof result.exitCode === "number" ? result.exitCode : null);
}
async function probeGimpVersion(commandPath: string, prefix: string[] | undefined, probe: GimpProbeCommandRunner, options: GimpProbeCommandOptions): Promise<{ parts: GimpVersionParts; raw: string } | null> {
  const args = [...(prefix ?? []), "--version"];
  let result: GimpProbeCommandResult;
  try { result = await probe(commandPath, args, options); } catch { return null; }
  if (exitCodeOf(result) !== 0 || result.error || result.truncated) return null;
  const raw = `${result.stdout ?? ""}\n${result.stderr ?? ""}`.trim();
  const parts = parseGimpVersion(raw);
  return parts ? { parts, raw } : null;
}

export async function detectGimp(options: DetectGimpOptions = {}): Promise<GimpBinary | null> {
  const platform = options.platform ?? process.platform, env = options.env ?? process.env;
  const fileExists = options.existsSync ?? options.fileExists ?? existsSync;
  const probe = options.probe ?? options.runCommand ?? defaultProbe;
  const log = options.log ?? (() => undefined);
  const probeEnv = sanitizeProbeEnv(platform, env);
  const probeOptions: GimpProbeCommandOptions = { timeoutMs: options.timeoutMs ?? 8000, env: probeEnv, platform };
  const candidates = collectCandidates(platform, env, fileExists, options.registryQuery, options.skipRegistry ?? false);
  const attempted = new Set<string>();
  let legacy: GimpBinary | null = null;
  for (const candidate of candidates) {
    const pair = pairCliAndGuiExecutable(candidate.path, platform, fileExists);
    if (!pair) continue;
    const pairKey = `${platform === "win32" ? pair.cliPath.toLowerCase() : pair.cliPath}|${pair.guiPath}|${(candidate.prefix ?? []).join(" ")}`;
    if (attempted.has(pairKey)) continue;
    attempted.add(pairKey);
    const probed = await probeGimpVersion(pair.cliPath, candidate.prefix, probe, probeOptions);
    if (!probed) {
      if (/(^|[\\/])windowsapps[\\/]/i.test(candidate.path)) log(`Skipping unavailable WindowsApps GIMP candidate: ${candidate.path}`);
      continue;
    }
    const { parts, raw } = probed;
    const version = `${parts.major}.${parts.minor}.${parts.patch}`;
    const binary: GimpBinary = {
      cliPath: pair.cliPath, guiPath: pair.guiPath, version,
      versionParts: { major: parts.major, minor: parts.minor, patch: parts.patch, raw: parts.raw },
      platform, source: candidate.source, supported: parts.major >= 3,
      pythonFuAvailable: parts.major >= 3, rawVersion: raw,
    };
    if (binary.supported) return binary;
    if (!legacy) legacy = binary;
  }
  return legacy;
}

const CAPABILITIES_WITHOUT_GIMP = ["gimp_status", "doc_history", "doc_save"];
const CAPABILITIES_REQUIRING_GIMP = ["doc_create", "doc_open", "doc_inspect", "doc_edit_batch", "doc_mask_ops", "doc_selection_ops", "doc_color_grade", "doc_filter_ops", "doc_render_preview", "doc_export", "doc_open_in_gimp"];
export function buildGimpInstallGuidance(platform: NodeJS.Platform = process.platform, foundLegacyVersion?: string): JsonObject {
  const recommendedCommand = platform === "win32" ? "winget install --id GIMP.GIMP.3 -e" : platform === "darwin" ? "brew install --cask gimp" : "flatpak install flathub org.gimp.GIMP";
  const alternativeCommands = platform === "win32"
    ? ["choco install gimp", "Download and run the official GIMP 3.x installer from https://www.gimp.org/downloads/"]
    : platform === "darwin" ? ["Download the GIMP 3.x DMG from https://www.gimp.org/downloads/"]
      : ["sudo apt install -y gimp", "sudo dnf install -y gimp", "Download the official GIMP 3.x AppImage from https://www.gimp.org/downloads/"];
  const legacy = typeof foundLegacyVersion === "string" && foundLegacyVersion.trim() ? foundLegacyVersion.trim() : undefined;
  const nextStep = legacy
    ? `A legacy GIMP ${legacy} installation was detected, but GIMP 3.x is required for Python-Fu automation. Inform the user and offer to install GIMP 3.x with "${recommendedCommand}" only after explicit user approval (never install silently), or share https://www.gimp.org/downloads/. After installation, re-run gimp_status { refresh: true }.`
    : `Inform the user that GIMP 3.x is not installed on this machine and offer to install it with "${recommendedCommand}" only after explicit user approval (never install silently), or share https://www.gimp.org/downloads/. After installation, re-run gimp_status { refresh: true }.`;
  return { required: true, requiresUserApproval: true, platform, recommendedCommand, alternativeCommands, downloadUrl: "https://www.gimp.org/downloads/",
    availableWithoutGimp: [...CAPABILITIES_WITHOUT_GIMP], requiresGimp: [...CAPABILITIES_REQUIRING_GIMP],
    ...(legacy ? { detectedLegacyVersion: legacy } : {}), nextStep };
}
