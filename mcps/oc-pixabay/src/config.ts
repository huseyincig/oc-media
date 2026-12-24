/** Configuration loading, path resolution and secret hygiene for oc-pixabay. */
import { readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import process from "node:process";

export const DEMO_API_KEY = "9656065-a4094594c34f9ac14c7fc4c39";
export const CACHE_TTL_SECONDS = 24 * 60 * 60;
export const API_PAGE_SIZE = 50;
export const SLICE_SIZE = 12;
export const DEFAULT_TAG_LIMIT = 8;
export const MAX_IMAGE_BYTES = 30 * 1024 * 1024;
export const MAX_VIDEO_BYTES = 150 * 1024 * 1024;
export const MAX_API_BYTES = 10 * 1024 * 1024;
const CONFIG_MAX_BYTES = 64 * 1024;

export interface PixabayConfig {
  apiKey: string;
  usingDemoKey: boolean;
  dataDir: string;
  cacheDir: string;
  libraryDir: string;
  manifestPath: string;
}

function expandHome(value: string, home: string): string {
  if (value === "~") return home;
  if (value.startsWith("~/") || value.startsWith("~\\")) return path.join(home, value.slice(2));
  return value;
}

function readConfigKey(configPath: string): string | null {
  try {
    const stats = statSync(configPath);
    if (!stats.isFile() || stats.size > CONFIG_MAX_BYTES) return null;
    const parsed: unknown = JSON.parse(readFileSync(configPath, "utf8"));
    if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
      const apiKey = (parsed as Record<string, unknown>).apiKey;
      if (typeof apiKey === "string" && apiKey.trim() !== "") return apiKey.trim();
    }
  } catch {
    // Missing, non-regular or malformed user config falls through to the next precedence step.
  }
  return null;
}

/** Resolve API key and storage paths from environment, optional user config, and defaults. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env, homeDir?: string): PixabayConfig {
  const home = path.resolve(homeDir ?? homedir());
  const envKey = env.PIXABAY_API_KEY?.trim();
  let apiKey = envKey && envKey.length > 0 ? envKey : null;
  if (!apiKey) {
    const configHome =
      env.XDG_CONFIG_HOME && env.XDG_CONFIG_HOME.trim() !== ""
        ? expandHome(env.XDG_CONFIG_HOME.trim(), home)
        : path.join(home, ".config");
    apiKey = readConfigKey(path.join(configHome, "opencode", "oc-pixabay.json"));
  }
  const usingDemoKey = apiKey === null;
  const resolvedKey = apiKey ?? DEMO_API_KEY;

  const rawDataDir = env.PIXABAY_DATA_DIR?.trim();
  const dataDir = path.resolve(
    rawDataDir && rawDataDir.length > 0 ? expandHome(rawDataDir, home) : path.join(home, ".oc-pixabay"),
  );
  const libraryDir = path.join(dataDir, "library");
  return {
    apiKey: resolvedKey,
    usingDemoKey,
    dataDir,
    cacheDir: path.join(dataDir, "cache"),
    libraryDir,
    manifestPath: path.join(libraryDir, "manifest.json"),
  };
}

/** Short, non-reversible display form for an API key. */
export function maskedKey(key: string): string {
  if (key.length <= 8) return "****";
  return `${key.slice(0, 4)}…${key.slice(-4)}`;
}

/** Replace every occurrence of the secret (raw or URL-encoded) with its masked form. */
export function scrubSecret(text: string, key: string): string {
  if (!key) return text;
  const replacement = maskedKey(key);
  let result = text.split(key).join(replacement);
  const encoded = encodeURIComponent(key);
  if (encoded !== key && encoded !== "") {
    result = result.split(encoded).join(replacement);
  }
  return result;
}
