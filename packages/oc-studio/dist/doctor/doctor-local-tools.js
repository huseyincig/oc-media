import { chmodSync, lstatSync, mkdirSync, realpathSync, renameSync, symlinkSync, unlinkSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import { isAbsolute, posix, relative, resolve, sep, win32 } from "node:path";
import { isWindowsRootedPath, pathApiFor, safeWindowsRoot } from "./doctor-path.js";
import { extraPathDirs, missingItem, parseVersionParts, probeBinary, wheelOnlyArgs, windowsLocations, windowsUninstallCandidates, } from "./doctor-probe-helper.js";
import { REALESRGAN_RELEASE_SHA256, downloadRealesrganZip, verifyAndExtractRealesrganZip } from "./doctor-realesrgan-zip.js";
import { findOnPath, getEnvValue, scrubInstallerEnv } from "./doctor-proc.js";
import { doctorTargetTitle } from "./doctor-types.js";
import { installSpec, upstream } from "./upstream-manifest.js";
export { REALESRGAN_RELEASE_SHA256, verifyAndExtractRealesrganZip } from "./doctor-realesrgan-zip.js";
export const REALESRGAN_RELEASE_PAGE_URL = upstream.realesrgan.releasePage;
export const REALESRGAN_RELEASE_URLS = {
    win32: upstream.realesrgan.assets.win32.url,
    darwin: upstream.realesrgan.assets.darwin.url,
    linux: upstream.realesrgan.assets.linux.url,
};
const INSTALL_TIMEOUT_MS = 600_000;
const DOWNLOAD_TIMEOUT_MS = 120_000;
const REMBG_SPEC = installSpec("rembg");
const EDGE_TTS_SPEC = installSpec("edge-tts");
const EDGE_TTS_NOTE = "English + 8 languages are also built into local `hyperframes tts` (Kokoro-82M); `edge-tts` provides Turkish, German, all other languages, and synced captions.";
function probeEnv(deps) {
    return { ...deps.env, LANG: "C", LC_ALL: "C", LANGUAGE: "en" };
}
function basePathApi(platform, base) {
    if (platform === "win32")
        return isWindowsRootedPath(base) ? win32 : posix;
    return pathApiFor(platform, base);
}
const windowsHome = (deps) => getEnvValue(deps.env, "USERPROFILE")?.trim() || deps.homeDir;
function windowsLocalAppData(deps) {
    return windowsLocations(deps).localAppData || basePathApi("win32", windowsHome(deps)).join(windowsHome(deps), "AppData", "Local");
}
/** Parses yt-dlp calendar or semver output such as `2026.03.17` into normalized parts. */
export const parseYtDlpVersion = (output) => parseVersionParts(output);
/** Probes the yt-dlp CLI (calendar versions or semver). */
export async function probeYtDlp(deps) {
    const known = [];
    if (deps.platform === "win32") {
        const loc = windowsLocations(deps);
        const home = windowsHome(deps);
        known.push(...(loc.winGetLinks ? [win32.join(loc.winGetLinks, "yt-dlp.exe")] : []), win32.join(home, ".local", "bin", "yt-dlp.exe"), win32.join(home, "scoop", "shims", "yt-dlp.exe"), ...(await windowsUninstallCandidates(deps, "yt-dlp", ["yt-dlp.exe"])));
    }
    else {
        const api = basePathApi(deps.platform, deps.homeDir);
        known.push("/opt/homebrew/bin/yt-dlp", "/usr/local/bin/yt-dlp", "/usr/bin/yt-dlp", api.join(deps.homeDir, ".local", "bin", "yt-dlp"));
    }
    const override = getEnvValue(deps.env, "YTDLP_BIN")?.trim();
    const found = await probeBinary(deps, ["yt-dlp"], known, parseYtDlpVersion, {
        preferredPaths: override ? [override] : [],
        timeoutMs: 20_000,
    });
    if (!found) {
        return missingItem("yt-dlp", "yt-dlp", doctorTargetTitle("yt-dlp"), "yt-dlp is not installed.", "Install yt-dlp with oc_doctor_apply.");
    }
    const version = found.version?.version;
    return {
        id: "yt-dlp", target: "yt-dlp", title: doctorTargetTitle("yt-dlp"), status: "ok", fixable: false,
        summary: version ? `yt-dlp ${version} is installed.` : "yt-dlp is installed.",
        path: found.path, ...(version ? { version } : {}),
    };
}
/** Returns the managed Real-ESRGAN NCNN Vulkan tools directory for the current platform. */
export function realesrganInstallDir(deps) {
    if (deps.platform === "win32") {
        const base = windowsLocalAppData(deps);
        return basePathApi("win32", base).join(base, "oc-studio", "tools", "realesrgan-ncnn-vulkan");
    }
    return basePathApi(deps.platform, deps.homeDir).join(deps.homeDir, ".local", "share", "oc-studio", "tools", "realesrgan-ncnn-vulkan");
}
async function collectCandidates(deps, names, known, override) {
    const entries = override ? [override] : [];
    for (const name of names) {
        try {
            const found = await findOnPath(name, {
                platform: deps.platform, env: deps.env, existsSync: deps.existsSync, exec: deps.exec,
                extraDirs: extraPathDirs(deps), includeWindowsRegistryRefresh: false,
                ...(deps.signal ? { signal: deps.signal } : {}),
            });
            if (found)
                entries.push(found);
        }
        catch { /* keep checking known locations */ }
    }
    entries.push(...known);
    const seen = new Set();
    const candidates = [];
    for (const entry of entries) {
        const key = deps.platform === "win32" || /^[A-Za-z]:[\\/]/.test(entry) ? entry.toLowerCase() : entry;
        if (!entry || seen.has(key))
            continue;
        seen.add(key);
        candidates.push(entry);
    }
    return candidates;
}
/** Probes Real-ESRGAN NCNN Vulkan, accepting its non-zero `-h` usage exit status. */
export async function probeRealesrgan(deps) {
    const managed = realesrganInstallDir(deps);
    const api = basePathApi(deps.platform, managed);
    const binaryName = deps.platform === "win32" ? "realesrgan-ncnn-vulkan.exe" : "realesrgan-ncnn-vulkan";
    const known = [api.join(managed, binaryName)];
    if (deps.platform === "win32") {
        const home = windowsHome(deps);
        known.push(win32.join(home, ".local", "bin", binaryName), win32.join(home, "scoop", "shims", binaryName));
    }
    else {
        known.push(api.join(deps.homeDir, ".local", "bin", binaryName), "/usr/local/bin/realesrgan-ncnn-vulkan", "/opt/homebrew/bin/realesrgan-ncnn-vulkan", "/usr/bin/realesrgan-ncnn-vulkan");
    }
    const override = getEnvValue(deps.env, "REALESRGAN_BIN")?.trim();
    const candidates = await collectCandidates(deps, ["realesrgan-ncnn-vulkan"], known, override);
    let foundPath;
    for (const candidate of candidates) {
        if (deps.signal?.aborted)
            break;
        if (candidate !== "realesrgan-ncnn-vulkan") {
            try {
                if (!deps.existsSync(candidate))
                    continue;
            }
            catch {
                continue;
            }
        }
        let result;
        try {
            result = await deps.exec(candidate, ["-h"], {
                timeoutMs: 8_000, env: probeEnv(deps), ...(deps.signal ? { signal: deps.signal } : {}),
            });
        }
        catch {
            continue;
        }
        const raw = `${result.stdout}\n${result.stderr}`;
        const accepted = !result.timedOut && !result.aborted && result.errorCode !== "ENOENT" &&
            (/usage:\s*realesrgan-ncnn-vulkan/i.test(raw) || (result.ok && result.status === 0));
        if (accepted) {
            foundPath = candidate;
            break;
        }
    }
    if (!foundPath) {
        return missingItem("realesrgan", "realesrgan", doctorTargetTitle("realesrgan"), "Real-ESRGAN NCNN Vulkan is not installed.", "Install Real-ESRGAN NCNN Vulkan with oc_doctor_apply.");
    }
    const pathApi = basePathApi(deps.platform, foundPath);
    let realPath = foundPath;
    try {
        realPath = realpathSync(foundPath);
    }
    catch { /* virtual or nonexistent test paths */ }
    const modelsDirs = [
        pathApi.join(pathApi.dirname(realPath), "models"),
        pathApi.join(pathApi.dirname(foundPath), "models"),
        pathApi.join(managed, "models"),
    ].filter((dir, index, list) => list.indexOf(dir) === index);
    let modelsPresent = false;
    for (const dir of modelsDirs) {
        try {
            if (deps.readDir(dir).some((entry) => /\.param$/i.test(entry))) {
                modelsPresent = true;
                break;
            }
        }
        catch { /* check next models directory */ }
        try {
            if (deps.existsSync(pathApi.join(dir, "realesrgan-x4plus.param"))) {
                modelsPresent = true;
                break;
            }
        }
        catch { /* check next models directory */ }
    }
    const base = { id: "realesrgan", target: "realesrgan", title: doctorTargetTitle("realesrgan"), path: foundPath };
    if (!modelsPresent) {
        return {
            ...base, status: "warning", fixable: true,
            summary: "Real-ESRGAN NCNN Vulkan is installed but its models directory (model weights) is missing; reinstall with oc_doctor_apply.",
            hint: "Reinstall Real-ESRGAN NCNN Vulkan and model weights with oc_doctor_apply.",
        };
    }
    return { ...base, status: "ok", fixable: false, summary: "Real-ESRGAN NCNN Vulkan is installed." };
}
/** Returns the isolated venv directory for rembg. */
export function rembgVenvDir(deps) {
    if (deps.platform === "win32") {
        const base = windowsLocalAppData(deps);
        return basePathApi("win32", base).join(base, "oc-studio", "venvs", "rembg");
    }
    return basePathApi(deps.platform, deps.homeDir).join(deps.homeDir, ".local", "share", "oc-studio", "venvs", "rembg");
}
/** Returns the isolated venv directory for Edge TTS. */
export function edgeTtsVenvDir(deps) {
    if (deps.platform === "win32") {
        const base = windowsLocalAppData(deps);
        return basePathApi("win32", base).join(base, "oc-studio", "venvs", "edge-tts");
    }
    return basePathApi(deps.platform, deps.homeDir).join(deps.homeDir, ".local", "share", "oc-studio", "venvs", "edge-tts");
}
/** Probes rembg, preferring the managed isolated venv binary. */
export async function probeRembg(deps) {
    const venvDir = rembgVenvDir(deps);
    const api = basePathApi(deps.platform, venvDir);
    const venvBinary = deps.platform === "win32" ? api.join(venvDir, "Scripts", "rembg.exe") : api.join(venvDir, "bin", "rembg");
    const known = [venvBinary];
    if (deps.platform === "win32") {
        known.push(win32.join(windowsHome(deps), ".local", "bin", "rembg.exe"));
    }
    else {
        known.push(api.join(deps.homeDir, ".local", "bin", "rembg"), "/opt/homebrew/bin/rembg", "/usr/local/bin/rembg");
    }
    const override = getEnvValue(deps.env, "REMBG_BIN")?.trim();
    const preferredPaths = [...(override ? [override] : []), venvBinary];
    const found = await probeBinary(deps, ["rembg"], known, parseVersionParts, { preferredPaths, timeoutMs: 60_000 });
    if (!found) {
        return missingItem("rembg", "rembg", doctorTargetTitle("rembg"), "rembg is not installed.", "Install rembg in an isolated environment with oc_doctor_apply.");
    }
    const version = found.version?.version;
    return {
        id: "rembg", target: "rembg", title: doctorTargetTitle("rembg"), status: "ok", fixable: false,
        summary: version ? `rembg ${version} is installed.` : "rembg is installed.",
        path: found.path, ...(version ? { version } : {}),
    };
}
function uvToolBinDirs(deps) {
    const dirs = [];
    const configured = getEnvValue(deps.env, "UV_TOOL_BIN_DIR")?.trim();
    if (configured)
        dirs.push(configured);
    if (deps.platform !== "win32") {
        const xdgBin = getEnvValue(deps.env, "XDG_BIN_HOME")?.trim();
        if (xdgBin)
            dirs.push(xdgBin);
    }
    return dirs;
}
function edgeTtsKnownPaths(deps, uvDirs) {
    const exe = deps.platform === "win32" ? "edge-tts.exe" : "edge-tts";
    const known = [];
    if (deps.platform === "win32") {
        const loc = windowsLocations(deps);
        const home = windowsHome(deps);
        const local = windowsLocalAppData(deps);
        known.push(win32.join(home, ".local", "bin", exe), ...(loc.winGetLinks ? [win32.join(loc.winGetLinks, exe)] : []), ...(loc.appData ? [win32.join(loc.appData, "uv", "bin", exe), win32.join(loc.appData, "uv", "tools", "edge-tts", "Scripts", exe)] : []), win32.join(local, "uv", "bin", exe), win32.join(local, "uv", "tools", "edge-tts", "Scripts", exe), win32.join(home, ".local", "share", "uv", "tools", "edge-tts", "Scripts", exe), win32.join(home, ".local", "share", "uv", "tools", "edge-tts", "bin", exe));
        for (const dir of uvDirs)
            known.push(basePathApi("win32", dir).join(dir, exe));
        return known;
    }
    const api = basePathApi(deps.platform, deps.homeDir);
    const xdgData = getEnvValue(deps.env, "XDG_DATA_HOME")?.trim();
    known.push(api.join(deps.homeDir, ".local", "bin", exe), "/opt/homebrew/bin/edge-tts", "/usr/local/bin/edge-tts", "/usr/bin/edge-tts", api.join(deps.homeDir, ".local", "share", "uv", "tools", "edge-tts", "bin", exe), ...(xdgData ? [basePathApi(deps.platform, xdgData).join(xdgData, "uv", "tools", "edge-tts", "bin", exe)] : []));
    for (const dir of uvDirs)
        known.push(basePathApi(deps.platform, dir).join(dir, exe));
    return known;
}
/** Probes Edge TTS, preferring EDGE_TTS_BIN and its isolated venv binary before PATH/uv locations. */
export async function probeEdgeTts(deps) {
    const title = doctorTargetTitle("edge-tts");
    const venvDir = edgeTtsVenvDir(deps);
    const api = basePathApi(deps.platform, venvDir);
    const venvBinary = deps.platform === "win32"
        ? api.join(venvDir, "Scripts", "edge-tts.exe")
        : api.join(venvDir, "bin", "edge-tts");
    const known = edgeTtsKnownPaths(deps, uvToolBinDirs(deps));
    const override = getEnvValue(deps.env, "EDGE_TTS_BIN")?.trim();
    const preferredPaths = [...(override ? [override] : []), venvBinary];
    const found = await probeBinary(deps, ["edge-tts"], known, parseVersionParts, {
        preferredPaths,
        timeoutMs: 20_000,
    });
    if (!found) {
        return missingItem("edge-tts", "edge-tts", title, `Edge TTS is not installed. ${EDGE_TTS_NOTE}`, `Install Edge TTS in an isolated environment with oc_doctor_apply. ${EDGE_TTS_NOTE}`);
    }
    const version = found.version?.version;
    return {
        id: "edge-tts",
        target: "edge-tts",
        title,
        status: "ok",
        fixable: false,
        summary: version
            ? `Edge TTS ${version} is installed. ${EDGE_TTS_NOTE}`
            : `Edge TTS is installed. ${EDGE_TTS_NOTE}`,
        path: found.path,
        ...(version ? { version } : {}),
    };
}
function knownToolPaths(deps, kind) {
    if (deps.platform === "win32") {
        const home = windowsHome(deps);
        const local = windowsLocalAppData(deps);
        const homeApi = basePathApi("win32", home);
        const localApi = basePathApi("win32", local);
        const exe = kind === "python" ? "python.exe" : `${kind}.exe`;
        const paths = [homeApi.join(home, ".local", "bin", exe), localApi.join(local, "Microsoft", "WinGet", "Links", exe)];
        if (kind === "uv")
            paths.push(homeApi.join(home, ".cargo", "bin", exe));
        if (kind === "python") {
            const systemRoot = safeWindowsRoot(getEnvValue(deps.env, "SystemRoot"));
            paths.push(localApi.join(local, "Programs", "Python", "Python312", exe), localApi.join(local, "Programs", "Python", "Python311", exe), basePathApi("win32", systemRoot).join(systemRoot, "py.exe"));
        }
        return paths;
    }
    const api = basePathApi(deps.platform, deps.homeDir);
    if (kind === "uv")
        return [api.join(deps.homeDir, ".local", "bin", "uv"), api.join(deps.homeDir, ".cargo", "bin", "uv"), "/opt/homebrew/bin/uv", "/usr/local/bin/uv", "/usr/bin/uv"];
    if (kind === "pipx")
        return [api.join(deps.homeDir, ".local", "bin", "pipx"), "/opt/homebrew/bin/pipx", "/usr/local/bin/pipx", "/usr/bin/pipx"];
    return ["/usr/bin/python3", "/usr/bin/python", "/usr/local/bin/python3", "/opt/homebrew/bin/python3", api.join(deps.homeDir, ".local", "bin", "python3")];
}
async function findTool(deps, names, known) {
    for (const name of names) {
        try {
            const found = await findOnPath(name, {
                platform: deps.platform, env: deps.env, existsSync: deps.existsSync, exec: deps.exec,
                extraDirs: extraPathDirs(deps), includeWindowsRegistryRefresh: false,
                ...(deps.signal ? { signal: deps.signal } : {}),
            });
            if (found)
                return found;
        }
        catch {
            // Continue checking remaining executables and known paths.
        }
    }
    for (const candidate of known) {
        try {
            if (deps.existsSync(candidate))
                return candidate;
        }
        catch { /* ignore inaccessible path */ }
    }
    return undefined;
}
const WINDOWS_APPS_STUB = /[\\/]WindowsApps[\\/]/i;
async function findWindowsPython(deps) {
    const known = knownToolPaths(deps, "python");
    for (const candidate of known.filter((entry) => /python\.exe$/i.test(entry))) {
        if (WINDOWS_APPS_STUB.test(candidate))
            continue;
        try {
            if (deps.existsSync(candidate))
                return candidate;
        }
        catch { /* ignore inaccessible path */ }
    }
    for (const name of ["python", "py", "python3"]) {
        try {
            const found = await findOnPath(name, {
                platform: deps.platform, env: deps.env, existsSync: deps.existsSync, exec: deps.exec,
                extraDirs: extraPathDirs(deps), includeWindowsRegistryRefresh: false,
                ...(deps.signal ? { signal: deps.signal } : {}),
            });
            if (found && !WINDOWS_APPS_STUB.test(found))
                return found;
        }
        catch {
            // Continue checking remaining executables and known paths.
        }
    }
    for (const candidate of known) {
        if (WINDOWS_APPS_STUB.test(candidate))
            continue;
        try {
            if (deps.existsSync(candidate))
                return candidate;
        }
        catch { /* ignore inaccessible path */ }
    }
    return undefined;
}
function installStep(file, args, timeoutMs = INSTALL_TIMEOUT_MS) {
    // Never the client workspace: installers pick up config and modules from their cwd.
    return { file, args, timeoutMs, cwd: tmpdir() };
}
/** Plans a user-local uv or pipx tool install for one package spec. */
export async function planUvPipxToolInstall(deps, spec, quoteManual = false, onlyBinaryPackages = []) {
    const display = quoteManual ? `"${spec}"` : spec;
    const flags = wheelOnlyArgs(onlyBinaryPackages);
    const uv = await findTool(deps, ["uv"], knownToolPaths(deps, "uv"));
    if (uv)
        return { steps: [installStep(uv, ["tool", "install", "--no-config", ...flags.uv, spec])], manualCommand: [uv, "tool install", ...flags.uv, display].join(" ") };
    const pipx = await findTool(deps, ["pipx"], knownToolPaths(deps, "pipx"));
    if (pipx)
        return { steps: [installStep(pipx, ["install", ...flags.pipx, spec])], manualCommand: [pipx, "install", ...flags.pipx, display].join(" ") };
    return undefined;
}
/** Plans an isolated Python tool install via uv, pipx, or a dedicated venv (never global pip). */
export async function planIsolatedPythonToolInstall(deps, spec, venvDir, quoteManual = false, onlyBinaryPackages = []) {
    const display = quoteManual ? `"${spec}"` : spec;
    const flags = wheelOnlyArgs(onlyBinaryPackages);
    const direct = await planUvPipxToolInstall(deps, spec, quoteManual, onlyBinaryPackages);
    if (direct)
        return direct;
    const python = deps.platform === "win32"
        ? await findWindowsPython(deps)
        : await findTool(deps, ["python3", "python", "py"], knownToolPaths(deps, "python"));
    if (python) {
        if (deps.platform !== "win32") {
            let missingEnsurepip = false;
            try {
                const probe = await deps.exec(python, ["-I", "-c", "import ensurepip"], {
                    timeoutMs: 4_000, env: scrubInstallerEnv(probeEnv(deps)), cwd: tmpdir(),
                    ...(deps.signal ? { signal: deps.signal } : {}),
                });
                const text = `${probe.stderr}\n${probe.stdout}\n${probe.error ?? ""}`;
                if (/ModuleNotFoundError|No module named ['"]?ensurepip\b/i.test(text))
                    missingEnsurepip = true;
            }
            catch { /* fall back to the venv plan when the probe cannot run */ }
            if (missingEnsurepip) {
                return {
                    steps: [],
                    manualCommand: `Python at ${python} is missing ensurepip (python3-venv). Install uv with "curl -LsSf https://astral.sh/uv/install.sh | sh" or run "sudo apt-get install -y python3-venv pipx", then re-run oc_doctor_apply.`,
                };
            }
        }
        const venvApi = basePathApi(deps.platform, venvDir);
        const venvPython = deps.platform === "win32" ? venvApi.join(venvDir, "Scripts", "python.exe") : venvApi.join(venvDir, "bin", "python");
        const pyLauncher = deps.platform === "win32" && /(?:^|[\\/])py\.exe$/i.test(python);
        const venvArgs = pyLauncher ? ["-3", "-I", "-m", "venv", venvDir] : ["-I", "-m", "venv", venvDir];
        return {
            steps: [
                installStep(python, venvArgs, 120_000),
                installStep(venvPython, ["-I", "-m", "pip", "install", "--upgrade", ...flags.pip, spec]),
            ],
            manualCommand: `${python} ${pyLauncher ? "-3 " : ""}-I -m venv ${venvDir} && ${venvPython} -I -m pip install --upgrade ${[...flags.pip, spec].join(" ")}`,
        };
    }
    const uvManual = [...flags.uv, display].join(" "), pipxManual = [...flags.pipx, display].join(" ");
    return { steps: [], manualCommand: `Install uv (https://docs.astral.sh/uv/) or pipx, then run uv tool install ${uvManual} or pipx install ${pipxManual}.` };
}
/** Plans an isolated rembg install via uv, pipx, or a dedicated Python venv (never global pip). */
export async function planRembgInstall(deps) {
    return planIsolatedPythonToolInstall(deps, REMBG_SPEC, rembgVenvDir(deps), true, ["llvmlite", "numba", "onnxruntime", "numpy", "scipy"]);
}
/** Plans an isolated Edge TTS install via uv, pipx, or a dedicated Python venv (never global pip). */
export async function planEdgeTtsInstall(deps) {
    return planIsolatedPythonToolInstall(deps, EDGE_TTS_SPEC, edgeTtsVenvDir(deps), false);
}
function edgeTtsFailureAction(message, errorCode, command, exitCode) {
    return {
        target: "edge-tts",
        status: "failed",
        message,
        errorCode,
        ...(command ? { command } : {}),
        ...(typeof exitCode === "number" ? { exitCode } : {}),
    };
}
function classifyEdgeTtsExecFailure(result) {
    if (result.aborted)
        return "aborted";
    if (result.timedOut)
        return "timeout";
    const text = `${result.stderr}\n${result.stdout}\n${result.error ?? ""}`;
    if (result.errorCode === "EACCES" ||
        result.errorCode === "EPERM" ||
        /permission denied|access is denied|requires elevation|must be run as root|operation not permitted|password is required|terminal is required|no tty present|not allowed to execute|in the sudoers|\bEACCES\b|\bEPERM\b/i.test(text)) {
        return "permission-denied";
    }
    if (result.errorCode === "ENOENT" || result.status === 126 || result.status === 127)
        return "not-found";
    return "command-failed";
}
function edgeTtsFailureDetail(result) {
    const output = `${result.stderr}\n${result.stdout}`.trim();
    const line = output.split(/\r?\n/).find((entry) => entry.trim().length > 0) ?? result.error ?? "command failed";
    return line.trim().slice(0, 220);
}
/** Installs Edge TTS in an isolated uv/pipx/venv environment (zero GPU, no local model weights). */
export async function installEdgeTts(deps, signal) {
    const target = "edge-tts";
    const activeSignal = signal ?? deps.signal;
    if (activeSignal?.aborted) {
        return { target, status: "skipped", message: "Aborted before running installer.", errorCode: "aborted" };
    }
    const plan = await planEdgeTtsInstall(deps);
    if (plan.steps.length === 0) {
        return edgeTtsFailureAction(`No installer is available for ${doctorTargetTitle(target)}. Manual action: ${plan.manualCommand}`, "not-found");
    }
    for (const step of plan.steps) {
        if (activeSignal?.aborted) {
            return { target, status: "skipped", message: "Aborted before running installer.", errorCode: "aborted" };
        }
        let result;
        try {
            result = await deps.exec(step.file, step.args, {
                timeoutMs: step.timeoutMs,
                env: scrubInstallerEnv(step.env ? { ...deps.env, ...step.env } : deps.env),
                ...(step.cwd ? { cwd: step.cwd } : {}),
                ...(activeSignal ? { signal: activeSignal } : {}),
            });
        }
        catch (error) {
            const detail = error instanceof Error ? error.message : String(error);
            return edgeTtsFailureAction(`Installer failed: ${detail}. Manual command: ${plan.manualCommand}`, "command-failed", [step.file, ...step.args]);
        }
        if (!result.ok) {
            const errorCode = classifyEdgeTtsExecFailure(result);
            if (errorCode === "aborted") {
                return { target, status: "skipped", message: "Aborted before running installer.", errorCode: "aborted" };
            }
            const manual = errorCode === "permission-denied"
                ? ` Permission was denied; run manually with elevation: ${plan.manualCommand}`
                : ` Manual command: ${plan.manualCommand}`;
            return edgeTtsFailureAction(`Installer failed: ${edgeTtsFailureDetail(result)}.${manual}`, errorCode, [step.file, ...step.args], result.status);
        }
    }
    return {
        target,
        status: "installed",
        message: `Installed ${doctorTargetTitle(target)} in an isolated environment.`,
    };
}
function failureAction(message, errorCode, command, exitCode) {
    return {
        target: "realesrgan", status: "failed", message, errorCode,
        ...(command ? { command } : {}), ...(typeof exitCode === "number" ? { exitCode } : {}),
    };
}
function manualHint(url, destDir) {
    return `Download manually from ${url} and extract it into ${destDir}.`;
}
function isPathInsideDir(child, parent) {
    const rel = relative(parent, child);
    return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}
function isRegularFile(candidate) {
    try {
        return lstatSync(candidate).isFile();
    }
    catch {
        return false;
    }
}
function linkManagedBinary(deps, binaryPath) {
    if (deps.platform === "win32")
        return;
    if (!isRegularFile(binaryPath))
        return;
    try {
        chmodSync(binaryPath, 0o755);
    }
    catch { /* best effort */ }
    const homeApi = basePathApi(deps.platform, deps.homeDir);
    const linkDir = homeApi.join(deps.homeDir, ".local", "bin");
    const linkPath = homeApi.join(linkDir, "realesrgan-ncnn-vulkan");
    const destDir = realesrganInstallDir(deps);
    let realDest = resolve(destDir);
    try {
        realDest = realpathSync(destDir);
    }
    catch { /* synthetic calls may not create destDir */ }
    try {
        mkdirSync(linkDir, { recursive: true });
        try {
            const existing = lstatSync(linkPath);
            if (!existing.isSymbolicLink())
                return;
            let existingTarget;
            try {
                existingTarget = realpathSync(linkPath);
            }
            catch {
                return;
            }
            if (!isPathInsideDir(existingTarget, realDest))
                return;
        }
        catch (error) {
            if (error.code !== "ENOENT")
                return;
        }
        const target = resolve(binaryPath);
        const tempLink = homeApi.join(linkDir, `.realesrgan-ncnn-vulkan-${randomBytes(6).toString("hex")}.tmp`);
        try {
            symlinkSync(target, tempLink);
            renameSync(tempLink, linkPath);
        }
        catch {
            try {
                unlinkSync(tempLink);
            }
            catch { /* ignore */ }
        }
    }
    catch {
        // Symlink creation is best effort; the managed binary remains usable directly.
    }
}
/** Verifies, extracts, and links a Real-ESRGAN ZIP; optional digest is for internal tests only. */
export function extractAndInstallRealesrgan(deps, zip, expectedSha256) {
    const url = REALESRGAN_RELEASE_URLS[deps.platform] ?? REALESRGAN_RELEASE_PAGE_URL;
    const destDir = realesrganInstallDir(deps);
    try {
        verifyAndExtractRealesrganZip(zip, destDir, deps.platform, expectedSha256);
    }
    catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        return failureAction(`${detail} ${manualHint(url, destDir)}`, "command-failed");
    }
    const api = basePathApi(deps.platform, destDir);
    const binaryPath = api.join(destDir, deps.platform === "win32" ? "realesrgan-ncnn-vulkan.exe" : "realesrgan-ncnn-vulkan");
    linkManagedBinary(deps, binaryPath);
    return { target: "realesrgan", status: "installed", message: `Installed Real-ESRGAN NCNN Vulkan to ${destDir}.` };
}
/** Downloads, hash-verifies, and extracts the official Real-ESRGAN NCNN Vulkan archive. */
export async function applyRealesrganInstall(deps, signal) {
    const url = REALESRGAN_RELEASE_URLS[deps.platform];
    const destDir = realesrganInstallDir(deps);
    if (!url) {
        return failureAction(`No prebuilt Real-ESRGAN NCNN Vulkan archive is available for ${deps.platform}. ${manualHint(REALESRGAN_RELEASE_PAGE_URL, destDir)}`, "not-found");
    }
    const expectedSha256 = REALESRGAN_RELEASE_SHA256[deps.platform];
    if (!expectedSha256) {
        return failureAction(`No pinned Real-ESRGAN archive digest is available for ${deps.platform}. ${manualHint(url, destDir)}`, "not-found");
    }
    const activeSignal = signal ?? deps.signal;
    if (activeSignal?.aborted)
        return failureAction("Real-ESRGAN installation aborted.", "aborted");
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; controller.abort(); }, DOWNLOAD_TIMEOUT_MS);
    const onAbort = () => controller.abort();
    activeSignal?.addEventListener("abort", onAbort, { once: true });
    let zip;
    try {
        zip = await downloadRealesrganZip(deps.fetchImpl, url, { controller });
    }
    catch (error) {
        if (activeSignal?.aborted)
            return failureAction("Real-ESRGAN installation aborted.", "aborted");
        if (timedOut)
            return failureAction(`Real-ESRGAN download timed out. ${manualHint(url, destDir)}`, "timeout");
        const detail = error instanceof Error ? error.message : String(error);
        const code = error?.code;
        if (code === "too-large" || code === "http-error") {
            return failureAction(`${detail} ${manualHint(url, destDir)}`, "command-failed");
        }
        return failureAction(`Real-ESRGAN download failed: ${detail}. ${manualHint(url, destDir)}`, "command-failed");
    }
    finally {
        clearTimeout(timer);
        activeSignal?.removeEventListener("abort", onAbort);
    }
    if (activeSignal?.aborted)
        return failureAction("Real-ESRGAN installation aborted.", "aborted");
    if (zip.length < 4 || zip[0] !== 0x50 || zip[1] !== 0x4b || zip[2] !== 0x03 || zip[3] !== 0x04) {
        return failureAction(`Downloaded Real-ESRGAN archive is not a valid ZIP file. ${manualHint(url, destDir)}`, "command-failed");
    }
    return extractAndInstallRealesrgan(deps, zip, expectedSha256);
}
//# sourceMappingURL=doctor-local-tools.js.map