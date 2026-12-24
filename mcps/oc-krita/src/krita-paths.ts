/** Cross-platform Krita resource, configuration, and home path resolution helpers. */
import { homedir } from "node:os";
import path from "node:path";
import process from "node:process";

export interface KritaResourcePaths {
  dataDir: string; pykritaDir: string; pluginDir: string;
  desktopFilePath: string; kritaRcPath: string; discoveryPath: string;
}

export function getEnv(env: NodeJS.ProcessEnv, name: string): string | undefined {
  if (env[name] !== undefined) return env[name];
  const lower = name.toLowerCase();
  for (const [key, value] of Object.entries(env)) if (key.toLowerCase() === lower) return value;
  return undefined;
}
export function stripQuotes(value: string): string { return value.trim().replace(/^"(.*)"$/, "$1"); }
export function isAbsoluteFor(platform: NodeJS.Platform, candidate: string): boolean {
  if (!candidate || candidate.includes("\0")) return false;
  if (platform === "win32") return path.win32.isAbsolute(candidate) && /^(?:[A-Za-z]:[\\/]|[\\/]{2}[^\\/])/.test(candidate);
  return path.posix.isAbsolute(candidate);
}
export function safeExists(fileExists: (candidatePath: string) => boolean, candidatePath: string): boolean {
  try { return fileExists(candidatePath); } catch { return false; }
}
export function sanitizeEnvCandidate(raw: string | undefined, platform: NodeJS.Platform): string | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  const cleaned = stripQuotes(raw);
  if (!cleaned || cleaned.includes("\0") || /[\r\n]/.test(cleaned) || cleaned.startsWith("-")) return null;
  return isAbsoluteFor(platform, cleaned) ? cleaned : null;
}
export function resolveHome(platform: NodeJS.Platform, env: NodeJS.ProcessEnv, homeDir?: string): string {
  const fromEnv = getEnv(env, "HOME") ?? (platform === "win32" ? getEnv(env, "USERPROFILE") : undefined);
  return homeDir?.trim() || fromEnv?.trim() || homedir();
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
