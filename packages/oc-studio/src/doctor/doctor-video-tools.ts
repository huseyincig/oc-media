import { realpathSync, statSync } from "node:fs";
import { posix, win32 } from "node:path";
import { isWindowsRootedPath, pathApiFor } from "./doctor-path.js";
import { extraPathDirs, managedNpmPrefixDir, missingItem, parseNodeVersion, parseVersionParts, probeBinary, windowsLocations } from "./doctor-probe-helper.js";
import type { BinaryProbe, VersionParts } from "./doctor-probe-helper.js";
import { tmpdir } from "node:os";
import { findOnPath, getEnvValue, scrubInstallerEnv } from "./doctor-proc.js";
import { doctorTargetTitle } from "./doctor-types.js";
import type { DoctorDeps, DoctorExecResult, DoctorItem } from "./doctor-types.js";
import { isOlderVersion, newerThanTestedNote, shortVersion, upstream } from "./upstream-manifest.js";
export { managedNpmPrefixDir };
const WHISPER_CPP_ASSETS = upstream["whisper-cpp"].assets;
const WHISPER_MODEL_ASSET = upstream["whisper-model"].assets["ggml-small"];
export const WHISPER_CPP_RELEASE_TAG = upstream["whisper-cpp"].version;
export const WHISPER_CPP_RELEASE_PAGE_URL = upstream["whisper-cpp"].releasePage;
export const WHISPER_CPP_RELEASE_URLS = {
  linux: { x64: WHISPER_CPP_ASSETS["linux-x64"].url, arm64: WHISPER_CPP_ASSETS["linux-arm64"].url },
  win32: { x64: WHISPER_CPP_ASSETS["win32-x64"].url, arm64: WHISPER_CPP_ASSETS["win32-arm64"].url },
} as const;
export const WHISPER_CPP_RELEASE_SHA256 = {
  linux: { x64: WHISPER_CPP_ASSETS["linux-x64"].sha256, arm64: WHISPER_CPP_ASSETS["linux-arm64"].sha256 },
  win32: { x64: WHISPER_CPP_ASSETS["win32-x64"].sha256, arm64: WHISPER_CPP_ASSETS["win32-arm64"].sha256 },
} as const;
export const WHISPER_SMALL_MODEL_URL = WHISPER_MODEL_ASSET.url;
export const WHISPER_SMALL_MODEL_BYTES = WHISPER_MODEL_ASSET.bytes;
export const WHISPER_SMALL_MODEL_SHA256 = WHISPER_MODEL_ASSET.sha256;
export const WHISPER_MODEL_MIN_BYTES = 400_000_000;
export const WHISPER_MODEL_OVERRIDE_MIN_BYTES = 50_000_000;
export const MAX_WHISPER_CPP_DOWNLOAD_BYTES = 100 * 1024 * 1024;
export const MAX_WHISPER_MODEL_DOWNLOAD_BYTES = 600 * 1024 * 1024;
export const MAKEMYCLIP_MIN_NODE_MAJOR = Number.parseInt(upstream["node-makemyclip"].min, 10);
export function whisperCppReleaseUrl(platform: NodeJS.Platform, arch: string): string | undefined {
  if (platform !== "linux" && platform !== "win32") return undefined;
  if (arch !== "x64" && arch !== "arm64") return undefined;
  return WHISPER_CPP_RELEASE_URLS[platform][arch];
}
export function whisperCppReleaseSha256(platform: NodeJS.Platform, arch: string): string | undefined {
  if (platform !== "linux" && platform !== "win32") return undefined;
  if (arch !== "x64" && arch !== "arm64") return undefined;
  return WHISPER_CPP_RELEASE_SHA256[platform][arch];
}
function basePathApi(platform: NodeJS.Platform, base: string): typeof posix | typeof win32 {
  if (platform === "win32") return isWindowsRootedPath(base) ? win32 : posix;
  return pathApiFor(platform, base);
}
function windowsHome(deps: DoctorDeps): string {
  return getEnvValue(deps.env, "USERPROFILE")?.trim() || deps.homeDir;
}
function windowsLocalAppData(deps: DoctorDeps): string {
  return windowsLocations(deps).localAppData || basePathApi("win32", windowsHome(deps)).join(windowsHome(deps), "AppData", "Local");
}
function windowsAppData(deps: DoctorDeps): string {
  return windowsLocations(deps).appData || basePathApi("win32", windowsHome(deps)).join(windowsHome(deps), "AppData", "Roaming");
}
function probeEnv(deps: DoctorDeps): NodeJS.ProcessEnv {
  return { ...deps.env, LANG: "C", LC_ALL: "C", LANGUAGE: "en" };
}
function exists(deps: DoctorDeps, candidate: string): boolean {
  try { return deps.existsSync(candidate); } catch { return false; }
}
function existsRegularFile(deps: DoctorDeps, candidate: string): boolean {
  if (!exists(deps, candidate)) return false;
  try {
    return statSync(candidate).isFile();
  } catch {
    return false;
  }
}

