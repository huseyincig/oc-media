/**
 * Returns the expected OpenCode V2 global config path:
 * `$XDG_CONFIG_HOME/opencode/oc-studio.json` when `XDG_CONFIG_HOME` is set,
 * otherwise `~/.config/opencode/oc-studio.json` across Windows, macOS, and
 * Linux. When `userConfigDir` is supplied, the file is looked up directly
 * inside it.
 */
export declare function getGlobalConfigPath(userConfigDir?: string, env?: NodeJS.ProcessEnv, platform?: string, homeDir?: string): string;
/** The global config file to read, honoring the legacy Windows `%APPDATA%` location. */
export declare function resolveGlobalConfigFile(userConfigDir?: string, env?: NodeJS.ProcessEnv, platform?: string, homeDir?: string): string;
/** Returns the preferred project config path for a workspace. */
export declare function getProjectConfigPath(workspaceDir: string): string;
//# sourceMappingURL=config-paths.d.ts.map