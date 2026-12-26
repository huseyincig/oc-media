/** Headless batch execution and GUI launch for oc-gimp (zero runtime dependencies). */
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { StringDecoder } from "node:string_decoder";
import type { GimpBatchJob, GimpBinary, GimpJobResult, JsonObject } from "./types.js";
import { buildGimpPythonScript } from "./gimp-python-gen.js";
import { killProcessGroup, trackProcessGroup } from "./process-tree.js";

export interface GimpCommandInvocation {
  command: string; args: string[]; cwd?: string; env: NodeJS.ProcessEnv; timeoutMs: number;
  shell: false; windowsHide: true; platform: NodeJS.Platform; signal?: AbortSignal; stdin: string; input?: string;
}
export interface GimpCommandResult {
  exitCode: number | null; signal?: NodeJS.Signals | null; stdout: string; stderr: string;
  timedOut?: boolean; truncated?: boolean; errorCode?: string; errorMessage?: string;
}
export type GimpCommandExecutor = (invocation: GimpCommandInvocation) => GimpCommandResult | Promise<GimpCommandResult>;
export interface GimpRunOptions { timeoutMs?: number; cwd?: string; env?: NodeJS.ProcessEnv; executor?: GimpCommandExecutor; signal?: AbortSignal; script?: string; }
export interface LaunchGimpGuiOptions { filePath?: string; path?: string; args?: string[]; env?: NodeJS.ProcessEnv; spawnImpl?: typeof spawn; }
export interface LaunchGimpGuiResult { ok: boolean; pid?: number; error?: string; command?: string; args?: string[]; }
export interface GimpRunnerErrorDetails { exitCode?: number | null; stdout?: string; stderr?: string; timedOut?: boolean; resultPath?: string; }
export class GimpRunnerError extends Error {
  constructor(message: string, readonly details: GimpRunnerErrorDetails = {}) {
    super(message);
    this.name = "GimpRunnerError";
  }
}
export const SECRET_ENV_KEY = /(?:TOKEN|SECRET|API_?KEY|PASS(?:WORD|WD)?|_PWD\b|PRIVATE_KEY|CREDENTIAL|AUTH|ACCESS_?KEY|SESSION|COOKIE|DATABASE_URL|REDIS_URL)/i;
const MAX_OUTPUT_BYTES = 1024 * 1024;
const BATCH_ARGS = ["-i", "--quit", "--batch-interpreter=python-fu-eval", "-b", "-"];
const ACTION_NAMES = new Set(["create", "open", "inspect", "edit_batch", "mask_ops", "selection_ops", "color_grade", "filter_ops", "render_preview", "export"]);

function safeKill(child: ChildProcess, signal: NodeJS.Signals = "SIGKILL"): void { try { child.kill(signal); } catch { /* gone */ } }
function createAbortError(signal?: AbortSignal): Error {
  const reason = signal?.reason;
  if (reason instanceof Error && reason.name === "AbortError") return reason;
  const error = new Error(reason instanceof Error && reason.message ? reason.message : "GIMP command aborted.");
  error.name = "AbortError";
  return error;
}
function isSafeWindowsAbsolute(value: string): boolean {
  return Boolean(value) && !value.includes("\0") && path.win32.isAbsolute(value)
    && /^(?:[A-Za-z]:[\\/]|[\\/]{2}[^\\/])/.test(value)
    && !value.split(/[\\/]+/).some((segment) => segment === "..");
}
function assertSafeFilePath(filePath: string, label: string): string {
  const valid = typeof filePath === "string" && filePath.length > 0 && !filePath.includes("\0") && !filePath.startsWith("-")
    && (path.isAbsolute(filePath) || path.win32.isAbsolute(filePath));
  if (!valid) throw new GimpRunnerError(`Invalid ${label} (must be an absolute path without leading '-'): ${String(filePath)}`);
  return filePath;
}