/** Returns the isolated venv directory used for PySceneDetect (scenedetect-headless). */
export function scenedetectVenvDir(deps: DoctorDeps): string {
  if (deps.platform === "win32") {
    const base = windowsLocalAppData(deps);
    return basePathApi("win32", base).join(base, "oc-studio", "venvs", "scenedetect");
  }
  return basePathApi(deps.platform, deps.homeDir).join(deps.homeDir, ".local", "share", "oc-studio", "venvs", "scenedetect");
}
/** Returns the managed Whisper.cpp tools directory for the current platform. */
export function whisperInstallDir(deps: DoctorDeps): string {
  if (deps.platform === "win32") {
    const base = windowsLocalAppData(deps);
    return basePathApi("win32", base).join(base, "oc-studio", "tools", "whisper-cpp");
  }
  return basePathApi(deps.platform, deps.homeDir).join(deps.homeDir, ".local", "share", "oc-studio", "tools", "whisper-cpp");
}
/** Returns the central shared Whisper.cpp model cache directory. */
export function whisperModelDir(deps: DoctorDeps): string {
  if (deps.platform === "win32") {
    const base = windowsLocalAppData(deps);
    return basePathApi("win32", base).join(base, "oc-studio", "cache", "whisper");
  }
  const xdg = getEnvValue(deps.env, "XDG_CACHE_HOME")?.trim();
  if (xdg) return basePathApi(deps.platform, xdg).join(xdg, "oc-studio", "whisper");
  return basePathApi(deps.platform, deps.homeDir).join(deps.homeDir, ".cache", "oc-studio", "whisper");
}
/** Returns the central shared path for the Whisper.cpp multilingual small model. */
export function whisperModelPath(deps: DoctorDeps): string {
  const dir = whisperModelDir(deps);
  return basePathApi(deps.platform, dir).join(dir, "ggml-small.bin");
}
/** Probes PySceneDetect, preferring SCENEDETECT_BIN, its isolated venv, then PATH. */
export async function probeScenedetect(deps: DoctorDeps): Promise<DoctorItem> {
  const venvDir = scenedetectVenvDir(deps);
  const api = basePathApi(deps.platform, venvDir);
  const venvBinary = deps.platform === "win32" ? api.join(venvDir, "Scripts", "scenedetect.exe") : api.join(venvDir, "bin", "scenedetect");
  const known = [venvBinary];
  if (deps.platform === "win32") {
    known.push(win32.join(windowsHome(deps), ".local", "bin", "scenedetect.exe"));
  } else {
    const homeApi = basePathApi(deps.platform, deps.homeDir);
    known.push(
      homeApi.join(deps.homeDir, ".local", "bin", "scenedetect"),
      "/usr/local/bin/scenedetect",
      "/opt/homebrew/bin/scenedetect",
      "/usr/bin/scenedetect",
    );
  }
  const override = getEnvValue(deps.env, "SCENEDETECT_BIN")?.trim();
  const preferredPaths = [...(override ? [override] : []), venvBinary];
  const found =
    (await probeBinary(deps, ["scenedetect"], known, parseVersionParts, { preferredPaths, versionArgs: ["version"] })) ??
    (await probeBinary(deps, ["scenedetect"], known, parseVersionParts, { preferredPaths }));
  const title = doctorTargetTitle("scenedetect");
  if (!found) {
    return missingItem("scenedetect", "scenedetect", title, "PySceneDetect (scenedetect-headless) is not installed.", "Install PySceneDetect in an isolated environment with oc_doctor_apply.");
  }
  const version = found.version?.version;
  return {
    id: "scenedetect", target: "scenedetect", title, status: "ok", fixable: false,
    summary: version ? `PySceneDetect ${version} is installed.` : "PySceneDetect (scenedetect-headless) is installed.",
    path: found.path, ...(version ? { version } : {}),
  };
}

