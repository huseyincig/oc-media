/** Shared runtime, argument parsing, bridge call and font audit helpers for oc-krita tools. */
import { readFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import type {
  DocumentSession, FontFaceRecord, JsonObject, KritaBinary, KritaBridgeResponse, KritaBridgeStatus,
  NamedGlyphSet, SnapshotRecord, ToolResult,
} from "./types.js";
import {
  callKritaBridge, getBridgeStatus, installBridgePlugin, readBridgeDiscovery, uninstallBridgePlugin,
  type InstallBridgeResult, type UninstallBridgeResult,
} from "./krita-bridge.js";
import { buildKritaInstallGuidance, type KritaResourcePaths } from "./krita-discovery.js";
import type { KritaCliExportOptions, KritaCliExportResult, LaunchKritaGuiResult } from "./krita-runner.js";
import { checkGlyphCoverage, discoverSystemFonts, findFontFamily, NAMED_GLYPH_SETS } from "./fonts-cmap.js";
import { errorMessage, textResult } from "./mcp-stdio.js";
import type { SessionStore } from "./session-store.js";

export type OcKritaBridgeCallOptions = { allowedRoot?: string; timeoutMs?: number; signal?: AbortSignal };
export type OcKritaBridgeStatusOptions = { signal?: AbortSignal; checkRunning?: boolean };
export interface OcKritaBridgeClient {
  status(options?: OcKritaBridgeStatusOptions): Promise<KritaBridgeStatus>;
  call(op: string, args: JsonObject, options?: OcKritaBridgeCallOptions): Promise<KritaBridgeResponse>;
  install(options?: { confirmInstall?: boolean }): Promise<InstallBridgeResult | KritaBridgeStatus>;
  uninstall(options?: { confirmInstall?: boolean }): Promise<UninstallBridgeResult | KritaBridgeStatus>;
}
export type LaunchGuiOutcome = LaunchKritaGuiResult | { ok?: boolean; pid?: number | null; command?: string; args?: string[]; error?: string };

/** Shared runtime handed to all tool factories and exposed by createOcKritaServer. */
export interface OcKritaRuntime {
  readonly workspaceRoot: string;
  readonly store: SessionStore;
  readonly binary: KritaBinary | null;
  readonly resourcePaths?: Partial<KritaResourcePaths>;
  readonly bridge?: OcKritaBridgeClient;
  readonly fontDirs?: string[];
  readonly logger?: (message: string) => void;
  resolveBinary(refresh?: boolean): Promise<KritaBinary | null>;
  launchGui(binary: KritaBinary, filePath: string): LaunchGuiOutcome | Promise<LaunchGuiOutcome>;
  exportCli?(binary: KritaBinary, inputPath: string, outputPath: string, options?: KritaCliExportOptions): Promise<KritaCliExportResult>;
}

export const BRIDGE_SETUP_HINT = "Krita 5.x is installed but the bundled oc_krita_bridge PyKrita plugin is not installed. Ask the user for explicit approval before calling krita_bridge_setup { action: \"install\", confirmInstall: true }; never install silently. After installation, ask the user to restart Krita and re-run krita_status { refresh: true }.";
export const GLYPH_SET_NAMES: NamedGlyphSet[] = ["german", "turkish", "latin_ext"];
const defaultBridgeCache = new WeakMap<OcKritaRuntime, OcKritaBridgeClient>();

export function argString(args: JsonObject, key: string): string | undefined {
  return typeof args[key] === "string" ? args[key] as string : undefined;
}
export function reqString(args: JsonObject, key: string): string {
  const value = argString(args, key);
  if (!value || !value.trim()) throw new Error(`Missing required string argument "${key}".`);
  return value;
}
export function argNumber(args: JsonObject, key: string): number | undefined {
  const value = args[key];
  if (typeof value === "number" && Number.isFinite(value)) return value;
  return typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value)) ? Number(value) : undefined;
}
export function argBool(args: JsonObject, key: string): boolean | undefined {
  return typeof args[key] === "boolean" ? args[key] as boolean : undefined;
}
export function jsonResult(payload: unknown): ToolResult {
  return textResult(JSON.stringify(payload, null, 2));
}
export function toPosix(value: string): string {
  return value.split(path.sep).join("/");
}
export function parseGlyphSet(value: string | undefined): NamedGlyphSet | undefined {
  if (value === undefined) return undefined;
  if (!GLYPH_SET_NAMES.includes(value as NamedGlyphSet)) throw new Error(`Unsupported glyphSet "${value}". Use german, turkish or latin_ext.`);
  return value as NamedGlyphSet;
}
export function describeSnapshot(snapshot: SnapshotRecord): JsonObject {
  return { id: snapshot.id, number: snapshot.number, fileName: snapshot.fileName, path: snapshot.path, label: snapshot.label, createdAt: snapshot.createdAt, sizeBytes: snapshot.sizeBytes };
}
export function mergeGlyphTarget(glyphSet: NamedGlyphSet | undefined, text: string): string {
  if (!glyphSet) return text;
  let combined = NAMED_GLYPH_SETS[glyphSet];
  for (const char of Array.from(text)) if (!combined.includes(char)) combined += char;
  return combined;
}
export function longGermanCompounds(text: string): string[] {
  const found = new Set<string>();
  const isLetter = (ch: string): boolean => /[A-Za-zÄÖÜäöüßẞ]/i.test(ch);
  for (const raw of text.split(/\s+/)) {
    const token = raw.replace(/^[^A-Za-zÄÖÜäöüßẞ0-9-]+|[^A-Za-zÄÖÜäöüßẞ0-9-]+$/g, "");
    if (!token) continue;
    const letters = Array.from(token).filter(isLetter).length;
    const parts = token.split("-").filter((part) => Array.from(part).filter(isLetter).length >= 3);
    if (letters >= 16 || (token.includes("-") && parts.length >= 2 && letters >= 12)) found.add(token);
  }
  return [...found];
}
export function findInstalledFont(fonts: FontFaceRecord[], family: string): FontFaceRecord | undefined {
  const needle = family.trim().toLowerCase();
  return findFontFamily(fonts, family) ?? fonts.find((item) => item.fullName.trim().toLowerCase() === needle || item.postScriptName.trim().toLowerCase() === needle);
}

