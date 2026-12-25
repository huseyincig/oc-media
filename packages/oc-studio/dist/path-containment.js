import { realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
/** Returns the canonical realpath of an existing path, or undefined. */
export function realpathOrUndefined(path) {
    try {
        return realpathSync(path);
    }
    catch {
        return undefined;
    }
}
/**
 * Resolves a path to its canonical location, walking up to the nearest
 * existing ancestor when the leaf or intermediate directories do not exist.
 */
export function canonicalizeWithExistingParents(path) {
    let current = resolve(path);
    const tail = [];
    for (let depth = 0; depth < 512; depth += 1) {
        try {
            const canonical = realpathSync(current);
            return tail.length > 0 ? join(canonical, ...tail.reverse()) : canonical;
        }
        catch {
            const parent = dirname(current);
            if (parent === current)
                return undefined;
            tail.push(basename(current));
            current = parent;
        }
    }
    return undefined;
}
/**
 * Splits a Windows- or POSIX-style path into a prefix and normalized segments.
 * Backslashes become forward slashes, duplicate separators and `.` segments
 * collapse, and `..` segments are applied lexically.
 */
function parsePath(raw) {
    const unified = raw.trim().replace(/\\/g, "/");
    let prefix = "";
    let rest = unified;
    let hasDrive = false;
    let isUnc = false;
    let absolute = false;
    if (/^[A-Za-z]:(\/|$)/.test(unified)) {
        hasDrive = true;
        absolute = true;
        prefix = unified.slice(0, 2);
        rest = unified.slice(2);
    }
    else if (unified.startsWith("//")) {
        absolute = true;
        const parts = unified.split("/").filter((part) => part.length > 0);
        if (parts.length >= 2) {
            isUnc = true;
            prefix = `//${parts[0]}/${parts[1]}`;
            rest = parts.slice(2).join("/");
        }
        else {
            prefix = "/";
            rest = unified;
        }
    }
    else if (unified.startsWith("/")) {
        absolute = true;
        prefix = "/";
        rest = unified.slice(1);
    }
    const segments = [];
    for (const part of rest.split("/")) {
        if (part.length === 0 || part === ".")
            continue;
        if (part === "..") {
            const last = segments[segments.length - 1];
            if (last !== undefined && last !== "..") {
                segments.pop();
            }
            else if (!absolute) {
                segments.push("..");
            }
            continue;
        }
        segments.push(part);
    }
    return { prefix, segments, absolute, hasDrive, isUnc };
}
function formatPath(parsed) {
    const joined = parsed.segments.join("/");
    if (parsed.hasDrive)
        return joined ? `${parsed.prefix}/${joined}` : `${parsed.prefix}/`;
    if (parsed.isUnc)
        return joined ? `${parsed.prefix}/${joined}` : parsed.prefix;
    if (parsed.absolute)
        return joined ? `/${joined}` : "/";
    return joined;
}
function sameSegment(left, right, insensitive) {
    return insensitive ? left.toLowerCase() === right.toLowerCase() : left === right;
}
function isInside(candidate, workspace) {
    const insensitive = candidate.hasDrive || workspace.hasDrive || candidate.isUnc || workspace.isUnc;
    if (!sameSegment(candidate.prefix, workspace.prefix, insensitive)) {
        // A bare leading-slash candidate inherits the workspace drive prefix in
        // the caller, so exact prefix equality is the correct strict check here.
        return false;
    }
    if (candidate.segments.length < workspace.segments.length)
        return false;
    for (let index = 0; index < workspace.segments.length; index += 1) {
        if (!sameSegment(candidate.segments[index] ?? "", workspace.segments[index] ?? "", insensitive)) {
            return false;
        }
    }
    return true;
}
export function isRealPathContained(rootReal, candidatePath) {
    if (typeof rootReal !== "string" || rootReal.trim().length === 0)
        return false;
    const candidateReal = canonicalizeWithExistingParents(candidatePath);
    return candidateReal !== undefined && isCanonicalPathInside(rootReal, candidateReal);
}
function containedWorkspaceTarget(workspaceDir, resolved) {
    if (process.platform !== "win32" && /^[A-Za-z]:[\\/]/.test(workspaceDir))
        return resolved;
    const rootReal = realpathOrUndefined(workspaceDir) ?? canonicalizeWithExistingParents(workspaceDir);
    if (rootReal === undefined)
        return undefined;
    return isRealPathContained(rootReal, resolved) ? resolved : undefined;
}
/** Returns true when the relative path escapes the workspace root. */
export function escapesRelativePath(relativePath) {
    return (relativePath === ".." ||
        relativePath.startsWith("../") ||
        relativePath.startsWith("..\\") ||
        isAbsolute(relativePath));
}
/** Returns true when the normalized target lies inside the workspace. */
export function isPathInsideWorkspace(workspaceDir, targetPath) {
    return resolveWorkspacePath(workspaceDir, targetPath) !== undefined;
}
/**
 * Resolves a target path against a workspace directory in a Windows-safe way.
 * Drive letters, backslashes, and spaces are handled, `.`/`..` segments are
 * normalized lexically, and any target escaping the workspace (including a
 * different drive or a symlink pointing outside the canonical workspace root)
 * is rejected by returning `undefined`.
 */
export function resolveWorkspacePath(workspaceDir, targetPath) {
    if (typeof workspaceDir !== "string" || workspaceDir.trim().length === 0)
        return undefined;
    if (typeof targetPath !== "string")
        return undefined;
    const workspace = parsePath(workspaceDir);
    const trimmedTarget = targetPath.trim();
    if (trimmedTarget.length === 0 || trimmedTarget === ".") {
        return containedWorkspaceTarget(workspaceDir, formatPath(workspace));
    }
    if (/^[A-Za-z]:[^/\\]/.test(trimmedTarget))
        return undefined;
    const unifiedTarget = trimmedTarget.replace(/\\/g, "/");
    const targetAbsolute = /^[A-Za-z]:(\/|$)/.test(unifiedTarget) ||
        unifiedTarget.startsWith("/") ||
        unifiedTarget.startsWith("\\");
    if (targetAbsolute) {
        const candidate = parsePath(trimmedTarget);
        if (workspace.hasDrive && !candidate.hasDrive && !candidate.isUnc) {
            candidate.prefix = workspace.prefix;
            candidate.hasDrive = true;
        }
        if (!candidate.absolute)
            candidate.absolute = true;
        if (!isInside(candidate, workspace))
            return undefined;
        return containedWorkspaceTarget(workspaceDir, formatPath(candidate));
    }
    const floor = workspace.segments.length;
    const stack = [...workspace.segments];
    for (const part of unifiedTarget.split("/")) {
        if (part.length === 0 || part === ".")
            continue;
        if (part === "..") {
            if (stack.length <= floor)
                return undefined;
            stack.pop();
            continue;
        }
        stack.push(part);
    }
    return containedWorkspaceTarget(workspaceDir, formatPath({ ...workspace, segments: stack }));
}
function normalizeForComparison(path) {
    const forward = path.replace(/\\/g, "/");
    const windowsStyle = process.platform === "win32" ||
        /^[A-Za-z]:\//.test(forward) ||
        forward.startsWith("//");
    return windowsStyle ? forward.toLowerCase() : forward;
}
/** Returns true when the canonical candidate equals or lies under the canonical root. */
export function isCanonicalPathInside(rootCanonical, candidateCanonical) {
    const root = normalizeForComparison(rootCanonical).replace(/\/+$/, "");
    const candidate = normalizeForComparison(candidateCanonical);
    if (candidate === root)
        return true;
    const prefix = root.length === 0 ? "/" : `${root}/`;
    return candidate.startsWith(prefix);
}
/** Lexical containment check for a root directory and candidate path. */
export function isLexicallyInside(rootDir, candidatePath) {
    const root = resolve(rootDir);
    const candidate = resolve(candidatePath);
    const rel = relative(root, candidate);
    if (rel.length === 0)
        return true;
    if (isAbsolute(rel))
        return false;
    return rel !== ".." && !rel.startsWith(`..${sep}`);
}
/** Returns true for POSIX or Windows absolute promptFile references. */
export function isAbsolutePromptFile(promptFile) {
    const unified = promptFile.replace(/\\/g, "/");
    return (isAbsolute(promptFile) ||
        /^[A-Za-z]:\//.test(unified) ||
        unified.startsWith("//") ||
        unified.startsWith("/"));
}
function promptCandidate(rootDir, unified) {
    if (typeof rootDir !== "string" || rootDir.trim().length === 0)
        return undefined;
    const root = resolve(rootDir);
    const candidate = resolve(root, unified);
    return isLexicallyInside(root, candidate) ? candidate : undefined;
}
/**
 * Returns true when a relative promptFile resolves inside the workspace or
 * package root, including through symlinks. Absolute paths are rejected.
 */
export function isSafePromptFile(promptFile, workspaceDir, packageRoot) {
    const trimmed = promptFile.trim();
    if (trimmed.length === 0 || trimmed.includes("\0") || isAbsolutePromptFile(trimmed))
        return false;
    const unified = trimmed.replace(/\\/g, "/");
    if (unified.split("/").some((segment) => segment === ".."))
        return false;
    const candidates = [];
    for (const rootDir of [workspaceDir, packageRoot]) {
        const candidate = promptCandidate(rootDir, unified);
        if (candidate)
            candidates.push({ root: rootDir, candidate });
    }
    if (candidates.length === 0)
        return false;
    let sawExisting = false;
    for (const { root, candidate } of candidates) {
        const candidateReal = realpathOrUndefined(candidate);
        if (candidateReal === undefined)
            continue;
        sawExisting = true;
        const rootReal = realpathOrUndefined(root) ?? canonicalizeWithExistingParents(root);
        if (rootReal && isCanonicalPathInside(rootReal, candidateReal))
            return true;
    }
    if (sawExisting)
        return false;
    for (const { root, candidate } of candidates) {
        const rootReal = canonicalizeWithExistingParents(root);
        const candidateReal = canonicalizeWithExistingParents(candidate);
        if (rootReal && candidateReal && isCanonicalPathInside(rootReal, candidateReal)) {
            return true;
        }
    }
    return false;
}
//# sourceMappingURL=path-containment.js.map