/** Probes the Node.js binary used for the MakeMyClip Node.js >= 24 gate. */
export async function probeNodeVersion(deps: DoctorDeps): Promise<BinaryProbe | undefined> {
  const known: string[] = [];
  if (deps.platform === "win32") {
    const loc = windowsLocations(deps);
    known.push(win32.join(loc.programFiles, "nodejs", "node.exe"));
    if (loc.localAppData) known.push(win32.join(loc.localAppData, "Programs", "nodejs", "node.exe"));
  } else {
    known.push("/usr/local/bin/node", "/opt/homebrew/bin/node", "/usr/bin/node");
  }
  return probeBinary(deps, ["node"], known, parseNodeVersion);
}

async function npmGlobalPrefixClipCandidates(deps: DoctorDeps): Promise<string[]> {
  let prefix: string | undefined;
  if (!deps.signal?.aborted) {
    try {
      const result = await deps.exec("npm", ["prefix", "-g"], {
        timeoutMs: 4_000, env: scrubInstallerEnv(probeEnv(deps)), cwd: tmpdir(),
        ...(deps.signal ? { signal: deps.signal } : {}),
      });
      if (result.ok && result.status === 0) prefix = result.stdout.trim().split(/\r?\n/)[0]?.trim();
    } catch { /* npm prefix lookup is best effort */ }
  }
  if (!prefix) return [];
  if (deps.platform === "win32" || isWindowsRootedPath(prefix)) {
    return [win32.join(prefix, "clip.cmd"), win32.join(prefix, "clip")];
  }
  const api = pathApiFor(deps.platform, prefix);
  return [api.join(prefix, "bin", "clip"), api.join(prefix, "clip")];
}

function clipKnownPaths(deps: DoctorDeps): string[] {
  const managed = managedNpmPrefixDir(deps);
  const managedApi = basePathApi(deps.platform, managed);
  if (deps.platform === "win32") {
    const npmDir = basePathApi("win32", windowsAppData(deps)).join(windowsAppData(deps), "npm");
    return [
      win32.join(npmDir, "clip.cmd"), win32.join(npmDir, "clip"),
      managedApi.join(managed, "bin", "clip"), managedApi.join(managed, "bin", "clip.cmd"),
    ];
  }
  const api = basePathApi(deps.platform, deps.homeDir);
  return [
    "/usr/local/bin/clip", "/opt/homebrew/bin/clip",
    api.join(deps.homeDir, ".local", "bin", "clip"),
    api.join(deps.homeDir, ".npm-global", "bin", "clip"),
    managedApi.join(managed, "bin", "clip"),
    api.join(api.dirname(process.execPath), "clip"),
  ];
}

/** An outdated install is still installed and keeps its MCP and environment wiring. */
export function isMakeMyClipInstalled(item: DoctorItem): boolean {
  return item.status === "ok" || item.status === "outdated";
}

function makeMyClipPackageVersion(deps: DoctorDeps, packageDir: string): string | undefined {
  try {
    const text = deps.readText(basePathApi(deps.platform, packageDir).join(packageDir, "package.json"));
    if (!text) return undefined;
    const parsed = JSON.parse(text) as { name?: unknown; version?: unknown };
    if (parsed.name !== undefined && parsed.name !== "@makemyclip/editor") return undefined;
    return typeof parsed.version === "string" && parsed.version.trim() ? parsed.version.trim() : undefined;
  } catch {
    return undefined;
  }
}

/** Version of the install that owns this `clip` binary, never of another npm root. */
function owningPackageVersion(deps: DoctorDeps, clipPath: string): string | undefined {
  const api = basePathApi(deps.platform, clipPath);
  let real = clipPath;
  try { real = realpathSync(clipPath); } catch { /* virtual or nonexistent test paths */ }
  for (let dir = api.dirname(real), depth = 0; depth < 6 && dir !== api.dirname(dir); dir = api.dirname(dir), depth += 1) {
    // Only a manifest that names the package may claim an ancestor directory.
    let name: unknown;
    try {
      name = (JSON.parse(deps.readText(api.join(dir, "package.json")) ?? "null") as { name?: unknown } | null)?.name;
    } catch { continue; }
    if (name === "@makemyclip/editor") return makeMyClipPackageVersion(deps, dir);
  }
  const binDir = api.dirname(clipPath);
  return makeMyClipPackageVersion(deps, api.join(binDir, "..", "lib", "node_modules", "@makemyclip", "editor")) ??
    makeMyClipPackageVersion(deps, api.join(binDir, "node_modules", "@makemyclip", "editor"));
}

