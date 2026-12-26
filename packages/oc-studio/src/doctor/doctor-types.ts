import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runCapture } from "./doctor-proc.js";
import type { HardwareConfig } from "../hardware-config.js";
import type { HardwareReport } from "./hardware-profile.js";

/** Every concrete target accepted by `oc_doctor_apply` (plus `"all"` at the tool boundary). */
export const DOCTOR_TARGET_IDS = [
  "inkscape",
  "gimp",
  "krita",
  "krita-bridge",
  "ffmpeg",
  "hyperframes",
  "hyperframes-skills",
  "yt-dlp",
  "realesrgan",
  "rembg",
  "edge-tts",
  "tesseract",
  "ema-lightning",
  "seslen-tts",
  "cmudict",
  "antv-infographic",
  "scenedetect",
  "makemyclip",
  "makemyclip-skills",
  "whisper-cpp",
  "whisper-model",
  "opencode-config",
  "oc-studio-models",
  "repo-update",
] as const;

export type DoctorTargetId = (typeof DOCTOR_TARGET_IDS)[number];

/** Opt-in tools: a missing one is reported `ok` + `fixable` and is installed only when named. */
export const DOCTOR_OPTIONAL_TARGETS: readonly DoctorTargetId[] = ["tesseract", "ema-lightning", "seslen-tts", "cmudict", "antv-infographic"];

/** Targets expanded from `"all"`: every actionable target except the explicit-only ones. */
export const DOCTOR_ALL_TARGETS: readonly DoctorTargetId[] = DOCTOR_TARGET_IDS.filter(
  (id) => id !== "repo-update" && id !== "oc-studio-models" && !DOCTOR_OPTIONAL_TARGETS.includes(id),
);

/** Which OpenCode config file(s) a doctor run inspects or patches. */
export const DOCTOR_SCOPES = ["all", "project", "global"] as const;
export type DoctorScope = (typeof DOCTOR_SCOPES)[number];

export type DoctorStatus =
  | "ok"
  | "missing"
  | "outdated"
  | "unsupported"
  | "warning"
  | "error"
  | "skipped";

export type DoctorErrorCode =
  | "confirmation-required"
  | "invalid-targets"
  | "invalid-scope"
  | "aborted"
  | "permission-denied"
  | "node-too-old"
  | "git-dirty"
  | "not-a-checkout"
  | "source-missing"
  | "config-invalid"
  | "config-io-error"
  | "timeout"
  | "not-found"
  | "command-failed"
  | "unknown";

export interface DoctorItem {
  id: string;
  target?: DoctorTargetId;
  title: string;
  status: DoctorStatus;
  summary: string;
  fixable: boolean;
  version?: string;
  path?: string;
  detail?: string;
  hint?: string;
  errorCode?: DoctorErrorCode;
  installCommand?: string;
}

export interface LanguageDownloadEstimate {
  target: DoctorTargetId;
  label: string;
  approxMB: number | null;
}

export interface LanguageInstallPlan {
  configured: boolean;
  languages: string[];
  recommendedTargets: DoctorTargetId[];
  deferredTargets: DoctorTargetId[];
  alreadyInstalled: DoctorTargetId[];
  ocrLanguages: string[];
  upfrontDownloads: LanguageDownloadEstimate[];
  firstUseDownloads: LanguageDownloadEstimate[];
  notes: string[];
}

export interface DoctorReport {
  ok: boolean;
  platform: NodeJS.Platform;
  scope: DoctorScope;
  workspaceDir: string;
  items: DoctorItem[];
  missing: DoctorTargetId[];
  outdated: DoctorTargetId[];
  warnings: string[];
  /** Set when only the hardware fast path ran. */
  section?: "hardware";
  hardware?: HardwareReport;
  languagePlan?: LanguageInstallPlan;
}

export type DoctorApplyActionStatus =
  | "installed"
  | "fixed"
  | "already_ok"
  | "failed"
  | "skipped";

export interface DoctorApplyAction {
  target: DoctorTargetId;
  status: DoctorApplyActionStatus;
  message: string;
  command?: string[];
  errorCode?: DoctorErrorCode;
  exitCode?: number;
  restartRequired?: boolean;
}

export interface DoctorApplyDiff {
  fixed: DoctorTargetId[];
  remaining: DoctorTargetId[];
  regressed: DoctorTargetId[];
}

export interface DoctorApplyResult {
  ok: boolean;
  scope: DoctorScope;
  requested: DoctorTargetId[];
  actions: DoctorApplyAction[];
  before: DoctorReport;
  after: DoctorReport;
  diff: DoctorApplyDiff;
  productionLanguages?: {
    status: "saved" | "unchanged";
    path: string;
    languages: string[];
    effective: string[];
  };
}

export interface DoctorExecOptions {
  timeoutMs?: number;
  signal?: AbortSignal;
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  /** Tail capture size per stream; defaults to 4096, at most 65536. */
  maxCaptureChars?: number;
}

export interface DoctorExecResult {
  file: string;
  args: string[];
  ok: boolean;
  status: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  truncated: boolean;
  aborted: boolean;
  error?: string;
  errorCode?: string;
}

export type DoctorExec = (
  file: string,
  args: string[],
  options?: DoctorExecOptions,
) => Promise<DoctorExecResult>;