export function buildGimpEnv(
  platform: NodeJS.Platform, baseEnv: NodeJS.ProcessEnv = process.env, extraEnv: NodeJS.ProcessEnv = {},
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...baseEnv, ...extraEnv };
  for (const key of Object.keys(env)) {
    if (SECRET_ENV_KEY.test(key)) { delete env[key]; continue; }
    if (platform === "win32" && /^(?:LANG|LC_ALL)$/i.test(key)) delete env[key];
  }
  if (platform === "linux") env.DBUS_SESSION_BUS_ADDRESS = "disabled:";
  return env;
}
export function resolveTaskkillPath(env: NodeJS.ProcessEnv = process.env): string {
  const raw = env.SystemRoot ?? env.SYSTEMROOT ?? env.windir ?? env.WINDIR;
  const candidate = typeof raw === "string" ? raw.trim() : "";
  return path.win32.join(candidate && isSafeWindowsAbsolute(candidate) ? candidate : "C:\\Windows", "System32", "taskkill.exe");
}
function killProcessTree(child: ChildProcess, platform: NodeJS.Platform, env: NodeJS.ProcessEnv): void {
  if (!child.pid) return;
  if (platform === "win32") {
    const exe = resolveTaskkillPath(env);
    if (isSafeWindowsAbsolute(exe) && existsSync(exe)) {
      try {
        const killer = spawn(exe, ["/T", "/F", "/PID", String(child.pid)], { shell: false, windowsHide: true, stdio: "ignore", env });
        let settled = false, timer: NodeJS.Timeout | undefined;
        const fallback = (): void => {
          if (settled) return;
          settled = true;
          if (timer) clearTimeout(timer);
          safeKill(child);
        };
        timer = setTimeout(fallback, 2000);
        timer.unref?.();
        killer.once("error", fallback);
        killer.once("close", (code) => {
          if (settled) return;
          settled = true;
          if (timer) clearTimeout(timer);
          if (code !== 0) safeKill(child);
        });
        return;
      } catch { /* fall through */ }
    }
  } else if (killProcessGroup(child, "SIGKILL")) return;
  safeKill(child);
}

function defaultExecutor(inv: GimpCommandInvocation): Promise<GimpCommandResult> {
  return new Promise((resolve, reject) => {
    const signal = inv.signal;
    if (signal?.aborted) return reject(createAbortError(signal));
    let stdout = "", stderr = "", bytes = 0, truncated = false, timedOut = false, settled = false;
    let child: ChildProcess, timer: NodeJS.Timeout | undefined;
    const detached = process.platform !== "win32" && inv.platform !== "win32";
    try {
      child = spawn(inv.command, inv.args, {
        cwd: inv.cwd, env: inv.env, shell: false, windowsHide: true, stdio: ["pipe", "pipe", "pipe"],
        ...(detached ? { detached } : {}),
      });
      if (detached) trackProcessGroup(child, { sweepOnExit: true });
    } catch (error) {
      resolve({ exitCode: null, stdout, stderr, errorMessage: error instanceof Error ? error.message : String(error) });
      return;
    }
    const settle = (result: GimpCommandResult, failure?: Error): void => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      if (failure) reject(failure); else resolve(result);
    };
    const kill = (): void => { killProcessTree(child, inv.platform, inv.env); };
    const outDecoder = new StringDecoder("utf8"), errDecoder = new StringDecoder("utf8");
    const collect = (chunk: Buffer, isErr: boolean): void => {
      if (truncated) return;
      const left = MAX_OUTPUT_BYTES - bytes;
      const part = chunk.length > left ? chunk.subarray(0, Math.max(0, left)) : chunk;
      if (isErr) stderr += errDecoder.write(part); else stdout += outDecoder.write(part);
      bytes += part.length;
      if (part.length < chunk.length) { truncated = true; kill(); }
    };
    function onAbort(): void { kill(); settle({ exitCode: null, stdout, stderr }, createAbortError(signal)); }
    timer = setTimeout(() => { timedOut = true; kill(); }, Math.max(100, inv.timeoutMs));
    signal?.addEventListener("abort", onAbort, { once: true });
    child.stdout?.on("data", (chunk: Buffer) => collect(chunk, false));
    child.stderr?.on("data", (chunk: Buffer) => collect(chunk, true));
    child.on("error", (error: NodeJS.ErrnoException) => settle({
      exitCode: null, stdout, stderr, errorCode: error.code, errorMessage: error.message, ...(truncated ? { truncated: true } : {}),
    }));
    child.on("close", (code, signalCode) => {
      // A character cut by the byte cap is dropped rather than flushed as U+FFFD.
      if (!truncated) { stdout += outDecoder.end(); stderr += errDecoder.end(); }
      settle({ exitCode: code, signal: signalCode, stdout, stderr, timedOut, ...(truncated ? { truncated: true } : {}) });
    });
    try {
      child.stdin?.on("error", () => { /* ignore EPIPE when child exits early */ });
      child.stdin?.end(inv.stdin ?? "");
    } catch { /* stdin may be closed */ }
  });
}

export function buildGimpBatchArgs(binary: GimpBinary): string[] {
  if (binary.source === "flatpak") {
    if (binary.flatpakPrefix && binary.flatpakPrefix.length > 0) return [...binary.flatpakPrefix, ...BATCH_ARGS];
    const major = binary.versionParts?.major ?? 3, minor = binary.versionParts?.minor ?? 0;
    return ["run", `--command=gimp-console-${major}.${minor}`, "org.gimp.GIMP", ...BATCH_ARGS];
  }
  return [...BATCH_ARGS];
}
export const buildGimpCommandArgs = buildGimpBatchArgs;