/** Accepts only a line that is a version, so help text such as a URL is never mistaken for one. */
function parseClipVersion(raw: string): string | undefined {
  return raw.match(
    /^\s*(?:(?:@makemyclip\/editor|makemyclip(?: editor)?|clip)[\s@/:-]*(?:version\s*)?)?v?(\d+\.\d+\.\d+(?:-[\w.]+)?)\s*$/im,
  )?.[1];
}

/** Another tool may also be called `clip`, so its version counts only once it identifies as MakeMyClip. */
async function clipReportedVersion(
  deps: DoctorDeps, clipPath: string, identified: boolean,
): Promise<string | undefined> {
  try {
    const result = await deps.exec(clipPath, ["--version"], {
      timeoutMs: 8_000, env: probeEnv(deps), ...(deps.signal ? { signal: deps.signal } : {}),
    });
    if (!result.ok || result.status !== 0) return undefined;
    const output = `${result.stdout}\n${result.stderr}`;
    return identified || /makemyclip/i.test(output) ? parseClipVersion(output) : undefined;
  } catch {
    return undefined;
  }
}

/** Probes MakeMyClip Editor CLI after enforcing its Node.js >= 24 requirement. */
export async function probeMakeMyClip(deps: DoctorDeps): Promise<DoctorItem> {
  const title = doctorTargetTitle("makemyclip");
  const node = await probeNodeVersion(deps);
  const major = node?.version?.major;
  if (major === undefined || major < MAKEMYCLIP_MIN_NODE_MAJOR) {
    const summary = major === undefined
      ? `MakeMyClip Editor requires Node.js ${MAKEMYCLIP_MIN_NODE_MAJOR} or newer, but Node.js was not found.`
      : `MakeMyClip Editor requires Node.js ${MAKEMYCLIP_MIN_NODE_MAJOR} or newer, but Node.js ${node!.version!.version} is installed.`;
    return {
      id: "makemyclip", target: "makemyclip", title, status: "unsupported", fixable: false, errorCode: "node-too-old",
      summary,
      hint: `Upgrade Node.js to ${MAKEMYCLIP_MIN_NODE_MAJOR} or newer from https://nodejs.org, then re-run oc_doctor.`,
      ...(node?.path ? { path: node.path } : {}),
    };
  }
  const known = [...clipKnownPaths(deps), ...(await npmGlobalPrefixClipCandidates(deps))];
  const names = deps.platform === "win32" ? ["clip.cmd"] : ["clip"];
  const helpFound = await probeBinary(deps, names, known, () => undefined, { versionArgs: ["--help"] });
  const identified = helpFound && /makemyclip/i.test(helpFound.raw) ? helpFound : undefined;
  const found = identified ?? (await probeBinary(deps, names, known, () => undefined));
  if (!found) {
    return missingItem("makemyclip", "makemyclip", title, "MakeMyClip Editor CLI is not installed.", `Install MakeMyClip Editor CLI with oc_doctor_apply (requires Node.js >= ${shortVersion(upstream["node-makemyclip"].min)}).`);
  }
  const attributed = owningPackageVersion(deps, found.path) ??
    (await clipReportedVersion(deps, found.path, identified !== undefined));
  let version = attributed;
  if (!version) {
    // Display only: a package in some other npm root must not decide the status.
    for (const root of await npmGlobalNodeModulesRoots(deps)) {
      const api = basePathApi(deps.platform, root);
      version = makeMyClipPackageVersion(deps, api.join(root, "@makemyclip", "editor"));
      if (version) break;
    }
  }
  const base = {
    id: "makemyclip", target: "makemyclip" as const, title, path: found.path, ...(version ? { version } : {}),
  };
  const tested = upstream.makemyclip.version;
  if (isOlderVersion(attributed, tested)) {
    return {
      ...base, status: "outdated", fixable: true,
      summary: `MakeMyClip Editor ${attributed} is older than the tested ${tested}.`,
      hint: 'Upgrade with oc_doctor_apply (targets: ["makemyclip"]).',
    };
  }
  const note = newerThanTestedNote(attributed, tested);
  return {
    ...base, status: "ok", fixable: false,
    summary: note
      ? `MakeMyClip Editor ${version} is installed (${note}).`
      : version ? `MakeMyClip Editor ${version} is installed.` : "MakeMyClip Editor CLI is installed.",
  };
}

