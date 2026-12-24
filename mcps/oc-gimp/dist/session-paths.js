/** Workspace path confinement helpers for oc-gimp session storage and output targets. */
import { lstatSync, realpathSync } from "node:fs";
import path from "node:path";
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
function assertConfinedResolvedPath(root, absolutePath, targetPath) {
    let realRoot = root;
    try {
        realRoot = realpathSync(root);
    }
    catch { /* workspace may not exist yet */ }
    const relative = path.relative(root, absolutePath);
    if (relative === "" || !isInside(root, absolutePath)) {
        throw new WorkspacePathError(`Refusing path outside workspace root: ${targetPath}`);
    }
    let current = root, hops = 0;
    for (const segment of relative.split(path.sep).filter((part) => part.length > 0)) {
        if (segment === ".")
            continue;
        if (segment === "..")
            throw new WorkspacePathError(`Refusing path outside workspace root: ${targetPath}`);
        current = path.join(current, segment);
        let info;
        try {
            info = lstatSync(current);
        }
        catch (error) {
            const code = error.code;
            if (code === "ENOENT" || code === "ENOTDIR")
                break;
            throw new WorkspacePathError(`Refusing path that cannot be verified inside workspace root: ${targetPath}`);
        }
        if (!info.isSymbolicLink())
            continue;
        hops += 1;
        if (hops > 40)
            throw new WorkspacePathError(`Refusing symlink chain that is too deep: ${targetPath}`);
        let resolvedLink;
        try {
            resolvedLink = realpathSync(current);
        }
        catch {
            throw new WorkspacePathError(`Refusing unresolved symlink path inside workspace: ${targetPath}`);
        }
        if (!isInside(realRoot, resolvedLink)) {
            throw new WorkspacePathError(`Refusing symlink path outside workspace root: ${targetPath}`);
        }
        current = resolvedLink;
    }
    try {
        const realTarget = realpathSync(absolutePath);
        if (!isInside(realRoot, realTarget))
            throw new WorkspacePathError(`Refusing symlink path outside workspace root: ${targetPath}`);
    }
    catch (error) {
        if (error instanceof WorkspacePathError)
            throw error;
        const code = error.code;
        if (code !== "ENOENT" && code !== "ENOTDIR") {
            throw new WorkspacePathError(`Refusing path that cannot be verified inside workspace root: ${targetPath}`);
        }
    }
}
/** Canonicalize a workspace root or storage directory; falls back to a normalized path when missing. */
export function canonicalizeWorkspaceRoot(value) {
    return canonicalizePotential(value);
}
/** Resolve a user path inside `workspaceRoot`, blocking traversal and escaping symlinks. */
export function resolveWorkspacePath(workspaceRoot, targetPath) {
    const root = canonicalizePotential(workspaceRoot);
    if (typeof targetPath !== "string" || targetPath.includes("\0")) {
        throw new WorkspacePathError("Target path must be a string without NUL bytes.");
    }
    const normalizedInput = path.sep === "/" ? targetPath.replace(/\\/g, "/") : targetPath;
    const rawAbsolute = path.resolve(root, normalizedInput);
    const absolutePath = path.isAbsolute(normalizedInput) ? canonicalizePotential(rawAbsolute) : rawAbsolute;
    const relativePath = path.relative(root, absolutePath);
    if (relativePath === "" || !isInside(root, absolutePath))
        throw new WorkspacePathError(`Refusing path outside workspace root: ${targetPath}`);
    assertConfinedResolvedPath(root, absolutePath, targetPath);
    return { absolutePath, relativePath: relativePath || path.basename(absolutePath) };
}
function assertOutputSegmentsSafe(relativePath, targetPath) {
    for (const segment of relativePath.split(path.sep)) {
        if (!segment || segment === "." || segment === "..")
            continue;
        if (segment.includes(":")) {
            throw new WorkspacePathError(`Refusing Windows alternate data stream (colon) in output path: ${targetPath}`);
        }
        if (/~\d/.test(segment)) {
            throw new WorkspacePathError(`Refusing Windows 8.3 short-name segment in output path: ${targetPath}`);
        }
    }
}
/** Canonicalize parent+basename, rejecting git/session paths, escaping symlinks and unapproved overwrites. */
export function resolveSafeOutputPath(workspaceRoot, sessionsDir, targetPath, options = {}) {
    const root = canonicalizePotential(workspaceRoot), resolved = resolveWorkspacePath(root, targetPath);
    const absolute = resolved.absolutePath, base = path.basename(absolute);
    if (!base || base === "." || base === "..")
        throw new WorkspacePathError(`Invalid output path: ${targetPath}`);
    const realRoot = canonicalizePotential(root), canonicalTarget = path.join(canonicalizePotential(path.dirname(absolute)), base);
    const relativeCanonical = path.relative(realRoot, canonicalTarget);
    if (relativeCanonical === "" || !isInside(realRoot, canonicalTarget))
        throw new WorkspacePathError(`Refusing path outside workspace root: ${targetPath}`);
    assertOutputSegmentsSafe(resolved.relativePath, targetPath);
    assertOutputSegmentsSafe(relativeCanonical, targetPath);
    const normalizeSegment = (segment) => segment.replace(/[. ]+$/, "").toLowerCase();
    const lowerSegments = relativeCanonical.split(path.sep).map(normalizeSegment);
    const logicalSegments = resolved.relativePath.split(path.sep).map(normalizeSegment);
    const realGit = canonicalizePotential(path.join(realRoot, ".git"));
    if (lowerSegments.includes(".git") || logicalSegments.includes(".git")
        || canonicalTarget === realGit || isInside(realGit, canonicalTarget))
        throw new WorkspacePathError(`Refusing to write inside .git: ${targetPath}`);
    if ((lowerSegments[0] === ".oc-gimp" && lowerSegments[1] === "sessions")
        || (logicalSegments[0] === ".oc-gimp" && logicalSegments[1] === "sessions"))
        throw new WorkspacePathError(`Refusing to write inside internal session storage: ${targetPath}`);
    const realSessions = canonicalizePotential(path.isAbsolute(sessionsDir) ? sessionsDir : path.resolve(realRoot, sessionsDir));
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
//# sourceMappingURL=session-paths.js.map