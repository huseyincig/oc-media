/** Cross-platform Krita 5.x discovery, install guidance, and resource path resolution. */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import process from "node:process";
import type { JsonObject, KritaBinary, KritaVersionParts } from "./types.js";

export interface KritaProbeCommandResult {
  status: number | null; exitCode?: number | null; stdout: string; stderr: string;
  error?: string; errorCode?: string; timedOut?: boolean; truncated?: boolean;
}
export interface KritaProbeCommandOptions { timeoutMs: number; env: NodeJS.ProcessEnv; platform: NodeJS.Platform; }
export type KritaProbeCommandRunner = (command: string, args: string[], options: KritaProbeCommandOptions) => KritaProbeCommandResult | Promise<KritaProbeCommandResult>;
export type KritaRegistryQuery = (key: string, valueName?: string) => string | null;
export interface DetectKritaOptions {
  platform?: NodeJS.Platform; env?: NodeJS.ProcessEnv;
  existsSync?: (candidatePath: string) => boolean; fileExists?: (candidatePath: string) => boolean;
  probe?: KritaProbeCommandRunner; runCommand?: KritaProbeCommandRunner;
  registryQuery?: KritaRegistryQuery; skipRegistry?: boolean; timeoutMs?: number; log?: (message: string) => void;
}
export interface KritaResourcePaths {
  dataDir: string; pykritaDir: string; pluginDir: string;
  desktopFilePath: string; kritaRcPath: string; discoveryPath: string;
}
interface Candidate { path: string; source: KritaBinary["source"]; prefix?: string[]; }

const SECRET_ENV_KEY = /(?:TOKEN|SECRET|API_?KEY|PASSWORD|PASSWD|PRIVATE_KEY|CREDENTIAL|AUTH|ACCESS_?KEY|SESSION|COOKIE)/i;
const MAX_PROBE_OUTPUT_BYTES = 1024 * 1024;
const UNIX_NAMES = ["krita"];
const WINDOWS_NAMES = ["krita.exe"];
const CAPABILITIES_WITHOUT_KRITA = ["krita_status", "krita_bridge_setup", "doc_inspect", "doc_history"];
const CAPABILITIES_REQUIRING_KRITA = [
  "doc_create", "doc_open", "doc_save", "doc_open_in_krita", "doc_layer_ops", "doc_paint_ops",
  "doc_vector_text", "doc_filter_color", "doc_animation_ops", "doc_render_export",
];

function getEnv(env: NodeJS.ProcessEnv, name: string): string | undefined {
  if (env[name] !== undefined) return env[name];
  const lower = name.toLowerCase();
  for (const [key, value] of Object.entries(env)) if (key.toLowerCase() === lower) return value;
  return undefined;
}
function stripQuotes(value: string): string { return value.trim().replace(/^"(.*)"$/, "$1"); }
function isAbsoluteFor(platform: NodeJS.Platform, candidate: string): boolean {
  if (!candidate || candidate.includes("\0")) return false;
  if (platform === "win32") return path.win32.isAbsolute(candidate) && /^(?:[A-Za-z]:[\\/]|[\\/]{2}[^\\/])/.test(candidate);
  return path.posix.isAbsolute(candidate);
}
function safeExists(fileExists: (candidatePath: string) => boolean, candidatePath: string): boolean {
  try { return fileExists(candidatePath); } catch { return false; }
}
function sanitizeEnvCandidate(raw: string | undefined, platform: NodeJS.Platform): string | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  const cleaned = stripQuotes(raw);
  if (!cleaned || cleaned.includes("\0") || /[\r\n]/.test(cleaned) || cleaned.startsWith("-")) return null;
  return isAbsoluteFor(platform, cleaned) ? cleaned : null;
}
function resolveHome(platform: NodeJS.Platform, env: NodeJS.ProcessEnv, homeDir?: string): string {
  const fromEnv = getEnv(env, "HOME") ?? (platform === "win32" ? getEnv(env, "USERPROFILE") : undefined);
  return homeDir?.trim() || fromEnv?.trim() || homedir();
}

