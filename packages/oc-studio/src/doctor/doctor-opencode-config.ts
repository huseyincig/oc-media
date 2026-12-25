import { lstatSync, realpathSync } from "node:fs";
import { posix, win32 } from "node:path";
import {
  OPENCODE_MCP_SERVERS,
  existingMcpSkillDirs,
  isOcStudioPluginReference,
  isUsableMcpEntry,
  parseJsonc,
  staleManagedMcpCommand,
  staleManagedSkillDir,
} from "./doctor-config-patch.js";
import type { MakeMyClipPatchOptions, OpenCodeMcpServerName } from "./doctor-config-patch.js";
import { resolvedMakeMyClipEnv } from "./doctor-makemyclip-config.js";
import { isWindowsRootedPath, pathApiFor } from "./doctor-path.js";
import { getEnvValue } from "./doctor-proc.js";
import { probeFfmpeg } from "./doctor-probes-apps.js";
import {
  isMakeMyClipInstalled, probeMakeMyClip, probeMakeMyClipSkills, probeWhisperCpp, probeWhisperModel,
} from "./doctor-video-tools.js";
import { doctorTargetTitle } from "./doctor-types.js";
import type { DoctorDeps, DoctorItem, DoctorScope } from "./doctor-types.js";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function lstatSafe(candidatePath: string): ReturnType<typeof lstatSync> | undefined {
  try {
    return lstatSync(candidatePath);
  } catch {
    return undefined;
  }
}
function realpathSafe(candidatePath: string): string | undefined {
  try {
    return realpathSync(candidatePath);
  } catch {
    return undefined;
  }
}
function isWithinRoot(api: typeof posix | typeof win32, root: string, target: string): boolean {
  const normalize = (value: string): string =>
    api === win32 ? value.toLowerCase() : value;
  const rel = api.relative(normalize(api.resolve(root)), normalize(api.resolve(target)));
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${api.sep}`) && !api.isAbsolute(rel));
}
export function isProjectConfigPathConfined(deps: DoctorDeps, candidatePath: string): boolean {
  const api = pathApiFor(deps.platform, deps.workspaceDir, candidatePath);
  const workspacePath = api.resolve(deps.workspaceDir);
  const resolvedCandidate = api.resolve(candidatePath);
  if (!isWithinRoot(api, workspacePath, resolvedCandidate)) return false;
  const realWorkspace = realpathSafe(workspacePath);
  const root = realWorkspace ?? workspacePath;
  const directory = api.dirname(resolvedCandidate);
  const dirStat = lstatSafe(directory);
  if (dirStat !== undefined) {
    const realDir = realpathSafe(directory);
    if (!realDir || !isWithinRoot(api, root, realDir)) return false;
  }
  const fileStat = lstatSafe(resolvedCandidate);
  if (fileStat !== undefined) {
    const realFile = realpathSafe(resolvedCandidate);
    if (!realFile || !isWithinRoot(api, root, realFile)) return false;
  }
  return true;
}

export interface OpenCodeInspectionOptions {
  makeMyClipInstalled?: boolean;
  makeMyClipSkillDir?: string;
  makeMyClip?: MakeMyClipPatchOptions;
  ffmpegPath?: string;
  whisperPath?: string;
  whisperModelPath?: string;
  workspaceDir?: string;
}

export interface OpenCodeConfigFindings {
  files: string[];
  configExists: boolean;
  pluginFound: boolean;
  missingServers: Array<OpenCodeMcpServerName | "makemyclip-editor">;
  disabledServers: string[];
  legacyEnabled: Array<{ server: string; file: string }>;
  legacyTopLevel: Array<{ server: string; file: string }>;
  missingSkills: string[];
  staleManaged: string[];
  errors: string[];
  patchPath: string;
  makeMyClipInstalled: boolean;
  missingMakeMyClip: string[];
  missingMakeMyClipServers: string[];
  missingMakeMyClipSkills: string[];
  makeMyClipEnvIssues: string[];
  ok: boolean;
}

function globalConfigDir(deps: DoctorDeps): string {
  const xdg = getEnvValue(deps.env, "XDG_CONFIG_HOME")?.trim();
  const api = pathApiFor(deps.platform, deps.workspaceDir, deps.homeDir, xdg);
  return xdg ? api.join(xdg, "opencode") : api.join(deps.homeDir, ".config", "opencode");
}

/** Lists project/global opencode.json(c) candidates in stable order for the chosen scope. */
export function opencodeConfigCandidates(
  deps: DoctorDeps,
  scope: DoctorScope,
): { project: string[]; global: string[] } {
  const xdg = getEnvValue(deps.env, "XDG_CONFIG_HOME")?.trim();
  const api = pathApiFor(deps.platform, deps.workspaceDir, deps.homeDir, xdg);
  const projectDir = api.join(deps.workspaceDir, ".opencode");
  const globalDir = globalConfigDir(deps);
  const rawProject = [api.join(projectDir, "opencode.json"), api.join(projectDir, "opencode.jsonc")];
  const project = rawProject.filter((candidate) => isProjectConfigPathConfined(deps, candidate));
  const global = [api.join(globalDir, "opencode.json"), api.join(globalDir, "opencode.jsonc")];
  if (deps.platform === "win32" && !getEnvValue(deps.env, "XDG_CONFIG_HOME")?.trim()) {
    const appData = getEnvValue(deps.env, "APPDATA")?.trim();
    if (appData) {
      const fallback = api.join(appData, "opencode");
      global.push(api.join(fallback, "opencode.json"), api.join(fallback, "opencode.jsonc"));
    }
  }
  return {
    project: scope === "global" ? [] : project,
    global: scope === "project" ? [] : global,
  };
}

/** True when the selected config path is one of the project-local config candidates. */
export function isProjectConfigPath(deps: DoctorDeps, candidatePath: string): boolean {
  const api = pathApiFor(deps.platform, deps.workspaceDir, candidatePath);
  const normalize = (value: string): string => api === win32 ? value.toLowerCase() : value;
  const target = normalize(api.resolve(candidatePath));
  return opencodeConfigCandidates(deps, "project").project.some(
    (projectPath) => normalize(api.resolve(projectPath)) === target,
  );
}

/** Selects the file `opencode-config` patches: existing project, else existing global, else project default. */
export function selectOpenCodeConfigPath(deps: DoctorDeps, scope: DoctorScope): string {
  const candidates = opencodeConfigCandidates(deps, scope);
  for (const candidate of [...candidates.project, ...candidates.global]) {
    try {
      if (deps.existsSync(candidate)) return candidate;
    } catch {
      // Try the next candidate.
    }
  }
  if (scope === "global") return candidates.global[0]!;
  const api = pathApiFor(deps.platform, deps.workspaceDir);
  const fallback = api.join(deps.workspaceDir, ".opencode", "opencode.json");
  if (!isProjectConfigPathConfined(deps, fallback)) {
    const error = new Error(
      `config-io-error: refusing to use project config path outside workspace: ${fallback}`,
    ) as Error & { code?: string };
    error.code = "config-io-error";
    throw error;
  }
  return fallback;
}

function hasOcStudioPluginEntry(
  entries: unknown[],
  packageRoot: string,
  platform: NodeJS.Platform,
): boolean {
  return entries.some((entry) => {
    const raw = isRecord(entry) ? entry.package : entry;
    return isOcStudioPluginReference(raw, packageRoot, platform);
  });
}

function skillKey(value: string, platform: NodeJS.Platform): string {
  const normalized = value.trim().replace(/\\/g, "/").replace(/\/+$/, "");
  return platform === "win32" || isWindowsRootedPath(value) ? normalized.toLowerCase() : normalized;
}

/** Inspects OpenCode V2 config files for plugin, MCP servers, skills, and legacy V1 keys. */
export function inspectOpenCodeConfig(
  deps: DoctorDeps,
  scope: DoctorScope = "all",
  options: OpenCodeInspectionOptions = {},
): OpenCodeConfigFindings {
  const candidates = opencodeConfigCandidates(deps, scope);
  const ordered = [
    ...candidates.project.map((path) => ({ path })),
    ...candidates.global.map((path) => ({ path })),
  ];
  const records: Array<{ path: string; data: Record<string, unknown> }> = [];
  const files: string[] = [];
  const errors: string[] = [];
  if (scope !== "global") {
    const api = pathApiFor(deps.platform, deps.workspaceDir);
    for (const rawPath of [
      api.join(deps.workspaceDir, ".opencode", "opencode.json"),
      api.join(deps.workspaceDir, ".opencode", "opencode.jsonc"),
    ]) {
      if (!isProjectConfigPathConfined(deps, rawPath)) {
        errors.push(
          `${rawPath}: config-io-error: refusing to use project config path outside workspace.`,
        );
      }
    }
  }
  for (const candidate of ordered) {
    let exists = false;
    try { exists = deps.existsSync(candidate.path); } catch { exists = false; }
    if (!exists) continue;
    let text: string | undefined;
    try {
      text = deps.readText(candidate.path);
    } catch (error) {
      errors.push(`${candidate.path}: ${error instanceof Error ? error.message : String(error)}`);
      continue;
    }
    if (text === undefined) {
      errors.push(`${candidate.path}: config-io-error: file exists but could not be read.`);
      continue;
    }
    files.push(candidate.path);
    try {
      const parsed = parseJsonc(text);
      if (!isRecord(parsed)) errors.push(`${candidate.path}: root must be a JSON object.`);
      else records.push({ path: candidate.path, data: parsed });
    } catch (error) {
      errors.push(`${candidate.path}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  let pluginFound = false;
  let makeMyClipServerPresent = false;
  const makeMyClipEntries: Array<{ file: string; entry: Record<string, unknown> }> = [];
  const presentServers = new Set<string>();
  const disabledServers = new Set<string>();
  const legacyEnabled: Array<{ server: string; file: string }> = [];
  const legacyTopLevel: Array<{ server: string; file: string }> = [];
  const skillEntries: string[] = [];
  for (const record of records) {
    const plugins = record.data.plugins;
    if (Array.isArray(plugins) && hasOcStudioPluginEntry(plugins, deps.packageRoot, deps.platform)) {
      pluginFound = true;
    }
    if (Array.isArray(record.data.skills)) {
      for (const entry of record.data.skills) if (typeof entry === "string") skillEntries.push(entry);
    }
    const mcp = record.data.mcp;
    if (!isRecord(mcp)) continue;
    if (isRecord(mcp.servers)) {
      for (const server of OPENCODE_MCP_SERVERS) {
        const entry = mcp.servers[server];
        if (!isRecord(entry) || !isUsableMcpEntry(entry, deps.existsSync)) continue;
        presentServers.add(server);
        if (entry.enabled === true) legacyEnabled.push({ server, file: record.path });
        if (entry.disabled === true) disabledServers.add(server);
      }
      if (options.makeMyClipInstalled === true) {
        const entry = mcp.servers["makemyclip-editor"];
        if (isRecord(entry) && isUsableMcpEntry(entry, deps.existsSync)) {
          makeMyClipServerPresent = true;
          makeMyClipEntries.push({ file: record.path, entry });
        }
      }
    }
    for (const server of OPENCODE_MCP_SERVERS) {
      if (server in mcp) legacyTopLevel.push({ server, file: record.path });
    }
  }
  const expectedSkills = existingMcpSkillDirs(deps.packageRoot, deps.existsSync, deps.platform);
  const knownSkills = new Set(skillEntries.map((entry) => skillKey(entry, deps.platform)));
  const missingSkills = expectedSkills.filter((dir) => !knownSkills.has(skillKey(dir, deps.platform)));
  const missingServers: Array<OpenCodeMcpServerName | "makemyclip-editor"> =
    OPENCODE_MCP_SERVERS.filter((server) => !presentServers.has(server));
  let targetIsProject = false;
  let selectedPatchPath: string | undefined;
  try {
    selectedPatchPath = selectOpenCodeConfigPath(deps, scope);
    targetIsProject = isProjectConfigPath(deps, selectedPatchPath);
  } catch {
    targetIsProject = scope !== "global";
  }
  let patchPath: string;
  try {
    patchPath = selectedPatchPath ?? selectOpenCodeConfigPath(deps, scope);
  } catch {
    patchPath = candidates.global[0] ?? "";
  }
  // Only the file opencode-config patches can be repaired, so only it is reported.
  const staleManaged: string[] = [];
  for (const record of records.filter((item) => item.path === patchPath)) {
    const mcp = record.data.mcp;
    const servers = isRecord(mcp) && isRecord(mcp.servers) ? mcp.servers : {};
    for (const server of OPENCODE_MCP_SERVERS) {
      const entry = servers[server];
      if (!isRecord(entry) || entry.type !== "local" || !isUsableMcpEntry(entry, deps.existsSync)) continue;
      if (staleManagedMcpCommand(entry.command, server, deps.packageRoot, deps.platform, deps.existsSync)) {
        staleManaged.push(`mcp.servers.${server}`);
      }
    }
    for (const entry of Array.isArray(record.data.skills) ? record.data.skills : []) {
      if (typeof entry === "string" && staleManagedSkillDir(entry, deps.packageRoot, deps.platform, deps.existsSync)) {
        staleManaged.push(`skills: ${entry}`);
      }
    }
  }
  const makeMyClipInstalled = options.makeMyClipInstalled === true;
  const missingMakeMyClip: string[] = [];
  const missingMakeMyClipServers: string[] = [];
  const missingMakeMyClipSkills: string[] = [];
  const makeMyClipEnvIssues: string[] = [];
  if (makeMyClipInstalled) {
    if (!makeMyClipServerPresent) {
      missingMakeMyClipServers.push("makemyclip-editor");
      missingServers.push("makemyclip-editor");
      missingMakeMyClip.push("mcp.servers.makemyclip-editor");
    }
    const skillDir = options.makeMyClipSkillDir?.trim();
    if (targetIsProject && skillDir && !knownSkills.has(skillKey(skillDir, deps.platform))) {
      missingMakeMyClipSkills.push(skillDir);
      missingSkills.push(skillDir);
      missingMakeMyClip.push(`skills: ${skillDir}`);
    }
    const envOptions: MakeMyClipPatchOptions = { ...(options.makeMyClip ?? {}) };
    const envFallback = (key: string): string | undefined =>
      getEnvValue(deps.env, key)?.trim() || undefined;
    if (!envOptions.ffmpegPath) {
      envOptions.ffmpegPath = options.ffmpegPath?.trim() || envFallback("MAKEMYCLIP_FFMPEG_PATH");
    }
    if (!envOptions.whisperPath) {
      envOptions.whisperPath = options.whisperPath?.trim() || envFallback("MAKEMYCLIP_WHISPER_PATH");
    }
    if (!envOptions.whisperModelPath) {
      envOptions.whisperModelPath =
        options.whisperModelPath?.trim() || envFallback("MAKEMYCLIP_WHISPER_MODEL");
    }
    if (targetIsProject) {
      if (!envOptions.workspaceDir) {
        envOptions.workspaceDir =
          options.workspaceDir?.trim() || envFallback("MAKEMYCLIP_WORKSPACE") || deps.workspaceDir;
      }
    } else {
      delete envOptions.workspaceDir;
    }
    const desiredEnv = resolvedMakeMyClipEnv(envOptions);
    const targetEntries = makeMyClipEntries.filter((item) => item.file === patchPath);
    const entryToCheck = targetEntries[targetEntries.length - 1] ?? makeMyClipEntries[makeMyClipEntries.length - 1];
    if (entryToCheck && !Object.prototype.hasOwnProperty.call(entryToCheck.entry, "url")) {
      const rawEnv = isRecord(entryToCheck.entry.env) ? entryToCheck.entry.env : {};
      for (const [key, expected] of Object.entries(desiredEnv)) {
        const current = typeof rawEnv[key] === "string" ? rawEnv[key].trim() : "";
        if (current.length === 0) {
          makeMyClipEnvIssues.push(`mcp.servers.makemyclip-editor.env.${key} (missing)`);
          missingMakeMyClip.push(`mcp.servers.makemyclip-editor.env.${key}`);
          continue;
        }
        if (current === expected) continue;
        let currentExists = false;
        try {
          currentExists = deps.existsSync(current);
        } catch {
          currentExists = false;
        }
        if (!currentExists) {
          makeMyClipEnvIssues.push(`mcp.servers.makemyclip-editor.env.${key} (stale path)`);
          missingMakeMyClip.push(`mcp.servers.makemyclip-editor.env.${key}`);
        }
      }
    }
  }
  const ok =
    files.length > 0 &&
    errors.length === 0 &&
    pluginFound &&
    missingServers.length === 0 &&
    missingSkills.length === 0 &&
    staleManaged.length === 0 &&
    missingMakeMyClip.length === 0 &&
    legacyEnabled.length === 0 &&
    legacyTopLevel.length === 0 &&
    disabledServers.size === 0;
  return {
    files,
    configExists: files.length > 0,
    pluginFound,
    missingServers,
    disabledServers: [...disabledServers],
    legacyEnabled,
    legacyTopLevel,
    missingSkills,
    staleManaged,
    errors,
    patchPath,
    makeMyClipInstalled,
    missingMakeMyClip,
    missingMakeMyClipServers,
    missingMakeMyClipSkills,
    makeMyClipEnvIssues,
    ok,
  };
}

