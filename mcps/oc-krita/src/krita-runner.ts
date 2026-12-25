/** Headless Krita CLI export fallback and detached GUI launcher for oc-krita. */
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import type { KritaBinary } from "./types.js";

export const DEFAULT_KRITA_EXPORT_TIMEOUT_MS = 120_000;
export const MAX_KRITA_OUTPUT_BYTES = 1024 * 1024;
export const SECRET_ENV_KEY = /(?:TOKEN|SECRET|API[_-]?KEY|PASS(?:WORD|WD)?|_PWD\b|PRIVATE[_-]?KEY|CREDENTIAL|AUTH|ACCESS[_-]?KEY|SESSION|COOKIE|BEARER|OAUTH|SIGNING[_-]?KEY|DATABASE_URL|REDIS_URL)/i;

export interface KritaCommandResult {
  exitCode: number | null; status?: number | null; signal?: NodeJS.Signals | null;
  stdout: string; stderr: string; timedOut?: boolean; truncated?: boolean;
  errorCode?: string; errorMessage?: string;
}
export interface KritaCommandInvocation {
  command: string; args: string[]; cwd?: string; env: NodeJS.ProcessEnv; timeoutMs: number;
  shell: false; windowsHide: true; platform: NodeJS.Platform; signal?: AbortSignal;
}
export type KritaCommandExecutor = (invocation: KritaCommandInvocation) => KritaCommandResult | Promise<KritaCommandResult>;
export interface KritaRunOptions {
  timeoutMs?: number; cwd?: string; env?: NodeJS.ProcessEnv;
  executor?: KritaCommandExecutor; signal?: AbortSignal; platform?: NodeJS.Platform;
}
export interface KritaCliExportOptions extends KritaRunOptions {
  format?: string; exportSequence?: boolean; sequence?: boolean; exportPdf?: boolean; pdf?: boolean;
}
export interface KritaCliExportResult {
  outputPath: string; format: string; sequence: boolean; pdf: boolean;
  sizeBytes: number; stdout: string; stderr: string; command: string; args: string[];
}
export interface LaunchKritaGuiOptions {
  env?: NodeJS.ProcessEnv; spawnImpl?: typeof spawn; platform?: NodeJS.Platform; cwd?: string;
}
export interface LaunchKritaGuiResult {
  ok: boolean; pid?: number; command?: string; args?: string[]; error?: string;
}
export type BackgroundLaunchMode = "xvfb" | "macos-hidden" | "background";
export interface LaunchKritaBackgroundOptions extends LaunchKritaGuiOptions {
  existsSyncImpl?: (candidatePath: string) => boolean;
  useXvfb?: boolean;
}
export interface LaunchKritaBackgroundResult extends LaunchKritaGuiResult {
  mode?: BackgroundLaunchMode;
  /** Runs `listener` once the spawned child exits (immediately if it already has), after which its PID may be reused. */
  onExit?: (listener: () => void) => void;
}
export class KritaRunnerError extends Error {
  constructor(
    message: string,
    readonly details: { exitCode?: number | null; stdout?: string; stderr?: string; timedOut?: boolean } = {},
  ) {
    super(message);
    this.name = "KritaRunnerError";
  }
}

