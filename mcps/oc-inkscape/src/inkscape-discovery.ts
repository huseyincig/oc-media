import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import type { InkscapeInfo, InkscapeSource } from "./types.js";

export interface ProbeCommandResult {
  status: number | null; exitCode?: number | null; stdout: string; stderr: string;
  error?: string; errorCode?: string; timedOut?: boolean; truncated?: boolean;
}
export interface ProbeCommandOptions { timeoutMs: number; env: NodeJS.ProcessEnv; platform: NodeJS.Platform; }
export type ProbeCommandRunner = (command: string, args: string[], options: ProbeCommandOptions) => ProbeCommandResult | Promise<ProbeCommandResult>;
export type RegistryQuery = (key: string, valueName?: string) => string | null;
export interface ExecutablePair { cliPath: string; guiPath: string; }
export interface DetectInkscapeOptions {
  platform?: NodeJS.Platform; env?: NodeJS.ProcessEnv;
  existsSync?: (candidatePath: string) => boolean; fileExists?: (candidatePath: string) => boolean;
  probe?: ProbeCommandRunner; runCommand?: ProbeCommandRunner; registryQuery?: RegistryQuery; skipRegistry?: boolean;
  timeoutMs?: number; actionListTimeoutMs?: number; probeTag?: string; log?: (message: string) => void;
}
interface Candidate { path: string; source: InkscapeSource; }
interface ActionCacheEntry { actions: string[]; supported: boolean; }
const MAX_PROBE_OUTPUT_BYTES = 1024 * 1024;
const SECRET_ENV_KEY = /(?:TOKEN|SECRET|API_?KEY|PASS(?:WORD|WD)?|_PWD\b|PRIVATE_KEY|CREDENTIAL|AUTH|ACCESS_?KEY|SESSION|COOKIE|DATABASE_URL|REDIS_URL)/i;
const actionCache = new Map<string, ActionCacheEntry>();
let probeSequence = 0;