/** Resolves the parent skills root directory for a discovered `<skill>/SKILL.md` file. */
export function makeMyClipSkillRootDir(platform: NodeJS.Platform, skillPath: string): string {
  const api = pathApiFor(platform, skillPath);
  const dir = api.dirname(skillPath);
  return api.basename(skillPath).toLowerCase() === "skill.md" ? api.dirname(dir) : dir;
}

/** Detects installed MakeMyClip plus system FFmpeg/central Whisper paths for opencode-config patching. */
export async function detectMakeMyClipConfig(
  deps: DoctorDeps,
  isProjectConfigOrOptions: boolean | { isProjectConfig?: boolean } = false,
): Promise<MakeMyClipPatchOptions | undefined> {
  const isProjectConfig = typeof isProjectConfigOrOptions === "boolean"
    ? isProjectConfigOrOptions
    : isProjectConfigOrOptions.isProjectConfig === true;
  const cli = await probeMakeMyClip(deps);
  if (!isMakeMyClipInstalled(cli)) return undefined;
  const [ffmpeg, whisper, model, skills] = await Promise.all([
    probeFfmpeg(deps),
    probeWhisperCpp(deps),
    probeWhisperModel(deps),
    probeMakeMyClipSkills(deps),
  ]);
  const skillDir = isProjectConfig && skills.status === "ok" && skills.path
    ? makeMyClipSkillRootDir(deps.platform, skills.path)
    : undefined;
  return {
    command: cli.path ? [cli.path, "mcp"] : ["clip", "mcp"],
    ...(isProjectConfig ? { workspaceDir: deps.workspaceDir } : {}),
    ...(ffmpeg.status === "ok" && ffmpeg.path ? { ffmpegPath: ffmpeg.path } : {}),
    ...(whisper.status === "ok" && whisper.path ? { whisperPath: whisper.path } : {}),
    ...(model.status === "ok" && model.path ? { whisperModelPath: model.path } : {}),
    ...(skillDir ? { skillDir } : {}),
  };
}