function createAbortError(signal?: AbortSignal): Error {
  const reason = signal?.reason;
  if (reason instanceof Error && reason.name === "AbortError") return reason;
  const error = new Error(reason instanceof Error && reason.message ? reason.message : "Krita command aborted.");
  error.name = "AbortError";
  return error;
}
function safeKill(child: ChildProcess, signal: NodeJS.Signals = "SIGKILL"): void {
  try { child.kill(signal); } catch { /* already exited */ }
}
function isSafeWindowsAbsolute(value: string): boolean {
  return Boolean(value) && !value.includes("\0") && path.win32.isAbsolute(value)
    && /^(?:[A-Za-z]:[\\/]|[\\/]{2}[^\\/])/.test(value)
    && !value.split(/[\\/]+/).some((segment) => segment === "..");
}
export function resolveTaskkillPath(env: NodeJS.ProcessEnv = process.env): string {
  const raw = env.SystemRoot ?? env.SYSTEMROOT ?? env.windir ?? env.WINDIR;
  const candidate = typeof raw === "string" ? raw.trim() : "";
  return path.win32.join(candidate && isSafeWindowsAbsolute(candidate) ? candidate : "C:\\Windows", "System32", "taskkill.exe");
}
async function killProcessTree(child: ChildProcess, platform: NodeJS.Platform, env: NodeJS.ProcessEnv): Promise<void> {
  if (!child.pid) return;
  if (platform === "win32") {
    const exe = resolveTaskkillPath(env);
    if (isSafeWindowsAbsolute(exe) && existsSync(exe)) {
      let killer: ChildProcess | undefined;
      try {
        killer = spawn(exe, ["/T", "/F", "/PID", String(child.pid)], {
          shell: false, windowsHide: true, stdio: "ignore", env,
        });
        await new Promise<void>((resolve) => {
          let finished = false;
          const finish = (): void => {
            if (finished) return;
            finished = true;
            clearTimeout(timer);
            resolve();
          };
          const timer = setTimeout(() => {
            try { killer?.kill("SIGKILL"); } catch { /* taskkill already gone */ }
            finish();
          }, 2000);
          killer?.once("error", finish);
          killer?.once("exit", finish);
          killer?.once("close", finish);
        });
        if (child.exitCode !== null || child.signalCode !== null) return;
      } catch { /* fall through to direct SIGKILL fallback */ }
    }
  }
  safeKill(child);
}

