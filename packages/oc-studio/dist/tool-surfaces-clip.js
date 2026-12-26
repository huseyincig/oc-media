import { spawn as nodeSpawn, spawnSync } from "node:child_process";
import { existsSync as fsExistsSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, win32 } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buildWindowsShimInvocation, findOnPath as doctorFindOnPath, resolveWindowsSystemBinary, runCapture, scrubSecretEnv, } from "./doctor/doctor-proc.js";
import { groupSpawnOptions, killProcessGroup, trackProcessGroup } from "./process-tree.js";
import { parseUrlLine } from "./rpc-tool-surfaces.js";
/** Upper bound for buffered MakeMyClip stdout while waiting for its URL. */
export const MAX_CLIP_STDOUT_BUFFER = 64 * 1024;
/** Resolves the ESM preload module that suppresses `clip ui`'s automatic browser launch. */
export function resolveClipNoOpenPreloadPath(existsSync = fsExistsSync) {
    const here = dirname(fileURLToPath(import.meta.url));
    const candidates = [
        join(here, "clip-no-open.js"),
        join(here, "..", "dist", "clip-no-open.js"),
    ];
    for (const candidate of candidates) {
        if (existsSync(candidate))
            return candidate;
    }
    return undefined;
}
/** Injects `--import <clip-no-open.js>` into `NODE_OPTIONS` so MakeMyClip stays headless for Studio. */
export function withClipNoOpenEnv(baseEnv, existsSync = fsExistsSync) {
    const preload = resolveClipNoOpenPreloadPath(existsSync);
    if (!preload)
        return baseEnv;
    const flag = `--import ${pathToFileURL(preload).href}`;
    const existing = typeof baseEnv.NODE_OPTIONS === "string" ? baseEnv.NODE_OPTIONS.trim() : "";
    if (existing.includes(flag))
        return baseEnv;
    return {
        ...baseEnv,
        NODE_OPTIONS: existing ? `${existing} ${flag}` : flag,
    };
}
function clipError(error) {
    const raw = error instanceof Error ? error.message : String(error);
    return raw.split(/\r?\n/)[0]?.slice(0, 240) || "MakeMyClip UI failed.";
}
function joinForBase(base, ...parts) {
    return /^[A-Za-z]:[\\/]/.test(base) || base.startsWith("\\\\")
        ? win32.join(base, ...parts)
        : join(base, ...parts);
}
export function binaryExtraDirs(platform = process.platform) {
    const home = homedir();
    const nodeBin = process.execPath ? dirname(process.execPath) : "";
    const localAppData = process.env.LOCALAPPDATA?.trim() || join(home, "AppData", "Local");
    const managedNpmBin = platform === "win32"
        ? joinForBase(localAppData, "oc-studio", "npm")
        : join(home, ".local", "share", "oc-studio", "npm", "bin");
    const base = platform === "win32"
        ? [joinForBase(home, "AppData", "Roaming", "npm"), managedNpmBin]
        : [join(home, ".local", "bin"), join(home, ".npm-global", "bin"), "/usr/local/bin", "/opt/homebrew/bin", managedNpmBin];
    return nodeBin && !base.includes(nodeBin) ? [...base, nodeBin] : base;
}
export const defaultExec = (file, args, options) => runCapture(file, args, {
    ...(options?.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {}),
    ...(options?.env ? { env: options.env } : {}),
    ...(options?.cwd ? { cwd: options.cwd } : {}),
});
export const defaultSpawn = (file, args, options) => {
    if (process.platform === "win32" && /\.(?:cmd|bat)$/i.test(file)) {
        const invocation = buildWindowsShimInvocation(file, args, options.env ?? process.env);
        return nodeSpawn(invocation.file, invocation.args, {
            ...options,
            shell: false,
            windowsHide: true,
            ...(invocation.windowsVerbatimArguments ? { windowsVerbatimArguments: true } : {}),
        });
    }
    const child = nodeSpawn(file, [...args], { ...options, ...groupSpawnOptions(), shell: false, windowsHide: true });
    trackProcessGroup(child, { sweepOnExit: true });
    return child;
};
function signalClip(child, signal) {
    if (!killProcessGroup(child, signal))
        child.kill(signal);
}
export const defaultFind = (command, options = {}) => doctorFindOnPath(command, {
    ...(options.env ? { env: options.env } : {}),
    ...(options.existsSync ? { existsSync: options.existsSync } : {}),
    ...(options.extraDirs ? { extraDirs: options.extraDirs } : {}),
    ...(options.platform ? { platform: options.platform } : {}),
    includeWindowsRegistryRefresh: false,
});
export function clipChildAlive(child) {
    return child.exitCode === null || child.exitCode === undefined;
}
/** Terminates a child process and resolves once it exits (bounded by two grace windows). */
export function terminateChild(child, graceMs) {
    if (!clipChildAlive(child))
        return Promise.resolve();
    return new Promise((resolvePromise) => {
        let settled = false;
        let killTimer;
        let fallbackTimer;
        const listeners = [];
        const finish = () => {
            if (settled)
                return;
            settled = true;
            if (killTimer)
                clearTimeout(killTimer);
            if (fallbackTimer)
                clearTimeout(fallbackTimer);
            const remover = child.removeListener;
            for (const [event, listener] of listeners) {
                try {
                    remover?.call(child, event, listener);
                }
                catch { /* mock */ }
            }
            listeners.length = 0;
            resolvePromise();
        };
        const onGone = () => finish();
        for (const event of ["exit", "error"]) {
            try {
                if (typeof child.once === "function")
                    child.once(event, onGone);
                else
                    child.on(event, onGone);
                listeners.push([event, onGone]);
            }
            catch { /* mock */ }
        }
        if (!clipChildAlive(child)) {
            finish();
            return;
        }
        if (process.platform === "win32" && typeof child.pid === "number" && child.pid > 0) {
            const taskkill = resolveWindowsSystemBinary(["System32", "taskkill.exe"], { env: scrubSecretEnv(process.env) });
            if (taskkill) {
                try {
                    // Synchronous: killing the cmd.exe shim first would orphan its Node grandchild.
                    spawnSync(taskkill, ["/PID", String(child.pid), "/T", "/F"], {
                        shell: false,
                        windowsHide: true,
                        stdio: "ignore",
                        env: scrubSecretEnv(process.env),
                        timeout: 5_000,
                    });
                }
                catch { /* fallback to child.kill below */ }
            }
        }
        try {
            signalClip(child, "SIGTERM");
        }
        catch { /* already exited */ }
        if (!clipChildAlive(child)) {
            finish();
            return;
        }
        if (settled)
            return;
        killTimer = setTimeout(() => {
            if (settled)
                return;
            if (!clipChildAlive(child)) {
                finish();
                return;
            }
            try {
                signalClip(child, "SIGKILL");
            }
            catch { /* best-effort */ }
            if (!clipChildAlive(child)) {
                finish();
                return;
            }
            if (settled)
                return;
            // Keep this timer ref'd: dispose() awaits termination of the child.
            fallbackTimer = setTimeout(finish, graceMs);
        }, graceMs);
        if (settled)
            clearTimeout(killTimer);
    });
}
/** Collects a loopback preview URL from stdout, bounding the buffer and draining afterwards. */
export function waitForClipUrl(child, timeoutMs, signal, cancelReason = "MakeMyClip UI was cancelled.") {
    return new Promise((resolvePromise) => {
        let settled = false;
        let buffer = "";
        let timer;
        let draining = false;
        const cleanup = [];
        const stdout = child.stdout;
        const drainStdout = () => {
            if (!stdout || draining)
                return;
            draining = true;
            try {
                const readable = stdout;
                readable.on?.("data", () => undefined);
                readable.resume?.();
            }
            catch { /* mock */ }
        };
        const finish = (result) => {
            if (settled)
                return;
            settled = true;
            if (timer)
                clearTimeout(timer);
            for (const remove of cleanup) {
                try {
                    remove();
                }
                catch { /* mock */ }
            }
            cleanup.length = 0;
            drainStdout();
            resolvePromise(result);
        };
        if (signal?.aborted) {
            resolvePromise({ error: cancelReason, cancelled: true });
            return;
        }
        const inspectChunk = (chunk) => {
            if (settled)
                return;
            buffer += chunk.toString();
            const lines = buffer.split(/\r?\n/);
            buffer = lines.pop() ?? "";
            if (buffer.length > MAX_CLIP_STDOUT_BUFFER) {
                buffer = buffer.slice(-MAX_CLIP_STDOUT_BUFFER);
            }
            for (const line of lines) {
                const bounded = line.length > MAX_CLIP_STDOUT_BUFFER ? line.slice(0, MAX_CLIP_STDOUT_BUFFER) : line;
                const parsed = parseUrlLine(bounded);
                if (parsed.kind === "invalid")
                    return finish({ error: "Non-loopback preview URL rejected." });
                if (parsed.kind === "valid")
                    return finish({ url: parsed.url });
            }
        };
        if (stdout) {
            const onData = (chunk) => inspectChunk(chunk);
            try {
                stdout.on("data", onData);
                cleanup.push(() => {
                    try {
                        stdout
                            .removeListener?.("data", onData);
                    }
                    catch { /* mock */ }
                });
            }
            catch { /* mock */ }
        }
        const onError = (error) => finish({ error: clipError(error) });
        const onExit = (code) => finish({ error: `MakeMyClip UI exited before reporting a URL (code ${String(code)}).` });
        const onAbort = () => finish({ error: cancelReason, cancelled: true });
        child.on("error", onError);
        child.on("exit", onExit);
        cleanup.push(() => {
            try {
                const remover = child
                    .removeListener;
                remover?.call(child, "error", onError);
                remover?.call(child, "exit", onExit);
            }
            catch { /* mock */ }
        });
        signal?.addEventListener("abort", onAbort, { once: true });
        cleanup.push(() => signal?.removeEventListener("abort", onAbort));
        timer = setTimeout(() => {
            const parsed = parseUrlLine(buffer);
            if (parsed.kind === "valid")
                finish({ url: parsed.url });
            else if (parsed.kind === "invalid")
                finish({ error: "Non-loopback preview URL rejected." });
            else
                finish({ error: "Timed out waiting for MakeMyClip UI URL." });
        }, timeoutMs);
        timer.unref?.();
    });
}
//# sourceMappingURL=tool-surfaces-clip.js.map