async function whisperBinaryCandidates(deps: DoctorDeps): Promise<string[]> {
  const exe = deps.platform === "win32" ? "whisper-cli.exe" : "whisper-cli";
  const installDir = whisperInstallDir(deps);
  const api = basePathApi(deps.platform, installDir);
  const candidates: string[] = [];
  for (const key of ["MAKEMYCLIP_WHISPER_PATH", "WHISPER_CLI_BIN"]) {
    const value = getEnvValue(deps.env, key)?.trim();
    if (value) candidates.push(value);
  }
  candidates.push(
    api.join(installDir, exe),
    api.join(installDir, "Release", exe),
    api.join(installDir, "bin", exe),
  );
  try {
    const found = await findOnPath("whisper-cli", {
      platform: deps.platform, env: deps.env, existsSync: deps.existsSync, exec: deps.exec,
      extraDirs: extraPathDirs(deps), includeWindowsRegistryRefresh: false,
      ...(deps.signal ? { signal: deps.signal } : {}),
    });
    if (found) candidates.push(found);
  } catch { /* PATH lookup failures simply continue with known paths */ }
  if (deps.platform === "win32") {
    const loc = windowsLocations(deps);
    if (loc.winGetLinks) candidates.push(win32.join(loc.winGetLinks, exe));
    candidates.push(win32.join(windowsHome(deps), ".local", "bin", exe));
  } else {
    const homeApi = basePathApi(deps.platform, deps.homeDir);
    candidates.push(
      "/opt/homebrew/bin/whisper-cli", "/usr/local/bin/whisper-cli", "/usr/bin/whisper-cli",
      homeApi.join(deps.homeDir, ".local", "bin", "whisper-cli"),
    );
  }
  return candidates;
}

function parseWhisperVersion(raw: string): VersionParts | undefined {
  const match = raw.match(/whisper(?:\.cpp)?[^\d\r\n]*v?(\d+)\.(\d+)(?:\.(\d+))?/i);
  return match ? parseVersionParts(match[0]) : undefined;
}
function acceptsWhisperHelp(result: DoctorExecResult): boolean {
  if (result.timedOut || result.aborted || result.errorCode === "ENOENT") return false;
  const raw = `${result.stdout}\n${result.stderr}`;
  return (result.ok && result.status === 0) || /whisper/i.test(raw);
}
/** Probes Whisper.cpp CLI honoring env overrides, managed dirs, and PATH/Homebrew. */
export async function probeWhisperCpp(deps: DoctorDeps): Promise<DoctorItem> {
  const title = doctorTargetTitle("whisper-cpp");
  const rawCandidates = await whisperBinaryCandidates(deps);
  const seen = new Set<string>();
  let foundPath: string | undefined;
  let foundRaw = "";
  for (const candidate of rawCandidates) {
    if (deps.signal?.aborted) break;
    const key = deps.platform === "win32" || isWindowsRootedPath(candidate) ? candidate.toLowerCase() : candidate;
    if (!candidate || seen.has(key)) continue;
    seen.add(key);
    if (!exists(deps, candidate)) continue;
    for (const flag of ["--version", "--help", "-h"]) {
      let result: DoctorExecResult;
      try {
        result = await deps.exec(candidate, [flag], {
          timeoutMs: 8_000, env: probeEnv(deps), ...(deps.signal ? { signal: deps.signal } : {}),
        });
      } catch { continue; }
      if (acceptsWhisperHelp(result)) {
        foundPath = candidate;
        foundRaw = `${result.stdout}\n${result.stderr}`;
        break;
      }
    }
    if (foundPath) break;
  }
  if (!foundPath) {
    return missingItem("whisper-cpp", "whisper-cpp", title, "Whisper.cpp (whisper-cli) is not installed.", "Install Whisper.cpp (whisper-cli) with oc_doctor_apply.");
  }
  const version = parseWhisperVersion(foundRaw)?.version;
  return {
    id: "whisper-cpp", target: "whisper-cpp", title, status: "ok", fixable: false,
    summary: version ? `Whisper.cpp (whisper-cli) ${version} is installed.` : "Whisper.cpp (whisper-cli) is installed.",
    path: foundPath, ...(version ? { version } : {}),
  };
}
export interface ModelInspection { exists: boolean; valid: boolean; size?: number; detail?: string; }
export interface ModelInspectionOptions {
  /** Require an exact byte size (used for the central ggml-small.bin path). */
  exactBytes?: number;
  /** Require a minimum byte size (used for custom env override models). */
  minBytes?: number;
}
export function inspectWhisperModelFile(deps: DoctorDeps, candidate: string, options: ModelInspectionOptions = {}): ModelInspection {
  if (!exists(deps, candidate)) return { exists: false, valid: false };
  try {
    const stat = statSync(candidate);
    if (!stat.isFile()) return { exists: true, valid: false, detail: "not a regular file" };
    const minimum = options.minBytes ?? WHISPER_MODEL_MIN_BYTES;
    const sizeValid = options.exactBytes !== undefined
      ? stat.size === options.exactBytes
      : stat.size >= minimum;
    if (!sizeValid) return { exists: true, valid: false, size: stat.size };
    return { exists: true, valid: true, size: stat.size };
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ENOTDIR") return { exists: false, valid: false };
    return { exists: true, valid: false, detail: error instanceof Error ? error.message : String(error) };
  }
}

