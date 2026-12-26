/** Headless batch execution and GUI launch for oc-gimp (zero runtime dependencies). */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { StringDecoder } from "node:string_decoder";
import { buildGimpPythonScript } from "./gimp-python-gen.js";
import { killProcessGroup, trackProcessGroup } from "./process-tree.js";
export class GimpRunnerError extends Error {
    details;
    constructor(message, details = {}) {
        super(message);
        this.details = details;
        this.name = "GimpRunnerError";
    }
}
export const SECRET_ENV_KEY = /(?:TOKEN|SECRET|API_?KEY|PASS(?:WORD|WD)?|_PWD\b|PRIVATE_KEY|CREDENTIAL|AUTH|ACCESS_?KEY|SESSION|COOKIE|DATABASE_URL|REDIS_URL)/i;
const MAX_OUTPUT_BYTES = 1024 * 1024;
const BATCH_ARGS = ["-i", "--quit", "--batch-interpreter=python-fu-eval", "-b", "-"];
const ACTION_NAMES = new Set(["create", "open", "inspect", "edit_batch", "mask_ops", "selection_ops", "color_grade", "filter_ops", "render_preview", "export"]);
function safeKill(child, signal = "SIGKILL") { try {
    child.kill(signal);
}
catch { /* gone */ } }
function createAbortError(signal) {
    const reason = signal?.reason;
    if (reason instanceof Error && reason.name === "AbortError")
        return reason;
    const error = new Error(reason instanceof Error && reason.message ? reason.message : "GIMP command aborted.");
    error.name = "AbortError";
    return error;
}
function isSafeWindowsAbsolute(value) {
    return Boolean(value) && !value.includes("\0") && path.win32.isAbsolute(value)
        && /^(?:[A-Za-z]:[\\/]|[\\/]{2}[^\\/])/.test(value)
        && !value.split(/[\\/]+/).some((segment) => segment === "..");
}
function assertSafeFilePath(filePath, label) {
    const valid = typeof filePath === "string" && filePath.length > 0 && !filePath.includes("\0") && !filePath.startsWith("-")
        && (path.isAbsolute(filePath) || path.win32.isAbsolute(filePath));
    if (!valid)
        throw new GimpRunnerError(`Invalid ${label} (must be an absolute path without leading '-'): ${String(filePath)}`);
    return filePath;
}
export function buildGimpEnv(platform, baseEnv = process.env, extraEnv = {}) {
    const env = { ...baseEnv, ...extraEnv };
    for (const key of Object.keys(env)) {
        if (SECRET_ENV_KEY.test(key)) {
            delete env[key];
            continue;
        }
        if (platform === "win32" && /^(?:LANG|LC_ALL)$/i.test(key))
            delete env[key];
    }
    if (platform === "linux")
        env.DBUS_SESSION_BUS_ADDRESS = "disabled:";
    return env;
}
export function resolveTaskkillPath(env = process.env) {
    const raw = env.SystemRoot ?? env.SYSTEMROOT ?? env.windir ?? env.WINDIR;
    const candidate = typeof raw === "string" ? raw.trim() : "";
    return path.win32.join(candidate && isSafeWindowsAbsolute(candidate) ? candidate : "C:\\Windows", "System32", "taskkill.exe");
}
function killProcessTree(child, platform, env) {
    if (!child.pid)
        return;
    if (platform === "win32") {
        const exe = resolveTaskkillPath(env);
        if (isSafeWindowsAbsolute(exe) && existsSync(exe)) {
            try {
                const killer = spawn(exe, ["/T", "/F", "/PID", String(child.pid)], { shell: false, windowsHide: true, stdio: "ignore", env });
                let settled = false, timer;
                const fallback = () => {
                    if (settled)
                        return;
                    settled = true;
                    if (timer)
                        clearTimeout(timer);
                    safeKill(child);
                };
                timer = setTimeout(fallback, 2000);
                timer.unref?.();
                killer.once("error", fallback);
                killer.once("close", (code) => {
                    if (settled)
                        return;
                    settled = true;
                    if (timer)
                        clearTimeout(timer);
                    if (code !== 0)
                        safeKill(child);
                });
                return;
            }
            catch { /* fall through */ }
        }
    }
    else if (killProcessGroup(child, "SIGKILL"))
        return;
    safeKill(child);
}
function defaultExecutor(inv) {
    return new Promise((resolve, reject) => {
        const signal = inv.signal;
        if (signal?.aborted)
            return reject(createAbortError(signal));
        let stdout = "", stderr = "", bytes = 0, truncated = false, timedOut = false, settled = false;
        let child, timer;
        const detached = process.platform !== "win32" && inv.platform !== "win32";
        try {
            child = spawn(inv.command, inv.args, {
                cwd: inv.cwd, env: inv.env, shell: false, windowsHide: true, stdio: ["pipe", "pipe", "pipe"],
                ...(detached ? { detached } : {}),
            });
            if (detached)
                trackProcessGroup(child, { sweepOnExit: true });
        }
        catch (error) {
            resolve({ exitCode: null, stdout, stderr, errorMessage: error instanceof Error ? error.message : String(error) });
            return;
        }
        const settle = (result, failure) => {
            if (settled)
                return;
            settled = true;
            if (timer)
                clearTimeout(timer);
            signal?.removeEventListener("abort", onAbort);
            if (failure)
                reject(failure);
            else
                resolve(result);
        };
        const kill = () => { killProcessTree(child, inv.platform, inv.env); };
        const outDecoder = new StringDecoder("utf8"), errDecoder = new StringDecoder("utf8");
        const collect = (chunk, isErr) => {
            if (truncated)
                return;
            const left = MAX_OUTPUT_BYTES - bytes;
            const part = chunk.length > left ? chunk.subarray(0, Math.max(0, left)) : chunk;
            if (isErr)
                stderr += errDecoder.write(part);
            else
                stdout += outDecoder.write(part);
            bytes += part.length;
            if (part.length < chunk.length) {
                truncated = true;
                kill();
            }
        };
        function onAbort() { kill(); settle({ exitCode: null, stdout, stderr }, createAbortError(signal)); }
        timer = setTimeout(() => { timedOut = true; kill(); }, Math.max(100, inv.timeoutMs));
        signal?.addEventListener("abort", onAbort, { once: true });
        child.stdout?.on("data", (chunk) => collect(chunk, false));
        child.stderr?.on("data", (chunk) => collect(chunk, true));
        child.on("error", (error) => settle({
            exitCode: null, stdout, stderr, errorCode: error.code, errorMessage: error.message, ...(truncated ? { truncated: true } : {}),
        }));
        child.on("close", (code, signalCode) => {
            // A character cut by the byte cap is dropped rather than flushed as U+FFFD.
            if (!truncated) {
                stdout += outDecoder.end();
                stderr += errDecoder.end();
            }
            settle({ exitCode: code, signal: signalCode, stdout, stderr, timedOut, ...(truncated ? { truncated: true } : {}) });
        });
        try {
            child.stdin?.on("error", () => { });
            child.stdin?.end(inv.stdin ?? "");
        }
        catch { /* stdin may be closed */ }
    });
}
export function buildGimpBatchArgs(binary) {
    if (binary.source === "flatpak") {
        if (binary.flatpakPrefix && binary.flatpakPrefix.length > 0)
            return [...binary.flatpakPrefix, ...BATCH_ARGS];
        const major = binary.versionParts?.major ?? 3, minor = binary.versionParts?.minor ?? 0;
        return ["run", `--command=gimp-console-${major}.${minor}`, "org.gimp.GIMP", ...BATCH_ARGS];
    }
    return [...BATCH_ARGS];
}
export const buildGimpCommandArgs = buildGimpBatchArgs;
export async function verifyFreshOutput(outputPath, beforeMtimeMs, startedAtMs) {
    let info;
    try {
        info = await stat(outputPath);
    }
    catch {
        throw new GimpRunnerError(`Expected output file was not created: ${outputPath}`);
    }
    if (!info.isFile())
        throw new GimpRunnerError(`Expected output path is not a regular file: ${outputPath}`);
    if (info.size <= 0)
        throw new GimpRunnerError(`Expected output file is empty: ${outputPath}`);
    if (beforeMtimeMs !== null) {
        if (info.mtimeMs <= beforeMtimeMs)
            throw new GimpRunnerError(`Output file mtime was not updated: ${outputPath}`);
    }
    else if (info.mtimeMs < startedAtMs - 1000)
        throw new GimpRunnerError(`Output file mtime predates the run: ${outputPath}`);
    return info.size;
}
function isJsonObject(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}
export function parseGimpJobResult(raw, stdout = "", stderr = "") {
    let parsed;
    try {
        parsed = JSON.parse(raw);
    }
    catch (error) {
        throw new GimpRunnerError(`GIMP returned invalid JSON result: ${error instanceof Error ? error.message : String(error)}`, { stdout, stderr });
    }
    if (!isJsonObject(parsed))
        throw new GimpRunnerError("GIMP result JSON must be an object.", { stdout, stderr });
    const ok = parsed.ok === true, result = { ok, stdout, stderr };
    if (isJsonObject(parsed.data))
        result.data = parsed.data;
    if (typeof parsed.error === "string" && parsed.error.length > 0)
        result.error = parsed.error;
    else if (!ok)
        result.error = "GIMP job failed without an error message.";
    if (!ok && typeof parsed.failedStep === "string" && parsed.failedStep.length > 0) {
        result.error = `${result.error ?? "GIMP job failed."} (failed step: ${parsed.failedStep})`;
    }
    return result;
}
function validateJob(job) {
    if (!job || typeof job !== "object")
        throw new GimpRunnerError("GimpBatchJob is required.");
    if (typeof job.action !== "string" || !ACTION_NAMES.has(job.action))
        throw new GimpRunnerError(`Unsupported GIMP action: ${String(job.action)}`);
    if (typeof job.workingXcfPath !== "string" || !job.workingXcfPath.trim() || job.workingXcfPath.includes("\0")) {
        throw new GimpRunnerError("GimpBatchJob.workingXcfPath must be a non-empty path without NUL bytes.");
    }
    if (job.params !== undefined && (typeof job.params !== "object" || job.params === null || Array.isArray(job.params))) {
        throw new GimpRunnerError("GimpBatchJob.params must be an object.");
    }
}
async function invokeExecutor(executor, invocation) {
    try {
        const result = await executor(invocation);
        return {
            exitCode: result.exitCode ?? null, signal: result.signal ?? null, stdout: result.stdout ?? "", stderr: result.stderr ?? "",
            timedOut: result.timedOut, errorCode: result.errorCode, errorMessage: result.errorMessage,
            ...(result.truncated ? { truncated: true } : {}),
        };
    }
    catch (error) {
        if (invocation.signal?.aborted || (error instanceof Error && error.name === "AbortError"))
            throw createAbortError(invocation.signal);
        return { exitCode: null, stdout: "", stderr: "", errorMessage: error instanceof Error ? error.message : String(error) };
    }
}
export async function runGimpJob(binary, job, options = {}) {
    if (options.signal?.aborted)
        throw createAbortError(options.signal);
    if (!binary || typeof binary.cliPath !== "string" || !binary.cliPath)
        throw new GimpRunnerError("A detected GIMP binary with cliPath is required.");
    validateJob(job);
    const platform = binary.platform ?? process.platform;
    const normalizedJob = { ...job, params: job.params ?? {} };
    const tempDir = await mkdtemp(path.join(os.tmpdir(), "oc-gimp-"));
    const jobFile = path.join(tempDir, "job.json"), resultFile = path.join(tempDir, "result.json");
    try {
        await writeFile(jobFile, JSON.stringify(normalizedJob), { encoding: "utf8", mode: 0o600 });
        const env = buildGimpEnv(platform, { ...process.env, ...(options.env ?? {}) }, {
            OC_GIMP_JOB_FILE: jobFile, OC_GIMP_RESULT_FILE: resultFile,
        });
        const script = options.script ?? buildGimpPythonScript();
        const invocation = {
            command: binary.cliPath, args: buildGimpBatchArgs(binary), ...(options.cwd ? { cwd: options.cwd } : {}),
            env, timeoutMs: options.timeoutMs ?? 120000, shell: false, windowsHide: true, platform,
            stdin: script, input: script, ...(options.signal ? { signal: options.signal } : {}),
        };
        const startedAt = Date.now();
        const execution = await invokeExecutor(options.executor ?? defaultExecutor, invocation);
        if (options.signal?.aborted)
            throw createAbortError(options.signal);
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
        }
        catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            throw new GimpRunnerError(`GIMP did not produce a fresh result file: ${message}${execution.exitCode !== 0 ? ` (exit code ${execution.exitCode ?? "null"}: ${(execution.stderr || execution.stdout).trim()})` : ""}`, {
                exitCode: execution.exitCode, stdout: execution.stdout, stderr: execution.stderr, timedOut: execution.timedOut, resultPath: resultFile,
            });
        }
        const raw = await readFile(resultFile, "utf8");
        return parseGimpJobResult(raw, execution.stdout, execution.stderr);
    }
    finally {
        await rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
    }
}
export async function launchGimpGui(binary, filePathOrOptions = {}, maybeOptions = {}) {
    if (!binary || typeof binary.guiPath !== "string" || !binary.guiPath) {
        return { ok: false, error: "A detected GIMP binary with guiPath is required." };
    }
    const options = typeof filePathOrOptions === "string"
        ? { ...maybeOptions, filePath: filePathOrOptions } : filePathOrOptions;
    const platform = binary.platform ?? process.platform;
    const filePath = options.filePath ?? options.path;
    let checkedPath;
    try {
        checkedPath = filePath ? assertSafeFilePath(filePath, "filePath") : undefined;
    }
    catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error), command: binary.guiPath, args: [] };
    }
    let args = [...(options.args ?? []), ...(checkedPath ? [checkedPath] : [])];
    if (binary.source === "flatpak")
        args = ["run", "org.gimp.GIMP", ...args];
    const command = binary.guiPath, env = buildGimpEnv(platform, { ...process.env, ...(options.env ?? {}) });
    const spawnImpl = options.spawnImpl ?? spawn;
    return new Promise((resolve) => {
        let child;
        try {
            child = spawnImpl(command, args, { shell: false, windowsHide: true, detached: true, stdio: "ignore", env });
        }
        catch (error) {
            resolve({ ok: false, error: error instanceof Error ? error.message : String(error), command, args });
            return;
        }
        if (!child) {
            resolve({ ok: false, error: "GIMP GUI spawn returned no child process.", command, args });
            return;
        }
        const emitter = child;
        const pid = typeof child.pid === "number" ? child.pid : undefined;
        if (typeof emitter.once !== "function") {
            emitter.unref?.();
            resolve(pid !== undefined ? { ok: true, pid, command, args } : { ok: false, error: "GIMP GUI spawn did not report a pid.", command, args });
            return;
        }
        let settled = false, timer;
        const finish = (result) => {
            if (settled)
                return;
            settled = true;
            if (timer)
                clearTimeout(timer);
            emitter.removeListener?.("spawn", onSpawn);
            emitter.removeListener?.("error", onError);
            emitter.unref?.();
            resolve(result);
        };
        function onSpawn() {
            const spawnedPid = typeof child.pid === "number" ? child.pid : pid;
            finish(spawnedPid !== undefined ? { ok: true, pid: spawnedPid, command, args } : { ok: true, command, args });
        }
        function onError(error) { finish({ ok: false, error: error instanceof Error ? error.message : String(error), command, args }); }
        emitter.once?.("spawn", onSpawn);
        emitter.once?.("error", onError);
        timer = setTimeout(() => { emitter.kill?.(); finish({ ok: false, error: "Timed out waiting for GIMP GUI to spawn.", command, args }); }, 3000);
    });
}
//# sourceMappingURL=gimp-runner.js.map