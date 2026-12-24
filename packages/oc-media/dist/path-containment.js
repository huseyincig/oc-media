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
    if (trimmed.length === 0 || isAbsolutePromptFile(trimmed))
        return false;
    const unified = trimmed.replace(/\\/g, "/");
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
        if (!rootReal || !isCanonicalPathInside(rootReal, candidateReal))
            return false;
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