import { createHash, randomBytes } from "node:crypto";
import { chmodSync, closeSync, lstatSync, mkdirSync, mkdtempSync, openSync, readSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, unlinkSync, } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, posix, relative, resolve, sep, win32 } from "node:path";
import { planIsolatedPythonToolInstall } from "./doctor-local-tools.js";
import { isWindowsRootedPath, pathApiFor } from "./doctor-path.js";
import { findOnPath, getEnvValue } from "./doctor-proc.js";
import { extractSafeZipArchive } from "./doctor-realesrgan-zip.js";
import { extractSafeTarGz } from "./doctor-tar.js";
import { downloadBufferWithPolicy, downloadFileWithSha256, VideoDownloadError } from "./doctor-video-download.js";
import { MAKEMYCLIP_MIN_NODE_MAJOR, MAX_WHISPER_CPP_DOWNLOAD_BYTES, MAX_WHISPER_MODEL_DOWNLOAD_BYTES, WHISPER_CPP_RELEASE_TAG, WHISPER_MODEL_OVERRIDE_MIN_BYTES, WHISPER_SMALL_MODEL_BYTES, WHISPER_SMALL_MODEL_SHA256, WHISPER_SMALL_MODEL_URL, findBundledMakeMyClipSkillsDir, inspectWhisperModelFile, probeNodeVersion, scenedetectVenvDir, whisperCppReleaseSha256, whisperCppReleaseUrl, whisperInstallDir, whisperModelPath, } from "./doctor-video-tools.js";
const WHISPER_ARCHIVE_HOSTS = new Set(["github.com", "objects.githubusercontent.com", "release-assets.githubusercontent.com"]);
const WHISPER_MODEL_HOSTS = new Set([
    "huggingface.co", "cdn-lfs.huggingface.co", "cdn-lfs-us-1.huggingface.co",
    "cas-bridge.xethub.hf.co", "cas-server.xethub.hf.co",
]);
function isAllowedWhisperArchiveHost(host) {
    return WHISPER_ARCHIVE_HOSTS.has(host.toLowerCase());
}
function isAllowedWhisperModelHost(host) {
    const h = host.toLowerCase();
    return WHISPER_MODEL_HOSTS.has(h) || (h.endsWith(".xethub.hf.co") && h.length > ".xethub.hf.co".length);
}
function basePathApi(platform, base) {
    if (platform === "win32")
        return isWindowsRootedPath(base) ? win32 : posix;
    return pathApiFor(platform, base);
}
function failure(target, message, errorCode, command, exitCode) {
    return {
        target, status: "failed", message, errorCode,
        ...(command ? { command } : {}), ...(typeof exitCode === "number" ? { exitCode } : {}),
    };
}
function failureDetail(result) {
    const line = `${result.stderr}\n${result.stdout}\n${result.error ?? ""}`.split(/\r?\n/).find((entry) => entry.trim().length > 0) ?? "command failed";
    return line.trim().slice(0, 220);
}
function execFailureCode(result, signal) {
    if (signal?.aborted || result.aborted)
        return "aborted";
    if (result.timedOut)
        return "timeout";
    if (result.errorCode === "ENOENT" || result.status === 126 || result.status === 127)
        return "not-found";
    const text = `${result.stderr}\n${result.stdout}\n${result.error ?? ""}`;
    if (result.errorCode === "EACCES" || result.errorCode === "EPERM" || /permission denied|access is denied/i.test(text))
        return "permission-denied";
    return "command-failed";
}
function manualForWhisperCpp(platform, arch, destDir) {
    const url = whisperCppReleaseUrl(platform, arch);
    if (url)
        return `Download manually from ${url} and extract it into ${destDir}.`;
    return `Download a Whisper.cpp ${WHISPER_CPP_RELEASE_TAG} build from https://github.com/ggml-org/whisper.cpp/releases/tag/${WHISPER_CPP_RELEASE_TAG} and extract it into ${destDir}.`;
}
/** Plans an isolated PySceneDetect install via uv, pipx, or a dedicated venv (never global pip). */
export async function planScenedetectInstall(deps) {
    const separator = deps.platform === "win32" ? ";" : ":";
    const pathValue = getEnvValue(deps.env, "PATH");
    const filteredPath = (pathValue ?? "")
        .split(separator)
        .filter((entry) => entry.trim().length > 0 && !/gimp|krita/i.test(entry))
        .join(separator);
    const normalizedEnv = {};
    for (const [key, value] of Object.entries(deps.env)) {
        if (key.toLowerCase() === "path")
            continue;
        normalizedEnv[key] = value;
    }
    normalizedEnv.PATH = filteredPath;
    const safeDeps = {
        ...deps,
        env: normalizedEnv,
        existsSync: (candidate) => !/gimp|krita/i.test(candidate) && deps.existsSync(candidate),
    };
    const plan = await planIsolatedPythonToolInstall(safeDeps, "scenedetect-headless", scenedetectVenvDir(deps));
    return {
        ...plan,
        steps: plan.steps.map((step) => ({ ...step, env: { ...(step.env ?? {}), PATH: filteredPath } })),
    };
}
/** Verifies Node.js >= 24 and plans the global MakeMyClip Editor CLI install. */
export async function planMakeMyClipInstall(deps) {
    const node = await probeNodeVersion(deps);
    const major = node?.version?.major;
    if (major === undefined || major < MAKEMYCLIP_MIN_NODE_MAJOR) {
        const detected = node?.version?.version ?? "not found";
        return {
            steps: [],
            manualCommand: `MakeMyClip Editor requires Node.js ${MAKEMYCLIP_MIN_NODE_MAJOR} or newer (detected ${detected}). Upgrade Node.js from https://nodejs.org and run: npm install -g @makemyclip/editor@latest`,
        };
    }
    const steps = [
        { file: "npm", args: ["install", "-g", "@makemyclip/editor@latest"], timeoutMs: 600_000 },
    ];
    return { steps, manualCommand: "npm install -g @makemyclip/editor@latest" };
}
/** Plans the upstream MakeMyClip skill install, or reports bundled package skills already ready. */
export async function planMakeMyClipSkillsInstall(deps) {
    const bundled = await findBundledMakeMyClipSkillsDir(deps);
    if (bundled) {
        return { steps: [], manualCommand: `Bundled @makemyclip/editor/skills is already ready at ${bundled}.` };
    }
    return {
        steps: [{ file: "npx", args: ["--yes", "skills", "add", "MakeMyClip/editor"], timeoutMs: 600_000, cwd: tmpdir() }],
        manualCommand: "npx --yes skills add MakeMyClip/editor",
    };
}
async function findBrewExecutable(deps) {
    if (!deps.signal?.aborted) {
        try {
            const found = await findOnPath("brew", {
                platform: deps.platform, env: deps.env, existsSync: deps.existsSync, exec: deps.exec,
                includeWindowsRegistryRefresh: false, ...(deps.signal ? { signal: deps.signal } : {}),
            });
            if (found)
                return found;
        }
        catch { /* continue with standard Homebrew paths */ }
    }
    for (const candidate of ["/opt/homebrew/bin/brew", "/usr/local/bin/brew"]) {
        try {
            if (deps.existsSync(candidate))
                return candidate;
        }
        catch { /* ignore inaccessible path */ }
    }
    return undefined;
}
function whisperBinaryCandidatesIn(rootDir, platform) {
    const api = basePathApi(platform, rootDir);
    const exe = platform === "win32" ? "whisper-cli.exe" : "whisper-cli";
    return [api.join(rootDir, exe), api.join(rootDir, "Release", exe), api.join(rootDir, "bin", exe)];
}
function locateWhisperBinary(rootDir, platform) {
    for (const candidate of whisperBinaryCandidatesIn(rootDir, platform)) {
        try {
            const stat = lstatSync(candidate);
            if (stat.isFile() && !stat.isSymbolicLink())
                return candidate;
        }
        catch { /* try next layout */ }
    }
    return undefined;
}
function linkWhisperCli(deps, binaryPath, destDir) {
    if (deps.platform === "win32")
        return;
    try {
        chmodSync(binaryPath, 0o755);
    }
    catch { /* best effort */ }
    const homeApi = basePathApi(deps.platform, deps.homeDir);
    const linkDir = homeApi.join(deps.homeDir, ".local", "bin");
    const linkPath = homeApi.join(linkDir, "whisper-cli");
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
            const rel = relative(realDest, existingTarget);
            if (!(rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel))))
                return;
        }
        catch (error) {
            if (error.code !== "ENOENT")
                return;
        }
        const target = resolve(binaryPath);
        const tempLink = homeApi.join(linkDir, `.whisper-cli-${randomBytes(6).toString("hex")}.tmp`);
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
    catch { /* Symlink creation is best effort; the managed binary remains usable directly. */ }
}
function replaceDirAtomically(stageDir, destDir, backupPrefix) {
    const resolvedDest = resolve(destDir);
    let replacesExisting = false;
    try {
        const existing = lstatSync(resolvedDest);
        if (existing.isSymbolicLink())
            throw new Error(`Refusing to replace symlinked path: ${resolvedDest}.`);
        if (!existing.isDirectory())
            throw new Error(`Install destination is not a directory: ${resolvedDest}.`);
        replacesExisting = true;
    }
    catch (error) {
        if (error.code !== "ENOENT")
            throw error;
    }
    let backupDir;
    if (replacesExisting) {
        backupDir = `${resolvedDest}${backupPrefix}${process.pid}-${randomBytes(6).toString("hex")}`;
        renameSync(resolvedDest, backupDir);
    }
    try {
        renameSync(stageDir, resolvedDest);
    }
    catch (error) {
        if (backupDir !== undefined) {
            try {
                renameSync(backupDir, resolvedDest);
                backupDir = undefined;
            }
            catch { /* keep backup if restore fails */ }
        }
        throw error;
    }
    if (backupDir !== undefined) {
        try {
            rmSync(backupDir, { recursive: true, force: true });
        }
        catch { /* best effort cleanup */ }
    }
}
function installWhisperZip(deps, archive, destDir, manual) {
    try {
        extractSafeZipArchive(archive, destDir, {
            stagePrefix: ".oc-whisper-stage-",
            backupPrefix: ".oc-whisper-backup-",
            validateStage: (stageDir) => {
                if (!locateWhisperBinary(stageDir, deps.platform)) {
                    throw new Error("Downloaded Whisper.cpp archive is missing whisper-cli.exe.");
                }
            },
        });
    }
    catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        return failure("whisper-cpp", `${detail} ${manual}`, "command-failed");
    }
    return { target: "whisper-cpp", status: "installed", message: `Installed Whisper.cpp (whisper-cli) to ${destDir}.` };
}
function installWhisperTar(deps, archive, destDir, manual, activeSignal) {
    const api = basePathApi(deps.platform, destDir);
    const parentDir = api.dirname(destDir);
    let stageDir;
    try {
        if (activeSignal?.aborted)
            return failure("whisper-cpp", "Whisper.cpp installation aborted.", "aborted");
        mkdirSync(parentDir, { recursive: true, mode: 0o755 });
        stageDir = mkdtempSync(api.join(parentDir, ".oc-whisper-stage-"));
        chmodSync(stageDir, 0o700);
        extractSafeTarGz(archive, stageDir);
        if (activeSignal?.aborted)
            return failure("whisper-cpp", "Whisper.cpp installation aborted.", "aborted");
        const binaryPath = locateWhisperBinary(stageDir, deps.platform);
        if (!binaryPath) {
            return failure("whisper-cpp", `Downloaded Whisper.cpp archive is missing whisper-cli. ${manual}`, "command-failed");
        }
        const binaryRelative = relative(stageDir, binaryPath);
        replaceDirAtomically(stageDir, destDir, ".oc-whisper-backup-");
        stageDir = undefined;
        const finalBinary = basePathApi(deps.platform, destDir).join(destDir, binaryRelative);
        linkWhisperCli(deps, finalBinary, destDir);
        return { target: "whisper-cpp", status: "installed", message: `Installed Whisper.cpp (whisper-cli) to ${destDir}.` };
    }
    catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        return failure("whisper-cpp", `Unable to extract Whisper.cpp archive: ${detail}. ${manual}`, "command-failed");
    }
    finally {
        if (stageDir) {
            try {
                rmSync(stageDir, { recursive: true, force: true });
            }
            catch { /* cleanup best effort */ }
        }
    }
}
/** Installs Whisper.cpp: Homebrew on macOS, pinned official archives on Linux/Windows. */
export async function applyWhisperCppInstall(deps, signal) {
    const target = "whisper-cpp";
    const activeSignal = signal ?? deps.signal;
    if (activeSignal?.aborted)
        return failure(target, "Whisper.cpp installation aborted.", "aborted");
    if (deps.platform === "darwin") {
        const manual = "Install Homebrew from https://brew.sh and run: brew install whisper-cpp";
        const brew = await findBrewExecutable(deps);
        if (!brew)
            return failure(target, `Homebrew is not installed. ${manual}`, "not-found");
        let result;
        try {
            result = await deps.exec(brew, ["install", "whisper-cpp"], {
                timeoutMs: 600_000, env: deps.env, ...(activeSignal ? { signal: activeSignal } : {}),
            });
        }
        catch (error) {
            return failure(target, `Whisper.cpp Homebrew install failed: ${error instanceof Error ? error.message : String(error)}. ${manual}`, "command-failed");
        }
        if (activeSignal?.aborted || result.aborted)
            return failure(target, "Whisper.cpp installation aborted.", "aborted");
        if (!result.ok) {
            return failure(target, `Homebrew failed: ${failureDetail(result)}. ${manual}`, execFailureCode(result, activeSignal), [brew, "install", "whisper-cpp"], result.status);
        }
        return { target, status: "installed", message: "Installed Whisper.cpp (whisper-cli) with Homebrew." };
    }
    const destDir = whisperInstallDir(deps);
    if (deps.platform !== "linux" && deps.platform !== "win32") {
        return failure(target, `No prebuilt Whisper.cpp archive is available for ${deps.platform}. ${manualForWhisperCpp(deps.platform, process.arch, destDir)}`, "not-found");
    }
    const url = whisperCppReleaseUrl(deps.platform, process.arch);
    const manual = manualForWhisperCpp(deps.platform, process.arch, destDir);
    if (!url) {
        return failure(target, `No prebuilt Whisper.cpp archive is available for ${deps.platform}/${process.arch}. ${manual}`, "not-found");
    }
    let archive;
    try {
        archive = await downloadBufferWithPolicy(deps.fetchImpl, url, {
            allowedHost: isAllowedWhisperArchiveHost, maxBytes: MAX_WHISPER_CPP_DOWNLOAD_BYTES,
            maxRedirects: 5, timeoutMs: 120_000, ...(activeSignal ? { signal: activeSignal } : {}),
        });
    }
    catch (error) {
        if (activeSignal?.aborted || (error instanceof VideoDownloadError && error.code === "aborted")) {
            return failure(target, "Whisper.cpp installation aborted.", "aborted");
        }
        if (error instanceof VideoDownloadError && error.code === "timeout") {
            return failure(target, `Whisper.cpp download timed out. ${manual}`, "timeout");
        }
        const detail = error instanceof Error ? error.message : String(error);
        return failure(target, `Whisper.cpp download failed: ${detail}. ${manual}`, "command-failed");
    }
    if (activeSignal?.aborted)
        return failure(target, "Whisper.cpp installation aborted.", "aborted");
    const expectedSha256 = whisperCppReleaseSha256(deps.platform, process.arch);
    if (!expectedSha256) {
        return failure(target, `No pinned Whisper.cpp SHA-256 digest for ${deps.platform}/${process.arch}. ${manual}`, "not-found");
    }
    const actualSha256 = createHash("sha256").update(archive).digest("hex");
    if (actualSha256.toLowerCase() !== expectedSha256.toLowerCase()) {
        return failure(target, `Whisper.cpp archive SHA-256 mismatch (expected ${expectedSha256}, got ${actualSha256}). ${manual}`, "command-failed");
    }
    if (deps.platform === "win32") {
        const validZip = archive.length >= 4 && archive[0] === 0x50 && archive[1] === 0x4b && archive[2] === 0x03 && archive[3] === 0x04;
        if (!validZip)
            return failure(target, `Downloaded Whisper.cpp archive is not a valid ZIP file. ${manual}`, "command-failed");
        return installWhisperZip(deps, archive, destDir, manual);
    }
    const validGzip = archive.length >= 2 && archive[0] === 0x1f && archive[1] === 0x8b;
    if (!validGzip)
        return failure(target, `Downloaded Whisper.cpp archive is not a valid gzip archive. ${manual}`, "command-failed");
    return installWhisperTar(deps, archive, destDir, manual, activeSignal);
}
function verifyExistingWhisperModel(candidate) {
    try {
        const stat = statSync(candidate);
        if (!stat.isFile() || stat.size !== WHISPER_SMALL_MODEL_BYTES)
            return false;
        const fd = openSync(candidate, "r");
        let digest;
        try {
            const hash = createHash("sha256");
            const chunk = Buffer.allocUnsafe(1024 * 1024);
            let bytesRead = 0;
            while ((bytesRead = readSync(fd, chunk, 0, chunk.length, null)) > 0) {
                hash.update(chunk.subarray(0, bytesRead));
            }
            digest = hash.digest("hex");
        }
        finally {
            closeSync(fd);
        }
        return digest.toLowerCase() === WHISPER_SMALL_MODEL_SHA256.toLowerCase();
    }
    catch {
        return false;
    }
}
/** Downloads, SHA-256 verifies, and atomically installs ggml-small.bin into the central cache. */
export async function applyWhisperModelInstall(deps, signal) {
    const target = "whisper-model";
    const targetPath = whisperModelPath(deps);
    for (const key of ["MAKEMYCLIP_WHISPER_MODEL", "WHISPER_MODEL_PATH"]) {
        const override = getEnvValue(deps.env, key)?.trim();
        if (!override)
            continue;
        const info = inspectWhisperModelFile(deps, override, { minBytes: WHISPER_MODEL_OVERRIDE_MIN_BYTES });
        if (info.exists && info.valid) {
            return {
                target,
                status: "already_ok",
                message: `Whisper.cpp model override from ${key} is already present at ${override}.`,
            };
        }
    }
    if (verifyExistingWhisperModel(targetPath)) {
        return { target, status: "already_ok", message: `Whisper.cpp multilingual model is already present at ${targetPath}.` };
    }
    const activeSignal = signal ?? deps.signal;
    const manual = `Download ${WHISPER_SMALL_MODEL_URL} manually to ${targetPath}.`;
    if (activeSignal?.aborted)
        return failure(target, "Whisper.cpp model installation aborted.", "aborted");
    const api = basePathApi(deps.platform, targetPath);
    const tempPath = api.join(api.dirname(targetPath), `.ggml-small.bin.${process.pid}.${randomBytes(6).toString("hex")}.tmp`);
    let download;
    try {
        download = await downloadFileWithSha256(deps.fetchImpl, WHISPER_SMALL_MODEL_URL, tempPath, {
            allowedHost: isAllowedWhisperModelHost, maxBytes: MAX_WHISPER_MODEL_DOWNLOAD_BYTES,
            maxRedirects: 5, timeoutMs: 600_000, ...(activeSignal ? { signal: activeSignal } : {}),
        });
    }
    catch (error) {
        if (activeSignal?.aborted || (error instanceof VideoDownloadError && error.code === "aborted")) {
            return failure(target, "Whisper.cpp model installation aborted.", "aborted");
        }
        if (error instanceof VideoDownloadError && error.code === "timeout") {
            return failure(target, `Whisper.cpp model download timed out. ${manual}`, "timeout");
        }
        const detail = error instanceof Error ? error.message : String(error);
        return failure(target, `Whisper.cpp model download failed: ${detail}. ${manual}`, "command-failed");
    }
    if (activeSignal?.aborted) {
        try {
            unlinkSync(tempPath);
        }
        catch { /* ignore */ }
        return failure(target, "Whisper.cpp model installation aborted.", "aborted");
    }
    if (download.sha256.toLowerCase() !== WHISPER_SMALL_MODEL_SHA256.toLowerCase()) {
        try {
            unlinkSync(tempPath);
        }
        catch { /* ignore */ }
        return failure(target, `Whisper.cpp model SHA-256 mismatch (expected ${WHISPER_SMALL_MODEL_SHA256}, got ${download.sha256}). ${manual}`, "command-failed");
    }
    try {
        renameSync(tempPath, targetPath);
    }
    catch (error) {
        try {
            unlinkSync(tempPath);
        }
        catch { /* ignore */ }
        const detail = error instanceof Error ? error.message : String(error);
        return failure(target, `Unable to save Whisper.cpp model to ${targetPath}: ${detail}. ${manual}`, "command-failed");
    }
    return { target, status: "installed", message: `Installed Whisper.cpp multilingual model (${download.bytes} bytes) to ${targetPath}.` };
}
//# sourceMappingURL=doctor-video-install.js.map