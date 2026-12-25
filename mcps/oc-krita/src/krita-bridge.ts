/** Authenticated loopback client and PyKrita bridge plugin installer for oc-krita. */
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, rmSync, unlinkSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { resolveKritaResourcePaths, resolveKritaRcPathCandidates, type KritaResourcePaths } from "./krita-discovery.js";
import {
  assertSafePluginDir, atomicWriteFileSync, copyPluginAtomically, defaultBundledPykritaDir,
  isPluginEnabledInRc, KRITA_BRIDGE_DESKTOP_FILE, KRITA_BRIDGE_PLUGIN_NAME, readTextIfExists,
  safeExists, setPluginEnabledInRc,
} from "./krita-bridge-install.js";
import type { JsonObject, KritaBridgeDiscovery, KritaBridgeResponse, KritaBridgeStatus } from "./types.js";

export const DEFAULT_BRIDGE_TIMEOUT_MS = 30_000;
export const EXPORT_BRIDGE_TIMEOUT_MS = 120_000;
export { KRITA_BRIDGE_PLUGIN_NAME, KRITA_BRIDGE_DESKTOP_FILE };
export const KRITA_BRIDGE_DISCOVERY_FILE = "oc_krita_bridge.json";
export const KRITA_BRIDGE_TOKEN_HEADER = "X-OC-Krita-Token";
export const KRITA_BRIDGE_RPC_PATH = "/v1/rpc";
export const KRITA_BRIDGE_CANCEL_PATH = "/v1/cancel";
export const KRITA_BRIDGE_REQUEST_ID_HEADER = "X-OC-Request-Id";
const CANCEL_NOTICE_TIMEOUT_MS = 2000;

export interface KritaBridgeErrorOptions { code?: string; status?: number; cause?: unknown; }
export class KritaBridgeError extends Error {
  readonly code: string;
  readonly status?: number;
  constructor(message: string, codeOrOptions: string | KritaBridgeErrorOptions = "BRIDGE_ERROR", cause?: unknown) {
    const options = typeof codeOrOptions === "string" ? { code: codeOrOptions, cause } : codeOrOptions;
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = "KritaBridgeError";
    this.code = options.code ?? "BRIDGE_ERROR";
    if (options.status !== undefined) this.status = options.status;
  }
}
export interface BridgeCommonOptions extends Partial<KritaResourcePaths> {
  platform?: NodeJS.Platform; env?: NodeJS.ProcessEnv; homeDir?: string; paths?: Partial<KritaResourcePaths>;
}
export interface CallKritaBridgeOptions { timeoutMs?: number; signal?: AbortSignal; fetchImpl?: typeof fetch; allowedRoot?: string; args?: JsonObject; }
export interface KritaBridgeRequest { op: string; args?: JsonObject; allowedRoot?: string; timeoutMs?: number; }
export interface GetBridgeStatusOptions extends BridgeCommonOptions, CallKritaBridgeOptions {
  existsSync?: (candidatePath: string) => boolean; checkRunning?: boolean; pingTimeoutMs?: number;
}
export interface InstallBridgeOptions extends BridgeCommonOptions {
  confirmInstall?: boolean; pluginSourceDir?: string; sourceDir?: string; bundleDir?: string;
  existsSync?: (candidatePath: string) => boolean;
}
export interface InstallBridgeResult extends KritaBridgeStatus { ok: boolean; files: string[]; restartRequired: boolean; }
export interface UninstallBridgeOptions extends BridgeCommonOptions { existsSync?: (candidatePath: string) => boolean; confirmInstall?: boolean; }
export interface UninstallBridgeResult extends KritaBridgeStatus { ok: boolean; removed: string[]; }
export interface IsBridgeRunningOptions extends BridgeCommonOptions { timeoutMs?: number; signal?: AbortSignal; fetchImpl?: typeof fetch; }

