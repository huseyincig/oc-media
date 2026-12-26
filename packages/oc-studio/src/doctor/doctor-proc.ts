import { spawn, type ChildProcess } from "node:child_process";
import { existsSync as fsExistsSync } from "node:fs";
import { posix, win32 } from "node:path";
import { StringDecoder } from "node:string_decoder";
import { killProcessGroup, trackProcessGroup } from "../process-tree.js";
import { isWindowsRootedPath, safeWindowsRoot } from "./doctor-path.js";
import type { DoctorExec, DoctorExecOptions, DoctorExecResult } from "./doctor-types.js";

export const MAX_CAPTURE_CHARS = 4096;
export const DEFAULT_TIMEOUT_MS = 15_000;
/** Environment keys whose values must never reach child tool processes. */
export const SECRET_ENV_PATTERN =
  /TOKEN|SECRET|API_?KEY|(?:^|_)KEY(?:_|$)|PASS(?:WORD|WD)?|_PWD\b|PRIVATE|CREDENTIAL|AUTH|ACCESS_?KEY|SESSION|COOKIE|DATABASE_URL|REDIS_URL|DSN|BEARER|HOOK/i;
export interface RunCaptureOptions extends DoctorExecOptions { platform?: NodeJS.Platform; }
export interface SpawnInvocation {
  file: string;
  args: string[];
  windowsVerbatimArguments?: boolean;
}
export interface FindOnPathOptions {
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  existsSync?: (candidatePath: string) => boolean;
  exec?: DoctorExec;
  signal?: AbortSignal;
  includeWindowsRegistryRefresh?: boolean;
  extraDirs?: string[];
}
export type StreamCallback = (stream: "stdout" | "stderr", text: string) => void;

/** Returns a copy of the environment with secret-looking variables removed. */
export function scrubSecretEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const result: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) continue;
    if (SECRET_ENV_PATTERN.test(key)) continue;
    result[key] = value;
  }
  return result;
}

const INSTALLER_UNSAFE_ENV = /^(?:NODE_OPTIONS|PIP_CONFIG_FILE|UV_CONFIG_FILE)$/i;

/** Drops variables that can inject code or configuration into package installers. */
export function scrubInstallerEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(env).filter(([key]) => !INSTALLER_UNSAFE_ENV.test(key)));
}

/** Case-insensitive environment lookup (Windows commonly exposes `Path` rather than `PATH`). */
export function getEnvValue(env: NodeJS.ProcessEnv, name: string): string | undefined {
  if (env[name] !== undefined) return env[name];
  const lower = name.toLowerCase();
  for (const [key, value] of Object.entries(env)) {
    if (key.toLowerCase() === lower) return value;
  }
  return undefined;
}

/**
 * Resolves a trusted Windows system executable beneath `SystemRoot` using an
 * absolute, non-traversing path and `existsSync` validation. Never returns a
 * bare executable name or a relative/unvalidated path.
 */
