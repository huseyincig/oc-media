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
function mapAbsoluteInput(rawRoot, root, normalizedInput) {
    if (!path.isAbsolute(normalizedInput))
        return normalizedInput;
    if (isInside(rawRoot, normalizedInput)) {
        const relative = path.relative(rawRoot, normalizedInput);
        return relative ? path.join(root, relative) : root;
    }
    if (isInside(root, normalizedInput))
        return normalizedInput;
    return canonicalizePotential(normalizedInput);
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
function rawSegments(input) {
    return input.replace(/\\/g, "/").split("/").filter((segment) => segment.length > 0 && segment !== ".");
}
function rawRelativeSegments(root, rawInput) {
    const input = rawInput.replace(/\\/g, "/"), normalizedRoot = root.replace(/\\/g, "/").replace(/\/+$/, "");
    const fold = (value) => process.platform === "win32" ? value.toLowerCase() : value;
    if (path.isAbsolute(input) || /^[A-Za-z]:\//.test(input)) {
        const foldedInput = fold(input), foldedRoot = fold(normalizedRoot);
        if (foldedInput === foldedRoot)
            return [];
        if (!foldedInput.startsWith(foldedRoot + "/"))
            return rawSegments(input);
        return rawSegments(input.slice(normalizedRoot.length + 1));
    }
    return rawSegments(input);
}
/** Resolve a symlink target component by component so `..` applies after prior symlinks expand. */
function resolveSymlinkTargetPath(baseDir, linkTarget) {
    const absolute = path.isAbsolute(linkTarget);
    const root = absolute ? path.parse(linkTarget).root : "";
    let current = absolute ? root : baseDir;
    const queue = rawSegments(absolute ? linkTarget.slice(root.length) : linkTarget);
    let hops = 0;
    while (queue.length > 0) {
        const segment = queue.shift();
        if (segment === "..") {
            current = path.dirname(current);
            continue;
        }
        const next = path.join(current, segment);
        try {
            current = realpathSync(next);
            continue;
        }
        catch (error) {
            const code = error.code;
            if (code !== "ENOENT" && code !== "ENOTDIR")
                return path.resolve(next);
        }
        let info;
        try {
            info = lstatSync(next);
        }
        catch {
            info = undefined;
        }
        if (!info?.isSymbolicLink()) {
            current = next;
            continue;
        }
        hops += 1;
        if (hops > 40)
            throw new WorkspacePathError(`Refusing symlink chain that is too deep: ${linkTarget}`);
        let nested = "";
        try {
            nested = readlinkSync(next);
        }
        catch { /* unreadable link treated as unresolved */ }
        if (!nested) {
            current = next;
            continue;
        }
        if (path.isAbsolute(nested)) {
            const nestedRoot = path.parse(nested).root;
            current = nestedRoot;
            queue.unshift(...rawSegments(nested.slice(nestedRoot.length)));
        }
        else {
            queue.unshift(...rawSegments(nested));
        }
    }
    return current;
}
function assertConfinedResolvedPath(root, rawInput, absolutePath, targetPath) {
    let realRoot = root;
    try {
        realRoot = realpathSync(root);
    }
    catch { /* workspace may not exist yet */ }
    const relative = path.relative(root, absolutePath);
    if (relative === "" || !isInside(root, absolutePath))
        throw new WorkspacePathError(`Refusing path outside workspace root: ${targetPath}`);
    try {
        if (!isInside(realRoot, realpathSync(absolutePath)))
            throw new WorkspacePathError(`Refusing path outside workspace root: ${targetPath}`);
    }
    catch (error) {
        if (error instanceof WorkspacePathError)
            throw error;
    }
    let current = realRoot, hops = 0;
    const queue = rawRelativeSegments(root, rawInput);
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
        let targetAbsolute;
        try {
            targetAbsolute = realpathSync(next);
        }
        catch (error) {
            const code = error.code;
            if (code !== "ENOENT" && code !== "ENOTDIR")
                throw new WorkspacePathError(`Refusing unverifiable symlink inside workspace: ${targetPath}`);
            targetAbsolute = resolveSymlinkTargetPath(current, linkTarget);
        }
        if (!isInside(realRoot, targetAbsolute))
            throw new WorkspacePathError(`Refusing symlink path outside workspace root: ${targetPath}`);
        const targetRelative = path.relative(realRoot, targetAbsolute);
        queue.unshift(...rawRelativeSegments(realRoot, targetRelative));
        current = realRoot;
    }
    if (!isInside(realRoot, current))
        throw new WorkspacePathError(`Refusing symlink path outside workspace root: ${targetPath}`);
}
/** Canonicalize a workspace root (resolving e.g. macOS /var -> /private/var), or its nearest real ancestor. */
export function canonicalizeWorkspaceRoot(workspaceRoot) {
    return canonicalizePotential(path.resolve(workspaceRoot));
}
/** Resolve a user path inside `workspaceRoot`, blocking traversal, ADS names and escaping symlinks. */
export function resolveWorkspacePath(workspaceRoot, targetPath) {
    const rawRoot = path.resolve(workspaceRoot), root = canonicalizeWorkspaceRoot(rawRoot);
    if (typeof targetPath !== "string" || targetPath.includes("\0")) {
        throw new WorkspacePathError("Target path must be a string without NUL bytes.");
    }
    const normalizedInput = path.sep === "/" ? targetPath.replace(/\\/g, "/") : targetPath;
    validatePortableSegments(targetPath, normalizedInput);
    const mappedInput = mapAbsoluteInput(rawRoot, root, normalizedInput);
    const absolutePath = path.resolve(root, mappedInput), relativePath = path.relative(root, absolutePath);
    if (relativePath === "" || !isInside(root, absolutePath))
        throw new WorkspacePathError(`Refusing path outside workspace root: ${targetPath}`);
    assertConfinedResolvedPath(root, mappedInput, absolutePath, targetPath);
    return { absolutePath, relativePath: relativePath || path.basename(absolutePath) };
}
/** Canonicalize parent+basename, rejecting .git/session paths, escaping symlinks and unapproved overwrites. */
export function resolveSafeOutputPath(workspaceRoot, sessionsDir, targetPath, options = {}) {
    const rawRoot = path.resolve(workspaceRoot), root = canonicalizeWorkspaceRoot(rawRoot);
    const resolved = resolveWorkspacePath(rawRoot, targetPath);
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
    const realSessions = canonicalizeWorkspaceRoot(sessionsAbsolute);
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