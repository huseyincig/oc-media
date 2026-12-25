/** Atomic session file writes, read-only immutable files, and orphan temp cleanup. */
import { randomBytes } from "node:crypto";
import { chmodSync, lstatSync, mkdirSync, readdirSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
function tempSuffix() {
    return `${process.pid}.${randomBytes(16).toString("hex")}.tmp`;
}
const WIN_RETRYABLE_RENAME_CODES = new Set(["EPERM", "EBUSY", "EACCES"]);
const WIN_RENAME_BACKOFF_MS = [20, 40, 80, 120, 180, 250];
const SLEEP_BUFFER = new Int32Array(new SharedArrayBuffer(4));
function sleepSync(ms) {
    Atomics.wait(SLEEP_BUFFER, 0, 0, ms);
}
/** Rename with brief backoff on Windows transient EPERM/EBUSY/EACCES file locks. */
export function renameWithRetrySync(fromPath, toPath, platform = process.platform) {
    for (let attempt = 0;; attempt += 1) {
        try {
            renameSync(fromPath, toPath);
            return;
        }
        catch (error) {
            const code = error.code ?? "";
            if (platform !== "win32" || !WIN_RETRYABLE_RENAME_CODES.has(code) || attempt >= WIN_RENAME_BACKOFF_MS.length) {
                throw error;
            }
            sleepSync(WIN_RENAME_BACKOFF_MS[attempt]);
        }
    }
}
/** Atomic write via sibling temp file; remove temp on every failure path. */
export function atomicWriteBufferSync(filePath, content) {
    const directory = path.dirname(filePath);
    mkdirSync(directory, { recursive: true });
    const tempPath = path.join(directory, `.${path.basename(filePath)}.${tempSuffix()}`);
    try {
        writeFileSync(tempPath, content, { flag: "wx", mode: 0o600 });
        renameWithRetrySync(tempPath, filePath);
    }
    catch (error) {
        try {
            unlinkSync(tempPath);
        }
        catch { /* temp absent or already renamed */ }
        throw error;
    }
}
/** Create a read-only (`0o400`) immutable file, failing if the target already exists. */
export function writeImmutableBufferSync(filePath, content) {
    mkdirSync(path.dirname(filePath), { recursive: true });
    writeFileSync(filePath, content, { flag: "wx", mode: 0o400 });
    try {
        chmodSync(filePath, 0o400);
    }
    catch { /* best effort on Windows */ }
}
/** Temp files younger than this may belong to a concurrent live MCP instance and must not be swept. */
export const STALE_TEMP_MAX_AGE_MS = 5 * 60_000;
/** Remove orphaned atomic-write temp files older than the safe age threshold. */
export function sweepOrphanedTempFiles(rootDir, depth = 0, nowMs = Date.now()) {
    if (depth > 4)
        return 0;
    let entries;
    try {
        entries = readdirSync(rootDir, { withFileTypes: true });
    }
    catch {
        return 0;
    }
    let removed = 0;
    for (const entry of entries) {
        const full = path.join(rootDir, entry.name);
        let isDirectory = entry.isDirectory(), isFile = entry.isFile();
        if (entry.isSymbolicLink())
            continue;
        if (isDirectory) {
            removed += sweepOrphanedTempFiles(full, depth + 1, nowMs);
            continue;
        }
        if (!isFile || !entry.name.toLowerCase().endsWith(".tmp"))
            continue;
        try {
            const info = lstatSync(full);
            if (!info.isFile() || nowMs - info.mtimeMs < STALE_TEMP_MAX_AGE_MS)
                continue;
            unlinkSync(full);
            removed += 1;
        }
        catch { /* best effort */ }
    }
    return removed;
}
//# sourceMappingURL=session-files.js.map