import { randomBytes } from "node:crypto";
import { existsSync as fsExistsSync, lstatSync, mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { win32 } from "node:path";
import { isMonorepoCheckout, writeFileAtomicSync } from "./doctor-config-patch.js";
import { pathApiFor } from "./doctor-path.js";
import { getEnvValue } from "./doctor-proc.js";
import { doctorTargetTitle } from "./doctor-types.js";
export const KRITA_BRIDGE_PLUGIN_NAME = "oc_krita_bridge";
export const KRITA_BRIDGE_DESKTOP_FILE = "oc_krita_bridge.desktop";
export const KRITA_BRIDGE_DISCOVERY_FILE = "oc_krita_bridge.json";
export const KRITA_BRIDGE_RPC_PATH = "/v1/rpc";
export const KRITA_BRIDGE_TOKEN_HEADER = "X-OC-Krita-Token";
function resolveHome(platform, env, homeDir) {
    return homeDir.trim() || (getEnvValue(env, "HOME") ?? (platform === "win32" ? getEnvValue(env, "USERPROFILE") : undefined))?.trim() || "";
}
function resolveKritaRcCandidates(platform, env, homeDir) {
    if (platform === "win32") {
        const win = win32;
        const home = resolveHome(platform, env, homeDir);
        const appData = getEnvValue(env, "APPDATA")?.trim() || win.join(home, "AppData", "Roaming");
        const localAppData = getEnvValue(env, "LOCALAPPDATA")?.trim();
        const out = [];
        if (localAppData && win.isAbsolute(localAppData))
            out.push(win.join(localAppData, "kritarc"));
        const roaming = win.join(appData, "krita", "kritarc");
        if (!out.some((item) => win.normalize(item).toLowerCase() === win.normalize(roaming).toLowerCase())) {
            out.push(roaming);
        }
        return out;
    }
    const home = resolveHome(platform, env, homeDir);
    const xdg = getEnvValue(env, "XDG_CONFIG_HOME")?.trim();
    const api = pathApiFor(platform, home, xdg);
    if (platform === "darwin") {
        return [api.join(home, "Library", "Preferences", "kritarc")];
    }
    const configHome = xdg || api.join(home, ".config");
    return [api.join(configHome, "kritarc")];
}
/** Flatpak Krita's sandbox XDG paths, or undefined when a native Krita takes precedence. */
function resolveFlatpakKritaPaths(platform, env, homeDir, existsSync) {
    if (platform !== "linux")
        return undefined;
    const home = resolveHome(platform, env, homeDir);
    if (!home)
        return undefined;
    const api = pathApiFor(platform, home);
    const exists = (candidatePath) => {
        try {
            return existsSync(candidatePath);
        }
        catch {
            return false;
        }
    };
    const appDir = api.join(home, ".var", "app", "org.kde.krita");
    const dataDir = api.join(appDir, "data", "krita");
    const kritaRcPath = api.join(appDir, "config", "kritarc");
    const override = getEnvValue(env, "KRITA_BIN")?.trim().replace(/^"(.*)"$/, "$1");
    if (override) {
        if (!/(?:^|\/)(?:org\.kde\.krita|flatpak)$/.test(override))
            return undefined;
    }
    else {
        const binDirs = ["/usr/bin", "/usr/local/bin", ...(getEnvValue(env, "PATH") ?? "").split(":")]
            .filter((dir) => dir.startsWith("/") && !dir.includes("/flatpak/exports/"));
        if (binDirs.some((dir) => exists(api.join(dir, "krita"))))
            return undefined;
        const evidence = [
            api.join(home, ".local", "share", "flatpak", "exports", "bin", "org.kde.krita"),
            "/var/lib/flatpak/exports/bin/org.kde.krita",
            dataDir,
            kritaRcPath,
        ];
        if (!evidence.some(exists))
            return undefined;
    }
    const pykritaDir = api.join(dataDir, "pykrita");
    return {
        dataDir,
        pykritaDir,
        pluginDir: api.join(pykritaDir, KRITA_BRIDGE_PLUGIN_NAME),
        desktopFilePath: api.join(pykritaDir, KRITA_BRIDGE_DESKTOP_FILE),
        kritaRcPath,
        kritaRcCandidates: [kritaRcPath],
        discoveryPath: api.join(dataDir, KRITA_BRIDGE_DISCOVERY_FILE),
    };
}
/** Resolves Krita resource paths with parity to `mcps/oc-krita/src/krita-paths.ts`. */
export function resolveKritaBridgePaths(platform, env, homeDir, existsSync = fsExistsSync) {
    const flatpak = resolveFlatpakKritaPaths(platform, env, homeDir, existsSync);
    if (flatpak)
        return flatpak;
    const candidates = resolveKritaRcCandidates(platform, env, homeDir);
    if (platform === "win32") {
        const win = win32;
        const home = resolveHome(platform, env, homeDir);
        const appData = getEnvValue(env, "APPDATA")?.trim() || win.join(home, "AppData", "Roaming");
        const dataDir = win.join(appData, "krita");
        const pykritaDir = win.join(dataDir, "pykrita");
        return {
            dataDir,
            pykritaDir,
            pluginDir: win.join(pykritaDir, KRITA_BRIDGE_PLUGIN_NAME),
            desktopFilePath: win.join(pykritaDir, KRITA_BRIDGE_DESKTOP_FILE),
            kritaRcPath: candidates[0] ?? win.join(appData, "krita", "kritarc"),
            kritaRcCandidates: candidates,
            discoveryPath: win.join(dataDir, KRITA_BRIDGE_DISCOVERY_FILE),
        };
    }
    const home = resolveHome(platform, env, homeDir);
    const xdgData = getEnvValue(env, "XDG_DATA_HOME")?.trim();
    const api = pathApiFor(platform, home, xdgData);
    if (platform === "darwin") {
        const dataDir = api.join(home, "Library", "Application Support", "krita");
        const pykritaDir = api.join(dataDir, "pykrita");
        return {
            dataDir,
            pykritaDir,
            pluginDir: api.join(pykritaDir, KRITA_BRIDGE_PLUGIN_NAME),
            desktopFilePath: api.join(pykritaDir, KRITA_BRIDGE_DESKTOP_FILE),
            kritaRcPath: candidates[0] ?? api.join(home, "Library", "Preferences", "kritarc"),
            kritaRcCandidates: candidates,
            discoveryPath: api.join(dataDir, KRITA_BRIDGE_DISCOVERY_FILE),
        };
    }
    const dataHome = xdgData || api.join(home, ".local", "share");
    const dataDir = api.join(dataHome, "krita");
    const pykritaDir = api.join(dataDir, "pykrita");
    return {
        dataDir,
        pykritaDir,
        pluginDir: api.join(pykritaDir, KRITA_BRIDGE_PLUGIN_NAME),
        desktopFilePath: api.join(pykritaDir, KRITA_BRIDGE_DESKTOP_FILE),
        kritaRcPath: candidates[0] ?? api.join(home, ".config", "kritarc"),
        kritaRcCandidates: candidates,
        discoveryPath: api.join(dataDir, KRITA_BRIDGE_DISCOVERY_FILE),
    };
}
function parseRcLines(content) {
    const eol = content.includes("\r\n") ? "\r\n" : "\n";
    return { lines: content.replace(/\r?\n$/, "").split(/\r?\n/).filter((line, i, all) => all.length > 1 || line !== ""), eol, trailing: /\r?\n$/.test(content) };
}
function findPythonSection(lines) {
    let header = -1;
    let end = lines.length;
    for (let index = 0; index < lines.length; index += 1) {
        const match = lines[index]?.match(/^\s*\[([^\]]+)\]\s*$/);
        if (!match)
            continue;
        if (header >= 0) {
            end = index;
            break;
        }
        if ((match[1] ?? "").trim().toLowerCase() === "python")
            header = index;
    }
    return header < 0 ? null : { header, end };
}
export function isPluginEnabledInRc(content) {
    const { lines } = parseRcLines(content);
    const range = findPythonSection(lines);
    if (!range)
        return false;
    for (let index = range.header + 1; index < range.end; index += 1) {
        const match = lines[index]?.match(/^\s*enable_oc_krita_bridge\s*=\s*(.*?)\s*$/i);
        if (match)
            return /^(?:true|1|yes|on)$/i.test(match[1] ?? "");
    }
    return false;
}
export function setPluginEnabledInRc(content, enabled) {
    const value = `enable_oc_krita_bridge=${enabled ? "true" : "false"}`;
    const { lines, eol, trailing } = parseRcLines(content);
    const range = findPythonSection(lines);
    if (range) {
        for (let index = range.header + 1; index < range.end; index += 1) {
            if (/^\s*enable_oc_krita_bridge\s*=/i.test(lines[index] ?? "")) {
                lines[index] = value;
                return lines.join(eol) + (trailing || content.length === 0 ? eol : "");
            }
        }
        lines.splice(range.end, 0, value);
        return lines.join(eol) + (trailing || content.length === 0 ? eol : "");
    }
    if (lines.length > 0 && lines[lines.length - 1]?.trim() !== "")
        lines.push("");
    lines.push("[python]", value);
    return lines.join(eol) + eol;
}
/** Finds the bundled pykrita source (monorepo `../../mcps/oc-krita/pykrita` or npm-bundled `<packageRoot>/mcps/oc-krita/pykrita`). */
export function resolveBundledPykritaDir(packageRoot, _workspaceDir, platform = process.platform, existsSync = fsExistsSync) {
    const api = pathApiFor(platform, packageRoot, _workspaceDir);
    const candidates = [
        ...(isMonorepoCheckout(packageRoot, existsSync, platform)
            ? [api.resolve(packageRoot, "..", "..", "mcps", "oc-krita", "pykrita")]
            : []),
        api.resolve(packageRoot, "mcps", "oc-krita", "pykrita"),
    ];
    for (const candidate of candidates) {
        try {
            if (existsSync(api.join(candidate, KRITA_BRIDGE_DESKTOP_FILE)) &&
                existsSync(api.join(candidate, KRITA_BRIDGE_PLUGIN_NAME))) {
                return candidate;
            }
        }
        catch {
            // Try next candidate.
        }
    }
    return undefined;
}
function parseDiscovery(text) {
    if (text === undefined)
        return {};
    let parsed;
    try {
        parsed = JSON.parse(text.replace(/^\uFEFF/, ""));
    }
    catch {
        return { error: "Krita bridge discovery file contains invalid JSON." };
    }
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
        return { error: "Krita bridge discovery file must contain a JSON object." };
    }
    const record = parsed;
    const token = record.token;
    if (typeof token !== "string" || token.length < 32 || /[\r\n\0]/.test(token)) {
        return { error: "Krita bridge discovery token is missing or too short." };
    }
    let port = typeof record.port === "number"
        ? record.port
        : typeof record.port === "string" && record.port.trim()
            ? Number(record.port)
            : Number.NaN;
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
        if (typeof record.url === "string") {
            try {
                const parsedPort = new URL(record.url).port;
                if (parsedPort)
                    port = Number(parsedPort);
            }
            catch {
                // Invalid URL handled below.
            }
        }
    }
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
        return { error: "Krita bridge discovery port is invalid." };
    }
    if (typeof record.url === "string" && record.url.trim()) {
        let url;
        try {
            url = new URL(record.url.trim());
        }
        catch {
            return { error: `Invalid Krita bridge discovery URL: ${record.url}` };
        }
        if (url.protocol !== "http:" || url.hostname !== "127.0.0.1" || url.username || url.password) {
            return { error: "Krita bridge URL must use loopback host 127.0.0.1 over http." };
        }
        if (url.port && Number(url.port) !== port) {
            return { error: "Krita bridge discovery URL port does not match port." };
        }
        if (url.pathname && url.pathname !== "/") {
            return { error: "Krita bridge discovery URL must not contain a path." };
        }
    }
    if (record.pid !== undefined) {
        if (typeof record.pid !== "number" || !Number.isInteger(record.pid) || record.pid < 0) {
            return { error: "Krita bridge discovery pid must be a non-negative integer." };
        }
    }
    return {
        info: {
            port,
            token,
            ...(typeof record.pid === "number" ? { pid: record.pid } : {}),
            ...(typeof record.url === "string" ? { raw: record.url } : {}),
        },
    };
}
async function pingBridge(deps, discovery) {
    const timeout = AbortSignal.timeout(2_000);
    const signal = deps.signal ? AbortSignal.any([deps.signal, timeout]) : timeout;
    try {
        const response = await deps.fetchImpl(`http://127.0.0.1:${discovery.port}${KRITA_BRIDGE_RPC_PATH}`, {
            method: "POST",
            headers: { "Content-Type": "application/json", [KRITA_BRIDGE_TOKEN_HEADER]: discovery.token },
            body: JSON.stringify({ op: "ping", args: {}, timeoutMs: 2000 }),
            signal,
        });
        if (!response.ok)
            return false;
        const payload = (await response.json());
        if (typeof payload !== "object" || payload === null)
            return false;
        const record = payload;
        return record.ok === true || record.code === "BRIDGE_BUSY";
    }
    catch {
        return false;
    }
}
function findOutdatedBridgeFiles(deps, paths, readText = (candidatePath) => deps.readText(candidatePath)) {
    const sourceDir = resolveBundledPykritaDir(deps.packageRoot, deps.workspaceDir, deps.platform, deps.existsSync);
    if (!sourceDir)
        return [];
    const api = pathApiFor(deps.platform, paths.pykritaDir, sourceDir);
    const drifted = [];
    const sourceDesktop = readText(api.join(sourceDir, KRITA_BRIDGE_DESKTOP_FILE));
    if (sourceDesktop !== undefined) {
        const installedDesktop = readText(paths.desktopFilePath);
        if (installedDesktop !== sourceDesktop)
            drifted.push(KRITA_BRIDGE_DESKTOP_FILE);
    }
    const sourcePluginDir = api.join(sourceDir, KRITA_BRIDGE_PLUGIN_NAME);
    const sourcePyFiles = deps.readDir(sourcePluginDir).filter((name) => name.endsWith(".py")).sort();
    const sourcePySet = new Set(sourcePyFiles);
    for (const name of sourcePyFiles) {
        const expected = readText(api.join(sourcePluginDir, name));
        if (expected === undefined)
            continue;
        const actual = readText(api.join(paths.pluginDir, name));
        if (actual !== expected)
            drifted.push(name);
    }
    const installedPyFiles = deps
        .readDir(paths.pluginDir)
        .filter((name) => name.endsWith(".py"))
        .sort();
    for (const name of installedPyFiles) {
        if (!sourcePySet.has(name))
            drifted.push(name);
    }
    return drifted;
}
/** Probes bridge files, OS kritarc enablement, discovery file, and live loopback ping. */
export async function probeKritaBridge(deps) {
    const paths = resolveKritaBridgePaths(deps.platform, deps.env, deps.homeDir, deps.existsSync);
    const safe = (candidatePath) => { try {
        return deps.existsSync(candidatePath);
    }
    catch {
        return false;
    } };
    const readErrors = [];
    const readText = (candidatePath) => {
        try {
            return deps.readText(candidatePath);
        }
        catch (error) {
            const detail = error instanceof Error ? error.message : String(error);
            readErrors.push(`${candidatePath}: ${detail}`);
            return undefined;
        }
    };
    const pyFiles = deps.readDir(paths.pluginDir).filter((name) => name.endsWith(".py"));
    const installed = safe(paths.desktopFilePath) &&
        pyFiles.length > 0 &&
        (pyFiles.includes("__init__.py") || pyFiles.includes("bridge_server.py"));
    const candidates = [...new Set([...paths.kritaRcCandidates, paths.kritaRcPath])];
    let rcPath = paths.kritaRcPath;
    let enabled = false;
    for (const candidate of candidates) {
        const content = readText(candidate);
        if (content !== undefined && isPluginEnabledInRc(content)) {
            enabled = true;
            rcPath = candidate;
            break;
        }
    }
    const discoveryText = readText(paths.discoveryPath);
    const discovery = parseDiscovery(discoveryText);
    let running = false;
    if (discovery.info)
        running = await pingBridge(deps, discovery.info);
    const base = {
        id: "krita-bridge",
        target: "krita-bridge",
        title: doctorTargetTitle("krita-bridge"),
        status: "missing",
        summary: "",
        fixable: true,
        path: paths.pluginDir,
    };
    if (readErrors.length > 0) {
        return {
            ...base,
            status: "warning",
            fixable: false,
            summary: `Krita bridge check could not read ${readErrors.length} path(s): ${readErrors[0]}`,
            detail: readErrors.join("\n"),
            hint: "Fix file permissions for the Krita bridge files and re-run oc_doctor.",
        };
    }
    if (!installed || !enabled) {
        const missing = [];
        if (!installed)
            missing.push("plugin files");
        if (!enabled)
            missing.push("kritarc [python] enable_oc_krita_bridge=true");
        return {
            ...base,
            summary: `Krita bridge is not fully installed: missing ${missing.join(" and ")}.`,
            detail: `pluginDir=${paths.pluginDir}; kritarc=${paths.kritaRcPath}; discovery=${paths.discoveryPath}`,
            hint: "Install or update the bundled PyKrita bridge with oc_doctor_apply.",
            installCommand: "oc_doctor_apply targets=[\"krita-bridge\"] confirm=true",
        };
    }
    const drifted = findOutdatedBridgeFiles(deps, paths, readText);
    if (readErrors.length > 0) {
        return {
            ...base,
            status: "warning",
            fixable: false,
            summary: `Krita bridge check could not read ${readErrors.length} path(s): ${readErrors[0]}`,
            detail: readErrors.join("\n"),
            hint: "Fix file permissions for the Krita bridge files and re-run oc_doctor.",
        };
    }
    if (drifted.length > 0) {
        return {
            ...base,
            status: "outdated",
            fixable: true,
            summary: `Krita bridge plugin files are outdated or incomplete (${drifted.join(", ")}).`,
            detail: `pluginDir=${paths.pluginDir}; kritarc=${rcPath}; discovery=${paths.discoveryPath}`,
            hint: "Update the bundled PyKrita bridge files with oc_doctor_apply.",
            installCommand: "oc_doctor_apply targets=[\"krita-bridge\"] confirm=true",
        };
    }
    if (running) {
        return {
            ...base,
            status: "ok",
            fixable: false,
            summary: "Krita bridge is installed, enabled, and responding on loopback.",
            detail: `kritarc=${rcPath}; discovery=${paths.discoveryPath}`,
        };
    }
    if (discovery.error) {
        return {
            ...base,
            status: "warning",
            fixable: false,
            summary: discovery.error,
            detail: `kritarc=${rcPath}; discovery=${paths.discoveryPath}`,
            hint: "Remove the invalid discovery file or launch Krita so the bridge rewrites it cleanly.",
        };
    }
    return {
        ...base,
        status: "ok",
        fixable: false,
        summary: "Krita bridge is installed and enabled (starts silently on demand when Krita tools run).",
        detail: `kritarc=${rcPath}; discovery=${paths.discoveryPath}`,
    };
}
function assertSafePluginDir(pluginDir, platform) {
    const api = pathApiFor(platform, pluginDir);
    const trimmed = pluginDir.replace(/[\\/]+$/, "");
    if (!trimmed || api.basename(trimmed) !== KRITA_BRIDGE_PLUGIN_NAME) {
        throw new Error(`Refusing to modify unexpected plugin directory: ${pluginDir}`);
    }
}
function assertRegularSourceFile(filePath) {
    let stat;
    try {
        stat = lstatSync(filePath);
    }
    catch {
        throw new Error(`Unable to inspect bundled Krita bridge file: ${filePath}`);
    }
    if (stat.isSymbolicLink() || !stat.isFile()) {
        throw new Error(`Refusing to copy non-regular or symlink Krita bridge file: ${filePath}`);
    }
}
function assertRegularSourceDir(dirPath) {
    let stat;
    try {
        stat = lstatSync(dirPath);
    }
    catch {
        throw new Error(`Unable to inspect bundled Krita bridge directory: ${dirPath}`);
    }
    if (stat.isSymbolicLink() || !stat.isDirectory()) {
        throw new Error(`Refusing to copy non-directory or symlink Krita bridge path: ${dirPath}`);
    }
}
/** Atomically installs the bundled bridge files and enables them in kritarc. */
export function installKritaBridge(deps) {
    const paths = resolveKritaBridgePaths(deps.platform, deps.env, deps.homeDir, deps.existsSync);
    assertSafePluginDir(paths.pluginDir, deps.platform);
    const sourceDir = resolveBundledPykritaDir(deps.packageRoot, deps.workspaceDir, deps.platform, deps.existsSync);
    if (!sourceDir) {
        throw new Error("Bundled Krita bridge source was not found under mcps/oc-krita/pykrita.");
    }
    const api = pathApiFor(deps.platform, paths.pykritaDir, sourceDir);
    const sourceDesktop = api.join(sourceDir, KRITA_BRIDGE_DESKTOP_FILE);
    const sourcePluginDir = api.join(sourceDir, KRITA_BRIDGE_PLUGIN_NAME);
    assertRegularSourceFile(sourceDesktop);
    assertRegularSourceDir(sourcePluginDir);
    const desktopContent = deps.readText(sourceDesktop);
    if (desktopContent === undefined)
        throw new Error(`Missing Krita bridge desktop file: ${sourceDesktop}`);
    const sourceNames = deps
        .readDir(sourcePluginDir)
        .filter((name) => name.endsWith(".py"))
        .sort();
    if (sourceNames.length === 0) {
        throw new Error(`Bundled Krita bridge plugin has no Python files: ${sourcePluginDir}`);
    }
    const contents = new Map();
    for (const name of sourceNames) {
        const sourceFile = api.join(sourcePluginDir, name);
        assertRegularSourceFile(sourceFile);
        const content = deps.readText(sourceFile);
        if (content === undefined)
            throw new Error(`Unable to read bundled bridge file: ${name}`);
        contents.set(name, content);
    }
    const staleTemp = /^\.oc_krita_bridge\.(?:tmp-|old-|desktop\.\d+\.[0-9a-f]+\.tmp$)/;
    for (const name of deps.readDir(paths.pykritaDir).filter((n) => staleTemp.test(n))) {
        try {
            rmSync(api.join(paths.pykritaDir, name), { recursive: true, force: true });
        }
        catch { /* best effort */ }
    }
    mkdirSync(paths.pykritaDir, { recursive: true });
    writeFileAtomicSync(paths.desktopFilePath, desktopContent);
    const suffix = `${process.pid}-${randomBytes(6).toString("hex")}`;
    const tempDir = api.join(paths.pykritaDir, `.${KRITA_BRIDGE_PLUGIN_NAME}.tmp-${suffix}`);
    const oldDir = api.join(paths.pykritaDir, `.${KRITA_BRIDGE_PLUGIN_NAME}.old-${suffix}`);
    const copied = [paths.desktopFilePath];
    try {
        mkdirSync(tempDir, { recursive: true });
        for (const [name, content] of contents) {
            const target = api.join(tempDir, name);
            writeFileSync(target, content, { encoding: "utf8", mode: 0o644 });
            copied.push(api.join(paths.pluginDir, name));
        }
        const hadExisting = deps.existsSync(paths.pluginDir);
        if (hadExisting)
            renameSync(paths.pluginDir, oldDir);
        try {
            renameSync(tempDir, paths.pluginDir);
        }
        catch (error) {
            if (hadExisting) {
                try {
                    renameSync(oldDir, paths.pluginDir);
                }
                catch { /* best-effort restore */ }
            }
            throw error;
        }
        if (hadExisting)
            rmSync(oldDir, { recursive: true, force: true });
    }
    catch (error) {
        try {
            rmSync(tempDir, { recursive: true, force: true });
        }
        catch { /* best effort */ }
        throw error;
    }
    let rcTarget = paths.kritaRcPath;
    for (const candidate of paths.kritaRcCandidates) {
        if (deps.readText(candidate) !== undefined) {
            rcTarget = candidate;
            break;
        }
    }
    const rcContent = deps.readText(rcTarget) ?? "";
    writeFileAtomicSync(rcTarget, setPluginEnabledInRc(rcContent, true));
    return {
        files: copied,
        pluginDir: paths.pluginDir,
        kritaRcPath: rcTarget,
        desktopFilePath: paths.desktopFilePath,
    };
}
//# sourceMappingURL=doctor-krita-bridge.js.map