/** Builds the `opencode-config` doctor item from config findings. */
export function probeOpenCodeConfig(
  deps: DoctorDeps,
  scope: DoctorScope = "all",
  options: OpenCodeInspectionOptions = {},
): DoctorItem {
  const f = inspectOpenCodeConfig(deps, scope, options);
  const base: DoctorItem = {
    id: "opencode-config",
    target: "opencode-config",
    title: doctorTargetTitle("opencode-config"),
    status: "ok",
    summary: "OpenCode V2 configuration is complete.",
    fixable: false,
    path: f.patchPath,
  };
  if (f.errors.length > 0) {
    const ioError = f.errors.some((entry) => entry.includes("config-io-error"));
    return {
      ...base,
      status: "error",
      summary: `OpenCode configuration could not be parsed: ${f.errors[0]}`,
      detail: f.errors.join("\n"),
      errorCode: ioError ? "config-io-error" : "config-invalid",
    };
  }
  if (f.makeMyClipEnvIssues.length > 0) {
    return {
      ...base,
      status: f.configExists ? "warning" : "missing",
      fixable: true,
      summary: `OpenCode configuration MakeMyClip env needs update: ${f.makeMyClipEnvIssues.join(", ")}.`,
      ...(f.files.length > 0 ? { detail: `files=${f.files.join("; ")}` } : {}),
      hint: "Apply the opencode-config target to update missing or stale MakeMyClip env paths safely.",
    };
  }
  const missing: string[] = [];
  if (!f.configExists) missing.push("OpenCode V2 config file");
  if (!f.pluginFound) missing.push("plugins: oc-studio");
  for (const server of f.missingServers) {
    if (f.makeMyClipInstalled && server === "makemyclip-editor") continue;
    missing.push(`mcp.servers.${server}`);
  }
  const optionalSkills = new Set(f.missingMakeMyClipSkills);
  for (const skill of f.missingSkills) {
    if (!optionalSkills.has(skill)) missing.push(`skills: ${skill}`);
  }
  if (missing.length > 0) {
    return {
      ...base,
      status: f.configExists ? "outdated" : "missing",
      fixable: true,
      summary: `OpenCode configuration is missing ${missing.join(", ")}.`,
      ...(f.files.length > 0 ? { detail: `files=${f.files.join("; ")}` } : {}),
      hint: "Apply the opencode-config target to merge the required entries safely.",
    };
  }
  if (f.staleManaged.length > 0) {
    return {
      ...base,
      status: "outdated",
      fixable: true,
      summary: `OpenCode configuration points at an outdated oc-studio location: ${f.staleManaged.join(", ")}.`,
      detail: `files=${f.files.join("; ")}`,
      hint: "Apply the opencode-config target to repoint managed MCP commands and skill paths.",
    };
  }
  if (f.missingMakeMyClip.length > 0) {
    return {
      ...base,
      status: f.configExists ? "warning" : "missing",
      fixable: true,
      summary: `OpenCode configuration is missing ${f.missingMakeMyClip.join(", ")}.`,
      ...(f.files.length > 0 ? { detail: `files=${f.files.join("; ")}` } : {}),
      hint: "Apply the opencode-config target to merge the MakeMyClip entries safely.",
    };
  }
  const legacy = [
    ...f.legacyEnabled.map((entry) => `mcp.servers.${entry.server} uses legacy "enabled" in ${entry.file}`),
    ...f.legacyTopLevel.map((entry) => `mcp.${entry.server} is a V1 top-level entry in ${entry.file}`),
  ];
  if (legacy.length > 0) {
    return {
      ...base,
      status: "outdated",
      fixable: true,
      summary: `Legacy V1 MCP configuration detected: ${legacy[0]}`,
      detail: legacy.join("\n"),
      hint: "Apply the opencode-config target to migrate oc-studio MCP entries.",
    };
  }
  if (f.disabledServers.length > 0) {
    return {
      ...base,
      status: "warning",
      summary: `Disabled MCP server(s) in config: ${f.disabledServers.join(", ")}.`,
      hint: "Re-enable disabled servers manually; oc_doctor_apply never overwrites disabled: true.",
      detail: `files=${f.files.join("; ")}`,
    };
  }
  return { ...base, detail: `files=${f.files.join("; ")}` };
}
