/** Workspace icon installation with an optional shared-library cache; symlinks are never followed. */
import { randomBytes } from "node:crypto";
import { linkSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync, } from "node:fs";
import { isAbsolute, join, relative } from "node:path";
import { assertIconName, downloadLucideSvg, isValidIconName, LUCIDE_STATIC_VERSION, MAX_ICON_SVG_BYTES, sanitizeLucideSvg, } from "./icons-catalog.js";
export const MAX_ICONS_PER_INSTALL = 8;
const WORKSPACE_ICON_PARTS = ["assets", "icons", "lucide"];
const SHARED_ICON_PARTS = ["icons", "lucide"];
function lstatIfExists(candidatePath) {
    try {
        return lstatSync(candidatePath);
    }
    catch (error) {
        if (error.code === "ENOENT")
            return undefined;
        throw error;
    }
}
/** Walks `parts` below `root`, refusing symlinked or non-directory components. */
function containedDir(root, parts, create) {
    let current = root;
    for (const part of parts) {
        current = join(current, part);
        let stat = lstatIfExists(current);
        if (!stat) {
            if (!create)
                return undefined;
            mkdirSync(current, { recursive: true });
            stat = lstatIfExists(current);
        }
        if (!stat || stat.isSymbolicLink() || !stat.isDirectory())
            return undefined;
    }
    const rel = relative(realpathSync(root), realpathSync(current));
    return !rel.startsWith("..") && !isAbsolute(rel) ? current : undefined;
}
/** The shared library is only used when it already exists as a real directory. */
function sharedRootOf(sharedLibraryDir) {
    if (!sharedLibraryDir)
        return undefined;
    try {
        const stat = lstatIfExists(sharedLibraryDir);
        return stat && !stat.isSymbolicLink() && stat.isDirectory() ? sharedLibraryDir : undefined;
    }
    catch {
        return undefined;
    }
}
function readIconFile(filePath) {
    const stat = lstatIfExists(filePath);
    if (!stat)
        return undefined;
    if (stat.isSymbolicLink() || !stat.isFile())
        throw new Error(`Refusing non-regular icon path: ${filePath}`);
    if (stat.size > MAX_ICON_SVG_BYTES)
        return Buffer.alloc(0);
    return readFileSync(filePath);
}
function sanitizedOrUndefined(data) {
    try {
        return sanitizeLucideSvg(data);
    }
    catch {
        return undefined;
    }
}
function atomicWrite(targetPath, data) {
    const tmpPath = `${targetPath}.${process.pid}.${randomBytes(8).toString("hex")}.tmp`;
    writeFileSync(tmpPath, data, { flag: "wx" });
    try {
        renameSync(tmpPath, targetPath);
    }
    catch (error) {
        try {
            unlinkSync(tmpPath);
        }
        catch { /* ignore */ }
        throw error;
    }
}
/** Atomically creates `targetPath`; returns false, leaving it untouched, when it already exists. */
function exclusiveWrite(targetPath, data) {
    const tmpPath = `${targetPath}.${process.pid}.${randomBytes(8).toString("hex")}.tmp`;
    writeFileSync(tmpPath, data, { flag: "wx" });
    try {
        try {
            linkSync(tmpPath, targetPath);
        }
        catch (error) {
            if (error.code === "EEXIST")
                return false;
            // Filesystems without hard links still get an exclusive (non-overwriting) create.
            writeFileSync(targetPath, data, { flag: "wx" });
        }
        return true;
    }
    catch (error) {
        if (error.code === "EEXIST")
            return false;
        throw error;
    }
    finally {
        try {
            unlinkSync(tmpPath);
        }
        catch { /* ignore */ }
    }
}
/** Lists icons already present in the workspace and, when configured, the shared library. */
export function listLocalIcons(options) {
    const shared = sharedRootOf(options.sharedLibraryDir);
    const roots = [
        { root: options.workspaceDir, parts: WORKSPACE_ICON_PARTS, source: "workspace" },
        ...(shared ? [{ root: shared, parts: SHARED_ICON_PARTS, source: "shared" }] : []),
    ];
    const icons = [];
    for (const { root, parts, source } of roots) {
        let dir;
        try {
            dir = containedDir(root, parts, false);
        }
        catch {
            continue;
        }
        if (!dir)
            continue;
        for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
            const name = entry.name.slice(0, -4);
            if (!entry.isFile() || !entry.name.endsWith(".svg") || !isValidIconName(name))
                continue;
            icons.push({ name, path: join(dir, entry.name), source });
        }
    }
    return icons;
}
/**
 * Installs 1..8 named icons. Every icon is resolved (workspace, shared cache, or
 * download) before the first write, so a failed download leaves no partial set.
 * Existing files with different bytes are replaced only with `force`.
 */
