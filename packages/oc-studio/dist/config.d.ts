import type { CreativeLabConfig } from "./creative-lab-config.js";
import type { RoleFallback } from "./model-config.js";
import type { RuntimeConfig } from "./runtime-config.js";
import type { HardwareConfig } from "./hardware-config.js";
import type { WatchdogConfig } from "./watchdog-config.js";
export { getGlobalConfigPath, getProjectConfigPath } from "./config-paths.js";
export type { CreativeLabConfig } from "./creative-lab-config.js";
export { BUILT_IN_ROLES, DEFAULT_ROLES } from "./default-roles.js";
export type { RoleFallback } from "./model-config.js";
export { DEFAULT_WATCHDOG_CONFIG, resolveWatchdogConfig } from "./watchdog-config.js";
export type { WatchdogConfig } from "./watchdog-config.js";
export type { HardwareConfig, HardwareTier } from "./hardware-config.js";
export { toolSurfaceOptions } from "./runtime-config.js";
export type { FallbackConfig, QaConfig, ToolSurfacesConfig } from "./runtime-config.js";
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
    /** Used when `model` is missing from the catalog or cooling down; `null` disables it. */
    fallback?: RoleFallback | null;
    promptFile?: string;
    defaultSkills?: string[];
    disabled?: boolean;
    permissions?: RolePermissions;
    /** Extra inline instructions appended to the role prompt. */
    instructions?: string;
}
/** Global (non-role) settings. */
export interface GlobalConfig extends RuntimeConfig {
    defaultEffort: EffortMode;
    directorId: string;
    assetDirs: string[];
    /** Optional shared brand library directory; resolved with `~` expansion on read. */
    sharedLibraryDir?: string;
    /** Optional Worker Watchdog supervision settings. */
    watchdog?: WatchdogConfig;
    /** Optional local hardware profile overrides. */
    hardware?: HardwareConfig;
    /** Optional Creative Lab council settings. */
    creativeLab?: CreativeLabConfig;
    productionLanguages?: string[];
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
/** Creates a fresh deep copy of the built-in default configuration. */
export declare function createDefaultConfig(): OcStudioConfig;
/** Built-in defaults; use {@link createDefaultConfig} to mutate. */
export declare const DEFAULT_CONFIG: OcStudioConfig;
/**
 * Loads the layered configuration: built-in defaults, then the global file,
 * then the project file, then plugin options. Malformed user JSON never
 * throws; a sanitized warning is recorded instead.
 */
export declare function loadConfig(options: LoadConfigOptions): LoadedConfig;
//# sourceMappingURL=config.d.ts.map