/** Build a scrubbed environment for Krita CLI/GUI child processes. */
export function buildKritaEnv(platform: NodeJS.Platform = process.platform, baseEnv: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...baseEnv };
  for (const key of Object.keys(env)) {
    if (SECRET_ENV_KEY.test(key)) { delete env[key]; continue; }
    if (platform === "win32" && /^(?:LANG|LC_ALL)$/i.test(key)) delete env[key];
  }
  if (platform === "linux") env.DBUS_SESSION_BUS_ADDRESS = "disabled:";
  return env;
}
/** Force the offscreen QPA plugin on headless Linux to avoid xcb/SIGABRT probes. */
export function applyHeadlessLinuxQtEnv(platform: NodeJS.Platform, env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  if (platform !== "linux" || env.QT_QPA_PLATFORM || env.DISPLAY || env.WAYLAND_DISPLAY) return env;
  return { ...env, QT_QPA_PLATFORM: "offscreen" };
}
function executableOf(binary: KritaBinary | string): { command: string; platform: NodeJS.Platform; flatpak: boolean } {
  const command = typeof binary === "string" ? binary : binary?.executablePath;
  const platform = typeof binary === "string" ? process.platform : (binary?.platform ?? process.platform);
  if (typeof command !== "string" || !command.trim() || command.includes("\0") || command.startsWith("-")) {
    throw new KritaRunnerError(`Invalid Krita executable path: ${String(command)}`);
  }
  const base = path.basename(command.replace(/\\/g, "/")).toLowerCase();
  return { command, platform, flatpak: base === "flatpak" || base === "flatpak.exe" };
}
/** True when launching this binary runs Krita inside a Flatpak PID namespace. */
export function isFlatpakKritaBinary(binary: KritaBinary): boolean {
  if (binary.platform !== "linux") return false;
  return binary.source === "flatpak" || /(?:^|\/)(?:flatpak|org\.kde\.krita)$/.test(binary.executablePath);
}
function assertSafeInputPath(value: string, label: string): string {
  const valid = typeof value === "string" && value.length > 0 && !value.includes("\0")
    && !/[\r\n]/.test(value) && !value.startsWith("-")
    && (path.isAbsolute(value) || path.win32.isAbsolute(value));
  if (!valid) throw new KritaRunnerError(`Invalid ${label} (must be an absolute path without leading '-'): ${String(value)}`);
  return value;
}
function defaultExecutor(invocation: KritaCommandInvocation): Promise<KritaCommandResult> {
  return new Promise((resolve, reject) => {
    const signal = invocation.signal;
    if (signal?.aborted) { reject(createAbortError(signal)); return; }
    let stdout = "", stderr = "", captured = 0, truncated = false, timedOut = false, settled = false;
    let child: ChildProcess, timer: NodeJS.Timeout | undefined;
    try {
      child = spawn(invocation.command, invocation.args, {
        ...(invocation.cwd ? { cwd: invocation.cwd } : {}), env: invocation.env,
        shell: false, windowsHide: true, stdio: ["ignore", "pipe", "pipe"],
      });
    } catch (error) {
      resolve({
        exitCode: null, stdout, stderr,
        errorMessage: error instanceof Error ? error.message : String(error),
      });
      return;
    }
    const settle = (action: () => void): void => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      action();
    };
    const kill = (): void => {
      void killProcessTree(child, invocation.platform, invocation.env).catch(() => safeKill(child));
    };
    const collect = (chunk: Buffer, isError: boolean): void => {
      if (truncated) return;
      const left = MAX_KRITA_OUTPUT_BYTES - captured;
      const part = chunk.length > left ? chunk.subarray(0, Math.max(0, left)) : chunk;
      if (isError) stderr += part.toString("utf8"); else stdout += part.toString("utf8");
      captured += part.length;
      if (part.length < chunk.length) { truncated = true; kill(); }
    };
    function onAbort(): void {
      kill();
      settle(() => reject(createAbortError(signal)));
    }
    timer = setTimeout(() => { timedOut = true; kill(); }, Math.max(100, invocation.timeoutMs));
    signal?.addEventListener("abort", onAbort, { once: true });
    child.stdout?.on("data", (chunk: Buffer) => collect(chunk, false));
    child.stderr?.on("data", (chunk: Buffer) => collect(chunk, true));
    child.on("error", (error: NodeJS.ErrnoException) => settle(() => resolve({
      exitCode: null, stdout, stderr, errorCode: error.code, errorMessage: error.message,
      ...(truncated ? { truncated: true } : {}),
    })));
    child.on("close", (code, signalCode) => settle(() => resolve({
      exitCode: code, signal: signalCode, stdout, stderr, timedOut,
      ...(truncated ? { truncated: true } : {}),
    })));
  });
}
function normalizeResult(result: KritaCommandResult): KritaCommandResult {
  const exitCode = result.exitCode ?? result.status ?? null;
  return {
    exitCode, signal: result.signal ?? null, stdout: result.stdout ?? "", stderr: result.stderr ?? "",
    timedOut: result.timedOut, truncated: result.truncated,
    errorCode: result.errorCode, errorMessage: result.errorMessage,
  };
}
async function invokeExecutor(executor: KritaCommandExecutor, invocation: KritaCommandInvocation): Promise<KritaCommandResult> {
  if (invocation.signal?.aborted) throw createAbortError(invocation.signal);
  try {
    const result = await executor(invocation);
    if (invocation.signal?.aborted) throw createAbortError(invocation.signal);
    return normalizeResult(result);
  } catch (error) {
    if (invocation.signal?.aborted || (error instanceof Error && error.name === "AbortError")) {
      throw createAbortError(invocation.signal);
    }
    if (error instanceof KritaRunnerError) throw error;
    throw new KritaRunnerError(`Krita command executor failed: ${error instanceof Error ? error.message : String(error)}`);
  }
}
function assertCommandSuccess(result: KritaCommandResult, context: string): void {
  if (result.timedOut) throw new KritaRunnerError(`${context} timed out.`, {
    exitCode: result.exitCode, stdout: result.stdout, stderr: result.stderr, timedOut: true,
  });
  if (result.truncated) throw new KritaRunnerError(`${context} output exceeded the 1 MiB capture limit (truncated).`, {
    exitCode: result.exitCode, stdout: result.stdout, stderr: result.stderr,
  });
  if (result.errorMessage || result.errorCode) throw new KritaRunnerError(
    `${context} failed to start: ${result.errorMessage ?? result.errorCode}`,
    { exitCode: result.exitCode, stdout: result.stdout, stderr: result.stderr },
  );
  if (result.exitCode !== 0) throw new KritaRunnerError(
    `${context} exited with code ${result.exitCode ?? "null"}: ${(result.stderr || result.stdout).trim()}`,
    { exitCode: result.exitCode, stdout: result.stdout, stderr: result.stderr },
  );
}
function verifyFreshOutput(outputPath: string, beforeMtimeMs: number | null, startedAtMs: number): number {
  let info;
  try { info = statSync(outputPath); } catch {
    throw new KritaRunnerError(`Expected output file was not created: ${outputPath}`);
  }
  if (!info.isFile()) throw new KritaRunnerError(`Expected output path is not a regular file: ${outputPath}`);
  if (info.size <= 0) throw new KritaRunnerError(`Expected output file is empty: ${outputPath}`);
  if (beforeMtimeMs !== null) {
    if (info.mtimeMs <= beforeMtimeMs) throw new KritaRunnerError(`Output file mtime was not updated: ${outputPath}`);
  } else if (info.mtimeMs < startedAtMs - 1000) {
    throw new KritaRunnerError(`Output file mtime predates the export run: ${outputPath}`);
  }
  return info.size;
}
function resolveExportMode(options: KritaCliExportOptions, outputPath: string): { format: string; sequence: boolean; pdf: boolean } {
  const ext = path.extname(outputPath).toLowerCase().replace(/^\./, "");
  const requested = (options.format ?? "").trim().toLowerCase();
  const sequence = options.exportSequence === true || options.sequence === true
    || requested === "sequence" || requested === "animation_frames_png";
  const pdf = options.exportPdf === true || options.pdf === true || requested === "pdf" || ext === "pdf";
  const normalized = requested === "jpeg" ? "jpg" : requested || ext || "png";
  return { format: pdf ? "pdf" : normalized, sequence, pdf };
}