export async function installIcons(names, options) {
    const unique = [...new Set(names.map((name) => assertIconName(name)))];
    if (unique.length === 0 || unique.length > MAX_ICONS_PER_INSTALL) {
        throw new Error(`Install between 1 and ${MAX_ICONS_PER_INSTALL} icons per call (requested ${unique.length}).`);
    }
    const iconDir = containedDir(options.workspaceDir, WORKSPACE_ICON_PARTS, true);
    if (!iconDir)
        throw new Error("Refusing to install icons: assets/icons/lucide is not a real workspace directory.");
    const sharedRoot = sharedRootOf(options.sharedLibraryDir);
    let sharedDir;
    if (sharedRoot) {
        try {
            sharedDir = containedDir(sharedRoot, SHARED_ICON_PARTS, true);
        }
        catch {
            sharedDir = undefined;
        }
    }
    const planned = [];
    for (const name of unique) {
        const path = join(iconDir, `${name}.svg`);
        const sharedPath = sharedDir ? join(sharedDir, `${name}.svg`) : undefined;
        const existing = readIconFile(path);
        let cached;
        if (sharedPath) {
            try {
                cached = readIconFile(sharedPath);
            }
            catch {
                cached = undefined;
            }
        }
        let content;
        let origin = "download";
        if (!options.force && existing) {
            origin = "workspace";
        }
        else {
            if (!options.force && cached)
                content = sanitizedOrUndefined(cached);
            if (content !== undefined)
                origin = "shared";
            else
                content = await downloadLucideSvg(name, options);
        }
        planned.push({ name, path, sharedPath, existing, cached, content, origin });
    }
    const icons = planned.map(({ name, path, sharedPath, existing, cached, content, origin }) => {
        let status = "already_installed";
        if (origin === "workspace") {
            if (sanitizedOrUndefined(existing) === undefined)
                status = "kept_existing";
        }
        else if (content !== undefined && (!existing || existing.toString() !== content)) {
            if (options.force) {
                atomicWrite(path, content);
                status = "installed";
            }
            else {
                status = exclusiveWrite(path, content) ? "installed" : "kept_existing";
            }
        }
        let mirrored;
        // Workspace files are client-controlled and never enter the cross-client cache.
        if (sharedPath && origin !== "workspace") {
            try {
                if (origin === "download" && content !== undefined) {
                    if (!options.force)
                        exclusiveWrite(sharedPath, content);
                    else if (cached?.toString() !== content)
                        atomicWrite(sharedPath, content);
                }
                if (lstatIfExists(sharedPath)?.isFile())
                    mirrored = sharedPath;
            }
            catch {
                mirrored = undefined;
            }
        }
        return {
            name,
            status,
            origin,
            path,
            relativePath: [...WORKSPACE_ICON_PARTS, `${name}.svg`].join("/"),
            ...(mirrored ? { sharedPath: mirrored } : {}),
        };
    });
    return { version: LUCIDE_STATIC_VERSION, iconDir, icons };
}
//# sourceMappingURL=icons-install.js.map