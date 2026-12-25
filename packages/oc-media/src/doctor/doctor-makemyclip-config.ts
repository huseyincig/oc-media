import { existsSync as fsExistsSync } from "node:fs";
import {
  findJsonProperty, insertJsonProperty, parseJsonc, scanJsonObject, setJsonPropertyValue, skipJsonTrivia,
} from "./doctor-jsonc.js";
import type { JsonObjectScan } from "./doctor-jsonc.js";

export interface MakeMyClipPatchOptions {
  command?: string[];
  workspaceDir?: string;
  ffmpegPath?: string;
  whisperPath?: string;
  whisperModelPath?: string;
  skillDir?: string;
  existsSync?: (candidatePath: string) => boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function nonEmpty(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

/** Builds non-empty MAKEMYCLIP_* env variables from resolved system paths. */
export function resolvedMakeMyClipEnv(options: MakeMyClipPatchOptions): Record<string, string> {
  const env: Record<string, string> = {};
  const add = (key: string, value: unknown): void => {
    const trimmed = nonEmpty(value);
    if (trimmed) env[key] = trimmed;
  };
  add("MAKEMYCLIP_FFMPEG_PATH", options.ffmpegPath);
  add("MAKEMYCLIP_WHISPER_PATH", options.whisperPath);
  add("MAKEMYCLIP_WHISPER_MODEL", options.whisperModelPath);
  add("MAKEMYCLIP_WORKSPACE", options.workspaceDir);
  return env;
}

function defaultCommand(options: MakeMyClipPatchOptions): string[] {
  if (Array.isArray(options.command) && options.command.length > 0 &&
      options.command.every((entry) => typeof entry === "string" && entry.trim().length > 0)) {
    return options.command.map((entry) => entry.trim());
  }
  return ["clip", "mcp"];
}

function commandIsUsable(value: unknown): boolean {
  if (Array.isArray(value)) {
    return value.length > 0 && typeof value[0] === "string" && value[0].trim().length > 0;
  }
  return typeof value === "string" && value.trim().length > 0;
}

function scanServersObject(text: string): JsonObjectScan | undefined {
  const mcpProp = findJsonProperty(scanJsonObject(text, skipJsonTrivia(text, 0)), "mcp");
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
    return isRecord(parsed) ? { scan: scanJsonObject(text, open), parsed } : undefined;
  } catch {
    return undefined;
  }
}

/** Additively upserts mcp.servers["makemyclip-editor"], preserving user-customized fields. */
export function patchMakeMyClipConfigText(
  input: string,
  options: MakeMyClipPatchOptions,
  warnings: string[],
): string {
  let text = input;
  const servers = scanServersObject(text);
  if (!servers) return text;
  const desiredEnv = resolvedMakeMyClipEnv(options);
  if (!findJsonProperty(servers, "makemyclip-editor")) {
    return insertJsonProperty(text, servers, "makemyclip-editor", {
      type: "local",
      command: defaultCommand(options),
      env: desiredEnv,
    });
  }
  let state = readEntryState(text, "makemyclip-editor");
  if (!state) {
    warnings.push("Skipping mcp.servers.makemyclip-editor: existing value is not an object.");
    return text;
  }
  if (Object.prototype.hasOwnProperty.call(state.parsed, "url")) {
    warnings.push("Skipping mcp.servers.makemyclip-editor: existing entry has a url property (remote server).");
    return text;
  }
  if (state.parsed.env !== undefined && !isRecord(state.parsed.env)) {
    warnings.push("Skipping mcp.servers.makemyclip-editor: existing env is not an object.");
    return text;
  }
  if (typeof state.parsed.type !== "string" || state.parsed.type.trim().length === 0) {
    text = setJsonPropertyValue(text, state.scan, "type", "local");
    state = readEntryState(text, "makemyclip-editor");
    if (!state) return text;
  }
  if (state.parsed.type === "local" && !commandIsUsable(state.parsed.command)) {
    text = setJsonPropertyValue(text, state.scan, "command", defaultCommand(options));
    state = readEntryState(text, "makemyclip-editor");
    if (!state) return text;
  }
  if (Object.keys(desiredEnv).length === 0) return text;
  const exists = options.existsSync ?? fsExistsSync;
  for (const [key, value] of Object.entries(desiredEnv)) {
    state = readEntryState(text, "makemyclip-editor");
    if (!state) return text;
    const currentEnv = isRecord(state.parsed.env) ? state.parsed.env : {};
    const current = nonEmpty(currentEnv[key]);
    if (current !== undefined) {
      if (current === value) continue;
      let currentExists = false;
      try {
        currentExists = exists(current);
      } catch {
        currentExists = false;
      }
      if (currentExists) continue;
    }
    const envProp = findJsonProperty(state.scan, "env");
    if (!envProp) {
      text = setJsonPropertyValue(text, state.scan, "env", { ...currentEnv, [key]: value });
      continue;
    }
    const envOpen = skipJsonTrivia(text, envProp.valueStart);
    if (text[envOpen] !== "{") {
      text = setJsonPropertyValue(text, state.scan, "env", { ...currentEnv, [key]: value });
      continue;
    }
    const envScan = scanJsonObject(text, envOpen);
    text = findJsonProperty(envScan, key)
      ? setJsonPropertyValue(text, envScan, key, value)
      : insertJsonProperty(text, envScan, key, value);
  }
  return text;
}