/** Export a `.kra` or image through Krita's headless CLI and verify a fresh output file. */
export async function exportWithKritaCli(
  binary: KritaBinary | string, inputPath: string, outputPath: string, options: KritaCliExportOptions = {},
): Promise<KritaCliExportResult> {
  assertSafeInputPath(inputPath, "inputPath");
  assertSafeInputPath(outputPath, "outputPath");
  const { command, platform, flatpak } = executableOf(binary);
  const effectivePlatform = options.platform ?? platform;
  const { format, sequence, pdf } = resolveExportMode(options, outputPath);
  const args = [
    ...(flatpak ? ["run", "org.kde.krita"] : []),
    inputPath, "--export", "--export-filename", outputPath,
    ...(sequence ? ["--export-sequence"] : []),
  ];
  const env = applyHeadlessLinuxQtEnv(effectivePlatform, buildKritaEnv(effectivePlatform, { ...process.env, ...(options.env ?? {}) }));
  const invocation: KritaCommandInvocation = {
    command, args, ...(options.cwd ? { cwd: options.cwd } : {}), env,
    timeoutMs: options.timeoutMs ?? DEFAULT_KRITA_EXPORT_TIMEOUT_MS,
    shell: false, windowsHide: true, platform: effectivePlatform,
    ...(options.signal ? { signal: options.signal } : {}),
  };
  if (options.signal?.aborted) throw createAbortError(options.signal);
  let beforeMtimeMs: number | null = null;
  try { beforeMtimeMs = statSync(outputPath).mtimeMs; } catch { beforeMtimeMs = null; }
  const startedAt = Date.now();
  const result = await invokeExecutor(options.executor ?? defaultExecutor, invocation);
  if (options.signal?.aborted) throw createAbortError(options.signal);
  assertCommandSuccess(result, `Krita CLI export (${format})`);
  const sizeBytes = verifyFreshOutput(outputPath, beforeMtimeMs, startedAt);
  return {
    outputPath, format, sequence, pdf, sizeBytes, stdout: result.stdout, stderr: result.stderr, command, args,
  };
}

