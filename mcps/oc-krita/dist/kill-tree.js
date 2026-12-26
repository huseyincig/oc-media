/** Cross-platform teardown of a spawned Krita process and its descendants. */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { killProcessGroup } from "./process-tree.js";
export function safeKill(child, signal = "SIGKILL") {
    try {
        child.kill(signal);
    }
    catch { /* already exited */ }
}
function isSafeWindowsAbsolute(value) {
    return Boolean(value) && !value.includes("\0") && /^[A-Za-z]:[\\/]/.test(value)
        && !value.split(/[\\/]+/).some((segment) => segment === "..");
}
export function resolveTaskkillPath(env = process.env) {
    const raw = env.SystemRoot ?? env.SYSTEMROOT ?? env.windir ?? env.WINDIR;
    const candidate = typeof raw === "string" ? raw.trim() : "";
    return path.win32.join(candidate && isSafeWindowsAbsolute(candidate) ? candidate : "C:\\Windows", "System32", "taskkill.exe");
}
export async function killProcessTree(child, platform, env) {
    if (!child.pid)
        return;
    if (platform === "win32") {
        const exe = resolveTaskkillPath(env);
        if (isSafeWindowsAbsolute(exe) && existsSync(exe)) {
            let killer;
            try {
                killer = spawn(exe, ["/T", "/F", "/PID", String(child.pid)], {
                    shell: false, windowsHide: true, stdio: "ignore", env,
                });
                await new Promise((resolve) => {
                    let finished = false;
                    const finish = () => {
                        if (finished)
                            return;
                        finished = true;
                        clearTimeout(timer);
                        resolve();
                    };
                    const timer = setTimeout(() => {
                        try {
                            killer?.kill("SIGKILL");
                        }
                        catch { /* taskkill already gone */ }
                        finish();
                    }, 2000);
                    killer?.once("error", finish);
                    killer?.once("exit", finish);
                    killer?.once("close", finish);
                });
                if (child.exitCode !== null || child.signalCode !== null)
                    return;
            }
            catch { /* fall through to direct SIGKILL fallback */ }
        }
    }
    else if (killProcessGroup(child, "SIGKILL"))
        return;
    safeKill(child);
}
//# sourceMappingURL=kill-tree.js.map