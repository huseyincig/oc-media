import { randomBytes } from "node:crypto";
import {
  closeSync,
  existsSync as fsExistsSync,
  fchmodSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  renameSync,
  statSync,
  unlinkSync,
  writeSync,
} from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import {
  appendJsonArrayItems,
  deleteJsonProperty,
  findJsonProperty,
  insertJsonProperty,
  mapJsonArrayStrings,
  parseJsonc,
  scanJsonObject,
  setJsonPropertyValue,
  skipJsonTrivia,
} from "./doctor-jsonc.js";
import type { JsonObjectScan, JsonPropertySpan } from "./doctor-jsonc.js";
import { isWindowsRootedPath, pathApiFor } from "./doctor-path.js";
import { fileUrlFor, isOcStudioPluginReference } from "./doctor-plugin-ref.js";
import { patchMakeMyClipConfigText } from "./doctor-makemyclip-config.js";
import type { MakeMyClipPatchOptions } from "./doctor-makemyclip-config.js";

export { parseJsonc, stripJsonc } from "./doctor-jsonc.js";
export { isOcStudioPluginReference } from "./doctor-plugin-ref.js";
export type { MakeMyClipPatchOptions } from "./doctor-makemyclip-config.js";

export const OPENCODE_MCP_SERVERS = ["oc-inkscape", "oc-gimp", "oc-krita", "oc-pixabay"] as const;
export type OpenCodeMcpServerName = (typeof OPENCODE_MCP_SERVERS)[number];