/** Launch the detached Krita GUI for a file and resolve once the spawn event fires. */
export async function launchKritaGui(
  binary: KritaBinary | string, filePath?: string, options: LaunchKritaGuiOptions = {},
): Promise<LaunchKritaGuiResult> {
  const { command, platform, flatpak } = executableOf(binary);
  const effectivePlatform = options.platform ?? platform;
  const args = [...(flatpak ? ["run", "org.kde.krita"] : [])];
  if (filePath !== undefined) args.push(assertSafeInputPath(filePath, "filePath"));
  const env = buildKritaEnv(effectivePlatform, { ...process.env, ...(options.env ?? {}) });
  const spawnImpl = options.spawnImpl ?? spawn;
  return await new Promise<LaunchKritaGuiResult>((resolve) => {
    let child: ChildProcess;
    try {
      child = spawnImpl(command, args, {
        ...(options.cwd ? { cwd: options.cwd } : {}), env,
        shell: false, windowsHide: true, detached: true, stdio: "ignore",
      });
    } catch (error) {
      resolve({ ok: false, error: error instanceof Error ? error.message : String(error), command, args });
      return;
    }
    if (!child) { resolve({ ok: false, error: "Krita GUI spawn returned no child process.", command, args }); return; }
    const emitter = child as unknown as {
      once?: (event: string, listener: (...args: unknown[]) => void) => void;
      removeListener?: (event: string, listener: (...args: unknown[]) => void) => void;
      unref?: () => void; kill?: () => void;
    };
    const pid = typeof child.pid === "number" ? child.pid : undefined;
    if (typeof emitter.once !== "function") {
      emitter.unref?.();
      resolve(pid !== undefined
        ? { ok: true, pid, command, args }
        : { ok: false, error: "Krita GUI spawn did not report a pid.", command, args });
      return;
    }
    let settled = false, timer: NodeJS.Timeout | undefined;
    const finish = (result: LaunchKritaGuiResult): void => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      emitter.removeListener?.("spawn", onSpawn);
      emitter.removeListener?.("error", onError);
      emitter.unref?.();
      resolve(result);
    };
    function onSpawn(): void {
      const spawnedPid = typeof child.pid === "number" ? child.pid : pid;
      finish({ ok: true, ...(spawnedPid !== undefined ? { pid: spawnedPid } : {}), command, args });
    }
    function onError(error: unknown): void {
      finish({ ok: false, error: error instanceof Error ? error.message : String(error), command, args });
    }
    emitter.once?.("spawn", onSpawn);
    emitter.once?.("error", onError);
    timer = setTimeout(() => {
      emitter.kill?.();
      finish({ ok: false, error: "Timed out waiting for Krita GUI to spawn.", command, args });
    }, 3000);
    if (settled) clearTimeout(timer);
  });
}

/** Locate xvfb-run on Linux so Krita can run completely headlessly without touching the desktop display. */
export function findXvfbRun(
  env: NodeJS.ProcessEnv = process.env,
  existsSyncImpl: (candidatePath: string) => boolean = existsSync,
): string | null {
  const pathEntries = (env.PATH ?? "").split(":").map((entry) => entry.trim()).filter(Boolean);
  const candidates = [
    ...pathEntries.map((dir) => path.posix.join(dir, "xvfb-run")),
    "/usr/bin/xvfb-run",
    "/usr/local/bin/xvfb-run",
  ];
  const seen = new Set<string>();
  for (const candidate of candidates) {
    if (seen.has(candidate)) continue;
    seen.add(candidate);
    try { if (existsSyncImpl(candidate)) return candidate; } catch { /* ignore */ }
  }
  return null;
}

