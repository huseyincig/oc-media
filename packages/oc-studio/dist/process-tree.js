/** POSIX process-group reaping so tool grandchildren do not outlive their runner. */
const tracked = new Map();
const SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"];
/** Rejects pids whose negation would address every process or our own group. */
export function canSignalGroup(pid) {
    return Number.isSafeInteger(pid) && pid > 1 && pid !== process.pid;
}
export function groupSpawnOptions(platform = process.platform) {
    return platform === "win32" ? {} : { detached: true };
}
/** Only register children spawned with {@link groupSpawnOptions}: their pid doubles as the group id. */
export function trackProcessGroup(child, opts = {}) {
    const { pid } = child;
    if ((opts.platform ?? process.platform) === "win32" || !canSignalGroup(pid))
        return;
    if (tracked.has(child) || typeof child.once !== "function")
        return;
    if (tracked.size === 0)
        installHooks();
    tracked.set(child, { pid, kill: opts.kill });
    if (opts.sweepOnExit) {
        child.once("exit", () => {
            killProcessGroup(child, "SIGKILL");
            untrack(child);
        });
    }
    else {
        child.once("close", () => untrack(child));
    }
}
/** Returns false when the caller still has to signal the child itself. */
export function killProcessGroup(child, signal, opts = {}) {
    const entry = tracked.get(child);
    if (!entry || !canSignalGroup(child.pid))
        return false;
    try {
        (opts.kill ?? entry.kill ?? process.kill)(-entry.pid, signal);
        return true;
    }
    catch (error) {
        if (error.code !== "ESRCH")
            return false;
        untrack(child);
        return true;
    }
}
function untrack(child) {
    if (tracked.delete(child) && tracked.size === 0)
        removeHooks();
}
function reapAll() {
    for (const child of [...tracked.keys()]) {
        killProcessGroup(child, "SIGKILL");
        untrack(child);
    }
}
// Detached groups no longer receive the terminal's signals, so forward them ourselves.
function onSignal(signal) {
    reapAll();
    if (process.listenerCount(signal) === 0)
        process.kill(process.pid, signal);
}
function installHooks() {
    process.on("exit", reapAll);
    for (const signal of SIGNALS)
        process.prependOnceListener(signal, onSignal);
}
function removeHooks() {
    process.removeListener("exit", reapAll);
    for (const signal of SIGNALS)
        process.removeListener(signal, onSignal);
}
//# sourceMappingURL=process-tree.js.map