export function clearDiscoveryCache(): void { actionCache.clear(); }
function exitCodeOf(result: ProbeCommandResult): number | null {
  return typeof result.status === "number" ? result.status : (typeof result.exitCode === "number" ? result.exitCode : null);
}
function combinedOutput(result: ProbeCommandResult): string { return `${result.stdout ?? ""}\n${result.stderr ?? ""}`; }
function isUnrecognizedAppIdTag(result: ProbeCommandResult): boolean {
  const text = combinedOutput(result);
  return /(?:unrecognized|unknown|invalid).{0,40}(?:option|flag)/i.test(text) && /app-id-tag/i.test(text);
}
function isAccessDenied(result: ProbeCommandResult): boolean {
  if (result.errorCode === "EACCES" || result.errorCode === "EPERM") return true;
  return /access is denied|access denied|permission denied/i.test(`${result.error ?? ""}\n${result.stderr ?? ""}`);
}
export function parseVersionOutput(output: string): string | null {
  const clean = output.replace(/^\uFEFF/, ""), named = clean.match(/Inkscape\s+v?(\d+(?:\.\d+){1,3})/i);
  if (named) return named[1];
  const bare = clean.match(/^\s*v?(\d+\.\d+(?:\.\d+){0,2})\b/m);
  return bare ? bare[1] : null;
}
function parseVersionParts(version: string): number[] {
  return version.split(".").map((part) => (Number.isFinite(Number.parseInt(part, 10)) ? Number.parseInt(part, 10) : 0));
}
export function parseActionList(output: string): string[] {
  const actions: string[] = [], seen = new Set<string>();
  for (const raw of output.replace(/^\uFEFF/, "").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#") || /^actions?(?:[\s-]+list)?:?$/i.test(line)) continue;
    const colon = line.indexOf(":"), head = colon > 0 ? line.slice(0, colon) : line.split(/\s+/)[0], name = head.trim();
    if (!/^[A-Za-z][A-Za-z0-9_-]*$/.test(name) || seen.has(name)) continue;
    seen.add(name);
    actions.push(name);
  }
  return actions;
}
function safeExists(fileExists: (candidatePath: string) => boolean, candidatePath: string): boolean {
  try { return fileExists(candidatePath); } catch { return false; }
}
function stripQuotes(value: string): string { return value.trim().replace(/^"(.*)"$/, "$1"); }
function expandEnvVars(value: string, env: NodeJS.ProcessEnv): string {
  return value.replace(/%([^%]+)%/g, (whole, name: string) => getEnv(env, name) ?? whole);
}
function isRejectedScriptPath(candidate: string): boolean { return /\.(?:bat|cmd)$/i.test(candidate.trim()); }
function isAbsoluteFor(platform: NodeJS.Platform, candidate: string): boolean {
  if (!candidate || candidate.includes("\0")) return false;
  if (platform === "win32") return path.win32.isAbsolute(candidate) && /^(?:[A-Za-z]:[\\/]|[\\/]{2}[^\\/])/.test(candidate);
  return path.posix.isAbsolute(candidate);
}
function isInsideDir(root: string, candidate: string): boolean {
  const relative = path.relative(root, candidate);
  return relative === "" || (!path.isAbsolute(relative) && relative !== ".." && !relative.startsWith(".." + path.sep));
}
function isInsideWorkspace(candidatePath: string): boolean {
  if (!path.isAbsolute(candidatePath)) return false;
  const roots = [path.resolve(process.cwd())], absolute = path.resolve(candidatePath);
  try { roots.push(realpathSync(process.cwd())); } catch { /* cwd may be gone */ }
  if (roots.some((root) => isInsideDir(root, absolute))) return true;
  try {
    const real = realpathSync(absolute);
    if (roots.some((root) => isInsideDir(root, real))) return true;
  } catch { /* missing candidate */ }
  try {
    const realParent = realpathSync(path.dirname(absolute));
    if (roots.some((root) => isInsideDir(root, path.join(realParent, path.basename(absolute))))) return true;
  } catch { /* missing parent */ }
  return false;
}
export function pairCliAndGuiExecutable(
  candidatePath: string, platform: NodeJS.Platform = process.platform, fileExists: (candidatePath: string) => boolean = existsSync,
): ExecutablePair | null {
  const trimmed = stripQuotes(candidatePath);
  if (!trimmed || isRejectedScriptPath(trimmed)) return null;
  if (platform !== "win32") return { cliPath: trimmed, guiPath: trimmed };
  const win = path.win32, base = win.basename(trimmed).toLowerCase();
  if (base !== "inkscape.com" && base !== "inkscape.exe") return { cliPath: trimmed, guiPath: trimmed };
  const dir = win.dirname(trimmed), comPath = win.join(dir, "inkscape.com"), exePath = win.join(dir, "inkscape.exe");
  const comExists = safeExists(fileExists, comPath), exeExists = safeExists(fileExists, exePath);
  const cliPath = base === "inkscape.com" ? (exeExists && !comExists ? exePath : comPath) : (comExists ? comPath : exePath);
  return { cliPath, guiPath: exePath };
}
function getEnv(env: NodeJS.ProcessEnv, name: string): string | undefined {
  if (env[name] !== undefined) return env[name];
  const lower = name.toLowerCase();
  for (const [key, value] of Object.entries(env)) if (key.toLowerCase() === lower) return value;
  return undefined;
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
function defaultProbe(command: string, args: string[], options: ProbeCommandOptions): Promise<ProbeCommandResult> {
  return new Promise((resolve) => {
    let stdout = "", stderr = "", capturedBytes = 0, truncated = false, settled = false, timedOut = false;
    let child: ChildProcess;
    try {
      child = spawn(command, args, { shell: false, windowsHide: true, env: options.env, stdio: ["ignore", "pipe", "pipe"] });
    } catch (error) { resolve({ status: null, stdout, stderr, error: error instanceof Error ? error.message : String(error) }); return; }
    const cutOutput = (): void => {
      if (truncated) return;
      truncated = true;
      try { child.kill("SIGKILL"); } catch { /* already exited */ }
    };
    const timer = setTimeout(() => {
      timedOut = true;
      try { child.kill("SIGKILL"); } catch { /* already exited */ }
    }, Math.max(100, options.timeoutMs));
    const collect = (chunk: Buffer, stream: "stdout" | "stderr"): void => {
      if (truncated) return;
      const remaining = MAX_PROBE_OUTPUT_BYTES - capturedBytes;
      if (remaining <= 0) { cutOutput(); return; }
      const slice = chunk.length > remaining ? chunk.subarray(0, remaining) : chunk;
      if (stream === "stdout") stdout += slice.toString("utf8"); else stderr += slice.toString("utf8");
      capturedBytes += slice.length;
      if (slice.length < chunk.length) cutOutput();
    };
    child.stdout?.on("data", (chunk: Buffer) => collect(chunk, "stdout"));
    child.stderr?.on("data", (chunk: Buffer) => collect(chunk, "stderr"));
    child.on("error", (error: NodeJS.ErrnoException) => {
      if (settled) return;
      settled = true; clearTimeout(timer);
      resolve({ status: null, stdout, stderr, error: error.message, errorCode: error.code, ...(truncated ? { truncated: true } : {}) });
    });
    child.on("close", (code) => {
      if (settled) return;
      settled = true; clearTimeout(timer);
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
function makeDefaultRegistryQuery(platform: NodeJS.Platform, env: NodeJS.ProcessEnv): RegistryQuery {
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
  let text = expandEnvVars(value.trim(), env);
  const quoted = text.match(/^"([^"]+)"(?:,\s*-?\d+)?$/);
  if (quoted) text = quoted[1];
  else text = text.replace(/,\s*-?\d+$/, "").replace(/^"(.*)"$/, "$1");
  return text.trim();
}
function registryValueCandidates(value: string, platform: NodeJS.Platform, env: NodeJS.ProcessEnv, fileExists: (candidatePath: string) => boolean): string[] {
  const cleaned = stripRegistryPath(value, env);
  if (!cleaned || isRejectedScriptPath(cleaned)) return [];
  if (platform !== "win32" || /\.(?:exe|com)$/i.test(cleaned)) return [cleaned];
  const win = path.win32;
  return [win.join(cleaned, "bin", "inkscape.exe"), win.join(cleaned, "bin", "inkscape.com"), win.join(cleaned, "inkscape.exe"), win.join(cleaned, "inkscape.com")].filter((entry) => safeExists(fileExists, entry));
}
function collectRegistryCandidates(
  platform: NodeJS.Platform, env: NodeJS.ProcessEnv, fileExists: (candidatePath: string) => boolean,
  query: RegistryQuery, add: (candidatePath: string, source: InkscapeSource) => void,
): void {
  if (platform !== "win32") return;
  const appPaths = [
    "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\App Paths\\inkscape.exe",
    "HKLM\\Software\\Microsoft\\Windows\\CurrentVersion\\App Paths\\inkscape.exe",
    "HKLM\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\App Paths\\inkscape.exe",
  ];
  for (const key of appPaths) {
    let value: string | null = null;
    try { value = query(key); } catch { value = null; }
    if (!value) { try { value = query(key, "(Default)"); } catch { value = null; } }
    if (value) for (const c of registryValueCandidates(value, platform, env, fileExists)) add(c, "registry");
  }
  const uninstallKeys = [
    "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Inkscape",
    "HKLM\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Inkscape",
    "HKLM\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Inkscape",
  ];
  for (const key of uninstallKeys) {
    for (const valueName of ["DisplayIcon", "InstallLocation"]) {
      let value: string | null = null;
      try { value = query(key, valueName); } catch { value = null; }
      if (value) for (const c of registryValueCandidates(value, platform, env, fileExists)) add(c, "registry");
    }
  }
}
function collectCandidates(
  platform: NodeJS.Platform, env: NodeJS.ProcessEnv, fileExists: (candidatePath: string) => boolean,
  registryQuery: RegistryQuery | undefined, skipRegistry: boolean,
): Candidate[] {
  const win = path.win32, posix = path.posix, p = platform === "win32" ? win : posix;
  const candidates: Candidate[] = [], seenRaw = new Set<string>();
  const add = (candidatePath: string, source: InkscapeSource): void => {
    const cleaned = stripQuotes(candidatePath);
    if (!cleaned || isRejectedScriptPath(cleaned) || !isAbsoluteFor(platform, cleaned)) return;
    if (source !== "env" && isInsideWorkspace(cleaned)) return;
    const key = platform === "win32" ? win.normalize(cleaned).toLowerCase() : posix.normalize(cleaned);
    if (seenRaw.has(key)) return;
    seenRaw.add(key);
    candidates.push({ path: cleaned, source });
  };
  const rawEnvBin = getEnv(env, "INKSCAPE_BIN");
  if (rawEnvBin && rawEnvBin.trim()) add(stripQuotes(expandEnvVars(rawEnvBin, env)), "env");
  const pathValue = getEnv(env, "PATH") ?? getEnv(env, "Path") ?? "", delimiter = platform === "win32" ? ";" : ":";
  const exeNames = platform === "win32" ? ["inkscape.com", "inkscape.exe"] : ["inkscape"];
  for (const rawDir of pathValue.split(delimiter)) {
    const dir = stripQuotes(expandEnvVars(rawDir, env));
    if (!dir || dir === "." || !isAbsoluteFor(platform, dir)) continue;
    for (const exeName of exeNames) {
      const candidatePath = p.join(dir, exeName);
      if (safeExists(fileExists, candidatePath)) add(candidatePath, "path");
    }
  }
  if (!skipRegistry && platform === "win32") {
    collectRegistryCandidates(platform, env, fileExists, registryQuery ?? makeDefaultRegistryQuery(platform, env), add);
  }
  if (platform === "win32") {
    const local = getEnv(env, "LOCALAPPDATA");
    const roots = [getEnv(env, "ProgramFiles"), getEnv(env, "ProgramFiles(x86)"), local, "C:\\Program Files", "C:\\Program Files (x86)"]
      .filter((value): value is string => typeof value === "string" && value.trim().length > 0);
    for (const root of roots) {
      const binDir = local && root.toLowerCase() === local.toLowerCase() ? win.join(root, "Programs", "Inkscape", "bin") : win.join(root, "Inkscape", "bin");
      for (const exeName of exeNames) {
        const candidatePath = win.join(binDir, exeName);
        if (safeExists(fileExists, candidatePath)) add(candidatePath, "standard");
      }
    }
  } else {
    const standard = platform === "darwin"
      ? ["/Applications/Inkscape.app/Contents/MacOS/inkscape", "/opt/homebrew/bin/inkscape", "/usr/local/bin/inkscape"]
      : ["/usr/bin/inkscape", "/usr/local/bin/inkscape", "/snap/bin/inkscape"];
    for (const candidatePath of standard) if (safeExists(fileExists, candidatePath)) add(candidatePath, "standard");
    if (platform === "linux") {
      const home = getEnv(env, "HOME");
      const flatpakWrappers = [
        ...(home && isAbsoluteFor("linux", home) ? [posix.join(home, ".local", "share", "flatpak", "exports", "bin", "org.inkscape.Inkscape")] : []),
        "/var/lib/flatpak/exports/bin/org.inkscape.Inkscape",
      ];
      for (const candidatePath of flatpakWrappers) if (safeExists(fileExists, candidatePath)) add(candidatePath, "flatpak");
    }
  }
  return candidates;
}
async function probeVersion(cliPath: string, tag: string, probe: ProbeCommandRunner, options: ProbeCommandOptions): Promise<{ raw: string; version: string } | null> {
  let result: ProbeCommandResult;
  try { result = await probe(cliPath, [`--app-id-tag=${tag}`, "--version"], options); } catch { return null; }
  if ((exitCodeOf(result) !== 0 || result.error) && isUnrecognizedAppIdTag(result)) {
    try { result = await probe(cliPath, ["--version"], options); } catch { return null; }
  }
  if (exitCodeOf(result) !== 0 || result.error || result.truncated || isAccessDenied(result)) return null;
  const raw = combinedOutput(result), version = parseVersionOutput(raw);
  return version ? { raw, version } : null;
}
async function probeActions(cliPath: string, version: string, tag: string, probe: ProbeCommandRunner, options: ProbeCommandOptions): Promise<ActionCacheEntry> {
  const key = `${options.platform === "win32" ? cliPath.toLowerCase() : cliPath}::${version}`, cached = actionCache.get(key);
  if (cached) return cached;
  let result: ProbeCommandResult;
  try { result = await probe(cliPath, [`--app-id-tag=${tag}`, "--action-list"], options); } catch {
    return { actions: [], supported: false };
  }
  if (exitCodeOf(result) !== 0 && isUnrecognizedAppIdTag(result)) {
    try { result = await probe(cliPath, ["--action-list"], options); } catch {
      return { actions: [], supported: false };
    }
  }
  const supported = exitCodeOf(result) === 0 && !result.error && !result.truncated;
  if (!supported) return { actions: [], supported: false };
  const entry: ActionCacheEntry = { actions: parseActionList(`${result.stdout ?? ""}\n${result.stderr ?? ""}`), supported: true };
  actionCache.set(key, entry);
  return entry;
}
export async function detectInkscape(options: DetectInkscapeOptions = {}): Promise<InkscapeInfo | null> {
  const platform = options.platform ?? process.platform, env = options.env ?? process.env;
  const fileExists = options.existsSync ?? options.fileExists ?? existsSync, probe = options.probe ?? options.runCommand ?? defaultProbe;
  const log = options.log ?? (() => undefined), probeEnv = sanitizeProbeEnv(platform, env);
  const probeOptions: ProbeCommandOptions = { timeoutMs: options.timeoutMs ?? 5000, env: probeEnv, platform };
  const actionOptions: ProbeCommandOptions = { timeoutMs: options.actionListTimeoutMs ?? 8000, env: probeEnv, platform };
  const candidates = collectCandidates(platform, env, fileExists, options.registryQuery, options.skipRegistry ?? false), attempted = new Set<string>();
  for (const candidate of candidates) {
    const pair = pairCliAndGuiExecutable(candidate.path, platform, fileExists);
    if (!pair) continue;
    const pairKey = platform === "win32" ? `${pair.cliPath.toLowerCase()}|${pair.guiPath.toLowerCase()}` : `${pair.cliPath}|${pair.guiPath}`;
    if (attempted.has(pairKey)) continue;
    attempted.add(pairKey);
    const tag = options.probeTag ?? `oc-inkscape-probe-${process.pid}-${++probeSequence}`;
    const versionProbe = await probeVersion(pair.cliPath, tag, probe, probeOptions);
    if (!versionProbe) {
      if (/(^|[\\/])windowsapps[\\/]/i.test(pair.cliPath)) log(`Skipping broken or sandboxed WindowsApps Inkscape candidate: ${pair.cliPath}`);
      continue;
    }
    const actionEntry = await probeActions(pair.cliPath, versionProbe.version, tag, probe, actionOptions);
    return {
      cliPath: pair.cliPath, guiPath: pair.guiPath, platform, source: candidate.source, version: versionProbe.version,
      versionParts: parseVersionParts(versionProbe.version), actions: actionEntry.actions,
      actionListSupported: actionEntry.supported, rawVersion: versionProbe.raw.trim(),
    };
  }
  return null;
}