/** Extract the enclosing `.app` bundle path from a macOS Krita executable path. */
export function resolveMacAppBundle(executablePath: string): string | null {
  const match = executablePath.trim().match(/^(.*\.app)\/Contents\/MacOS\/[^/]+$/i);
  return match?.[1] ?? null;
}

/** Launch Krita silently in the background without stealing user focus across Linux, macOS, and Windows. */
export async function launchKritaBackground(
  binary: KritaBinary | string,
  options: LaunchKritaBackgroundOptions = {},
): Promise<LaunchKritaBackgroundResult> {
  const { command: baseCommand, platform, flatpak } = executableOf(binary);
  const effectivePlatform = options.platform ?? platform;
  const existsImpl = options.existsSyncImpl ?? existsSync;
  const mergedInputEnv: NodeJS.ProcessEnv = { ...process.env, ...(options.env ?? {}), OC_KRITA_BACKGROUND: "1" };
  let env = buildKritaEnv(effectivePlatform, mergedInputEnv);
  let command = baseCommand;
  let args: string[] = [...(flatpak ? ["run", "org.kde.krita"] : []), "--nosplash"];
  let mode: BackgroundLaunchMode = "background";

  if (effectivePlatform === "linux" && options.useXvfb !== false) {
    const xvfb = findXvfbRun(mergedInputEnv, existsImpl);
    if (xvfb) {
      command = xvfb;
      args = ["-a", "-s", "-screen 0 1280x800x24", baseCommand, ...(flatpak ? ["run", "org.kde.krita"] : []), "--nosplash"];
      env = { ...env, QT_QPA_PLATFORM: "xcb" };
      mode = "xvfb";
    }
  } else if (effectivePlatform === "darwin") {
    const appBundle = resolveMacAppBundle(baseCommand);
    if (appBundle && existsImpl("/usr/bin/open")) {
      command = "/usr/bin/open";
      args = ["-g", "-j", "-a", appBundle, "--env", "OC_KRITA_BACKGROUND=1", "--args", "--nosplash"];
      mode = "macos-hidden";
    }
  }

  const spawnImpl = options.spawnImpl ?? spawn;
  return await new Promise<LaunchKritaBackgroundResult>((resolve) => {
    let child: ChildProcess;
    try {
      child = spawnImpl(command, args, {
        ...(options.cwd ? { cwd: options.cwd } : {}), env,
        shell: false, windowsHide: true, detached: true, stdio: "ignore",
      });
    } catch (error) {
      resolve({ ok: false, error: error instanceof Error ? error.message : String(error), command, args, mode });
      return;
    }
    if (!child) { resolve({ ok: false, error: "Background Krita spawn returned no child process.", command, args, mode }); return; }
    const emitter = child as unknown as {
      once?: (event: string, listener: (...args: unknown[]) => void) => void;
      removeListener?: (event: string, listener: (...args: unknown[]) => void) => void;
      unref?: () => void; kill?: () => void;
    };
    const pid = typeof child.pid === "number" ? child.pid : undefined;
    if (typeof emitter.once !== "function") {
      emitter.unref?.();
      resolve(pid !== undefined
        ? { ok: true, pid, command, args, mode }
        : { ok: false, error: "Background Krita spawn did not report a pid.", command, args, mode });
      return;
    }
    let exited = false;
    const exitListeners: Array<() => void> = [];
    emitter.once("exit", () => {
      exited = true;
      for (const listener of exitListeners.splice(0)) listener();
    });
    const onExit = (listener: () => void): void => {
      if (exited) listener(); else exitListeners.push(listener);
    };
    let settled = false, timer: NodeJS.Timeout | undefined;
    const finish = (result: LaunchKritaBackgroundResult): void => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      emitter.removeListener?.("spawn", onSpawn);
      emitter.removeListener?.("error", onError);
      emitter.unref?.();
      resolve(result);
    };
    function onSpawn(): void {
      const spawnedPid = typeof child.pid === "number" ? child.pid : pid;
      finish({ ok: true, ...(spawnedPid !== undefined ? { pid: spawnedPid } : {}), command, args, mode, onExit });
    }
    function onError(error: unknown): void {
      finish({ ok: false, error: error instanceof Error ? error.message : String(error), command, args, mode });
    }
    emitter.once?.("spawn", onSpawn);
    emitter.once?.("error", onError);
    timer = setTimeout(() => {
      emitter.kill?.();
      finish({ ok: false, error: "Timed out waiting for background Krita to spawn.", command, args, mode });
    }, 3000);
    if (settled) clearTimeout(timer);
  });
}