export function bridgeNotRunningMessage(status: KritaBridgeStatus | null): string {
  return `Krita live bridge is not running. Live editing, painting, vector text, filters, animation and bridge previews require Krita 5.x with the bundled oc_krita_bridge PyKrita plugin. Run krita_status for binary/bridge state. If Krita is installed but bridge.installed is false, ask the user for explicit approval before calling krita_bridge_setup { action: "install", confirmInstall: true }, then ask the user to restart Krita and re-run krita_status { refresh: true }.${status?.error ? ` Bridge status: ${status.error}` : ""}`;
}

/** Return the injected bridge client or a default loopback client bound to resource paths. */
export function getRuntimeBridge(runtime: OcKritaRuntime): OcKritaBridgeClient {
  if (runtime.bridge) return runtime.bridge;
  const cached = defaultBridgeCache.get(runtime);
  if (cached) return cached;
  const paths = runtime.resourcePaths ? { paths: runtime.resourcePaths } : {};
  const client: OcKritaBridgeClient = {
    status: (options) => getBridgeStatus({ ...paths, ...(options?.checkRunning === false ? { checkRunning: false } : {}), ...(options?.signal ? { signal: options.signal } : {}) }),
    call: async (op, args, options) => {
      const discovery = readBridgeDiscovery(paths);
      if (!discovery) throw new Error(bridgeNotRunningMessage(null));
      return callKritaBridge(discovery, { op, args, ...(options?.allowedRoot ? { allowedRoot: options.allowedRoot } : {}), ...(options?.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {}) }, { ...(options?.signal ? { signal: options.signal } : {}) });
    },
    install: async (options) => installBridgePlugin({ ...paths, ...(options?.confirmInstall !== undefined ? { confirmInstall: options.confirmInstall } : {}) }),
    uninstall: async (options) => uninstallBridgePlugin({ ...paths, ...(options?.confirmInstall !== undefined ? { confirmInstall: options.confirmInstall } : {}) }),
  };
  defaultBridgeCache.set(runtime, client);
  return client;
}

export async function bridgeStatus(runtime: OcKritaRuntime, signal?: AbortSignal): Promise<KritaBridgeStatus | null> {
  try { return await getRuntimeBridge(runtime).status({ ...(signal ? { signal } : {}) }); }
  catch (error) { runtime.logger?.(`bridge status check failed: ${errorMessage(error)}`); return null; }
}

export interface RunningBridge { client: OcKritaBridgeClient; status: KritaBridgeStatus; }

export async function requireRunningBridge(runtime: OcKritaRuntime, signal?: AbortSignal): Promise<RunningBridge> {
  const client = getRuntimeBridge(runtime);
  const status = await bridgeStatus(runtime, signal);
  if (!status?.running) throw new Error(bridgeNotRunningMessage(status));
  return { client, status };
}

export async function callBridgeChecked(runtime: OcKritaRuntime, client: OcKritaBridgeClient, op: string, args: JsonObject, signal?: AbortSignal): Promise<JsonObject> {
  const response = await client.call(op, args, { allowedRoot: runtime.workspaceRoot, ...(signal ? { signal } : {}) });
  if (!response?.ok) {
    const code = response?.code ? ` [${response.code}]` : "";
    throw new Error(`Krita bridge operation "${op}" failed${code}: ${response?.error ?? "unknown bridge error"}`);
  }
  return response.data ?? {};
}