export async function verifyFreshOutput(outputPath: string, beforeMtimeMs: number | null, startedAtMs: number): Promise<number> {
  let info;
  try { info = await stat(outputPath); } catch { throw new GimpRunnerError(`Expected output file was not created: ${outputPath}`); }
  if (!info.isFile()) throw new GimpRunnerError(`Expected output path is not a regular file: ${outputPath}`);
  if (info.size <= 0) throw new GimpRunnerError(`Expected output file is empty: ${outputPath}`);
  if (beforeMtimeMs !== null) {
    if (info.mtimeMs <= beforeMtimeMs) throw new GimpRunnerError(`Output file mtime was not updated: ${outputPath}`);
  } else if (info.mtimeMs < startedAtMs - 1000) throw new GimpRunnerError(`Output file mtime predates the run: ${outputPath}`);
  return info.size;
}
function isJsonObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
export function parseGimpJobResult(raw: string, stdout = "", stderr = ""): GimpJobResult {
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch (error) {
    throw new GimpRunnerError(`GIMP returned invalid JSON result: ${error instanceof Error ? error.message : String(error)}`, { stdout, stderr });
  }
  if (!isJsonObject(parsed)) throw new GimpRunnerError("GIMP result JSON must be an object.", { stdout, stderr });
  const ok = parsed.ok === true, result: GimpJobResult = { ok, stdout, stderr };
  if (isJsonObject(parsed.data)) result.data = parsed.data;
  if (typeof parsed.error === "string" && parsed.error.length > 0) result.error = parsed.error;
  else if (!ok) result.error = "GIMP job failed without an error message.";
  if (!ok && typeof parsed.failedStep === "string" && parsed.failedStep.length > 0) {
    result.error = `${result.error ?? "GIMP job failed."} (failed step: ${parsed.failedStep})`;
  }
  return result;
}
function validateJob(job: GimpBatchJob): void {
  if (!job || typeof job !== "object") throw new GimpRunnerError("GimpBatchJob is required.");
  if (typeof job.action !== "string" || !ACTION_NAMES.has(job.action)) throw new GimpRunnerError(`Unsupported GIMP action: ${String(job.action)}`);
  if (typeof job.workingXcfPath !== "string" || !job.workingXcfPath.trim() || job.workingXcfPath.includes("\0")) {
    throw new GimpRunnerError("GimpBatchJob.workingXcfPath must be a non-empty path without NUL bytes.");
  }
  if (job.params !== undefined && (typeof job.params !== "object" || job.params === null || Array.isArray(job.params))) {
    throw new GimpRunnerError("GimpBatchJob.params must be an object.");
  }
}
async function invokeExecutor(executor: GimpCommandExecutor, invocation: GimpCommandInvocation): Promise<GimpCommandResult> {
  try {
    const result = await executor(invocation);
    return {
      exitCode: result.exitCode ?? null, signal: result.signal ?? null, stdout: result.stdout ?? "", stderr: result.stderr ?? "",
      timedOut: result.timedOut, errorCode: result.errorCode, errorMessage: result.errorMessage,
      ...(result.truncated ? { truncated: true } : {}),
    };
  } catch (error) {
    if (invocation.signal?.aborted || (error instanceof Error && error.name === "AbortError")) throw createAbortError(invocation.signal);
    return { exitCode: null, stdout: "", stderr: "", errorMessage: error instanceof Error ? error.message : String(error) };
  }
}

