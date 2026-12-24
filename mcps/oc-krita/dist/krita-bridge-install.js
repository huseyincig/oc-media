/** PyKrita plugin atomic file install/uninstall and kritarc helpers for oc-krita. */
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
export const KRITA_BRIDGE_PLUGIN_NAME = "oc_krita_bridge";
export const KRITA_BRIDGE_DESKTOP_FILE = "oc_krita_bridge.desktop";
function parseKritaRcLines(content) {
    const eol = content.includes("\r\n") ? "\r\n" : "\n";
    const hadTrailingNewline = /\r?\n$/.test(content);
    const body = content.replace(/\r?\n$/, "");
    return { lines: body.length === 0 ? [] : body.split(/\r?\n/), eol, hadTrailingNewline };
}
function findSectionRange(lines) {
    let header = -1;
    let end = lines.length;
    for (let index = 0; index < lines.length; index += 1) {
        const match = lines[index].match(/^\s*\[([^\]]+)\]\s*$/);
        if (!match)
            continue;
        if (header >= 0) {
            end = index;
            break;
        }
        if (match[1].trim().toLowerCase() === "python")
            header = index;
    }
    return header < 0 ? null : { header, end };
}
export function isPluginEnabledInRc(content) {
    const { lines } = parseKritaRcLines(content);
    const range = findSectionRange(lines);
    if (!range)
        return false;
    for (let index = range.header + 1; index < range.end; index += 1) {
        const match = lines[index].match(/^\s*enable_oc_krita_bridge\s*=\s*(.*?)\s*$/i);
        if (match)
            return /^(?:true|1|yes|on)$/i.test(match[1]);
    }
    return false;
}
export function setPluginEnabledInRc(content, enabled) {
    const value = `enable_oc_krita_bridge=${enabled ? "true" : "false"}`;
    const { lines, eol, hadTrailingNewline } = parseKritaRcLines(content);
    const range = findSectionRange(lines);
    if (range) {
        for (let index = range.header + 1; index < range.end; index += 1) {
            if (/^\s*enable_oc_krita_bridge\s*=/i.test(lines[index])) {
                lines[index] = value;
                return lines.join(eol) + (hadTrailingNewline || content.length === 0 ? eol : "");
            }
        }
        lines.splice(range.end, 0, value);
        return lines.join(eol) + (hadTrailingNewline || content.length === 0 ? eol : "");
    }
    if (lines.length > 0 && lines[lines.length - 1].trim() !== "")
        lines.push("");
    lines.push("[python]", value);
    return lines.join(eol) + eol;
}
export function atomicWriteFileSync(targetPath, content) {
    const directory = path.dirname(targetPath);
    mkdirSync(directory, { recursive: true });
    const tempPath = path.join(directory, `.${path.basename(targetPath)}.${process.pid}.${randomBytes(8).toString("hex")}.tmp`);
    try {
        writeFileSync(tempPath, content, { flag: "wx", mode: 0o644 });
        renameSync(tempPath, targetPath);
    }
    catch (error) {
        try {
            unlinkSync(tempPath);
        }
        catch { /* absent or already renamed */ }
        throw error;
    }
}
export function readTextIfExists(targetPath) {
    try {
        return readFileSync(targetPath, "utf8");
    }
    catch (error) {
        if (error.code === "ENOENT")
            return "";
        throw error;
    }
}
export function defaultBundledPykritaDir() {
    return fileURLToPath(new URL("../pykrita", import.meta.url));
}
export function safeExists(check, candidatePath) {
    try {
        return check(candidatePath);
    }
    catch {
        return false;
    }
}
export function assertSafePluginDir(pluginDir, createError) {
    const trimmed = pluginDir.replace(/[\\/]+$/, "");
    const base = trimmed.split(/[\\/]/).pop();
    if (!trimmed || base !== KRITA_BRIDGE_PLUGIN_NAME) {
        throw createError(`Refusing to modify unexpected plugin directory: ${pluginDir}`, "UNSAFE_PLUGIN_DIR");
    }
}
function sweepStalePluginTemps(pykritaDir) {
    let entries;
    try {
        entries = readdirSync(pykritaDir);
    }
    catch {
        return;
    }
    for (const name of entries) {
        if (!/^\.oc_krita_bridge\.(?:tmp-|old-|desktop\.\d+\.[0-9a-f]+\.tmp$)/.test(name))
            continue;
        try {
            rmSync(path.join(pykritaDir, name), { recursive: true, force: true });
        }
        catch { /* best effort */ }
    }
}
export function copyPluginAtomically(sourceDir, paths, createError) {
    assertSafePluginDir(paths.pluginDir, createError);
    sweepStalePluginTemps(paths.pykritaDir);
    const sourceDesktop = path.join(sourceDir, KRITA_BRIDGE_DESKTOP_FILE);
    const sourcePluginDir = path.join(sourceDir, KRITA_BRIDGE_PLUGIN_NAME);
    const sourceFiles = readdirSync(sourcePluginDir, { withFileTypes: true })
        .filter((entry) => entry.isFile() && entry.name.endsWith(".py"))
        .map((entry) => entry.name)
        .sort();
    if (sourceFiles.length === 0) {
        throw createError(`Bundled bridge plugin has no Python files: ${sourcePluginDir}`, "PLUGIN_SOURCE_MISSING");
    }
    mkdirSync(paths.pykritaDir, { recursive: true });
    atomicWriteFileSync(paths.desktopFilePath, readFileSync(sourceDesktop));
    const tempDir = path.join(paths.pykritaDir, `.${KRITA_BRIDGE_PLUGIN_NAME}.tmp-${process.pid}-${randomBytes(6).toString("hex")}`);
    mkdirSync(tempDir, { recursive: true });
    const copied = [paths.desktopFilePath];
    try {
        for (const name of sourceFiles) {
            writeFileSync(path.join(tempDir, name), readFileSync(path.join(sourcePluginDir, name)), { mode: 0o644 });
            copied.push(path.join(paths.pluginDir, name));
        }
        const backupDir = path.join(paths.pykritaDir, `.${KRITA_BRIDGE_PLUGIN_NAME}.old-${process.pid}-${randomBytes(6).toString("hex")}`);
        const hadExisting = safeExists(existsSync, paths.pluginDir);
        if (hadExisting)
            renameSync(paths.pluginDir, backupDir);
        try {
            renameSync(tempDir, paths.pluginDir);
        }
        catch (error) {
            if (hadExisting) {
                try {
                    renameSync(backupDir, paths.pluginDir);
                }
                catch { /* best effort restore */ }
            }
            throw error;
        }
        if (hadExisting)
            rmSync(backupDir, { recursive: true, force: true });
    }
    catch (error) {
        rmSync(tempDir, { recursive: true, force: true });
        throw error;
    }
    return copied;
}
//# sourceMappingURL=krita-bridge-install.js.map