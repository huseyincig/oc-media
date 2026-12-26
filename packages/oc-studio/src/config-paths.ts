/** Locations of the global and project `oc-studio.json` files. */
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join, posix, win32 } from "node:path";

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

/** The global config file to read, honoring the legacy Windows `%APPDATA%` location. */
export function resolveGlobalConfigFile(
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