export async function runGimpJob(binary: GimpBinary, job: GimpBatchJob, options: GimpRunOptions = {}): Promise<GimpJobResult> {
  if (options.signal?.aborted) throw createAbortError(options.signal);
  if (!binary || typeof binary.cliPath !== "string" || !binary.cliPath) throw new GimpRunnerError("A detected GIMP binary with cliPath is required.");
  validateJob(job);
  const platform = binary.platform ?? process.platform;
  const normalizedJob: GimpBatchJob = { ...job, params: job.params ?? {} };
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "oc-gimp-"));
  const jobFile = path.join(tempDir, "job.json"), resultFile = path.join(tempDir, "result.json");
  try {
    await writeFile(jobFile, JSON.stringify(normalizedJob), { encoding: "utf8", mode: 0o600 });
    const env = buildGimpEnv(platform, { ...process.env, ...(options.env ?? {}) }, {
      OC_GIMP_JOB_FILE: jobFile, OC_GIMP_RESULT_FILE: resultFile,
    });
    const script = options.script ?? buildGimpPythonScript();
    const invocation: GimpCommandInvocation = {
      command: binary.cliPath, args: buildGimpBatchArgs(binary), ...(options.cwd ? { cwd: options.cwd } : {}),
      env, timeoutMs: options.timeoutMs ?? 120000, shell: false, windowsHide: true, platform,
      stdin: script, input: script, ...(options.signal ? { signal: options.signal } : {}),
    };
    const startedAt = Date.now();
    const execution = await invokeExecutor(options.executor ?? defaultExecutor, invocation);
    if (options.signal?.aborted) throw createAbortError(options.signal);
    if (execution.timedOut) {
      throw new GimpRunnerError("GIMP batch command timed out.", { exitCode: execution.exitCode, stdout: execution.stdout, stderr: execution.stderr, timedOut: true, resultPath: resultFile });
    }
    if (execution.truncated) {
      throw new GimpRunnerError("GIMP batch output exceeded the 1 MiB capture limit (truncated).", { exitCode: execution.exitCode, stdout: execution.stdout, stderr: execution.stderr, resultPath: resultFile });
    }
    if (execution.errorMessage || execution.errorCode) {
      throw new GimpRunnerError(`GIMP failed to start: ${execution.errorMessage ?? execution.errorCode}`, { exitCode: execution.exitCode, stdout: execution.stdout, stderr: execution.stderr, resultPath: resultFile });
    }
    try {
      await verifyFreshOutput(resultFile, null, startedAt);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new GimpRunnerError(`GIMP did not produce a fresh result file: ${message}${execution.exitCode !== 0 ? ` (exit code ${execution.exitCode ?? "null"}: ${(execution.stderr || execution.stdout).trim()})` : ""}`, {
        exitCode: execution.exitCode, stdout: execution.stdout, stderr: execution.stderr, timedOut: execution.timedOut, resultPath: resultFile,
      });
    }
    const raw = await readFile(resultFile, "utf8");
    return parseGimpJobResult(raw, execution.stdout, execution.stderr);
  } finally {
    await rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

export async function launchGimpGui(
  binary: GimpBinary,
  filePathOrOptions: string | LaunchGimpGuiOptions = {}, maybeOptions: LaunchGimpGuiOptions = {},
): Promise<LaunchGimpGuiResult> {
  if (!binary || typeof binary.guiPath !== "string" || !binary.guiPath) {
    return { ok: false, error: "A detected GIMP binary with guiPath is required." };
  }
  const options: LaunchGimpGuiOptions = typeof filePathOrOptions === "string"
    ? { ...maybeOptions, filePath: filePathOrOptions } : filePathOrOptions;
  const platform = binary.platform ?? process.platform;
  const filePath = options.filePath ?? options.path;
  let checkedPath: string | undefined;
  try { checkedPath = filePath ? assertSafeFilePath(filePath, "filePath") : undefined; } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error), command: binary.guiPath, args: [] };
  }
  let args = [...(options.args ?? []), ...(checkedPath ? [checkedPath] : [])];
  if (binary.source === "flatpak") args = ["run", "org.gimp.GIMP", ...args];
  const command = binary.guiPath, env = buildGimpEnv(platform, { ...process.env, ...(options.env ?? {}) });
  const spawnImpl = options.spawnImpl ?? spawn;
  return new Promise((resolve) => {
    let child: ChildProcess;
    try {
      child = spawnImpl(command, args, { shell: false, windowsHide: true, detached: true, stdio: "ignore", env });
    } catch (error) {
      resolve({ ok: false, error: error instanceof Error ? error.message : String(error), command, args });
      return;
    }
    if (!child) { resolve({ ok: false, error: "GIMP GUI spawn returned no child process.", command, args }); return; }
    const emitter = child as unknown as {
      once?: (event: string, listener: (...args: unknown[]) => void) => void;
      removeListener?: (event: string, listener: (...args: unknown[]) => void) => void;
      unref?: () => void; kill?: () => void;
    };
    const pid = typeof child.pid === "number" ? child.pid : undefined;
    if (typeof emitter.once !== "function") {
      emitter.unref?.();
      resolve(pid !== undefined ? { ok: true, pid, command, args } : { ok: false, error: "GIMP GUI spawn did not report a pid.", command, args });
      return;
    }
    let settled = false, timer: NodeJS.Timeout | undefined;
    const finish = (result: LaunchGimpGuiResult): void => {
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
      finish(spawnedPid !== undefined ? { ok: true, pid: spawnedPid, command, args } : { ok: true, command, args });
    }
    function onError(error: unknown): void { finish({ ok: false, error: error instanceof Error ? error.message : String(error), command, args }); }
    emitter.once?.("spawn", onSpawn);
    emitter.once?.("error", onError);
    timer = setTimeout(() => { emitter.kill?.(); finish({ ok: false, error: "Timed out waiting for GIMP GUI to spawn.", command, args }); }, 3000);
  });
}
