import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, posix, win32 } from "node:path";
import { isSafePromptFile } from "./path-containment.js";

/** Reasoning effort tiers understood by agency roles. */
export type EffortTier = "low" | "balanced" | "deep";

/** Session effort mode: automatic calibration or a fixed tier. */
export type EffortMode = "auto" | EffortTier;

/** Agent modes accepted by the host. */
export type RoleMode = "subagent" | "primary" | "all";

/** A single permission rule in host array form. */
export interface RolePermission {
  action: string;
  resource: string;
  effect: "allow" | "deny" | "ask";
}

/**
 * User-supplied permissions. The bundled defaults never set this field, so an
 * absent or empty value means "do not touch the host permissions".
 */
export type RolePermissions = RolePermission[] | Record<string, unknown>;

/** Per-tier model variant overrides, for example `{ deep: "high" }`. */
export type VariantsByEffort = Partial<Record<EffortTier, string>>;

/** Configuration for one agency role. Every field is optional and layered. */
export interface RoleConfig {
  name?: string;
  mode?: RoleMode;
  description?: string;
  /** Model reference such as `provider/model` or `provider/model#variant`. */
  model?: string | null;
  defaultEffort?: EffortMode;
  variantsByEffort?: VariantsByEffort;
  promptFile?: string;
  defaultSkills?: string[];
  disabled?: boolean;
  permissions?: RolePermissions;
  /** Extra inline instructions appended to the role prompt. */
  instructions?: string;
}

/** Smart liveness and loop-supervision settings for delegated workers. */
export interface WatchdogConfig {
  enabled: boolean;
  checkIntervalMs: number;
  silentWarnMs: number;
  graceAfterNudgeMs: number;
  activeToolMultiplier: number;
  maxIdenticalToolCalls: number;
  maxRepeatedClauses: number;
}

/** Validated Worker Watchdog defaults. */
export const DEFAULT_WATCHDOG_CONFIG: Readonly<WatchdogConfig> = Object.freeze({
  enabled: true,
  checkIntervalMs: 15_000,
  silentWarnMs: 90_000,
  graceAfterNudgeMs: 60_000,
  activeToolMultiplier: 4,
  maxIdenticalToolCalls: 4,
  maxRepeatedClauses: 4,
});

/** Global (non-role) settings. */
export interface GlobalConfig {
  defaultEffort: EffortMode;
  directorId: string;
  assetDirs: string[];
  /** Optional shared brand library directory; resolved with `~` expansion on read. */
  sharedLibraryDir?: string;
  /** Optional Worker Watchdog supervision settings. */
  watchdog?: WatchdogConfig;
}

/** The full layered `oc-studio.json` configuration shape. */
export interface OcStudioConfig {
  global: GlobalConfig;
  roles: Record<string, RoleConfig>;
}

/** Paths of the config files that were considered and successfully loaded. */
export interface ConfigPaths {
  global: string;
  project?: string;
  loaded: string[];
}

/** Result returned by {@link loadConfig}. */
export interface LoadedConfig {
  config: OcStudioConfig;
  warnings: string[];
  configPaths: ConfigPaths;
  /** Alias for `configPaths.global`. */
  globalPath: string;
  /** Alias for `configPaths.project`. */
  projectPath?: string;
  /** Alias for `configPaths.loaded`. */
  loadedPaths: string[];
}

/** Options accepted by {@link loadConfig}. */
export interface LoadConfigOptions {
  workspaceDir: string;
  packageRoot: string;
  userConfigDir?: string;
  pluginOptions?: unknown;
}

/** Built-in asset directories searched for workspace media. */
export const DEFAULT_ASSET_DIRS: readonly string[] = [
  "assets",
  "outputs",
  "exports",
  "deliverables",
  "brand",
  "projects",
];

const EFFORT_TIERS: readonly string[] = ["low", "balanced", "deep"];
const ROLE_MODES: readonly string[] = ["subagent", "primary", "all"];

/** Returns true when the value is a valid effort tier. */
export function isEffortTier(value: unknown): value is EffortTier {
  return typeof value === "string" && EFFORT_TIERS.includes(value);
}