type PathKey = keyof KritaResourcePaths;
const PATH_KEYS: PathKey[] = ["dataDir", "pykritaDir", "pluginDir", "desktopFilePath", "kritaRcPath", "discoveryPath"];
function isObject(value: unknown): value is Record<string, unknown> { return typeof value === "object" && value !== null && !Array.isArray(value); }
function resolvePaths(options: BridgeCommonOptions = {}): KritaResourcePaths {
  const platform = options.platform ?? process.platform;
  const base = resolveKritaResourcePaths(platform, options.env ?? process.env, options.homeDir);
  const overrides: Partial<KritaResourcePaths> = { ...(options.paths ?? {}) };
  for (const key of PATH_KEYS) { const value = options[key]; if (typeof value === "string" && value.trim()) overrides[key] = value; }
  const merged: KritaResourcePaths = { ...base, ...overrides };
  const join = platform === "win32" ? path.win32.join : path.posix.join;
  if ((overrides.pykritaDir || overrides.dataDir) && !overrides.pluginDir) merged.pluginDir = join(merged.pykritaDir, KRITA_BRIDGE_PLUGIN_NAME);
  if ((overrides.pykritaDir || overrides.dataDir) && !overrides.desktopFilePath) merged.desktopFilePath = join(merged.pykritaDir, KRITA_BRIDGE_DESKTOP_FILE);
  if (overrides.dataDir && !overrides.discoveryPath) merged.discoveryPath = join(merged.dataDir, KRITA_BRIDGE_DISCOVERY_FILE);
  if (overrides.pykritaDir && !overrides.dataDir && !overrides.discoveryPath) merged.discoveryPath = join((platform === "win32" ? path.win32 : path.posix).dirname(merged.pykritaDir), KRITA_BRIDGE_DISCOVERY_FILE);
  return merged;
}
function createAbortError(signal?: AbortSignal): Error {
  const reason = signal?.reason;
  if (reason instanceof Error && reason.name === "AbortError") return reason;
  const error = new Error(reason instanceof Error && reason.message ? reason.message : "Krita bridge request aborted.");
  error.name = "AbortError"; return error;
}
function validateDiscovery(raw: unknown, discoveryPath: string): KritaBridgeDiscovery {
  if (!isObject(raw)) throw new KritaBridgeError("Krita bridge discovery file must contain a JSON object.", "INVALID_DISCOVERY");
  const token = raw.token;
  if (typeof token !== "string" || token.length < 32 || /[\r\n\0]/.test(token)) {
    throw new KritaBridgeError("Krita bridge discovery token must be at least 32 characters.", "INVALID_DISCOVERY");
  }
  let port = typeof raw.port === "number" ? raw.port : typeof raw.port === "string" && raw.port.trim() ? Number(raw.port) : NaN;
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    if (typeof raw.url === "string") { try { const p = new URL(raw.url).port; if (p) port = Number(p); } catch { /* handled below */ } }
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new KritaBridgeError(`Krita bridge discovery port must be an integer in 1..65535: ${String(raw.port)}`, "INVALID_DISCOVERY");
  }
  if (typeof raw.url === "string" && raw.url.trim()) {
    let parsed: URL;
    try { parsed = new URL(raw.url.trim()); } catch {
      throw new KritaBridgeError(`Invalid Krita bridge discovery URL: ${raw.url}`, "INVALID_DISCOVERY");
    }
    if (parsed.protocol !== "http:" || parsed.hostname !== "127.0.0.1" || parsed.username || parsed.password) {
      throw new KritaBridgeError("Krita bridge URL must use loopback host 127.0.0.1 over http.", "INVALID_DISCOVERY");
    }
    if (parsed.port && Number(parsed.port) !== port) {
      throw new KritaBridgeError("Krita bridge discovery URL port does not match port.", "INVALID_DISCOVERY");
    }
    if (parsed.pathname && parsed.pathname !== "/") throw new KritaBridgeError("Krita bridge discovery URL must not contain a path.", "INVALID_DISCOVERY");
  }
  let pid = 0;
  if (raw.pid !== undefined) {
    if (typeof raw.pid !== "number" || !Number.isInteger(raw.pid) || raw.pid < 0) {
      throw new KritaBridgeError("Krita bridge discovery pid must be a non-negative integer.", "INVALID_DISCOVERY");
    }
    pid = raw.pid;
  }
  const opt = (value: unknown): string | undefined => (typeof value === "string" && value.trim() ? value : undefined);
  const kritaVersion = opt(raw.kritaVersion), bridgeVersion = opt(raw.bridgeVersion), startedAt = opt(raw.startedAt);
  return {
    url: `http://127.0.0.1:${port}`, port, token, pid, discoveryPath,
    ...(kritaVersion ? { kritaVersion } : {}), ...(bridgeVersion ? { bridgeVersion } : {}), ...(startedAt ? { startedAt } : {}),
  };
}