export const DEFAULT_BACKGROUND_STOP_GRACE_MS = 250;

function sleepBlocking(ms: number): void {
  if (ms <= 0) return;
  try {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  } catch {
    const end = Date.now() + ms;
    while (Date.now() < end) { /* bounded fallback when SharedArrayBuffer is unavailable */ }
  }
}

/** Safely terminate only the background Krita PID(s) managed by oc-krita. */
export function stopBackgroundKrita(
  pids: { launcherPid?: number; bridgePid?: number },
  options: {
    platform?: NodeJS.Platform; env?: NodeJS.ProcessEnv; spawnImpl?: typeof spawn; killImpl?: typeof process.kill;
    graceMs?: number; sleepImpl?: (ms: number) => void;
  } = {},
): void {
  const effectivePlatform = options.platform ?? process.platform;
  const targets = [pids.bridgePid, pids.launcherPid]
    .filter((value): value is number => typeof value === "number" && Number.isInteger(value) && value > 1 && value !== process.pid);
  const unique = [...new Set(targets)];
  if (!unique.length) return;
  if (effectivePlatform === "win32") {
    const exe = resolveTaskkillPath(options.env ?? process.env);
    const spawnImpl = options.spawnImpl ?? spawn;
    for (const pid of unique) {
      try {
        const killer = spawnImpl(exe, ["/T", "/F", "/PID", String(pid)], { shell: false, windowsHide: true, stdio: "ignore", detached: true });
        killer.on?.("error", () => { /* ignore */ });
        killer.unref?.();
      } catch { /* ignore */ }
    }
    return;
  }
  const killImpl = options.killImpl ?? process.kill.bind(process);
  const validLauncherPid = typeof pids.launcherPid === "number" && Number.isInteger(pids.launcherPid) && pids.launcherPid > 1 && pids.launcherPid !== process.pid ? pids.launcherPid : null;
  const groupPid = validLauncherPid !== null ? -validLauncherPid : null;
  if (groupPid !== null) {
    try { killImpl(groupPid, "SIGTERM"); } catch { /* group may already be gone */ }
  }
  for (const pid of unique) {
    try { killImpl(pid, "SIGTERM"); } catch { /* already exited */ }
  }
  const isAlive = (pid: number): boolean => {
    try { killImpl(pid, 0); return true; } catch (error) {
      return (error as NodeJS.ErrnoException | undefined)?.code === "EPERM";
    }
  };
  const anyAlive = (): boolean => (groupPid !== null && isAlive(groupPid)) || unique.some((pid) => isAlive(pid));
  const graceMs = Math.max(0, options.graceMs ?? DEFAULT_BACKGROUND_STOP_GRACE_MS);
  const sleepImpl = options.sleepImpl ?? sleepBlocking;
  const deadline = Date.now() + graceMs;
  while (anyAlive()) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) break;
    sleepImpl(Math.min(25, remaining));
  }
  if (!anyAlive()) return;
  if (groupPid !== null && isAlive(groupPid)) {
    try { killImpl(groupPid, "SIGKILL"); } catch { /* group may already be gone */ }
  }
  for (const pid of unique) {
    if (!isAlive(pid)) continue;
    try { killImpl(pid, "SIGKILL"); } catch { /* already exited */ }
  }
}
