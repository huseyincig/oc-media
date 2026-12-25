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
export declare const DEFAULT_WATCHDOG_CONFIG: Readonly<WatchdogConfig>;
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
export declare const DEFAULT_ASSET_DIRS: readonly string[];
/** Returns true when the value is a valid effort tier. */
export declare function isEffortTier(value: unknown): value is EffortTier;
/** Returns true when the value is a valid effort mode. */
export declare function isEffortMode(value: unknown): value is EffortMode;
/** Resolves a partial Worker Watchdog config against validated defaults. */
export declare function resolveWatchdogConfig(value?: Partial<WatchdogConfig> | null): WatchdogConfig;
/** Built-in agency roles, matching `prompts/<id>.md` and `skills/<skill>/SKILL.md`. */
export declare const DEFAULT_ROLES: Record<string, RoleConfig>;
/** Alias for {@link DEFAULT_ROLES}. */
export declare const BUILT_IN_ROLES: Record<string, RoleConfig>;
/** Creates a fresh deep copy of the built-in default configuration. */
export declare function createDefaultConfig(): OcStudioConfig;
/** Built-in defaults; use {@link createDefaultConfig} to mutate. */
export declare const DEFAULT_CONFIG: OcStudioConfig;
/**
 * Returns the expected OpenCode V2 global config path:
 * `$XDG_CONFIG_HOME/opencode/oc-studio.json` when `XDG_CONFIG_HOME` is set,
 * otherwise `~/.config/opencode/oc-studio.json` across Windows, macOS, and
 * Linux. When `userConfigDir` is supplied, the file is looked up directly
 * inside it.
 */
export declare function getGlobalConfigPath(userConfigDir?: string, env?: NodeJS.ProcessEnv, platform?: string, homeDir?: string): string;
/** Returns the preferred project config path for a workspace. */
export declare function getProjectConfigPath(workspaceDir: string): string;
/**
 * Loads the layered configuration: built-in defaults, then the global file,
 * then the project file, then plugin options. Malformed user JSON never
 * throws; a sanitized warning is recorded instead.
 */
export declare function loadConfig(options: LoadConfigOptions): LoadedConfig;
//# sourceMappingURL=config.d.ts.map