export interface PatchOpenCodeOptions {
  packageRoot: string;
  platform?: NodeJS.Platform;
  existsSync?: (candidatePath: string) => boolean;
  pluginEntry?: string;
  makeMyClip?: MakeMyClipPatchOptions;
}
export interface PatchOpenCodeResult {
  content: string;
  changed: boolean;
  warnings: string[];
}
export interface ApplyOpenCodePatchOptions extends PatchOpenCodeOptions {
  path: string;
  readText?: (candidatePath: string) => string | undefined;
  dryRun?: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Resolves the workspace repo root from the installed package root. */
export function repoRootOf(packageRoot: string, platform: NodeJS.Platform = process.platform): string {
  return pathApiFor(platform, packageRoot).resolve(packageRoot, "..", "..");
}

function safeExists(existsSync: (candidatePath: string) => boolean, candidatePath: string): boolean {
  try {
    return existsSync(candidatePath);
  } catch {
    return false;
  }
}

/**
 * True only for `<repoRoot>/packages/oc-studio` next to `<repoRoot>/mcps`. An npm
 * install under `node_modules` never counts, even beside an unrelated `mcps` folder.
 */
export function isMonorepoCheckout(
  packageRoot: string,
  existsSync: (candidatePath: string) => boolean = fsExistsSync,
  platform: NodeJS.Platform = process.platform,
): boolean {
  const api = pathApiFor(platform, packageRoot);
  const resolved = api.resolve(packageRoot);
  const fold = (value: string): string =>
    platform === "win32" || isWindowsRootedPath(packageRoot) ? value.toLowerCase() : value;
  if (resolved.split(/[\\/]/).some((segment) => fold(segment) === "node_modules")) return false;
  if (fold(api.basename(resolved)) !== "oc-studio") return false;
  if (fold(api.basename(api.dirname(resolved))) !== "packages") return false;
  return safeExists(existsSync, api.resolve(repoRootOf(resolved, platform), "mcps"));
}

/**
 * Resolves the MCP servers root for both layouts:
 * git monorepo checkout (`<repoRoot>/mcps`) and single-package npm install
 * (`<packageRoot>/mcps` bundled by `scripts/bundle-mcps.mjs`).
 */
export function mcpsRootOf(
  packageRoot: string,
  existsSync: (candidatePath: string) => boolean = fsExistsSync,
  platform: NodeJS.Platform = process.platform,
): string {
  const api = pathApiFor(platform, packageRoot);
  const repoMcps = api.resolve(repoRootOf(packageRoot, platform), "mcps");
  if (isMonorepoCheckout(packageRoot, existsSync, platform)) return repoMcps;
  const packageMcps = api.resolve(packageRoot, "mcps");
  if (safeExists(existsSync, packageMcps)) return packageMcps;
  // Nothing on disk yet: the path layout alone decides which root to report.
  return isMonorepoCheckout(packageRoot, () => true, platform) ? repoMcps : packageMcps;
}

/** Returns the forward-slash normalized default MCP entry script for a server. */
export function defaultMcpCommand(
  packageRoot: string,
  server: OpenCodeMcpServerName,
  platform: NodeJS.Platform = process.platform,
  existsSync: (candidatePath: string) => boolean = fsExistsSync,
): string {
  return pathApiFor(platform, packageRoot)
    .resolve(mcpsRootOf(packageRoot, existsSync, platform), server, "dist", "index.js")
    .replace(/\\/g, "/");
}

/** Lists bundled MCP skill directories that exist on disk, normalized to forward slashes. */
export function existingMcpSkillDirs(
  packageRoot: string,
  existsSync: (candidatePath: string) => boolean = fsExistsSync,
  platform: NodeJS.Platform = process.platform,
): string[] {
  const api = pathApiFor(platform, packageRoot);
  const mcpsRoot = mcpsRootOf(packageRoot, existsSync, platform);
  const dirs: string[] = [];
  for (const server of OPENCODE_MCP_SERVERS) {
    const dir = api.resolve(mcpsRoot, server, "skills").replace(/\\/g, "/");
    try {
      if (existsSync(dir)) dirs.push(dir);
    } catch {
      // An inaccessible directory is simply not registered.
    }
  }
  return dirs;
}

function defaultPluginEntry(
  packageRoot: string,
  platform: NodeJS.Platform,
  existsSync: (candidatePath: string) => boolean,
): string {
  // Only a git monorepo checkout registers the local package file URL;
  // single-package npm installs use the published package specifier.
  return isMonorepoCheckout(packageRoot, existsSync, platform)
    ? fileUrlFor(packageRoot, platform)
    : "oc-studio";
}

function hasOcStudioPlugin(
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

function defaultServerEntry(
  server: OpenCodeMcpServerName,
  packageRoot: string,
  platform: NodeJS.Platform,
  existsSync: (candidatePath: string) => boolean,
): Record<string, unknown> {
  return {
    type: "local",
    command: ["node", defaultMcpCommand(packageRoot, server, platform, existsSync)],
    protocol: "legacy",
  };
}

function scanRoot(text: string): JsonObjectScan {
  return scanJsonObject(text, skipJsonTrivia(text, 0));
}

function scanServersObject(text: string): JsonObjectScan | undefined {
  const mcpProp = findJsonProperty(scanRoot(text), "mcp");
  if (!mcpProp) return undefined;
  const mcpOpen = skipJsonTrivia(text, mcpProp.valueStart);
  if (text[mcpOpen] !== "{") return undefined;
  const serversProp = findJsonProperty(scanJsonObject(text, mcpOpen), "servers");
  if (!serversProp) return undefined;
  const serversOpen = skipJsonTrivia(text, serversProp.valueStart);
  return text[serversOpen] === "{" ? scanJsonObject(text, serversOpen) : undefined;
}

interface EntryState {
  scan: JsonObjectScan;
  parsed: Record<string, unknown>;
  prop: JsonPropertySpan;
}
function readEntryState(text: string, server: string): EntryState | undefined {
  const servers = scanServersObject(text);
  if (!servers) return undefined;
  const prop = findJsonProperty(servers, server);
  if (!prop) return undefined;
  const open = skipJsonTrivia(text, prop.valueStart);
  if (text[open] !== "{") return undefined;
  try {
    const parsed = parseJsonc(text.slice(open, prop.valueEnd));
    return isRecord(parsed) ? { scan: scanJsonObject(text, open), parsed, prop } : undefined;
  } catch {
    return undefined;
  }
}

function isAbsoluteEntry(value: string): boolean {
  return /^(?:[\\/]|[A-Za-z]:[\\/])/.test(value);
}

/** The server named by an absolute path inside an oc-studio/oc-media tree, if recognizably ours. */
function managedServerOf(value: string, leaf: "dist/index.js" | "skills"): string | undefined {
  if (!isAbsoluteEntry(value)) return undefined;
  const normalized = value.replace(/\\/g, "/").replace(/\/+$/, "");
  const match = normalized.match(/\/(?:oc-studio|oc-media)[^/]*\/(?:[^/]+\/)*mcps\/([^/]+)\/(.+)$/i);
  return match?.[2] === leaf ? match[1] : undefined;
}

/** Returns the repaired command when a managed MCP command points at an outdated root. */
export function staleManagedMcpCommand(
  command: unknown,
  server: OpenCodeMcpServerName,
  packageRoot: string,
  platform: NodeJS.Platform = process.platform,
  existsSync: (candidatePath: string) => boolean = fsExistsSync,
): unknown[] | undefined {
  if (!Array.isArray(command)) return undefined;
  const [executable, entrypoint, ...rest] = command;
  if (typeof executable !== "string" || typeof entrypoint !== "string") return undefined;
  if (!/(?:^|[\\/])node(?:\.exe)?$/i.test(executable.trim())) return undefined;
  if (managedServerOf(entrypoint, "dist/index.js") !== server) return undefined;
  const current = defaultMcpCommand(packageRoot, server, platform, existsSync);
  if (skillKey(entrypoint, platform) === skillKey(current, platform)) return undefined;
  return safeExists(existsSync, current) ? [executable, current, ...rest] : undefined;
}

/** Returns the current directory when a managed skill path points at an outdated root. */
export function staleManagedSkillDir(
  entry: string,
  packageRoot: string,
  platform: NodeJS.Platform = process.platform,
  existsSync: (candidatePath: string) => boolean = fsExistsSync,
): string | undefined {
  const server = managedServerOf(entry, "skills");
  if (!server || !(OPENCODE_MCP_SERVERS as readonly string[]).includes(server)) return undefined;
  const current = pathApiFor(platform, packageRoot)
    .resolve(mcpsRootOf(packageRoot, existsSync, platform), server, "skills")
    .replace(/\\/g, "/");
  if (skillKey(entry, platform) === skillKey(current, platform)) return undefined;
  return safeExists(existsSync, current) ? current : undefined;
}

function repairStaleSkillDirs(
  text: string,
  packageRoot: string,
  platform: NodeJS.Platform,
  existsSync: (candidatePath: string) => boolean,
): string {
  const prop = findJsonProperty(scanRoot(text), "skills");
  const data = parseJsonc(text);
  if (!prop || !isRecord(data) || !Array.isArray(data.skills)) return text;
  const present = new Set(
    data.skills
      .filter((entry): entry is string => typeof entry === "string")
      .map((entry) => skillKey(entry, platform)),
  );
  return mapJsonArrayStrings(text, prop, (entry) => {
    const current = staleManagedSkillDir(entry, packageRoot, platform, existsSync);
    if (!current) return undefined;
    if (present.has(skillKey(current, platform))) return null;
    present.add(skillKey(current, platform));
    return current;
  });
}

function commandIsUsable(
  value: unknown,
  existsSync?: (candidatePath: string) => boolean,
): boolean {
  if (Array.isArray(value)) {
    if (value.length === 0) return false;
    const command0 = typeof value[0] === "string" ? value[0].trim() : "";
    if (existsSync && command0.length > 0) {
      const executable = command0.replace(/\\/g, "/").split("/").pop()?.toLowerCase() ?? "";
      if (executable === "node" || executable === "node.exe") {
        const entrypoint = value[1];
        if (typeof entrypoint !== "string" || entrypoint.trim().length === 0) return false;
        // Node flags and relative scripts are user-authored; their target cannot be checked here.
        if (entrypoint.startsWith("-") || !isAbsoluteEntry(entrypoint)) return true;
        try {
          return existsSync(entrypoint);
        } catch {
          return false;
        }
      }
    }
    return true;
  }
  return typeof value === "string" && value.trim().length > 0;
}

/** True when an MCP server entry has a non-empty type plus a usable command or URL. */
export function isUsableMcpEntry(
  entry: unknown,
  existsSync?: (candidatePath: string) => boolean,
): boolean {
  if (!isRecord(entry)) return false;
  if (typeof entry.type !== "string" || entry.type.trim().length === 0) return false;
  const urlUsable = typeof entry.url === "string" && entry.url.trim().length > 0;
  if (entry.type === "local") return commandIsUsable(entry.command, existsSync);
  if (entry.type === "remote") return urlUsable;
  return commandIsUsable(entry.command, existsSync) || urlUsable;
}

function patchOurServerEntry(
  initialText: string,
  server: OpenCodeMcpServerName,
  packageRoot: string,
  platform: NodeJS.Platform,
  warnings: string[],
  existsSync: (candidatePath: string) => boolean,
): string {
  let text = initialText;
  const servers = scanServersObject(text);
  if (!servers) return text;
  if (!findJsonProperty(servers, server)) {
    return insertJsonProperty(
      text,
      servers,
      server,
      defaultServerEntry(server, packageRoot, platform, existsSync),
    );
  }
  let state = readEntryState(text, server);
  if (!state) {
    warnings.push(`Skipping mcp.servers.${server}: existing value is not an object.`);
    return text;
  }
  if (typeof state.parsed.type !== "string" || state.parsed.type.trim().length === 0) {
    text = setJsonPropertyValue(text, state.scan, "type", "local");
    state = readEntryState(text, server);
    if (!state) return text;
  }
  if (state.parsed.type === "local") {
    const command = commandIsUsable(state.parsed.command, existsSync)
      ? staleManagedMcpCommand(state.parsed.command, server, packageRoot, platform, existsSync)
      : ["node", defaultMcpCommand(packageRoot, server, platform, existsSync)];
    if (command) {
      text = setJsonPropertyValue(text, state.scan, "command", command);
      state = readEntryState(text, server);
      if (!state) return text;
    }
  }
  const enabledProp = findJsonProperty(state.scan, "enabled");
  if (enabledProp) {
    const enabledFalse = state.parsed.enabled === false;
    text = deleteJsonProperty(text, state.scan, enabledProp);
    if (enabledFalse && state.parsed.disabled === undefined) {
      state = readEntryState(text, server);
      if (state) text = insertJsonProperty(text, state.scan, "disabled", true);
    }
  }
  return text;
}

function upsertTopLevelArray(
  text: string,
  key: string,
  items: unknown[],
  warnings: string[],
): string {
  if (items.length === 0) return text;
  const root = scanRoot(text);
  const prop = findJsonProperty(root, key);
  if (!prop) return insertJsonProperty(text, root, key, items);
  return appendJsonArrayItems(text, prop, items, warnings);
}

/**
 * Patches top-level `plugins`, `mcp.servers`, and `skills` spans in place,
 * preserving comments, existing keys, user-customized commands, and
 * `disabled: true`. Strips legacy V1 `enabled` only from oc-studio MCP entries.
 */
export function patchOpenCodeConfigText(
  input: string,
  options: PatchOpenCodeOptions,
): PatchOpenCodeResult {
  const platform = options.platform ?? process.platform;
  const exists = options.existsSync ?? fsExistsSync;
  const warnings: string[] = [];
  let text = input.trim().length === 0 ? "{}\n" : input;
  const initial = parseJsonc(text);
  if (!isRecord(initial)) throw new Error("OpenCode config must be a JSON object.");

  // 1. plugins: ensure oc-studio is registered.
  const pluginEntry = options.pluginEntry ?? defaultPluginEntry(options.packageRoot, platform, exists);
  if (initial.plugins === undefined) {
    text = insertJsonProperty(text, scanRoot(text), "plugins", [pluginEntry]);
  } else if (!Array.isArray(initial.plugins)) {
    warnings.push('Skipping "plugins": existing value is not an array.');
  } else if (!hasOcStudioPlugin(initial.plugins, options.packageRoot, platform)) {
    text = upsertTopLevelArray(text, "plugins", [pluginEntry], warnings);
  }

  // 2. skills: repair outdated managed paths, then union with existing MCP skill directories on disk.
  text = repairStaleSkillDirs(text, options.packageRoot, platform, exists);
  const afterPlugins = parseJsonc(text);
  if (isRecord(afterPlugins)) {
    if (afterPlugins.skills !== undefined && !Array.isArray(afterPlugins.skills)) {
      warnings.push('Skipping "skills": existing value is not an array.');
    } else {
      const existing = Array.isArray(afterPlugins.skills) ? afterPlugins.skills : [];
      const seen = new Set(
        existing
          .filter((entry): entry is string => typeof entry === "string")
          .map((entry) => skillKey(entry, platform)),
      );
      const missing = existingMcpSkillDirs(options.packageRoot, exists, platform).filter(
        (entry) => !seen.has(skillKey(entry, platform)),
      );
      for (const entry of missing) seen.add(skillKey(entry, platform));
      const makeMyClipSkill = options.makeMyClip?.skillDir?.trim();
      if (makeMyClipSkill && !seen.has(skillKey(makeMyClipSkill, platform))) {
        missing.push(makeMyClipSkill);
      }
      text = upsertTopLevelArray(text, "skills", missing, warnings);
    }
  }

  // 3. mcp.servers: ensure mcp/servers objects, migrate legacy top-level entries, and patch our servers.
  const data = parseJsonc(text);
  if (!isRecord(data)) throw new Error("OpenCode config must be a JSON object.");
  if (data.mcp !== undefined && !isRecord(data.mcp)) {
    warnings.push('Skipping "mcp": existing value is not an object.');
  } else if (data.mcp === undefined) {
    const servers: Record<string, unknown> = {};
    for (const server of OPENCODE_MCP_SERVERS) {
      servers[server] = defaultServerEntry(server, options.packageRoot, platform, exists);
    }
    text = insertJsonProperty(text, scanRoot(text), "mcp", { servers });
  } else {
    const mcp = data.mcp as Record<string, unknown>;
    if (mcp.servers !== undefined && !isRecord(mcp.servers)) {
      warnings.push('Skipping "mcp.servers": existing value is not an object.');
    } else {
      const legacy = new Map<string, Record<string, unknown>>();
      for (const server of OPENCODE_MCP_SERVERS) {
        if (isRecord(mcp[server])) legacy.set(server, { ...(mcp[server] as Record<string, unknown>) });
      }
      if (mcp.servers === undefined) {
        const servers: Record<string, unknown> = {};
        for (const server of OPENCODE_MCP_SERVERS) {
          servers[server] =
            legacy.get(server) ?? defaultServerEntry(server, options.packageRoot, platform, exists);
        }
        const mcpProp = findJsonProperty(scanRoot(text), "mcp")!;
        const mcpOpen = skipJsonTrivia(text, mcpProp.valueStart);
        text = insertJsonProperty(text, scanJsonObject(text, mcpOpen), "servers", servers);
      } else {
        for (const [server, entry] of legacy) {
          const serversScan = scanServersObject(text);
          if (serversScan && !findJsonProperty(serversScan, server)) {
            text = insertJsonProperty(text, serversScan, server, entry);
          }
        }
      }
      for (const server of legacy.keys()) {
        const mcpProp = findJsonProperty(scanRoot(text), "mcp");
        if (!mcpProp) break;
        const mcpOpen = skipJsonTrivia(text, mcpProp.valueStart);
        if (text[mcpOpen] !== "{") break;
        const mcpScan = scanJsonObject(text, mcpOpen);
        const legacyProp = findJsonProperty(mcpScan, server);
        if (legacyProp) text = deleteJsonProperty(text, mcpScan, legacyProp);
      }
      for (const server of OPENCODE_MCP_SERVERS) {
        text = patchOurServerEntry(text, server, options.packageRoot, platform, warnings, exists);
      }
    }
  }
  if (options.makeMyClip) {
    const makeMyClipOptions: MakeMyClipPatchOptions = {
      ...options.makeMyClip,
      ...(options.makeMyClip.existsSync
        ? {}
        : { existsSync: options.existsSync ?? fsExistsSync }),
    };
    text = patchMakeMyClipConfigText(text, makeMyClipOptions, warnings);
  }
  return { content: text, changed: text !== input, warnings };
}

function configIoError(targetPath: string, cause: unknown): Error {
  if (isRecord(cause) && cause.code === "config-io-error") return cause as unknown as Error;
  const detail = cause instanceof Error ? cause.message : String(cause);
  const error = new Error(
    `config-io-error: unable to read OpenCode config ${targetPath}: ${detail}`,
  ) as Error & { code?: string };
  error.code = "config-io-error";
  return error;
}

function resolveAtomicWriteTarget(targetPath: string): string {
  try {
    if (!lstatSync(targetPath).isSymbolicLink()) return targetPath;
  } catch {
    return targetPath;
  }
  try {
    return realpathSync(targetPath);
  } catch {
    try {
      return resolve(dirname(targetPath), readlinkSync(targetPath));
    } catch {
      return targetPath;
    }
  }
}

/** Writes atomically via a same-directory hidden temp file, fsync, and rename (zero `.bak` files). */
export function writeFileAtomicSync(targetPath: string, content: string | Buffer): void {
  const writeTarget = resolveAtomicWriteTarget(targetPath);
  const directory = dirname(writeTarget);
  mkdirSync(directory, { recursive: true });
  const tempPath = join(
    directory,
    `.${basename(writeTarget)}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`,
  );
  let mode = 0o600;
  try {
    const existing = statSync(writeTarget);
    if (existing.isFile()) mode = existing.mode & 0o777;
  } catch {
    // Missing or unreadable target: create with private default permissions.
  }
  let fd: number | undefined;
  try {
    fd = openSync(tempPath, "wx", mode);
    if (process.platform !== "win32") {
      try {
        fchmodSync(fd, mode);
      } catch {
        // Mode preservation is best-effort on filesystems without POSIX modes.
      }
    }
    const data = typeof content === "string" ? Buffer.from(content, "utf8") : content;
    writeSync(fd, data);
    fsyncSync(fd);
    closeSync(fd);
    fd = undefined;
    renameSync(tempPath, writeTarget);
  } catch (error) {
    if (fd !== undefined) {
      try {
        closeSync(fd);
      } catch {
        // Ignore close errors while unwinding.
      }
    }
    try {
      unlinkSync(tempPath);
    } catch {
      // Temp file may not exist or may already be renamed.
    }
    throw error;
  }
}

/** Reads, patches, and atomically writes an OpenCode config file. */
export function applyOpenCodeConfigPatch(
  options: ApplyOpenCodePatchOptions,
): PatchOpenCodeResult & { path: string } {
  let exists = false;
  try {
    statSync(options.path);
    exists = true;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== "ENOENT" && code !== "ENOTDIR") throw configIoError(options.path, error);
  }
  let existing = "";
  if (options.readText) {
    let text: string | undefined;
    try {
      text = options.readText(options.path);
    } catch (error) {
      throw configIoError(options.path, error);
    }
    if (text === undefined) {
      if (exists) throw configIoError(options.path, new Error("file exists but could not be read"));
    } else {
      existing = text;
    }
  } else if (exists) {
    try {
      existing = readFileSync(options.path, "utf8");
    } catch (error) {
      throw configIoError(options.path, error);
    }
  }
  const result = patchOpenCodeConfigText(existing, options);
  if (result.changed && options.dryRun !== true) {
    let revalidated: unknown;
    try {
      revalidated = parseJsonc(result.content);
    } catch (error) {
      throw new Error(
        `config-invalid: patched OpenCode config is not valid JSONC: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    if (!isRecord(revalidated)) {
      throw new Error('config-invalid: patched OpenCode config must be a JSON object.');
    }
    writeFileAtomicSync(options.path, result.content);
  }
  return { ...result, path: options.path };
}
