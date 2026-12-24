/** Workspace path confinement, traversal validation and canonical output resolution. */
import { lstatSync, readlinkSync, realpathSync } from "node:fs";
import path from "node:path";
import process from "node:process";
export class WorkspacePathError extends Error {
    constructor(message) { super(message); this.name = "WorkspacePathError"; }
}
function isInside(root, candidate) {
    const rel = path.relative(root, candidate);
    return rel === "" || (!path.isAbsolute(rel) && rel !== ".." && !rel.startsWith(".." + path.sep));
}
function canonicalizePotential(targetPath) {
    let current = path.resolve(targetPath);
    const suffix = [], done = () => (suffix.length > 0 ? path.join(current, ...suffix.reverse()) : current);
    while (true) {
        try {
            const real = realpathSync(current);
            return suffix.length > 0 ? path.join(real, ...suffix.reverse()) : real;
        }
        catch (error) {
            const code = error.code;
            if ((code !== "ENOENT" && code !== "ENOTDIR") || path.dirname(current) === current)
                return done();
            suffix.push(path.basename(current));
            current = path.dirname(current);
        }
    }
}
function validatePortableSegments(targetPath, rawInput) {
    const normalized = rawInput.replace(/\\/g, "/");
    const withoutDrive = /^[A-Za-z]:\//.test(normalized) ? normalized.slice(2) : normalized;
    for (const segment of withoutDrive.split("/")) {
        if (!segment || segment === "." || segment === "..")
            continue;
        if (segment.includes(":"))
            throw new WorkspacePathError(`Refusing path with Windows ADS ':' segment: ${targetPath}`);
        if (/~\d/.test(segment))
            throw new WorkspacePathError(`Refusing Windows short-name ~<digit> segment: ${targetPath}`);
    }
}
function rawRelativeSegments(root, rawInput) {
    const input = rawInput.replace(/\\/g, "/"), normalizedRoot = root.replace(/\\/g, "/").replace(/\/+$/, "");
    const fold = (value) => process.platform === "win32" ? value.toLowerCase() : value;
    if (path.isAbsolute(input) || /^[A-Za-z]:\//.test(input)) {
        const foldedInput = fold(input), foldedRoot = fold(normalizedRoot);
        if (foldedInput === foldedRoot)
            return [];
        if (!foldedInput.startsWith(foldedRoot + "/"))
            return input.split("/").filter(Boolean);
        return input.slice(normalizedRoot.length + 1).split("/").filter(Boolean);
    }
    return input.split("/").filter(Boolean);
}
function assertConfinedResolvedPath(root, rawInput, targetPath) {
    let realRoot = root;
    try {
        realRoot = realpathSync(root);
    }
    catch { /* workspace may not exist yet */ }
    let current = realRoot, hops = 0;
    let queue = rawRelativeSegments(root, rawInput);
    while (queue.length > 0) {
        const segment = queue.shift();
        if (!segment || segment === ".")
            continue;
        if (segment === "..") {
            current = path.dirname(current);
            if (!isInside(realRoot, current))
                throw new WorkspacePathError(`Refusing path outside workspace root: ${targetPath}`);
            continue;
        }
        const next = path.join(current, segment);
        let info;
        try {
            info = lstatSync(next);
        }
        catch (error) {
            const code = error.code;
            if (code === "ENOENT" || code === "ENOTDIR") {
                current = next;
                continue;
            }
            throw new WorkspacePathError(`Refusing path that cannot be verified inside workspace root: ${targetPath}`);
        }
        if (!info.isSymbolicLink()) {
            current = next;
            continue;
        }
        hops += 1;
        if (hops > 40)
            throw new WorkspacePathError(`Refusing symlink chain that is too deep: ${targetPath}`);
        let linkTarget;
        try {
            linkTarget = readlinkSync(next);
        }
        catch {
            throw new WorkspacePathError(`Refusing unreadable symlink: ${targetPath}`);
        }
        const targetAbsolute = path.resolve(current, linkTarget);
        let targetRelative;
        if (isInside(realRoot, targetAbsolute))
            targetRelative = path.relative(realRoot, targetAbsolute);
        else if (isInside(root, targetAbsolute))
            targetRelative = path.relative(root, targetAbsolute);
        else
            throw new WorkspacePathError(`Refusing symlink path outside workspace root: ${targetPath}`);
        queue = [...targetRelative.split(path.sep).filter((part) => part.length > 0), ...queue];
        current = realRoot;
    }
    if (!isInside(realRoot, current))
        throw new WorkspacePathError(`Refusing symlink path outside workspace root: ${targetPath}`);
}
/** Resolve a user path inside `workspaceRoot`, blocking traversal, ADS names and escaping symlinks. */
export function resolveWorkspacePath(workspaceRoot, targetPath) {
    const root = path.resolve(workspaceRoot);
    if (typeof targetPath !== "string" || targetPath.includes("\0")) {
        throw new WorkspacePathError("Target path must be a string without NUL bytes.");
    }
    const normalizedInput = path.sep === "/" ? targetPath.replace(/\\/g, "/") : targetPath;
    validatePortableSegments(targetPath, normalizedInput);
    const absolutePath = path.resolve(root, normalizedInput), relativePath = path.relative(root, absolutePath);
    if (relativePath === "" || !isInside(root, absolutePath))
        throw new WorkspacePathError(`Refusing path outside workspace root: ${targetPath}`);
    assertConfinedResolvedPath(root, normalizedInput, targetPath);
    return { absolutePath, relativePath: relativePath || path.basename(absolutePath) };
}
/** Canonicalize parent+basename, rejecting .git/session paths, escaping symlinks and unapproved overwrites. */
export function resolveSafeOutputPath(workspaceRoot, sessionsDir, targetPath, options = {}) {
    const root = path.resolve(workspaceRoot), resolved = resolveWorkspacePath(root, targetPath);
    const absolute = resolved.absolutePath, base = path.basename(absolute);
    if (!base || base === "." || base === "..")
        throw new WorkspacePathError(`Invalid output path: ${targetPath}`);
    const realRoot = canonicalizePotential(root), canonicalTarget = path.join(canonicalizePotential(path.dirname(absolute)), base);
    const relativeCanonical = path.relative(realRoot, canonicalTarget);
    if (relativeCanonical === "" || !isInside(realRoot, canonicalTarget))
        throw new WorkspacePathError(`Refusing path outside workspace root: ${targetPath}`);
    const lowerSegments = relativeCanonical.split(path.sep).map((segment) => segment.replace(/[. ]+$/, "").toLowerCase());
    const logicalSegments = resolved.relativePath.split(path.sep).map((segment) => segment.replace(/[. ]+$/, "").toLowerCase());
    const realGit = canonicalizePotential(path.join(realRoot, ".git"));
    if (lowerSegments.includes(".git") || logicalSegments.includes(".git")
        || canonicalTarget === realGit || isInside(realGit, canonicalTarget))
        throw new WorkspacePathError(`Refusing to write inside .git: ${targetPath}`);
    if ((lowerSegments[0] === ".oc-krita" && lowerSegments[1] === "sessions")
        || (logicalSegments[0] === ".oc-krita" && logicalSegments[1] === "sessions"))
        throw new WorkspacePathError(`Refusing to write inside internal session storage: ${targetPath}`);
    const sessionsAbsolute = path.isAbsolute(sessionsDir) ? path.resolve(sessionsDir) : path.resolve(root, sessionsDir);
    const realSessions = canonicalizePotential(sessionsAbsolute);
    if (canonicalTarget === realSessions || isInside(realSessions, canonicalTarget))
        throw new WorkspacePathError(`Refusing to write inside internal session storage: ${targetPath}`);
    let existing;
    try {
        existing = lstatSync(absolute);
    }
    catch (error) {
        const code = error.code;
        if (code !== "ENOENT" && code !== "ENOTDIR")
            throw new WorkspacePathError(`Refusing unreadable output path: ${targetPath}`);
        existing = undefined;
    }
    if (existing?.isSymbolicLink())
        throw new WorkspacePathError(`Refusing symlink output path: ${targetPath}`);
    if (existing?.isDirectory())
        throw new WorkspacePathError(`Save target is a directory: ${targetPath}`);
    if (existing) {
        if (!existing.isFile())
            throw new WorkspacePathError(`Refusing non-regular output file: ${targetPath}`);
        if (options.overwrite === false || (options.overwrite !== true && options.allowExisting !== true))
            throw new WorkspacePathError(`Refusing to overwrite existing file without overwrite: ${targetPath}`);
    }
    return { absolutePath: canonicalTarget, relativePath: relativeCanonical };
}
//# sourceMappingURL=workspace-paths.js.map