/** Read and validate `oc_krita_bridge.json`; returns null only when the discovery file is missing. */
export function readBridgeDiscovery(pathOrOptions?: string | BridgeCommonOptions, maybeOptions: BridgeCommonOptions = {}): KritaBridgeDiscovery | null {
  const discoveryPath = typeof pathOrOptions === "string" ? pathOrOptions : resolvePaths(pathOrOptions ?? maybeOptions).discoveryPath;
  let text: string;
  try { text = readFileSync(discoveryPath, "utf8"); } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ENOTDIR") return null;
    throw new KritaBridgeError(`Unable to read Krita bridge discovery file: ${discoveryPath}`, "DISCOVERY_READ_FAILED", error);
  }
  let parsed: unknown;
  try { parsed = JSON.parse(text.replace(/^\uFEFF/, "")); } catch (error) {
    throw new KritaBridgeError(`Invalid JSON in Krita bridge discovery file: ${discoveryPath}`, "INVALID_DISCOVERY", error);
  }
  return validateDiscovery(parsed, discoveryPath);
}
function normalizeBridgeResponse(payload: unknown, status: number): KritaBridgeResponse {
  if (!isObject(payload) || typeof payload.ok !== "boolean") {
    throw new KritaBridgeError(`Krita bridge returned an invalid response (HTTP ${status}).`, { code: "BRIDGE_BAD_RESPONSE", status });
  }
  const response: KritaBridgeResponse = { ok: payload.ok };
  if (isObject(payload.data)) response.data = payload.data as JsonObject;
  if (typeof payload.error === "string") response.error = payload.error;
  if (typeof payload.code === "string") response.code = payload.code;
  return response;
}
async function readFetchJson(response: Response): Promise<unknown> {
  const candidate = response as unknown as { text?: () => Promise<string>; json?: () => Promise<unknown> };
  if (typeof candidate.text === "function") {
    const text = await candidate.text();
    return text.trim() ? JSON.parse(text) : null;
  }
  if (typeof candidate.json === "function") return await candidate.json();
  throw new Error("Response did not expose text() or json().");
}
function isLongExportOp(op: string, args: JsonObject): boolean {
  return op === "doc_render_export" ? String(args.mode ?? "export").toLowerCase() !== "preview"
    : op === "export_frame_sequence" || op === "doc_export" || op === "export"
      || (op === "doc_animation_ops" && String(args.op ?? "").trim() === "export_frame_sequence");
}