export async function callLiveBridge(runtime: OcKritaRuntime, op: string, args: JsonObject, signal?: AbortSignal): Promise<JsonObject> {
  const { client } = await requireRunningBridge(runtime, signal);
  return callBridgeChecked(runtime, client, op, args, signal);
}

export async function persistBridgeWorkingCopy(runtime: OcKritaRuntime, client: OcKritaBridgeClient, session: DocumentSession, signal?: AbortSignal): Promise<DocumentSession> {
  await callBridgeChecked(runtime, client, "doc_save", { document: session.workingPath, path: session.workingPath }, signal);
  const content = readFileSync(session.workingPath);
  return runtime.store.writeWorkingCopy(session.id, content, { snapshot: false });
}

export async function syncLiveDocumentToWorkingCopy(runtime: OcKritaRuntime, client: OcKritaBridgeClient, session: DocumentSession, signal?: AbortSignal): Promise<JsonObject | null> {
  const response = await client.call("doc_save", { document: session.workingPath, path: session.workingPath }, { allowedRoot: runtime.workspaceRoot, ...(signal ? { signal } : {}) });
  if (response?.ok) {
    const content = readFileSync(session.workingPath);
    if (content.length > 0) runtime.store.writeWorkingCopy(session.id, content, { snapshot: false });
    return response.data ?? {};
  }
  if (response?.code === "DOCUMENT_NOT_FOUND" || response?.code === "NO_DOCUMENT") return null;
  throw new Error(`Krita bridge operation "doc_save" failed${response?.code ? ` [${response.code}]` : ""}: ${response?.error ?? "unknown bridge error"}`);
}

/** Resolve a supported Krita 5.x binary or fail with actionable krita_status/install guidance. */
export async function requireKritaBinary(runtime: OcKritaRuntime): Promise<KritaBinary> {
  const info = await runtime.resolveBinary();
  if (info && info.supported) return info;
  const guidance = buildKritaInstallGuidance(info?.platform ?? process.platform, info?.version);
  throw new Error(`Krita 5.x binary is missing or unsupported. Run krita_status for platform install guidance and ask the user for explicit approval before installing Krita 5.x (never install silently). ${String(guidance.nextStep ?? "")}`.trim());
}

export function auditDocumentFonts(runtime: OcKritaRuntime, data: JsonObject, glyphSet: NamedGlyphSet | undefined): { fontChecks: Record<string, unknown>[]; warnings: Record<string, unknown>[] } {
  const fonts = discoverSystemFonts(runtime.fontDirs ?? []);
  const checks: Record<string, unknown>[] = [];
  const warnings: Record<string, unknown>[] = [];
  const families = Array.isArray(data.fontFamiliesReferenced) ? data.fontFamiliesReferenced.filter((value): value is string => typeof value === "string" && value.trim().length > 0) : [];
  const target = glyphSet ? NAMED_GLYPH_SETS[glyphSet] : "";
  for (const family of families) {
    const font = findInstalledFont(fonts, family);
    if (!font) {
      checks.push({ family, installed: false, complete: false, ok: false, missing: [], missingCodePoints: [] });
      warnings.push({ code: "font_not_installed", severity: "error", family, message: `Font family "${family}" referenced by the document is not installed on this host.` });
      continue;
    }
    const coverage = checkGlyphCoverage(font, target);
    checks.push({ family, installed: true, fontPath: font.path, format: font.format, glyphCount: font.glyphCount, ...(glyphSet ? { glyphSet } : {}), coverage: coverage.coverage, complete: coverage.complete, ok: coverage.ok, missing: coverage.missing, missingCodePoints: coverage.missingCodePoints, glyphCheck: coverage });
    if (!coverage.complete) warnings.push({ code: "missing_glyphs", severity: "error", family, missing: coverage.missing, missingCodePoints: coverage.missingCodePoints, message: `Font "${family}" is missing required glyphs: ${coverage.missing.join(" ")}` });
    if (glyphSet === "german" && coverage.missing.includes("ẞ")) warnings.push({ code: "german_uppercase_eszett", severity: "warning", family, message: `Font "${family}" lacks uppercase Eszett ẞ (U+1E9E); use explicit "SS" for uppercase German headlines and document the substitution.` });
    if (glyphSet === "turkish" && (coverage.missing.includes("İ") || coverage.missing.includes("ı"))) warnings.push({ code: "turkish_dotted_i", severity: "warning", family, missing: coverage.missing.filter((ch) => ch === "İ" || ch === "ı"), message: `Font "${family}" lacks Turkish dotted İ (U+0130) or dotless ı (U+0131); keep them distinct and choose a fully covered family.` });
  }
  return { fontChecks: checks, warnings };
}
