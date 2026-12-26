/** Layer 1: pure readers for untrusted session event payloads. */
import { createHash } from "node:crypto";
import type { WatchdogState } from "./types.js";
import { isRecord, nonEmpty } from "./util.js";

function stableSerialize(value: unknown, depth = 0): string {
  if (value === null || value === undefined) return "null";
  if (typeof value === "string") return JSON.stringify(value);
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (typeof value === "bigint") return value.toString();
  if (depth > 6) return JSON.stringify(String(value));
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableSerialize(item, depth + 1)).join(",")}]`;
  }
  if (isRecord(value)) {
    const keys = Object.keys(value).sort();
    return `{${keys
      .map((key) => `${JSON.stringify(key)}:${stableSerialize(value[key], depth + 1)}`)
      .join(",")}}`;
  }
  return JSON.stringify(String(value));
}

function hashInput(input: unknown): string {
  return createHash("sha256").update(stableSerialize(input)).digest("hex").slice(0, 24);
}

function firstString(...values: unknown[]): string | undefined {
  for (const value of values) {
    if (typeof value === "string" && value.length > 0) return value;
  }
  return undefined;
}

export function explicitToolName(data: Record<string, unknown>): string | undefined {
  const direct =
    nonEmpty(data.name) ??
    nonEmpty(data.tool) ??
    nonEmpty(data.toolName) ??
    nonEmpty(data.tool_name);
  if (direct) return direct;
  const call = isRecord(data.call) ? data.call : undefined;
  const fromCall = call ? nonEmpty(call.name) ?? nonEmpty(call.tool) : undefined;
  if (fromCall) return fromCall;
  const metadata = isRecord(data.metadata) ? data.metadata : undefined;
  const fromMetadata = metadata
    ? nonEmpty(metadata.tool) ?? nonEmpty(metadata.name)
    : undefined;
  return fromMetadata;
}

export function knownToolName(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const lower = value.toLowerCase();
  if (lower === "unknown" || lower === "<unknown>" || lower === "unknown_tool") {
    return undefined;
  }
  return value;
}

export function toolNameFor(
  data: Record<string, unknown>,
  callId: string | undefined,
  state: WatchdogState,
): string | undefined {
  const explicit = knownToolName(explicitToolName(data));
  if (explicit) return explicit;
  if (callId) {
    const remembered = knownToolName(state.toolNames.get(callId));
    if (remembered) return remembered;
  }
  return undefined;
}

export function toolCallIdOf(data: Record<string, unknown>): string | undefined {
  return (
    nonEmpty(data.id) ??
    nonEmpty(data.callID) ??
    nonEmpty(data.callId) ??
    nonEmpty(data.toolCallID) ??
    nonEmpty(data.toolCallId)
  );
}

export function inputHashFor(data: Record<string, unknown>): string {
  const explicit = nonEmpty(data.inputHash);
  if (explicit) return explicit;
  return hashInput(data.input ?? {});
}

export function errorSignatureOf(data: Record<string, unknown>): string {
  const explicit = nonEmpty(data.errorSig);
  if (explicit) return explicit.trim().replace(/\s+/g, " ").slice(0, 240);
  const raw = data.error ?? data.errorMessage ?? data.message;
  if (typeof raw === "string") return raw.trim().replace(/\s+/g, " ").slice(0, 240);
  if (isRecord(raw)) {
    const message = nonEmpty(raw.message);
    const code = nonEmpty(raw.code) ?? nonEmpty(raw.type) ?? nonEmpty(raw.name);
    if (message || code) {
      return `${code ? `${code}: ` : ""}${message ?? ""}`.trim().replace(/\s+/g, " ").slice(0, 240);
    }
    return stableSerialize(raw).slice(0, 240);
  }
  return "";
}

export function shellIdOf(data: Record<string, unknown>): string {
  const fromInfo = isRecord(data.shell)
    ? nonEmpty(data.shell.id) ?? nonEmpty(data.shell.shellID) ?? nonEmpty(data.shell.shellId)
    : undefined;
  const direct =
    fromInfo ??
    nonEmpty(data.shellID) ??
    nonEmpty(data.shellId) ??
    nonEmpty(data.id);
  return direct ?? "shell-default";
}

export function isMeaningfulDelta(delta: string): boolean {
  return delta.length > 0;
}

export function deltaString(data: Record<string, unknown>): string {
  return firstString(data.delta, data.text, data.content) ?? "";
}

export function endedTextString(data: Record<string, unknown>): string {
  return firstString(data.text, data.content, data.delta) ?? "";
}