/** Injectable environment for deterministic probes, patch planning, and installs. */
export interface DoctorDeps {
  platform: NodeJS.Platform;
  env: NodeJS.ProcessEnv;
  homeDir: string;
  workspaceDir: string;
  packageRoot: string;
  exec: DoctorExec;
  existsSync: (candidatePath: string) => boolean;
  readText: (candidatePath: string) => string | undefined;
  readDir: (candidatePath: string) => string[];
  mtimeMs: (candidatePath: string) => number | undefined;
  fetchImpl: typeof fetch;
  signal?: AbortSignal;
  mcpList?: () => Promise<unknown> | unknown;
  listModels?: () => Promise<unknown> | unknown;
  reloadMcp?: () => Promise<void> | void;
  reloadSkill?: () => Promise<void> | void;
  reloadAgent?: () => Promise<void>;
  hardwareConfig?: () => HardwareConfig | undefined;
  /** The host's plugin options, the last config layer `loadConfig` applies. */
  pluginOptions?: Record<string, unknown>;
  system?: () => { cpuModel: string; threads: number; totalMemBytes: number };
}

function defaultHome(platform: NodeJS.Platform, env: NodeJS.ProcessEnv): string {
  if (platform === "win32") {
    return env.USERPROFILE?.trim() || env.HOME?.trim() || homedir();
  }
  return env.HOME?.trim() || homedir();
}

function readTextSafe(candidatePath: string): string | undefined {
  try {
    return readFileSync(candidatePath, "utf8");
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ENOTDIR") return undefined;
    const detail = error instanceof Error ? error.message : String(error);
    const wrapped = new Error(
      `config-io-error: unable to read ${candidatePath}: ${detail}`,
    ) as Error & { code?: string };
    wrapped.code = "config-io-error";
    throw wrapped;
  }
}

function readDirSafe(candidatePath: string): string[] {
  try {
    return readdirSync(candidatePath);
  } catch {
    return [];
  }
}

function mtimeSafe(candidatePath: string): number | undefined {
  try {
    return statSync(candidatePath).mtimeMs;
  } catch {
    return undefined;
  }
}

/** Creates complete doctor dependencies, merging explicit test overrides over host defaults. */
export function createDoctorDeps(overrides: Partial<DoctorDeps> = {}): DoctorDeps {
  const platform = overrides.platform ?? process.platform;
  const env = overrides.env ?? process.env;
  const homeDir = overrides.homeDir ?? defaultHome(platform, env);
  const packageRoot =
    overrides.packageRoot ?? resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
  const workspaceDir = overrides.workspaceDir ?? process.cwd();
  const fetchImpl =
    overrides.fetchImpl ?? ((input: RequestInfo | URL, init?: RequestInit) => fetch(input, init));
  return {
    platform,
    env,
    homeDir,
    workspaceDir,
    packageRoot,
    exec: overrides.exec ?? runCapture,
    existsSync: overrides.existsSync ?? existsSync,
    readText: overrides.readText ?? readTextSafe,
    readDir: overrides.readDir ?? readDirSafe,
    mtimeMs: overrides.mtimeMs ?? mtimeSafe,
    fetchImpl,
    ...(overrides.signal ? { signal: overrides.signal } : {}),
    ...(overrides.mcpList ? { mcpList: overrides.mcpList } : {}),
    ...(overrides.listModels ? { listModels: overrides.listModels } : {}),
    ...(overrides.reloadMcp ? { reloadMcp: overrides.reloadMcp } : {}),
    ...(overrides.reloadSkill ? { reloadSkill: overrides.reloadSkill } : {}),
    ...(overrides.reloadAgent ? { reloadAgent: overrides.reloadAgent } : {}),
    ...(overrides.hardwareConfig ? { hardwareConfig: overrides.hardwareConfig } : {}),
    ...(overrides.system ? { system: overrides.system } : {}),
    ...(typeof overrides.pluginOptions === "object" && overrides.pluginOptions !== null
      ? { pluginOptions: overrides.pluginOptions }
      : {}),
  };
}

/** Returns the canonical label for a target, used in reports, prompts, and messages. */
export function doctorTargetTitle(target: DoctorTargetId): string {
  const titles: Record<DoctorTargetId, string> = {
    inkscape: "Inkscape",
    gimp: "GIMP 3",
    krita: "Krita 5+",
    "krita-bridge": "Krita bridge plugin",
    ffmpeg: "FFmpeg + ffprobe",
    hyperframes: "HyperFrames CLI",
    "hyperframes-skills": "HyperFrames skills",
    "yt-dlp": "yt-dlp",
    realesrgan: "Real-ESRGAN NCNN Vulkan",
    rembg: "rembg (Background Removal)",
    "edge-tts": "Edge TTS (multilingual voiceover & captions)",
    tesseract: "Tesseract OCR + tessdata (optional)",
    "ema-lightning": "EMA Lightning offline Turkish TTS (optional)",
    "seslen-tts": "Seslen TTS expressive Turkish voiceover (optional)",
    cmudict: "CMUdict English pronunciation dictionary",
    "antv-infographic": "AntV Infographic (@antv/infographic)",
    scenedetect: "PySceneDetect (scenedetect-headless)",
    makemyclip: "MakeMyClip Editor CLI & MCP",
    "makemyclip-skills": "MakeMyClip upstream skill",
    "whisper-cpp": "Whisper.cpp (whisper-cli)",
    "whisper-model": "Whisper.cpp multilingual model (ggml-small.bin)",
    "opencode-config": "OpenCode configuration",
    "oc-studio-models": "Role Model & Variant Preset",
    "repo-update": "Repository update",
  };
  return titles[target];
}
