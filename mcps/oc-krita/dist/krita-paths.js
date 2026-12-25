/** Cross-platform Krita resource, configuration, and home path resolution helpers. */
import { existsSync as fsExistsSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import process from "node:process";
export function getEnv(env, name) {
    if (env[name] !== undefined)
        return env[name];
    const lower = name.toLowerCase();
    for (const [key, value] of Object.entries(env))
        if (key.toLowerCase() === lower)
            return value;
    return undefined;
}
export function stripQuotes(value) { return value.trim().replace(/^"(.*)"$/, "$1"); }
export function isAbsoluteFor(platform, candidate) {
    if (!candidate || candidate.includes("\0"))
        return false;
    if (platform === "win32")
        return path.win32.isAbsolute(candidate) && /^(?:[A-Za-z]:[\\/]|[\\/]{2}[^\\/])/.test(candidate);
    return path.posix.isAbsolute(candidate);
}
export function safeExists(fileExists, candidatePath) {
    try {
        return fileExists(candidatePath);
    }
    catch {
        return false;
    }
}
export function sanitizeEnvCandidate(raw, platform) {
    if (typeof raw !== "string" || !raw.trim())
        return null;
    const cleaned = stripQuotes(raw);
    if (!cleaned || cleaned.includes("\0") || /[\r\n]/.test(cleaned) || cleaned.startsWith("-"))
        return null;
    return isAbsoluteFor(platform, cleaned) ? cleaned : null;
}
export function resolveHome(platform, env, homeDir) {
    const fromEnv = getEnv(env, "HOME") ?? (platform === "win32" ? getEnv(env, "USERPROFILE") : undefined);
    return homeDir?.trim() || fromEnv?.trim() || homedir();
}
/** True for files inside Flatpak Krita's sandbox home; PIDs recorded there are not host PIDs. */
export function isFlatpakKritaPath(candidatePath) {
    return candidatePath.includes("/.var/app/org.kde.krita/");
}
/**
 * Flatpak Krita's sandbox XDG paths, or undefined when a native Krita takes precedence.
 * Parity with `packages/oc-studio/src/doctor/doctor-krita-bridge.ts`.
 */
export function resolveFlatpakKritaPaths(platform = process.platform, env = process.env, homeDir, existsSync = fsExistsSync) {
    if (platform !== "linux")
        return undefined;
    const posix = path.posix, home = resolveHome(platform, env, homeDir);
    const appDir = posix.join(home, ".var", "app", "org.kde.krita");
    const dataDir = posix.join(appDir, "data", "krita"), kritaRcPath = posix.join(appDir, "config", "kritarc");
    const override = getEnv(env, "KRITA_BIN")?.trim().replace(/^"(.*)"$/, "$1");
    if (override) {
        if (!/(?:^|\/)(?:org\.kde\.krita|flatpak)$/.test(override))
            return undefined;
    }
    else {
        const binDirs = ["/usr/bin", "/usr/local/bin", ...(getEnv(env, "PATH") ?? "").split(":")]
            .filter((dir) => dir.startsWith("/") && !dir.includes("/flatpak/exports/"));
        if (binDirs.some((dir) => safeExists(existsSync, posix.join(dir, "krita"))))
            return undefined;
        const evidence = [
            posix.join(home, ".local", "share", "flatpak", "exports", "bin", "org.kde.krita"),
            "/var/lib/flatpak/exports/bin/org.kde.krita", dataDir, kritaRcPath,
        ];
        if (!evidence.some((candidate) => safeExists(existsSync, candidate)))
            return undefined;
    }
    const pykritaDir = posix.join(dataDir, "pykrita");
    return {
        dataDir, pykritaDir, pluginDir: posix.join(pykritaDir, "oc_krita_bridge"),
        desktopFilePath: posix.join(pykritaDir, "oc_krita_bridge.desktop"), kritaRcPath,
        discoveryPath: posix.join(dataDir, "oc_krita_bridge.json"),
    };
}
/** Resolve kritarc candidates in Krita's read order (`LOCALAPPDATA` first on Windows). */
export function resolveKritaRcPathCandidates(platform = process.platform, env = process.env, homeDir, existsSync = fsExistsSync) {
    const flatpak = resolveFlatpakKritaPaths(platform, env, homeDir, existsSync);
    if (flatpak)
        return [flatpak.kritaRcPath];
    if (platform === "win32") {
        const win = path.win32, home = resolveHome(platform, env, homeDir);
        const appData = getEnv(env, "APPDATA")?.trim() || win.join(home, "AppData", "Roaming");
        const localAppData = getEnv(env, "LOCALAPPDATA")?.trim();
        const out = [];
        if (localAppData && isAbsoluteFor("win32", localAppData))
            out.push(win.join(localAppData, "kritarc"));
        const roaming = win.join(appData, "krita", "kritarc");
        if (!out.some((item) => win.normalize(item).toLowerCase() === win.normalize(roaming).toLowerCase()))
            out.push(roaming);
        return out;
    }
    if (platform === "darwin") {
        return [path.posix.join(resolveHome(platform, env, homeDir), "Library", "Preferences", "kritarc")];
    }
    const configHome = getEnv(env, "XDG_CONFIG_HOME")?.trim() || path.posix.join(resolveHome(platform, env, homeDir), ".config");
    return [path.posix.join(configHome, "kritarc")];
}
/** Resolve Krita resource, plugin, and config paths for the target platform. */
export function resolveKritaResourcePaths(platform = process.platform, env = process.env, homeDir, existsSync = fsExistsSync) {
    const flatpak = resolveFlatpakKritaPaths(platform, env, homeDir, existsSync);
    if (flatpak)
        return flatpak;
    const home = resolveHome(platform, env, homeDir);
    if (platform === "win32") {
        const win = path.win32;
        const appData = getEnv(env, "APPDATA")?.trim() || win.join(home, "AppData", "Roaming");
        const dataDir = win.join(appData, "krita"), pykritaDir = win.join(dataDir, "pykrita");
        const kritaRcPath = resolveKritaRcPathCandidates(platform, env, homeDir)[0];
        return {
            dataDir, pykritaDir, pluginDir: win.join(pykritaDir, "oc_krita_bridge"),
            desktopFilePath: win.join(pykritaDir, "oc_krita_bridge.desktop"), kritaRcPath,
            discoveryPath: win.join(dataDir, "oc_krita_bridge.json"),
        };
    }
    if (platform === "darwin") {
        const posix = path.posix, dataDir = posix.join(home, "Library", "Application Support", "krita"), pykritaDir = posix.join(dataDir, "pykrita");
        return {
            dataDir, pykritaDir, pluginDir: posix.join(pykritaDir, "oc_krita_bridge"),
            desktopFilePath: posix.join(pykritaDir, "oc_krita_bridge.desktop"),
            kritaRcPath: resolveKritaRcPathCandidates(platform, env, homeDir)[0],
            discoveryPath: posix.join(dataDir, "oc_krita_bridge.json"),
        };
    }
    const posix = path.posix;
    const dataHome = getEnv(env, "XDG_DATA_HOME")?.trim() || posix.join(home, ".local", "share");
    const dataDir = posix.join(dataHome, "krita"), pykritaDir = posix.join(dataDir, "pykrita");
    return {
        dataDir, pykritaDir, pluginDir: posix.join(pykritaDir, "oc_krita_bridge"),
        desktopFilePath: posix.join(pykritaDir, "oc_krita_bridge.desktop"),
        kritaRcPath: resolveKritaRcPathCandidates(platform, env, homeDir)[0], discoveryPath: posix.join(dataDir, "oc_krita_bridge.json"),
    };
}
//# sourceMappingURL=krita-paths.js.map