/** Parse Krita `--version` output (for example `krita 5.2.6`). */
export function parseKritaVersion(output: string): KritaVersionParts | null {
  if (typeof output !== "string") return null;
  const clean = output.replace(/^\uFEFF/, "").replace(/\r/g, "");
  const patterns = [
    /Krita[\s-]+(?:version\s*[:=-]?\s*)?v?(\d+)\.(\d+)(?:\.(\d+))?/i,
    /(?:^|\n)\s*version\s*[:=-]?\s*v?(\d+)\.(\d+)(?:\.(\d+))?/i,
    /^\s*v?(\d+)\.(\d+)(?:\.(\d+))?\b/m,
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
function sanitizeProbeEnv(platform: NodeJS.Platform, env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const copy: NodeJS.ProcessEnv = { ...env };
  for (const key of Object.keys(copy)) {
    if (SECRET_ENV_KEY.test(key)) { delete copy[key]; continue; }
    if (platform === "win32" && /^(?:LANG|LC_ALL)$/i.test(key)) delete copy[key];
  }
  if (platform === "linux") copy.DBUS_SESSION_BUS_ADDRESS = "disabled:";
  return copy;
}
function defaultProbe(command: string, args: string[], options: KritaProbeCommandOptions): Promise<KritaProbeCommandResult> {
  return new Promise((resolve) => {
    let stdout = "", stderr = "", captured = 0, truncated = false, settled = false, timedOut = false;
    let child: ChildProcess;
    try { child = spawn(command, args, { shell: false, windowsHide: true, env: options.env, stdio: ["ignore", "pipe", "pipe"] }); }
    catch (error) { resolve({ status: null, stdout, stderr, error: error instanceof Error ? error.message : String(error) }); return; }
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
    child.on("error", (error: NodeJS.ErrnoException) => {
      if (settled) return; settled = true; clearTimeout(timer);
      resolve({ status: null, stdout, stderr, error: error.message, errorCode: error.code, ...(truncated ? { truncated: true } : {}) });
    });
    child.on("close", (code) => {
      if (settled) return; settled = true; clearTimeout(timer);
      resolve({ status: code, stdout, stderr, timedOut, ...(truncated ? { truncated: true } : {}) });
    });
  });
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
function makeDefaultRegistryQuery(platform: NodeJS.Platform, env: NodeJS.ProcessEnv): KritaRegistryQuery {
  if (platform !== "win32") return () => null;
  const systemRoot = getEnv(env, "SystemRoot"), windir = getEnv(env, "WINDIR");
  let root: string | null = null;
  for (const raw of [systemRoot, windir]) { if (raw === undefined) continue; root = safeWindowsRoot(raw); if (root) break; }
  if (!root && systemRoot === undefined && windir === undefined) root = safeWindowsRoot("C:\\Windows");
  if (!root) return () => null;
  const regExe = path.win32.join(root, "System32", "reg.exe");
  try { if (!existsSync(regExe)) return () => null; } catch { return () => null; }
  return (key: string, valueName?: string): string | null => {
    const args = ["query", key];
    if (valueName !== undefined && valueName !== "" && valueName !== "(Default)") args.push("/v", valueName); else args.push("/ve");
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
  if (quoted) text = quoted[1]; else text = text.replace(/,\s*-?\d+$/, "").replace(/^"(.*)"$/, "$1");
  return text.trim();
}
function registryBinCandidates(value: string, env: NodeJS.ProcessEnv): string[] {
  const cleaned = stripRegistryPath(value, env);
  if (!cleaned) return [];
  const win = path.win32;
  if (/\.exe$/i.test(cleaned)) return [cleaned];
  return [win.join(cleaned, "bin", "krita.exe"), win.join(cleaned, "krita.exe"), cleaned];
}
function collectWindowsRegistryCandidates(
  env: NodeJS.ProcessEnv, query: KritaRegistryQuery, add: (candidatePath: string, source: KritaBinary["source"]) => void,
): void {
  const hives = ["HKCU", "HKLM", "HKLM\\Software\\WOW6432Node"];
  for (const hive of hives) {
    const base = hive.startsWith("HKLM\\Software\\WOW6432Node")
      ? `${hive}\\Microsoft\\Windows\\CurrentVersion\\Uninstall`
      : `${hive}\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall`;
    for (const id of ["Krita (x64)", "Krita", "Krita_x64", "Krita 5"]) {
      for (const valueName of ["InstallLocation", "DisplayIcon", "UninstallString"]) {
        let value: string | null = null;
        try { value = query(`${base}\\${id}`, valueName); } catch { value = null; }
        if (value) for (const candidate of registryBinCandidates(value, env)) add(candidate, "registry");
      }
    }
    for (const exeName of WINDOWS_NAMES) {
      const key = `${hive}\\Microsoft\\Windows\\CurrentVersion\\App Paths\\${exeName}`;
      for (const valueName of ["(Default)", undefined]) {
        let value: string | null = null;
        try { value = query(key, valueName); } catch { value = null; }
        if (value) { for (const candidate of registryBinCandidates(value, env)) add(candidate, "registry"); break; }
      }
    }
  }
}
function windowsDefaultPaths(env: NodeJS.ProcessEnv): string[] {
  const win = path.win32, out: string[] = [];
  const programFiles = getEnv(env, "ProgramFiles") ?? getEnv(env, "ProgramW6432") ?? "C:\\Program Files";
  if (isAbsoluteFor("win32", programFiles)) {
    out.push(win.join(programFiles, "Krita (x64)", "bin", "krita.exe"));
    out.push(win.join(programFiles, "Krita", "bin", "krita.exe"));
  }
  const local = getEnv(env, "LOCALAPPDATA");
  if (local && isAbsoluteFor("win32", local)) out.push(win.join(local, "Programs", "Krita", "bin", "krita.exe"));
  return out;
}
function collectCandidates(
  platform: NodeJS.Platform, env: NodeJS.ProcessEnv, fileExists: (candidatePath: string) => boolean,
  registryQuery: KritaRegistryQuery | undefined, skipRegistry: boolean,
): Candidate[] {
  const win = path.win32, posix = path.posix, p = platform === "win32" ? win : posix;
  const candidates: Candidate[] = [], seen = new Set<string>();
  const add = (candidatePath: string, source: KritaBinary["source"], prefix?: string[]): void => {
    const cleaned = stripQuotes(candidatePath);
    if (!cleaned || !isAbsoluteFor(platform, cleaned)) return;
    const key = `${platform === "win32" ? win.normalize(cleaned).toLowerCase() : posix.normalize(cleaned)}::${(prefix ?? []).join(" ")}`;
    if (seen.has(key)) return;
    seen.add(key);
    candidates.push({ path: cleaned, source, ...(prefix ? { prefix } : {}) });
  };
  const envBin = sanitizeEnvCandidate(getEnv(env, "KRITA_BIN"), platform);
  if (envBin) add(envBin, "env");
  const pathValue = getEnv(env, "PATH") ?? getEnv(env, "Path") ?? "", delimiter = platform === "win32" ? ";" : ":";
  const names = platform === "win32" ? WINDOWS_NAMES : UNIX_NAMES;
  for (const rawDir of pathValue.split(delimiter)) {
    const dir = stripQuotes(rawDir);
    if (!dir || dir === "." || !isAbsoluteFor(platform, dir)) continue;
    for (const name of names) {
      const candidatePath = p.join(dir, name);
      if (safeExists(fileExists, candidatePath)) add(candidatePath, "path");
    }
  }
  if (platform === "win32") {
    if (!skipRegistry) collectWindowsRegistryCandidates(env, registryQuery ?? makeDefaultRegistryQuery(platform, env), add);
    for (const candidatePath of windowsDefaultPaths(env)) if (safeExists(fileExists, candidatePath)) add(candidatePath, "windows-default");
  } else if (platform === "darwin") {
    if (safeExists(fileExists, "/Applications/krita.app/Contents/MacOS/krita")) add("/Applications/krita.app/Contents/MacOS/krita", "macos-app");
  } else {
    for (const candidatePath of ["/usr/bin/krita", "/usr/local/bin/krita"]) if (safeExists(fileExists, candidatePath)) add(candidatePath, "path");
    const home = resolveHome(platform, env);
    for (const flatpak of [getEnv(env, "FLATPAK_BIN"), "/usr/bin/flatpak", "/usr/local/bin/flatpak"]) {
      if (!flatpak || !isAbsoluteFor("linux", flatpak) || !safeExists(fileExists, flatpak)) continue;
      add(flatpak, "flatpak", ["run", "org.kde.krita"]);
    }
    if (home && isAbsoluteFor("linux", home)) {
      for (const wrapper of [posix.join(home, ".local/share/flatpak/exports/bin/org.kde.krita"), "/var/lib/flatpak/exports/bin/org.kde.krita"]) {
        if (safeExists(fileExists, wrapper)) add(wrapper, "flatpak");
      }
    }
  }
  return candidates;
}
function exitCodeOf(result: KritaProbeCommandResult): number | null {
  return typeof result.status === "number" ? result.status : (typeof result.exitCode === "number" ? result.exitCode : null);
}
async function probeKritaVersion(
  candidate: Candidate, probe: KritaProbeCommandRunner, options: KritaProbeCommandOptions,
): Promise<{ parts: KritaVersionParts; raw: string } | null> {
  const args = [...(candidate.prefix ?? []), "--version"];
  let result: KritaProbeCommandResult;
  try { result = await probe(candidate.path, args, options); } catch { return null; }
  if (exitCodeOf(result) !== 0 || result.error || result.truncated || result.timedOut) return null;
  const raw = `${result.stdout ?? ""}\n${result.stderr ?? ""}`.trim(), parts = parseKritaVersion(raw);
  return parts ? { parts, raw } : null;
}

/** Detect a local Krita 5.x binary across Windows, macOS, and Linux. */
export async function detectKrita(options: DetectKritaOptions = {}): Promise<KritaBinary | null> {
  const platform = options.platform ?? process.platform, env = options.env ?? process.env;
  const fileExists = options.existsSync ?? options.fileExists ?? existsSync;
  const probe = options.probe ?? options.runCommand ?? defaultProbe, log = options.log ?? (() => undefined);
  const probeOptions: KritaProbeCommandOptions = { timeoutMs: options.timeoutMs ?? 8000, env: sanitizeProbeEnv(platform, env), platform };
  const candidates = collectCandidates(platform, env, fileExists, options.registryQuery, options.skipRegistry ?? false);
  const attempted = new Set<string>();
  let legacy: KritaBinary | null = null;
  for (const candidate of candidates) {
    const key = `${platform === "win32" ? candidate.path.toLowerCase() : candidate.path}::${(candidate.prefix ?? []).join(" ")}`;
    if (attempted.has(key)) continue;
    attempted.add(key);
    const probed = await probeKritaVersion(candidate, probe, probeOptions);
    if (!probed) {
      if (/(^|[\\/])windowsapps[\\/]/i.test(candidate.path)) log(`Skipping unavailable WindowsApps Krita candidate: ${candidate.path}`);
      continue;
    }
    const { parts, raw } = probed;
    const binary: KritaBinary = {
      executablePath: candidate.path, version: `${parts.major}.${parts.minor}.${parts.patch}`,
      versionParts: { ...parts }, platform, source: candidate.source, supported: parts.major >= 5, rawVersion: raw,
    };
    if (binary.supported) return binary;
    if (!legacy) legacy = binary;
  }
  return legacy;
}

/** Resolve kritarc candidates in Krita's read order (`LOCALAPPDATA` first on Windows). */
export function resolveKritaRcPathCandidates(
  platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = process.env, homeDir?: string,
): string[] {
  if (platform === "win32") {
    const win = path.win32, home = resolveHome(platform, env, homeDir);
    const appData = getEnv(env, "APPDATA")?.trim() || win.join(home, "AppData", "Roaming");
    const localAppData = getEnv(env, "LOCALAPPDATA")?.trim();
    const out: string[] = [];
    if (localAppData && isAbsoluteFor("win32", localAppData)) out.push(win.join(localAppData, "kritarc"));
    const roaming = win.join(appData, "krita", "kritarc");
    if (!out.some((item) => win.normalize(item).toLowerCase() === win.normalize(roaming).toLowerCase())) out.push(roaming);
    return out;
  }
  if (platform === "darwin") {
    return [path.posix.join(resolveHome(platform, env, homeDir), "Library", "Preferences", "kritarc")];
  }
  const configHome = getEnv(env, "XDG_CONFIG_HOME")?.trim() || path.posix.join(resolveHome(platform, env, homeDir), ".config");
  return [path.posix.join(configHome, "kritarc")];
}

/** Resolve Krita resource, plugin, and config paths for the target platform. */
export function resolveKritaResourcePaths(
  platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = process.env, homeDir?: string,
): KritaResourcePaths {
  const home = resolveHome(platform, env, homeDir);
  if (platform === "win32") {
    const win = path.win32;
    const appData = getEnv(env, "APPDATA")?.trim() || win.join(home, "AppData", "Roaming");
    const dataDir = win.join(appData, "krita"), pykritaDir = win.join(dataDir, "pykrita");
    const kritaRcPath = resolveKritaRcPathCandidates(platform, env, homeDir)[0];
    return {
      dataDir, pykritaDir, pluginDir: win.join(pykritaDir, "oc_krita_bridge"),
      desktopFilePath: win.join(pykritaDir, "oc_krita_bridge.desktop"), kritaRcPath,
      discoveryPath: win.join(dataDir, "oc_krita_bridge.json"),
    };
  }
  if (platform === "darwin") {
    const posix = path.posix, dataDir = posix.join(home, "Library", "Application Support", "krita"), pykritaDir = posix.join(dataDir, "pykrita");
    return {
      dataDir, pykritaDir, pluginDir: posix.join(pykritaDir, "oc_krita_bridge"),
      desktopFilePath: posix.join(pykritaDir, "oc_krita_bridge.desktop"),
      kritaRcPath: resolveKritaRcPathCandidates(platform, env, homeDir)[0],
      discoveryPath: posix.join(dataDir, "oc_krita_bridge.json"),
    };
  }
  const posix = path.posix;
  const dataHome = getEnv(env, "XDG_DATA_HOME")?.trim() || posix.join(home, ".local", "share");
  const dataDir = posix.join(dataHome, "krita"), pykritaDir = posix.join(dataDir, "pykrita");
  return {
    dataDir, pykritaDir, pluginDir: posix.join(pykritaDir, "oc_krita_bridge"),
    desktopFilePath: posix.join(pykritaDir, "oc_krita_bridge.desktop"),
    kritaRcPath: resolveKritaRcPathCandidates(platform, env, homeDir)[0], discoveryPath: posix.join(dataDir, "oc_krita_bridge.json"),
  };
}

/** Build install guidance payload while preserving explicit-approval requirements. */
export function buildKritaInstallGuidance(
  platform: NodeJS.Platform = process.platform, foundLegacyVersion?: string,
): JsonObject {
  const recommendedCommand = platform === "win32" ? "winget install --id KDE.Krita -e"
    : platform === "darwin" ? "brew install --cask krita" : "flatpak install flathub org.kde.krita";
  const alternativeCommands = platform === "win32"
    ? ["choco install krita", "Download and run the official Krita 5.x installer from https://krita.org/en/download/"]
    : platform === "darwin"
      ? ["Download the official Krita 5.x DMG from https://krita.org/en/download/"]
      : ["sudo apt install -y krita", "sudo dnf install -y krita", "Download the official Krita 5.x AppImage from https://krita.org/en/download/"];
  const legacy = typeof foundLegacyVersion === "string" && foundLegacyVersion.trim() ? foundLegacyVersion.trim() : undefined;
  const nextStep = legacy
    ? `A legacy Krita ${legacy} installation was detected, but Krita 5.x is required. Inform the user and offer to install Krita 5.x with "${recommendedCommand}" only after explicit user approval (never install silently), or share https://krita.org/en/download/. After installation, re-run krita_status { refresh: true }.`
    : `Inform the user that Krita 5.x is not installed on this machine and offer to install it with "${recommendedCommand}" only after explicit user approval (never install silently), or share https://krita.org/en/download/. After installation, re-run krita_status { refresh: true }.`;
  return {
    required: true, requiresUserApproval: true, platform, recommendedCommand, alternativeCommands,
    downloadUrl: "https://krita.org/en/download/",
    availableWithoutKrita: [...CAPABILITIES_WITHOUT_KRITA], requiresKrita: [...CAPABILITIES_REQUIRING_KRITA],
    ...(legacy ? { detectedLegacyVersion: legacy } : {}), nextStep,
  };
}