/** Returns true when the value is a valid effort mode. */
export function isEffortMode(value: unknown): value is EffortMode {
  return value === "auto" || isEffortTier(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function builtinRole(role: RoleConfig): RoleConfig {
  return { ...role };
}

interface WatchdogNumericLimit {
  min: number;
  max: number;
  integer: boolean;
}

const WATCHDOG_NUMERIC_LIMITS: Record<
  Exclude<keyof WatchdogConfig, "enabled">,
  WatchdogNumericLimit
> = {
  checkIntervalMs: { min: 1_000, max: 120_000, integer: true },
  silentWarnMs: { min: 10_000, max: 900_000, integer: true },
  graceAfterNudgeMs: { min: 5_000, max: 600_000, integer: true },
  activeToolMultiplier: { min: 1, max: 10, integer: false },
  maxIdenticalToolCalls: { min: 2, max: 20, integer: true },
  maxRepeatedClauses: { min: 2, max: 20, integer: true },
};

function normalizeWatchdogConfig(
  raw: unknown,
  base: WatchdogConfig,
  warnings?: string[],
  label = "global.watchdog",
): WatchdogConfig {
  if (!isRecord(raw)) {
    if (raw !== undefined) {
      warnings?.push(
        `Ignoring invalid ${label} because it is not an object; preserving previous settings.`,
      );
    }
    return { ...base };
  }
  const next: WatchdogConfig = { ...base };
  if (raw.enabled !== undefined) {
    if (typeof raw.enabled === "boolean") {
      next.enabled = raw.enabled;
    } else {
      warnings?.push("Ignoring invalid watchdog.enabled value; preserving previous setting.");
      next.enabled = base.enabled;
    }
  }
  for (const key of Object.keys(WATCHDOG_NUMERIC_LIMITS) as Array<
    Exclude<keyof WatchdogConfig, "enabled">
  >) {
    const value = raw[key];
    if (value === undefined) continue;
    const limit = WATCHDOG_NUMERIC_LIMITS[key];
    if (typeof value !== "number" || !Number.isFinite(value)) {
      warnings?.push(`Ignoring invalid watchdog.${key} value; preserving previous setting.`);
      next[key] = base[key];
      continue;
    }
    const normalized = limit.integer ? Math.round(value) : value;
    const clamped = Math.min(limit.max, Math.max(limit.min, normalized));
    if (clamped !== value) {
      warnings?.push(
        `Clamping watchdog.${key} to ${limit.min}..${limit.max}.`,
      );
    }
    next[key] = clamped;
  }
  return next;
}

/** Resolves a partial Worker Watchdog config against validated defaults. */
export function resolveWatchdogConfig(value?: Partial<WatchdogConfig> | null): WatchdogConfig {
  return normalizeWatchdogConfig(value, { ...DEFAULT_WATCHDOG_CONFIG });
}

/** Built-in agency roles, matching `prompts/<id>.md` and `skills/<skill>/SKILL.md`. */
export const DEFAULT_ROLES: Record<string, RoleConfig> = {
  "creative-director": builtinRole({
    name: "Creative Director",
    mode: "primary",
    description:
      "Primary coordinator of the AI creative agency: frames the brief, sets direction, delegates to specialists, and synthesizes the final package.",
    defaultEffort: "balanced",
    promptFile: "prompts/creative-director.md",
    defaultSkills: ["oc-creative-direction", "oc-creative-lab"],
  }),
  "brand-strategist": builtinRole({
    name: "Brand Strategist",
    mode: "subagent",
    description:
      "Researches audiences, competitors, and positioning, then turns findings into a clear brand strategy brief.",
    defaultEffort: "balanced",
    promptFile: "prompts/brand-strategist.md",
    defaultSkills: ["oc-brand-strategy-research", "oc-social-growth-research", "oc-scene-analysis"],
  }),
  copywriter: builtinRole({
    name: "Copywriter",
    mode: "subagent",
    description:
      "Writes advertising copy and message copy matched to the approved creative direction, audience, and channel.",
    defaultEffort: "balanced",
    promptFile: "prompts/copywriter.md",
    defaultSkills: ["oc-advertising-copywriting", "oc-social-growth-research"],
  }),
  "art-director": builtinRole({
    name: "Art Director",
    mode: "subagent",
    description:
      "Defines the visual system across formats: layout, typography, color, imagery, and platform sizing.",
    defaultEffort: "balanced",
    promptFile: "prompts/art-director.md",
    defaultSkills: ["oc-art-direction-design", "oc-local-image-prep"],
  }),
  "motion-designer": builtinRole({
    name: "Motion Designer",
    mode: "subagent",
    description:
      "Plans and produces motion and video deliverables, including storyboards, timing, captions, and export settings.",
    defaultEffort: "deep",
    promptFile: "prompts/motion-designer.md",
    defaultSkills: [
      "oc-motion-video-production",
      "oc-scene-analysis",
      "oc-ffmpeg-production",
      "oc-voiceover-captions",
      "oc-social-growth-research",
    ],
  }),
  "brand-guardian": builtinRole({
    name: "Brand Guardian",
    mode: "subagent",
    description:
      "Quality-assurance reviewer who checks consistency, claims, accessibility, and platform compliance before delivery.",
    defaultEffort: "low",
    promptFile: "prompts/brand-guardian.md",
    defaultSkills: ["oc-brand-guardian-qa", "oc-ffmpeg-production", "oc-voiceover-captions"],
  }),
};

/** Alias for {@link DEFAULT_ROLES}. */
export const BUILT_IN_ROLES = DEFAULT_ROLES;

/** Creates a fresh deep copy of the built-in default configuration. */
export function createDefaultConfig(): OcStudioConfig {
  return {
    global: {
      defaultEffort: "auto",
      directorId: "creative-director",
      assetDirs: [...DEFAULT_ASSET_DIRS],
    },
    roles: JSON.parse(JSON.stringify(DEFAULT_ROLES)) as Record<string, RoleConfig>,
  };
}

/** Built-in defaults; use {@link createDefaultConfig} to mutate. */
export const DEFAULT_CONFIG: OcStudioConfig = createDefaultConfig();

/**
 * Returns the expected OpenCode V2 global config path:
 * `$XDG_CONFIG_HOME/opencode/oc-studio.json` when `XDG_CONFIG_HOME` is set,
 * otherwise `~/.config/opencode/oc-studio.json` across Windows, macOS, and
 * Linux. When `userConfigDir` is supplied, the file is looked up directly
 * inside it.
 */
export function getGlobalConfigPath(
  userConfigDir?: string,
  env: NodeJS.ProcessEnv = process.env,
  platform: string = process.platform,
  homeDir: string = homedir(),
): string {
  const isWinRoot = (value: string | undefined): boolean =>
    Boolean(value && (/^[A-Za-z]:[\\/]/.test(value) || value.startsWith("\\\\")));
  const xdgConfigHome = env.XDG_CONFIG_HOME?.trim();
  const base =
    userConfigDir && userConfigDir.trim().length > 0
      ? userConfigDir.trim()
      : xdgConfigHome || homeDir;
  const pathApi = platform === "win32" || isWinRoot(base) ? win32 : posix;
  if (userConfigDir && userConfigDir.trim().length > 0) {
    return pathApi.join(userConfigDir.trim(), "oc-studio.json");
  }
  if (xdgConfigHome) {
    return pathApi.join(xdgConfigHome, "opencode", "oc-studio.json");
  }
  return pathApi.join(homeDir, ".config", "opencode", "oc-studio.json");
}

function resolveGlobalConfigFile(
  userConfigDir?: string,
  env: NodeJS.ProcessEnv = process.env,
  platform: string = process.platform,
  homeDir: string = homedir(),
): string {
  const primary = getGlobalConfigPath(userConfigDir, env, platform, homeDir);
  if (existsSync(primary) || (userConfigDir && userConfigDir.trim().length > 0)) {
    return primary;
  }
  if (platform === "win32" && !env.XDG_CONFIG_HOME?.trim()) {
    const appData = env.APPDATA?.trim();
    if (appData) {
      const legacy = win32.join(appData, "opencode", "oc-studio.json");
      if (existsSync(legacy)) return legacy;
    }
  }
  return primary;
}

/** Returns the preferred project config path for a workspace. */
export function getProjectConfigPath(workspaceDir: string): string {
  return join(workspaceDir, ".opencode", "oc-studio.json");
}

function sanitizeWarning(message: string): string {
  const firstLine = message.split(/\r?\n/)[0] ?? message;
  return firstLine.slice(0, 200);
}

function sanitizePermissions(
  value: unknown,
  warnings: string[],
  label: string,
): RolePermissions | undefined {
  if (Array.isArray(value)) {
    const rules: RolePermission[] = [];
    for (const entry of value) {
      if (!isRecord(entry)) continue;
      const action = nonEmptyString(entry.action);
      const resource = nonEmptyString(entry.resource) ?? "*";
      const effect = entry.effect;
      if (action && (effect === "allow" || effect === "deny" || effect === "ask")) {
        rules.push({ action, resource, effect });
      }
    }
    return rules;
  }
  if (isRecord(value)) {
    const copy: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      if (key.trim().length > 0) copy[key] = entry;
    }
    return copy;
  }
  if (value !== undefined) {
    warnings.push(`Ignoring invalid permissions for ${label}.`);
  }
  return undefined;
}

interface PromptFileRoots {
  workspaceDir: string;
  packageRoot: string;
}

/** Sanitizes one role layer onto the current merged role. */
function sanitizeRole(
  raw: unknown,
  current: RoleConfig,
  warnings: string[],
  roleId: string,
  promptRoots: PromptFileRoots,
): RoleConfig {
  const next: RoleConfig = { ...current };
  if (!isRecord(raw)) {
    warnings.push(`Ignoring role "${roleId}" because it is not an object.`);
    return next;
  }
  const name = nonEmptyString(raw.name);
  if (name !== undefined) next.name = name;
  if (typeof raw.mode === "string" && ROLE_MODES.includes(raw.mode)) {
    next.mode = raw.mode as RoleMode;
  } else if (raw.mode !== undefined) {
    warnings.push(`Ignoring invalid mode for role "${roleId}".`);
  }
  const description = nonEmptyString(raw.description);
  if (description !== undefined) next.description = description;
  if (raw.model === null) {
    next.model = null;
  } else {
    const model = nonEmptyString(raw.model);
    if (model !== undefined) next.model = model;
  }
  if (isEffortMode(raw.defaultEffort)) {
    next.defaultEffort = raw.defaultEffort;
  } else if (raw.defaultEffort !== undefined) {
    warnings.push(`Ignoring invalid defaultEffort for role "${roleId}".`);
  }
  if (isRecord(raw.variantsByEffort)) {
    const variants: VariantsByEffort = {};
    for (const tier of EFFORT_TIERS) {
      const variant = nonEmptyString(raw.variantsByEffort[tier]);
      if (variant !== undefined) variants[tier as EffortTier] = variant;
    }
    next.variantsByEffort = variants;
  }
  const promptFile = nonEmptyString(raw.promptFile);
  if (promptFile !== undefined) {
    if (!isSafePromptFile(promptFile, promptRoots.workspaceDir, promptRoots.packageRoot)) {
      warnings.push(
        `Ignoring promptFile for role "${roleId}" because it is not a safe relative path inside the workspace or package root.`,
      );
    } else {
      next.promptFile = promptFile;
    }
  }
  if (Array.isArray(raw.defaultSkills)) {
    next.defaultSkills = raw.defaultSkills.filter((skill): skill is string => typeof skill === "string" && skill.trim().length > 0);
  }
  if (typeof raw.disabled === "boolean") next.disabled = raw.disabled;
  if (typeof raw.instructions === "string") next.instructions = raw.instructions;
  if (raw.permissions !== undefined) {
    const permissions = sanitizePermissions(raw.permissions, warnings, `role "${roleId}"`);
    if (permissions !== undefined) next.permissions = permissions;
  }
  return next;
}

/** Applies one parsed JSON layer (global then roles) onto the draft config. */
function applyLayer(
  raw: unknown,
  config: OcStudioConfig,
  warnings: string[],
  source: string,
  promptRoots: PromptFileRoots,
): void {
  if (!isRecord(raw)) {
    if (raw !== undefined) warnings.push(`Ignoring config in ${source} because it is not an object.`);
    return;
  }
  const globalRaw = isRecord(raw.global) ? raw.global : raw;
  if (isRecord(globalRaw)) {
    if (isEffortMode(globalRaw.defaultEffort)) {
      config.global.defaultEffort = globalRaw.defaultEffort;
    }
    const directorId = nonEmptyString(globalRaw.directorId);
    if (directorId !== undefined) config.global.directorId = directorId;
    if (Array.isArray(globalRaw.assetDirs)) {
      config.global.assetDirs = globalRaw.assetDirs.filter((dir): dir is string => typeof dir === "string" && dir.trim().length > 0);
    }
    const sharedLibraryDir = nonEmptyString(globalRaw.sharedLibraryDir);
    if (sharedLibraryDir !== undefined) {
      config.global.sharedLibraryDir = sharedLibraryDir;
    } else if (globalRaw.sharedLibraryDir !== undefined) {
      warnings.push("Ignoring invalid sharedLibraryDir in global config.");
    }
    if (globalRaw.watchdog !== undefined) {
      const base = config.global.watchdog ?? { ...DEFAULT_WATCHDOG_CONFIG };
      config.global.watchdog = normalizeWatchdogConfig(
        globalRaw.watchdog,
        base,
        warnings,
        `watchdog in ${source}`,
      );
    }
  }
  if (isRecord(raw.roles)) {
    for (const [roleId, rawRole] of Object.entries(raw.roles)) {
      if (roleId.trim().length === 0) continue;
      const current: RoleConfig = config.roles[roleId] ?? {
        mode: "subagent",
        defaultEffort: "balanced",
        promptFile: `prompts/${roleId}.md`,
        defaultSkills: [],
        disabled: false,
      };
      config.roles[roleId] = sanitizeRole(
        rawRole,
        current,
        warnings,
        roleId,
        promptRoots,
      );
    }
  }
}

function readJsonLayer(path: string, warnings: string[]): unknown {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    warnings.push(`Failed to read config at ${path}: ${sanitizeWarning(message)}`);
    return undefined;
  }
  try {
    return JSON.parse(text) as unknown;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    warnings.push(`Failed to parse config at ${path}: ${sanitizeWarning(message)}`);
    return undefined;
  }
}

