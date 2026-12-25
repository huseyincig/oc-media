/** Confined path checks, atomic writes and workspace export helpers for the media library. */
import { randomBytes } from "node:crypto";
import { copyFileSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
export const STALE_TMP_MAX_AGE_MS = 5 * 60_000;
/** Best-effort removal of stale `.tmp.*` files older than the safe age threshold. */
export function sweepStaleTempFiles(directory, maxAgeMs = STALE_TMP_MAX_AGE_MS, nowMs = Date.now()) {
    let entries;
    try {
        entries = readdirSync(directory, { withFileTypes: true });
    }
    catch {
        return 0;
    }
    let removed = 0;
    for (const entry of entries) {
        if (!entry.isFile() || (!entry.name.includes(".tmp.") && !entry.name.endsWith(".tmp")))
            continue;
        const full = path.join(directory, entry.name);
        try {
            const info = lstatSync(full);
            if (!info.isFile() || nowMs - info.mtimeMs < maxAgeMs)
                continue;
            unlinkSync(full);
            removed += 1;
        }
        catch { /* best effort cleanup */ }
    }
    return removed;
}
export function isInsideOrEqual(root, candidate) {
    const relative = path.relative(root, candidate);
    return relative === "" || (!path.isAbsolute(relative) && relative !== ".." && !relative.startsWith(`..${path.sep}`));
}
/** Verify the nearest existing ancestor (or target) resolves inside the canonical root. */
export function assertRealConfined(realRoot, candidate) {
    let probe = candidate;
    const trailing = [];
    while (true) {
        try {
            const real = realpathSync(probe);
            const full = trailing.length > 0 ? path.join(real, ...trailing) : real;
            if (!isInsideOrEqual(realRoot, full))
                throw new Error("Path escapes the allowed directory.");
            return;
        }
        catch (error) {
            const code = error.code;
            if (code !== "ENOENT" && code !== "ENOTDIR")
                throw error;
            const parent = path.dirname(probe);
            if (parent === probe)
                break;
            trailing.unshift(path.basename(probe));
            probe = parent;
        }
    }
    throw new Error("Path escapes the allowed directory.");
}
export function atomicRename(temp, target) {
    try {
        renameSync(temp, target);
    }
    catch (error) {
        const code = error.code;
        if (code === "EEXIST" || code === "EPERM") {
            try {
                unlinkSync(target);
            }
            catch {
                // Target may already be gone.
            }
            renameSync(temp, target);
        }
        else {
            throw error;
        }
    }
}
export function atomicWriteFile(target, data) {
    const dir = path.dirname(target);
    mkdirSync(dir, { recursive: true });
    const temp = path.join(dir, `.tmp.${randomBytes(8).toString("hex")}`);
    try {
        writeFileSync(temp, data, "utf8");
        atomicRename(temp, target);
    }
    catch (error) {
        try {
            unlinkSync(temp);
        }
        catch {
            // Best-effort cleanup.
        }
        throw error;
    }
}
export function atomicCopyFile(source, target) {
    const dir = path.dirname(target);
    mkdirSync(dir, { recursive: true });
    const temp = path.join(dir, `.tmp.${randomBytes(8).toString("hex")}`);
    try {
        copyFileSync(source, temp);
        atomicRename(temp, target);
    }
    catch (error) {
        try {
            unlinkSync(temp);
        }
        catch {
            // Best-effort cleanup.
        }
        throw error;
    }
}
export function abortDownloadError(signal) {
    const reason = signal?.reason;
    const message = reason instanceof Error ? reason.message : typeof reason === "string" && reason !== "" ? reason : "Download aborted.";
    const error = new Error(message);
    error.name = "AbortError";
    return error;
}
const PROJECT_SLUG_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
export function resolveWorkspaceTarget(kind, hitId, size, ext, options) {
    const root = path.resolve(options.workspaceDir ?? process.cwd());
    mkdirSync(root, { recursive: true });
    const realRoot = realpathSync(root);
    const defaultRelative = `assets/stock/pixabay-${kind}-${hitId}-${size}${ext}`;
    const requested = options.workspacePath !== undefined && options.workspacePath.trim() !== "" ? options.workspacePath : defaultRelative;
    if (requested.includes("\0"))
        throw new Error("Workspace path must not contain NUL bytes.");
    if (requested.split(/[\\/]+/).includes("..")) {
        throw new Error("Workspace path escapes the workspace directory: parent-directory segments are not allowed.");
    }
    const target = path.isAbsolute(requested) ? path.resolve(requested) : path.resolve(root, requested);
    if (target === root)
        throw new Error("Workspace path must point to a file inside the workspace.");
    const relative = path.relative(root, target);
    if (!relative || path.isAbsolute(relative) || relative === ".." || relative.startsWith(`..${path.sep}`)) {
        throw new Error("Workspace path escapes the workspace directory.");
    }
    const posixRelative = relative.split(path.sep).join("/");
    const segments = posixRelative.split("/");
    if (segments.some((segment) => segment.startsWith("."))) {
        throw new Error("Workspace path must not contain dot-segments.");
    }
    let prefixSegments;
    if (segments[0] === "assets" && segments.length >= 2) {
        prefixSegments = ["assets"];
    }
    else if (segments[0] === "projects" &&
        segments.length >= 4 &&
        segments[2] === "assets" &&
        PROJECT_SLUG_RE.test(segments[1] ?? "")) {
        prefixSegments = ["projects", segments[1], "assets"];
    }
    else {
        throw new Error("Workspace path must stay inside assets/ or projects/<slug>/assets/.");
    }
    const assetSegments = segments.slice(prefixSegments.length);
    for (const segment of assetSegments) {
        if (segment.includes(":") || /[. ]$/.test(segment) || /~\d/.test(segment)) {
            throw new Error("Workspace path contains unsupported Windows-normalized path segment.");
        }
        if (segment.replace(/[. ]+$/, "").toLowerCase() === "attribution.md") {
            throw new Error("Workspace path must not target ATTRIBUTION.md.");
        }
    }
    const assetsRoot = path.resolve(root, ...prefixSegments);
    assertRealConfined(realRoot, target);
    return { root, realRoot, target, relative: posixRelative, assetsRoot };
}
function updateAttributionFile(target, entry) {
    const attributionPath = path.join(target.assetsRoot, "stock", "ATTRIBUTION.md");
    if (!isInsideOrEqual(target.root, attributionPath) || !isInsideOrEqual(target.assetsRoot, attributionPath)) {
        throw new Error("Attribution path escapes the workspace directory.");
    }
    assertRealConfined(target.realRoot, attributionPath);
    let existing = "";
    try {
        existing = readFileSync(attributionPath, "utf8");
    }
    catch (error) {
        if (error.code !== "ENOENT")
            throw error;
    }
    const base = existing.trim() === "" ? "# Stock Media Attribution\n" : existing;
    const lines = base.replace(/\r\n/g, "\n").split("\n");
    while (lines.length > 0 && lines[lines.length - 1] === "")
        lines.pop();
    const marker = `- \`${entry.entry_id}\` — `;
    const safeNotice = entry.attribution_notice.replace(/[\r\n]+/g, " ");
    const safeCredit = entry.attribution.replace(/[\r\n]+/g, " ");
    const line = `${marker}${safeNotice} (${safeCredit})`;
    const index = lines.findIndex((candidate) => candidate.startsWith(marker));
    if (index >= 0)
        lines[index] = line;
    else
        lines.push(line);
    atomicWriteFile(attributionPath, `${lines.join("\n")}\n`);
}
export function exportToWorkspace(entry, target) {
    assertRealConfined(target.realRoot, target.target);
    if (path.resolve(entry.path) !== path.resolve(target.target)) {
        atomicCopyFile(entry.path, target.target);
    }
    updateAttributionFile(target, entry);
    return target.relative;
}
//# sourceMappingURL=workspace.js.map