/** Probes the central Whisper.cpp small model without triggering downloads. */
export async function probeWhisperModel(deps: DoctorDeps): Promise<DoctorItem> {
  const title = doctorTargetTitle("whisper-model");
  const central = whisperModelPath(deps);
  const candidates = new Map<string, { path: string; central: boolean }>();
  const addCandidate = (candidate: string, isCentral: boolean): void => {
    const key = deps.platform === "win32" || isWindowsRootedPath(candidate) ? candidate.toLowerCase() : candidate;
    const existing = candidates.get(key);
    if (existing) {
      if (isCentral) existing.central = true;
      return;
    }
    candidates.set(key, { path: candidate, central: isCentral });
  };
  for (const key of ["MAKEMYCLIP_WHISPER_MODEL", "WHISPER_MODEL_PATH"]) {
    const value = getEnvValue(deps.env, key)?.trim();
    if (value) addCandidate(value, false);
  }
  addCandidate(central, true);
  let firstInvalid: { path: string; central: boolean; info: ModelInspection } | undefined;
  for (const candidate of candidates.values()) {
    const info = candidate.central
      ? inspectWhisperModelFile(deps, candidate.path, { exactBytes: WHISPER_SMALL_MODEL_BYTES })
      : inspectWhisperModelFile(deps, candidate.path, { minBytes: WHISPER_MODEL_OVERRIDE_MIN_BYTES });
    if (!info.exists) continue;
    if (info.valid) {
      return {
        id: "whisper-model", target: "whisper-model", title, status: "ok", fixable: false,
        summary: "Whisper.cpp multilingual model (ggml-small.bin) is installed.", path: candidate.path,
        ...(info.size !== undefined ? { detail: `size=${info.size}` } : {}),
      };
    }
    firstInvalid ??= { ...candidate, info };
  }
  if (firstInvalid) {
    const { path, central: isCentral, info } = firstInvalid;
    const expected = isCentral
      ? `expected exactly ${WHISPER_SMALL_MODEL_BYTES}`
      : `expected at least ${WHISPER_MODEL_OVERRIDE_MIN_BYTES}`;
    const reason = info.detail
      ? `unreadable or not a regular file (${info.detail})`
      : `truncated or corrupt (${info.size ?? 0} bytes; ${expected})`;
    return {
      id: "whisper-model", target: "whisper-model", title, status: "warning", fixable: true, path,
      summary: `Whisper.cpp model at ${path} is ${reason}.`,
      hint: 'Re-download the Whisper.cpp model with oc_doctor_apply (targets: ["whisper-model"]).',
    };
  }
  return missingItem("whisper-model", "whisper-model", title, "Whisper.cpp multilingual model (ggml-small.bin) is not installed.", "Download the Whisper.cpp model with oc_doctor_apply.");
}