function unwrapPluginOptions(value: unknown): unknown {
  if (isRecord(value) && isRecord(value.config) && !isRecord(value.global) && !isRecord(value.roles)) {
    return value.config;
  }
  return value;
}

/**
 * Loads the layered configuration: built-in defaults, then the global file,
 * then the project file, then plugin options. Malformed user JSON never
 * throws; a sanitized warning is recorded instead.
 */
export function loadConfig(options: LoadConfigOptions): LoadedConfig {
  const workspaceDir = options.workspaceDir || process.cwd();
  const packageRoot = options.packageRoot || workspaceDir;
  const promptRoots: PromptFileRoots = { workspaceDir, packageRoot };
  const userConfigDir = options.userConfigDir;
  const warnings: string[] = [];
  const loaded: string[] = [];
  const config = createDefaultConfig();

  const globalPath = resolveGlobalConfigFile(userConfigDir);
  if (existsSync(globalPath)) {
    const layer = readJsonLayer(globalPath, warnings);
    if (layer !== undefined) {
      loaded.push(globalPath);
      applyLayer(layer, config, warnings, globalPath, promptRoots);
    }
  }

  const preferredProject = join(workspaceDir, ".opencode", "oc-studio.json");
  const rootProject = join(workspaceDir, "oc-studio.json");
  const projectPath = existsSync(preferredProject) ? preferredProject : existsSync(rootProject) ? rootProject : undefined;
  if (projectPath !== undefined) {
    const layer = readJsonLayer(projectPath, warnings);
    if (layer !== undefined) {
      loaded.push(projectPath);
      applyLayer(layer, config, warnings, projectPath, promptRoots);
    }
  }

  const pluginLayer = unwrapPluginOptions(options.pluginOptions);
  if (pluginLayer !== undefined) {
    applyLayer(pluginLayer, config, warnings, "plugin options", promptRoots);
  }

  if (config.global.watchdog === undefined) {
    config.global.watchdog = { ...DEFAULT_WATCHDOG_CONFIG };
  }

  const director = config.roles[config.global.directorId];
  if (director === undefined) {
    warnings.push(`Director role "${config.global.directorId}" is not defined; check directorId in oc-studio.json.`);
  } else if (director.disabled === true) {
    warnings.push(`Director role "${config.global.directorId}" is disabled.`);
  }

  const configPaths: ConfigPaths = { global: globalPath, loaded };
  if (projectPath !== undefined) configPaths.project = projectPath;
  return {
    config,
    warnings,
    configPaths,
    globalPath,
    ...(projectPath !== undefined ? { projectPath } : {}),
    loadedPaths: loaded,
  };
}
