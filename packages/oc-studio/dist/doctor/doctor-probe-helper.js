import { posix, win32 } from "node:path";
import { isWindowsRootedPath, pathApiFor, safeWindowsRoot } from "./doctor-path.js";
import { expandWindowsEnv, findOnPath, getEnvValue } from "./doctor-proc.js";
import { isOlderVersion, upstream } from "./upstream-manifest.js";
function toParts(match) {
    if (!match)
        return undefined;
    const major = Number(match[1]);
    const minor = Number(match[2]);
    const patch = match[3] === undefined ? 0 : Number(match[3]);
    if (![major, minor, patch].every(Number.isFinite))
        return undefined;
    return { version: `${major}.${minor}.${patch}`, major, minor, patch };
}
export function parseVersionParts(output) {
    const clean = output.replace(/^\uFEFF/, "");
    return toParts(clean.match(/v?(\d+)\.(\d+)(?:\.(\d+))?/));
}
export function parseInkscapeVersion(output) {
    return toParts(output.match(/Inkscape\s+(\d+)\.(\d+)(?:\.(\d+))?/i)) ?? parseVersionParts(output);
}
export function parseGimpVersion(output) {
    const clean = output.replace(/^\uFEFF/, "");
    const localized = clean.match(/(?:GIMP|GNU)[^\r\n]*?\b(?:version|sürüm|versión|versió|versione|versão|версия|wersja|versie)\b[\s:=-]*v?(\d+)\.(\d+)(?:\.(\d+))?/i);
    if (localized)
        return toParts(localized);
    const versionWord = clean.match(/\b(?:version|sürüm|versión|versió|versione|versão|версия|wersja|versie)\b[\s:=-]*v?(\d+)\.(\d+)(?:\.(\d+))?/i);
    const gnu = clean.match(/\bGNU\b[^\r\n]*?v?(\d+)\.(\d+)(?:\.(\d+))?/);
    return toParts(versionWord) ?? toParts(gnu) ?? parseVersionParts(clean);
}
export function parseKritaVersion(output) {
    return toParts(output.match(/(?:Krita[\s-]+(?:version\s*[:=-]?\s*)?|version\s*[:=-]?\s*)v?(\d+)\.(\d+)(?:\.(\d+))?/i)) ??
        parseVersionParts(output);
}
export function parseFfmpegVersion(output) {
    const match = output.match(/ffmpeg\s+version\s+(\S+)/i) ?? output.match(/ffprobe\s+version\s+(\S+)/i);
    const parsed = match ? parseVersionParts(match[1] ?? "") : undefined;
    return parsed ?? parseVersionParts(output);
}
export function parseNodeVersion(output) {
    return toParts(output.trim().match(/^v?(\d+)\.(\d+)(?:\.(\d+))?/)) ?? parseVersionParts(output);
}
export function parseHyperframesVersion(output) {
    return parseVersionParts(output);
}
export function isSupportedNodeVersion(value) {
    const parts = typeof value === "string" ? parseNodeVersion(value) : value;
    if (!parts)
        return false;
    return !isOlderVersion(parts.version, upstream.node.min);
}
export function windowsLocations(deps) {
    const env = deps.env;
    const localAppData = getEnvValue(env, "LOCALAPPDATA")?.trim() || undefined;
    const appData = getEnvValue(env, "APPDATA")?.trim() || undefined;
    return {
        programFiles: getEnvValue(env, "ProgramFiles")?.trim() || getEnvValue(env, "ProgramW6432")?.trim() || "C:\\Program Files",
        programFilesX86: getEnvValue(env, "ProgramFiles(x86)")?.trim() || "C:\\Program Files (x86)",
        ...(localAppData ? { localAppData } : {}),
        ...(appData ? { appData } : {}),
        ...(localAppData ? { winGetLinks: win32.join(localAppData, "Microsoft", "WinGet", "Links") } : {}),
    };
}
/** Returns the managed npm global prefix for user-local CLI installs. */
export function managedNpmPrefixDir(deps) {
    if (deps.platform === "win32") {
        const loc = windowsLocations(deps);
        const home = getEnvValue(deps.env, "USERPROFILE")?.trim() || deps.homeDir;
        const homeApi = isWindowsRootedPath(home) ? win32 : posix;
        const base = loc.localAppData || homeApi.join(home, "AppData", "Local");
        const baseApi = isWindowsRootedPath(base) ? win32 : posix;
        return baseApi.join(base, "oc-studio", "npm");
    }
    const api = pathApiFor(deps.platform, deps.homeDir);
    return api.join(deps.homeDir, ".local", "share", "oc-studio", "npm");
}
/** Returns the managed npm global bin directory (`prefix/bin` on POSIX, the prefix root on Windows). */
export function managedNpmBinDir(deps) {
    const prefix = managedNpmPrefixDir(deps);
    if (deps.platform === "win32")
        return prefix;
    return pathApiFor(deps.platform, prefix).join(prefix, "bin");
}
export function extraPathDirs(deps) {
    const managedBin = managedNpmBinDir(deps);
    if (deps.platform === "win32") {
        const loc = windowsLocations(deps);
        return [
            ...(loc.winGetLinks ? [loc.winGetLinks] : []),
            ...(loc.appData ? [win32.join(loc.appData, "npm")] : []),
            managedBin,
        ];
    }
    const api = pathApiFor(deps.platform, deps.homeDir);
    return [
        "/opt/homebrew/bin",
        "/usr/local/bin",
        api.join(deps.homeDir, ".local", "bin"),
        managedBin,
    ];
}
export function flatpakWrappers(deps, appId) {
    const api = pathApiFor(deps.platform, deps.homeDir);
    return [
        api.join(deps.homeDir, ".local", "share", "flatpak", "exports", "bin", appId),
        `/var/lib/flatpak/exports/bin/${appId}`,
    ];
}
/** Each installer's spelling of "never build these packages from source". */
export function wheelOnlyArgs(packages) {
    const pip = packages.length > 0 ? [`--only-binary=${packages.join(",")}`] : [];
    return { uv: packages.flatMap((name) => ["--no-build-package", name]), pipx: pip.map((arg) => `--pip-args=${arg}`), pip };
}
/** Queries Windows Uninstall registry keys so winget-installed apps are found without a restart. */
export async function windowsUninstallCandidates(deps, pattern, exeNames) {
    if (deps.platform !== "win32")
        return [];
    const regExe = win32.join(safeWindowsRoot(getEnvValue(deps.env, "SystemRoot")), "System32", "reg.exe");
    const roots = [
        "HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall",
        "HKLM\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall",
        "HKCU\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall",
    ];
    const found = [];
    const lowerNames = new Set(exeNames.map((name) => name.toLowerCase()));
    for (const root of roots) {
        if (deps.signal?.aborted)
            break;
        let result;
        try {
            result = await deps.exec(regExe, ["query", root, "/s", "/f", pattern, "/d"], {
                timeoutMs: 5_000,
                env: deps.env,
                ...(deps.signal ? { signal: deps.signal } : {}),
            });
        }
        catch {
            continue;
        }
        if (!result?.ok)
            continue;
        for (const line of result.stdout.split(/\r?\n/)) {
            const match = line.match(/^\s*(.+?)\s+REG_(?:SZ|EXPAND_SZ)\s+(.*)$/i);
            if (!match)
                continue;
            const raw = (match[2] ?? "").trim().replace(/^"(.*)"$/, "$1");
            const expanded = expandWindowsEnv(raw, deps.env).trim();
            const exe = expanded.match(/[A-Za-z]:\\[^\r\n"]+?\.exe/i)?.[0];
            if (exe) {
                if (lowerNames.has(win32.basename(exe).toLowerCase()))
                    found.push(exe);
                continue;
            }
            if (/^[A-Za-z]:\\/.test(expanded)) {
                for (const name of exeNames) {
                    found.push(win32.join(expanded, name));
                    found.push(win32.join(expanded, "bin", name));
                }
            }
        }
    }
    return found;
}
function probeEnv(deps) {
    const env = { ...deps.env, LANG: "C", LC_ALL: "C", LANGUAGE: "en" };
    if (deps.platform === "linux" && !getEnvValue(deps.env, "QT_QPA_PLATFORM")?.trim()) {
        env.QT_QPA_PLATFORM = "offscreen";
    }
    return env;
}
export async function probeBinary(deps, names, knownPaths, parser, options = {}) {
    const preferred = (options.preferredPaths ?? [])
        .map((entry) => entry.trim())
        .filter((entry) => entry.length > 0);
    const pathCandidates = [];
    for (const name of names) {
        const found = await findOnPath(name, {
            platform: deps.platform,
            env: deps.env,
            existsSync: deps.existsSync,
            exec: deps.exec,
            extraDirs: extraPathDirs(deps),
            ...(deps.signal ? { signal: deps.signal } : {}),
        });
        if (found)
            pathCandidates.push(found);
    }
    const candidates = [...preferred, ...pathCandidates, ...knownPaths];
    const seen = new Set();
    let fallback;
    const execEnv = probeEnv(deps);
    for (const candidate of candidates) {
        const windowsPath = deps.platform === "win32" || isWindowsRootedPath(candidate);
        const key = windowsPath ? candidate.toLowerCase() : candidate;
        if (seen.has(key))
            continue;
        seen.add(key);
        if (!names.includes(candidate)) {
            try {
                if (!deps.existsSync(candidate))
                    continue;
            }
            catch {
                continue;
            }
        }
        if (deps.signal?.aborted)
            return undefined;
        let result;
        try {
            result = await deps.exec(candidate, options.versionArgs ? [...options.versionArgs] : ["--version"], {
                timeoutMs: options.timeoutMs ?? 8_000,
                env: execEnv,
                ...(deps.signal ? { signal: deps.signal } : {}),
            });
        }
        catch {
            continue;
        }
        if (!result.ok || result.status !== 0)
            continue;
        const raw = `${result.stdout}\n${result.stderr}`.trim();
        const version = parser(raw);
        const probe = { path: candidate, raw, ...(version ? { version } : {}) };
        if (!options.supported)
            return probe;
        if (version && options.supported(version))
            return probe;
        if (!fallback)
            fallback = probe;
    }
    return fallback;
}
export function missingItem(id, target, title, summary, hint, fixable = true) {
    return { id, ...(target ? { target } : {}), title, status: "missing", summary, fixable, hint };
}
//# sourceMappingURL=doctor-probe-helper.js.map