/** Fire-and-forget; bridges without the cancel endpoint answer 404, which is ignored. */
function sendCancelNotice(fetchImpl: typeof fetch, port: number, token: string, requestId: string): void {
  try {
    void Promise.resolve(fetchImpl(`http://127.0.0.1:${port}${KRITA_BRIDGE_CANCEL_PATH}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", [KRITA_BRIDGE_TOKEN_HEADER]: token, [KRITA_BRIDGE_REQUEST_ID_HEADER]: requestId },
      body: "{}", signal: AbortSignal.timeout(CANCEL_NOTICE_TIMEOUT_MS),
    })).then((response) => response?.text?.()).catch(() => undefined);
  } catch { /* best effort */ }
}

/** Call the authenticated loopback bridge RPC endpoint with an explicit timeout and abort support. */
export async function callKritaBridge(discovery: KritaBridgeDiscovery, requestOrOp: KritaBridgeRequest | string, optionsOrArgs?: CallKritaBridgeOptions | JsonObject, maybeOptions?: CallKritaBridgeOptions): Promise<KritaBridgeResponse> {
  if (!isObject(discovery)) throw new KritaBridgeError("Krita bridge discovery is required.", "INVALID_REQUEST");
  const rawDiscovery = discovery as unknown as Record<string, unknown>, port = Number(rawDiscovery.port), token = rawDiscovery.token;
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new KritaBridgeError("Krita bridge discovery port is invalid.", "INVALID_REQUEST");
  if (typeof token !== "string" || token.length < 32 || /[\r\n\0]/.test(token)) throw new KritaBridgeError("Krita bridge discovery token is invalid.", "INVALID_REQUEST");
  let request: KritaBridgeRequest, options: CallKritaBridgeOptions;
  if (typeof requestOrOp === "string") {
    const looksLikeOptions = isObject(optionsOrArgs) && ("fetchImpl" in optionsOrArgs || "signal" in optionsOrArgs);
    if (looksLikeOptions && maybeOptions === undefined) {
      options = optionsOrArgs as CallKritaBridgeOptions; request = { op: requestOrOp, args: isObject(options.args) ? options.args : {}, ...(options.allowedRoot ? { allowedRoot: options.allowedRoot } : {}) };
    } else {
      request = { op: requestOrOp, args: isObject(optionsOrArgs) ? optionsOrArgs as JsonObject : {} };
      options = maybeOptions ?? {};
    }
  } else {
    request = requestOrOp;
    options = (optionsOrArgs && !("op" in (optionsOrArgs as Record<string, unknown>)) ? optionsOrArgs : {}) as CallKritaBridgeOptions;
  }
  if (!isObject(request) || typeof request.op !== "string" || !request.op.trim()) {
    throw new KritaBridgeError("Krita bridge request requires a non-empty op string.", "INVALID_REQUEST");
  }
  const args: JsonObject = isObject(request.args) ? request.args : (options.args ?? {});
  const allowedRoot = request.allowedRoot ?? options.allowedRoot;
  const timeoutMs = options.timeoutMs ?? request.timeoutMs
    ?? (isLongExportOp(request.op, args) ? EXPORT_BRIDGE_TIMEOUT_MS : DEFAULT_BRIDGE_TIMEOUT_MS);
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw new KritaBridgeError("Bridge timeoutMs must be a positive number.", "INVALID_REQUEST");
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  if (typeof fetchImpl !== "function") throw new KritaBridgeError("No fetch implementation is available.", "BRIDGE_UNAVAILABLE");
  const signal = options.signal;
  if (signal?.aborted) throw createAbortError(signal);
  const url = `http://127.0.0.1:${port}${KRITA_BRIDGE_RPC_PATH}`;
  const body = JSON.stringify({ op: request.op, args, ...(allowedRoot ? { allowedRoot } : {}), timeoutMs });
  return await new Promise<KritaBridgeResponse>((resolve, reject) => {
    const controller = new AbortController();
    let settled = false, timer: NodeJS.Timeout | undefined;
    const finish = (action: () => void): void => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      action();
    };
    const requestId = randomUUID();
    const abortRequest = (): void => {
      if (settled) return;
      controller.abort();
      if (request.op !== "ping") sendCancelNotice(fetchImpl, port, token, requestId);
    };
    const onAbort = (): void => { abortRequest(); finish(() => reject(createAbortError(signal))); };
    const mapError = (error: unknown): Error => {
      if (error instanceof KritaBridgeError) return error;
      if (error instanceof Error && error.name === "AbortError" && signal?.aborted) return createAbortError(signal);
      const message = error instanceof Error ? error.message : String(error);
      return new KritaBridgeError(`Krita bridge request failed: ${message}`, { code: "BRIDGE_UNREACHABLE", cause: error });
    };
    timer = setTimeout(() => {
      abortRequest();
      finish(() => reject(new KritaBridgeError(`Krita bridge request timed out after ${timeoutMs} ms.`, { code: "BRIDGE_TIMEOUT" })));
    }, timeoutMs);
    signal?.addEventListener("abort", onAbort, { once: true });
    let fetchPromise: Promise<Response>;
    try {
      fetchPromise = Promise.resolve(fetchImpl(url, {
        method: "POST", headers: { "Content-Type": "application/json", [KRITA_BRIDGE_TOKEN_HEADER]: token, [KRITA_BRIDGE_REQUEST_ID_HEADER]: requestId },
        body, signal: controller.signal,
      }));
    } catch (error) { finish(() => reject(mapError(error))); return; }
    fetchPromise.then(async (response) => {
      try {
        const status = typeof response.status === "number" ? response.status : (response.ok === false ? 500 : 200);
        const payload = await readFetchJson(response);
        if ((response.ok === false || status >= 400) && (!isObject(payload) || typeof payload.ok !== "boolean")) {
          throw new KritaBridgeError(`Krita bridge returned HTTP ${status}.`, { code: "BRIDGE_HTTP_ERROR", status });
        }
        const normalized = normalizeBridgeResponse(payload, status);
        finish(() => resolve(normalized));
      } catch (error) { finish(() => reject(mapError(error))); }
    }, (error: unknown) => finish(() => reject(mapError(error))));
  });
}

/** Ping the loopback bridge to determine whether the plugin server is live. */
export async function isBridgeRunning(discoveryOrOptions?: KritaBridgeDiscovery | string | null | IsBridgeRunningOptions, maybeOptions: IsBridgeRunningOptions = {}): Promise<boolean> {
  let options: IsBridgeRunningOptions;
  if (typeof discoveryOrOptions === "string") options = maybeOptions;
  else if (isObject(discoveryOrOptions) && "token" in discoveryOrOptions && "port" in discoveryOrOptions) options = maybeOptions;
  else options = (discoveryOrOptions ?? maybeOptions) as IsBridgeRunningOptions;
  if (options.signal?.aborted) throw createAbortError(options.signal);
  try {
    let discovery: KritaBridgeDiscovery | null;
    if (typeof discoveryOrOptions === "string") discovery = readBridgeDiscovery(discoveryOrOptions, maybeOptions);
    else if (isObject(discoveryOrOptions) && "token" in discoveryOrOptions && "port" in discoveryOrOptions) {
      discovery = discoveryOrOptions as unknown as KritaBridgeDiscovery;
    } else discovery = readBridgeDiscovery(options);
    if (options.signal?.aborted) throw createAbortError(options.signal);
    if (!discovery) return false;
    const response = await callKritaBridge(discovery, { op: "ping", args: {} }, {
      timeoutMs: options.timeoutMs ?? 2000, ...(options.signal ? { signal: options.signal } : {}),
      ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
    });
    if (options.signal?.aborted) throw createAbortError(options.signal);
    return response.ok || response.code === "BRIDGE_BUSY";
  } catch (error) {
    if (options.signal?.aborted || (error instanceof Error && error.name === "AbortError")) throw createAbortError(options.signal);
    return false;
  }
}
/** Report plugin installation, kritarc enablement, discovery state, and live reachability. */
export async function getBridgeStatus(options: GetBridgeStatusOptions = {}): Promise<KritaBridgeStatus> {
  if (options.signal?.aborted) throw createAbortError(options.signal);
  const paths = resolvePaths(options), exists = options.existsSync ?? existsSync;
  const installed = safeExists(exists, paths.desktopFilePath)
    && (safeExists(exists, path.join(paths.pluginDir, "__init__.py")) || safeExists(exists, path.join(paths.pluginDir, "bridge_server.py")));
  const explicitRc = options.kritaRcPath || options.paths?.kritaRcPath;
  const rcCandidates = explicitRc ? [paths.kritaRcPath] : resolveKritaRcPathCandidates(options.platform ?? process.platform, options.env ?? process.env, options.homeDir);
  let kritaRcPath = paths.kritaRcPath, enabledInKritaRc = false;
  for (const candidate of rcCandidates) if (isPluginEnabledInRc(readTextIfExists(candidate))) { enabledInKritaRc = true; kritaRcPath = candidate; break; }
  const status: KritaBridgeStatus = {
    installed, enabledInKritaRc, running: false, pluginDir: paths.pluginDir,
    desktopFilePath: paths.desktopFilePath, kritaRcPath, discoveryPath: paths.discoveryPath,
  };
  let discovery: KritaBridgeDiscovery | null = null;
  try { discovery = readBridgeDiscovery(paths.discoveryPath); } catch (error) {
    status.error = error instanceof Error ? error.message : String(error);
    return status;
  }
  if (!discovery) return status;
  status.url = discovery.url; status.port = discovery.port; status.pid = discovery.pid;
  if (discovery.kritaVersion) status.kritaVersion = discovery.kritaVersion;
  if (options.checkRunning === false) {
    if (options.signal?.aborted) throw createAbortError(options.signal);
    return status;
  }
  if (options.signal?.aborted) throw createAbortError(options.signal);
  try {
    const response = await callKritaBridge(discovery, { op: "ping", args: {} }, {
      timeoutMs: options.pingTimeoutMs ?? options.timeoutMs ?? 2000,
      ...(options.signal ? { signal: options.signal } : {}), ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
    });
    if (options.signal?.aborted) throw createAbortError(options.signal);
    status.running = response.ok || response.code === "BRIDGE_BUSY";
    if (!status.running && response.error) status.error = response.error;
  } catch (error) {
    if (options.signal?.aborted || (error instanceof Error && error.name === "AbortError")) throw createAbortError(options.signal);
    status.error = error instanceof Error ? error.message : String(error);
  }
  return status;
}
const makeBridgeError = (message: string, code: string): Error => new KritaBridgeError(message, code);
/** Install the bundled PyKrita bridge plugin and enable it under `[python]` in kritarc. */
export function installBridgePlugin(options: InstallBridgeOptions = {}, extra?: Partial<InstallBridgeOptions>): InstallBridgeResult {
  options = { ...(options ?? {}), ...(extra ?? {}) };
  if (options.confirmInstall !== true) throw new KritaBridgeError("Installing oc_krita_bridge modifies Krita files. Re-run with confirmInstall: true after user approval.", "CONFIRM_REQUIRED");
  const paths = resolvePaths(options);
  const sourceDir = options.pluginSourceDir ?? options.sourceDir ?? options.bundleDir ?? defaultBundledPykritaDir();
  const files = copyPluginAtomically(sourceDir, paths, makeBridgeError);
  atomicWriteFileSync(paths.kritaRcPath, setPluginEnabledInRc(readTextIfExists(paths.kritaRcPath), true));
  return {
    ok: true, installed: true, enabledInKritaRc: true, running: false, restartRequired: true,
    pluginDir: paths.pluginDir, desktopFilePath: paths.desktopFilePath,
    kritaRcPath: paths.kritaRcPath, discoveryPath: paths.discoveryPath, files,
  };
}
/** Remove only the bundled bridge plugin files and disable it in kritarc. */
export function uninstallBridgePlugin(options: UninstallBridgeOptions = {}): UninstallBridgeResult {
  if (options.confirmInstall !== true) throw new KritaBridgeError("Uninstalling oc_krita_bridge modifies Krita files. Re-run with confirmInstall: true after user approval.", "CONFIRM_REQUIRED");
  const paths = resolvePaths(options), exists = options.existsSync ?? existsSync, removed: string[] = [];
  assertSafePluginDir(paths.pluginDir, makeBridgeError);
  const removePath = (targetPath: string, recursive: boolean): void => {
    if (!safeExists(exists, targetPath)) return;
    try {
      if (recursive) rmSync(targetPath, { recursive: true, force: true }); else unlinkSync(targetPath);
      removed.push(targetPath);
    } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
  };
  removePath(paths.pluginDir, true);
  removePath(paths.desktopFilePath, false);
  removePath(paths.discoveryPath, false);
  atomicWriteFileSync(paths.kritaRcPath, setPluginEnabledInRc(readTextIfExists(paths.kritaRcPath), false));
  return {
    ok: true, installed: false, enabledInKritaRc: false, running: false, removed,
    pluginDir: paths.pluginDir, desktopFilePath: paths.desktopFilePath,
    kritaRcPath: paths.kritaRcPath, discoveryPath: paths.discoveryPath,
  };
}