export function resolveWindowsSystemBinary(
  relativeParts: readonly string[],
  options: {
    env?: NodeJS.ProcessEnv;
    existsSync?: (candidatePath: string) => boolean;
  } = {},
): string | undefined {
  const env = options.env ?? process.env;
  const exists = options.existsSync ?? fsExistsSync;
  const rawRoot = getEnvValue(env, "SystemRoot")?.trim();
  if (!rawRoot || /^[\\/]{2}/.test(rawRoot)) return undefined;
  const root = rawRoot.replace(/[\\/]+$/g, "");
  const windowsRooted = isWindowsRootedPath(root);
  const posixRooted = posix.isAbsolute(root);
  if (!windowsRooted && !posixRooted) return undefined;
  if (/[\0"]/u.test(root) || root.split(/[\\/]/).some((part) => part === "..")) return undefined;
  const api = windowsRooted ? win32 : posix;
  const candidate = api.join(root, ...relativeParts);
  if (!isWindowsRootedPath(candidate) && !api.isAbsolute(candidate)) return undefined;
  if (/[\0"]/u.test(candidate)) return undefined;
  try {
    return exists(candidate) ? candidate : undefined;
  } catch {
    return undefined;
  }
}

function quoteCmdArg(value: string): string {
  return value.length === 0 || /[\s"']/u.test(value) ? `"${value}"` : value;
}
/**
 * Builds a safe `ComSpec /d /s /c` invocation for Windows `.cmd`/`.bat` shims.
 * Arguments are rejected when they contain quoting or cmd.exe metacharacters so
 * no untrusted string can escape the shim's argument list.
 */
export function buildWindowsShimInvocation(
  file: string,
  args: readonly string[],
  env: NodeJS.ProcessEnv = process.env,
): SpawnInvocation {
  if (!file.trim() || /["\r\n&|<>^%]/.test(file)) {
    throw new Error("Unsafe Windows shim path.");
  }
  for (const arg of args) {
    if (typeof arg !== "string" || /["\r\n&|<>^%]/.test(arg)) {
      throw new Error(`Unsafe Windows shim argument: ${String(arg)}`);
    }
  }
  const requested = getEnvValue(env, "ComSpec")?.trim() ?? "";
  const trusted = safeWindowsRoot(requested) === requested && win32.basename(requested).toLowerCase() === "cmd.exe";
  const commandLine = [`"${file}"`, ...args.map(quoteCmdArg)].join(" ");
  return {
    file: trusted
      ? requested
      : win32.join(safeWindowsRoot(getEnvValue(env, "SystemRoot")), "System32", "cmd.exe"),
    args: ["/d", "/s", "/c", `"${commandLine}"`],
    windowsVerbatimArguments: true,
  };
}

function windowsExtensions(env: NodeJS.ProcessEnv): string[] {
  const raw = getEnvValue(env, "PATHEXT") ?? ".COM;.EXE;.BAT;.CMD";
  const values = raw.split(";").map((entry) => entry.trim()).filter((entry) => entry.length > 0);
  const list = values.length > 0 ? values : [".CMD", ".BAT", ".EXE"];
  return [...new Set(list.flatMap((ext) => [ext, ext.toLowerCase()]))];
}
function splitPathList(value: string | undefined, platform: NodeJS.Platform): string[] {
  if (!value) return [];
  const windowsPaths = platform === "win32" || isWindowsRootedPath(value);
  const delimiter = windowsPaths ? ";" : ":";
  return value
    .split(delimiter)
    .map((entry) => entry.trim().replace(/^"(.*)"$/, "$1"))
    .filter((entry) => entry.length > 0);
}

/** Synchronous PATH lookup used to turn extensionless commands into Windows shims. */
export function resolveCommandOnPathSync(
  command: string,
  options: { platform?: NodeJS.Platform; env?: NodeJS.ProcessEnv; existsSync?: (path: string) => boolean; extraDirs?: string[] } = {},
): string | undefined {
  const platform = options.platform ?? process.platform;
  const env = options.env ?? process.env;
  const exists = options.existsSync ?? fsExistsSync;
  if (/[\\/]/.test(command)) return exists(command) ? command : undefined;
  const rawPath = getEnvValue(env, "PATH");
  const windowsPaths =
    platform === "win32" || isWindowsRootedPath(command) || isWindowsRootedPath(rawPath);
  const names =
    windowsPaths && !/\.[A-Za-z0-9]+$/.test(command)
      ? [...windowsExtensions(env).map((ext) => `${command}${ext}`), command]
      : [command];
  const dirs = [...splitPathList(rawPath, windowsPaths ? "win32" : platform), ...(options.extraDirs ?? [])];
  for (const dir of dirs) {
    const api = windowsPaths || isWindowsRootedPath(dir) ? win32 : posix;
    if (!api.isAbsolute(dir)) continue;
    for (const name of names) {
      const candidate = api.join(dir, name);
      try {
        if (exists(candidate)) return candidate;
      } catch {
        // Ignore inaccessible PATH entries.
      }
    }
  }
  return undefined;
}

function parseRegPathOutput(output: string, valueName = "Path"): string | null {
  let fallback: string | null = null;
  const wanted = valueName.toLowerCase();
  for (const rawLine of output.split(/\r?\n/)) {
    const match = rawLine.match(/^\s*(.+?)\s+REG_(?:SZ|EXPAND_SZ)\s+(.*)$/i);
    if (!match) continue;
    const name = (match[1] ?? "").trim();
    const value = (match[2] ?? "").trim();
    if (name.toLowerCase() === wanted) return value;
    if (fallback === null) fallback = value;
  }
  return fallback;
}

export function expandWindowsEnv(value: string, env: NodeJS.ProcessEnv): string {
  return value.replace(/%([^%]+)%/g, (whole, name: string) => getEnvValue(env, name) ?? whole);
}

const WINDOWS_PATH_KEYS = ["HKCU\\Environment", "HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment"];

/** Queries Windows HKCU/HKLM Path values so freshly installed tools appear without restarting OpenCode. */
export async function refreshWindowsPathDirs(
  exec: DoctorExec,
  env: NodeJS.ProcessEnv = process.env,
  signal?: AbortSignal,
): Promise<string[]> {
  const regExe = win32.join(safeWindowsRoot(getEnvValue(env, "SystemRoot")), "System32", "reg.exe");
  const dirs: string[] = [];
  const seen = new Set<string>();
  const add = (raw: string | undefined): void => {
    for (const entry of splitPathList(expandWindowsEnv(raw ?? "", env), "win32")) {
      if (!win32.isAbsolute(entry)) continue;
      const key = win32.normalize(entry).toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      dirs.push(entry);
    }
  };
  add(getEnvValue(env, "PATH"));
  for (const key of WINDOWS_PATH_KEYS) {
    if (signal?.aborted) break;
    try {
      const result = await exec(regExe, ["query", key, "/v", "Path"], {
        env,
        timeoutMs: 5_000,
        ...(signal ? { signal } : {}),
      });
      if (result.ok) add(parseRegPathOutput(result.stdout) ?? undefined);
    } catch {
      // Registry lookup is best-effort; PATH search still works without it.
    }
  }
  return dirs;
}
/**
 * Finds an executable on PATH. On Windows it also refreshes PATH from the
 * registry and probes PATHEXT variants, so newly winget-installed tools are
 * found without restarting OpenCode.
 */
export async function findOnPath(
  command: string,
  options: FindOnPathOptions = {},
): Promise<string | undefined> {
  const {
    platform = process.platform,
    env = process.env,
    existsSync: exists = fsExistsSync,
    extraDirs = [],
  } = options;
  if (!command.trim()) return undefined;
  if (/[\\/]/.test(command)) return exists(command) ? command : undefined;
  if (platform !== "win32") {
    return resolveCommandOnPathSync(command, { platform, env, existsSync: exists, ...(options.extraDirs ? { extraDirs: options.extraDirs } : {}) });
  }
  let dirs: string[] = [];
  if (options.includeWindowsRegistryRefresh !== false) {
    dirs = await refreshWindowsPathDirs(options.exec ?? runCapture, env, options.signal);
  }
  const merged = [
    ...splitPathList(getEnvValue(env, "PATH"), "win32"),
    ...dirs,
    ...(options.extraDirs ?? []),
  ];
  const seen = new Set<string>();
  const names = /\.[A-Za-z0-9]+$/.test(command)
    ? [command]
    : [...windowsExtensions(env).map((ext) => `${command}${ext}`), command];
  for (const dir of merged) {
    if (!win32.isAbsolute(dir)) continue;
    const normalizedDir = win32.normalize(dir).toLowerCase();
    if (seen.has(normalizedDir)) continue;
    seen.add(normalizedDir);
    for (const name of names) {
      const candidate = win32.join(dir, name);
      try {
        if (exists(candidate)) return candidate;
      } catch {
        // Continue searching remaining entries.
      }
    }
  }
  return undefined;
}

function createInitialResult(file: string, args: readonly string[]): DoctorExecResult {
  return {
    file,
    args: [...args],
    ok: false,
    status: null,
    stdout: "",
    stderr: "",
    timedOut: false,
    truncated: false,
    aborted: false,
  };
}

function killChild(
  child: ChildProcess,
  platform: NodeJS.Platform,
  env: NodeJS.ProcessEnv = scrubSecretEnv(process.env),
): void {
  const fallbackKill = (): void => {
    try {
      child.kill("SIGKILL");
    } catch {
      // Process already exited.
    }
  };
  if (platform === "win32" && typeof child.pid === "number" && child.pid > 0) {
    const taskkill = resolveWindowsSystemBinary(["System32", "taskkill.exe"], { env: scrubSecretEnv(env) });
    if (!taskkill) {
      fallbackKill();
      return;
    }
    try {
      const killer = spawn(taskkill, ["/PID", String(child.pid), "/T", "/F"], {
        windowsHide: true,
        stdio: "ignore",
        env: scrubSecretEnv(env),
      });
      killer.once("error", () => {
        fallbackKill();
      });
      killer.once("close", (code) => {
        if (code !== 0 && child.exitCode === null) fallbackKill();
      });
      const timer = setTimeout(() => {
        if (child.exitCode === null) fallbackKill();
      }, 500);
      timer.unref?.();
      return;
    } catch {
      fallbackKill();
      return;
    }
  }
  if (!killProcessGroup(child, "SIGKILL")) fallbackKill();
}

async function executeCapture(
  file: string,
  args: readonly string[],
  options: RunCaptureOptions,
  onStream?: StreamCallback,
): Promise<DoctorExecResult> {
  const result = createInitialResult(file, args);
  if (options.signal?.aborted) {
    result.aborted = true;
    result.error = "Aborted";
    result.errorCode = "ABORTED";
    return result;
  }
  const platform = options.platform ?? process.platform;
  const env = scrubSecretEnv(options.env ?? process.env);
  const captureLimit = Math.min(65_536, Math.max(1, options.maxCaptureChars ?? MAX_CAPTURE_CHARS));
  let invocation: SpawnInvocation;
  try {
    let resolvedFile = file;
    if (platform === "win32" && !/[\\/]/.test(file)) {
      resolvedFile = resolveCommandOnPathSync(file, { platform, env }) ?? file;
    }
    invocation = /\.(?:cmd|bat)$/i.test(resolvedFile)
      ? buildWindowsShimInvocation(resolvedFile, args, env)
      : { file: resolvedFile, args: [...args] };
  } catch (error) {
    result.error = error instanceof Error ? error.message : String(error);
    result.errorCode = "UNSAFE_INVOCATION";
    return result;
  }

  return await new Promise<DoctorExecResult>((resolve) => {
    let settled = false;
    let child: ChildProcess | undefined;
    let timer: NodeJS.Timeout | undefined;
    let abortFallback: NodeJS.Timeout | undefined;
    const settle = (): void => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      if (abortFallback) clearTimeout(abortFallback);
      options.signal?.removeEventListener("abort", onAbort);
      result.ok =
        result.status === 0 && !result.timedOut && !result.aborted && result.error === undefined;
      resolve(result);
    };
    const terminate = (): void => {
      if (settled) return;
      if (child) killChild(child, platform, env);
      abortFallback = setTimeout(settle, 750);
      abortFallback.unref?.();
    };
    const onAbort = (): void => {
      result.aborted = true;
      result.error = "Aborted";
      result.errorCode = "ABORTED";
      terminate();
    };
    const append = (stream: "stdout" | "stderr", chunk: string): void => {
      if (chunk.length === 0) return;
      const prior = result[stream];
      const combined = prior + chunk;
      if (combined.length > captureLimit) result.truncated = true;
      result[stream] = combined.slice(-captureLimit);
      if (onStream) {
        try {
          onStream(stream, chunk);
        } catch {
          // Stream observers must not break child process cleanup.
        }
      }
    };
    const detached = process.platform !== "win32" && platform !== "win32";
    try {
      child = spawn(invocation.file, invocation.args, {
        ...(detached ? { detached } : {}),
        shell: false,
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
        env,
        ...(options.cwd ? { cwd: options.cwd } : {}),
        ...(invocation.windowsVerbatimArguments ? { windowsVerbatimArguments: true } : {}),
      });
      // No exit sweep: installers and bridges may leave background daemons behind on purpose.
      if (detached) trackProcessGroup(child, { sweepOnExit: false });
    } catch (error) {
      result.error = error instanceof Error ? error.message : String(error);
      result.errorCode = "SPAWN_FAILED";
      settle();
      return;
    }
    const decoders = { stdout: new StringDecoder("utf8"), stderr: new StringDecoder("utf8") };
    const decode = (stream: "stdout" | "stderr", chunk: Buffer | string): void => {
      append(stream, typeof chunk === "string" ? chunk : decoders[stream].write(chunk));
    };
    child.stdout?.on("data", (chunk: Buffer | string) => decode("stdout", chunk));
    child.stderr?.on("data", (chunk: Buffer | string) => decode("stderr", chunk));
    child.on("error", (error: NodeJS.ErrnoException) => {
      if (settled) return;
      result.error = error.message;
      if (error.code) result.errorCode = error.code;
      settle();
    });
    child.on("close", (code) => {
      if (settled) return;
      append("stdout", decoders.stdout.end());
      append("stderr", decoders.stderr.end());
      result.status = typeof code === "number" ? code : null;
      settle();
    });
    timer = setTimeout(() => {
      if (settled) return;
      result.timedOut = true;
      result.error = `Timed out after ${options.timeoutMs ?? DEFAULT_TIMEOUT_MS} ms`;
      result.errorCode = "ETIMEDOUT";
      terminate();
    }, Math.max(1, options.timeoutMs ?? DEFAULT_TIMEOUT_MS));
    options.signal?.addEventListener("abort", onAbort, { once: true });
    if (options.signal?.aborted) onAbort();
  });
}

/** Runs a subprocess without a shell, abort/timeout support, scrubbed env, and bounded tail capture. */
export function runCapture(
  file: string,
  args: readonly string[],
  options: RunCaptureOptions = {},
): Promise<DoctorExecResult> {
  return executeCapture(file, args, options);
}

/** Same safety contract as {@link runCapture}, also forwarding live output chunks to `onStream`. */
export function runStream(
  file: string,
  args: readonly string[],
  options: RunCaptureOptions,
  onStream: StreamCallback,
): Promise<DoctorExecResult> {
  return executeCapture(file, args, options, onStream);
}