async function npmGlobalNodeModulesRoots(deps: DoctorDeps): Promise<string[]> {
  const roots: string[] = [];
  const managed = managedNpmPrefixDir(deps);
  const managedApi = basePathApi(deps.platform, managed);
  if (!deps.signal?.aborted) {
    for (const args of [["root", "-g"], ["prefix", "-g"]]) {
      try {
        const result = await deps.exec("npm", args, {
          timeoutMs: 4_000, env: scrubInstallerEnv(probeEnv(deps)), cwd: tmpdir(),
          ...(deps.signal ? { signal: deps.signal } : {}),
        });
        if (!result.ok || result.status !== 0) continue;
        const value = result.stdout.trim().split(/\r?\n/)[0]?.trim();
        if (!value) continue;
        if (args[0] === "root") roots.push(value);
        else if (deps.platform === "win32" || isWindowsRootedPath(value)) roots.push(win32.join(value, "node_modules"));
        else roots.push(pathApiFor(deps.platform, value).join(value, "lib", "node_modules"));
      } catch { /* npm lookup is best effort */ }
    }
  }
  if (deps.platform === "win32") {
    const appData = windowsAppData(deps);
    const localAppData = windowsLocalAppData(deps);
    roots.push(
      basePathApi("win32", appData).join(appData, "npm", "node_modules"),
      basePathApi("win32", localAppData).join(localAppData, "npm", "node_modules"),
      managedApi.join(managed, "lib", "node_modules"),
      managedApi.join(managed, "node_modules"),
    );
  } else {
    const api = basePathApi(deps.platform, deps.homeDir);
    roots.push(
      "/usr/local/lib/node_modules",
      "/usr/lib/node_modules",
      "/opt/homebrew/lib/node_modules",
      api.join(deps.homeDir, ".npm-global", "lib", "node_modules"),
      api.join(deps.homeDir, ".local", "lib", "node_modules"),
      managedApi.join(managed, "lib", "node_modules"),
    );
  }
  return roots;
}

/** Finds the bundled @makemyclip/editor/skills directory in a global npm package. */
export async function findBundledMakeMyClipSkillsDir(deps: DoctorDeps): Promise<string | undefined> {
  const roots = await npmGlobalNodeModulesRoots(deps);
  for (const root of roots) {
    const api = basePathApi(deps.platform, root);
    const pkg = api.join(root, "@makemyclip", "editor");
    const skillsDir = api.join(pkg, "skills");
    if (existsRegularFile(deps, api.join(skillsDir, "editor", "SKILL.md"))) return skillsDir;
  }
  return undefined;
}
export function makeMyClipSkillCandidates(deps: DoctorDeps, roots: string[]): string[] {
  const candidates: string[] = [];
  for (const root of roots) {
    const api = basePathApi(deps.platform, root);
    candidates.push(api.join(root, "@makemyclip", "editor", "skills", "editor", "SKILL.md"));
  }
  const xdg = getEnvValue(deps.env, "XDG_CONFIG_HOME")?.trim();
  const homeApi = basePathApi(deps.platform, deps.homeDir);
  candidates.push(homeApi.join(deps.homeDir, ".agents", "skills", "editor", "SKILL.md"));
  candidates.push(homeApi.join(deps.homeDir, ".config", "opencode", "skills", "editor", "SKILL.md"));
  if (xdg) candidates.push(basePathApi(deps.platform, xdg).join(xdg, "opencode", "skills", "editor", "SKILL.md"));
  candidates.push(basePathApi(deps.platform, deps.workspaceDir).join(deps.workspaceDir, ".opencode", "skills", "editor", "SKILL.md"));
  return candidates;
}
/** Probes installed upstream MakeMyClip editor skill locations. */
export async function probeMakeMyClipSkills(deps: DoctorDeps): Promise<DoctorItem> {
  const title = doctorTargetTitle("makemyclip-skills");
  const roots = await npmGlobalNodeModulesRoots(deps);
  const matches: string[] = [];
  const seen = new Set<string>();
  for (const candidate of makeMyClipSkillCandidates(deps, roots)) {
    const key = deps.platform === "win32" || isWindowsRootedPath(candidate) ? candidate.toLowerCase() : candidate;
    if (seen.has(key)) continue;
    seen.add(key);
    if (existsRegularFile(deps, candidate)) matches.push(candidate);
  }
  if (matches.length === 0) {
    return missingItem(
      "makemyclip-skills", "makemyclip-skills", title,
      "MakeMyClip upstream skill (editor/SKILL.md) was not found.",
      "Install the MakeMyClip upstream skill with oc_doctor_apply (npx --yes skills add MakeMyClip/editor --global --agent opencode --yes).",
    );
  }
  return {
    id: "makemyclip-skills", target: "makemyclip-skills", title, status: "ok", fixable: false,
    summary: "MakeMyClip upstream skill is installed.", path: matches[0]!,
    ...(matches.length > 1 ? { detail: matches.join("; ") } : {}),
  };
}
