import { tmpdir } from "node:os";
import { tesseractLangsFor } from "../language-config.js";
import { readProductionLanguages } from "./doctor-languages.js";
import { pathApiFor } from "./doctor-path.js";
import { extraPathDirs } from "./doctor-probe-helper.js";
import { findOnPath } from "./doctor-proc.js";
import { findHyperframesBinary } from "./doctor-probes-apps.js";
import { REALESRGAN_RELEASE_PAGE_URL, planEdgeTtsInstall, planRembgInstall, planUvPipxToolInstall, } from "./doctor-local-tools.js";
import { planAntvInfographicInstall, planEmaLightningInstall } from "./doctor-optional-tools.js";
import { planSeslenTtsInstall } from "./doctor-seslen-tts.js";
import { planMakeMyClipInstall, planMakeMyClipSkillsInstall, planScenedetectInstall, } from "./doctor-video-install.js";
import { WHISPER_CPP_RELEASE_PAGE_URL, WHISPER_CPP_RELEASE_TAG, WHISPER_SMALL_MODEL_SHA256, WHISPER_SMALL_MODEL_URL, whisperCppReleaseUrl, } from "./doctor-video-tools.js";
import { installSpec, isOlderVersion, upstream } from "./upstream-manifest.js";
const WINGET_IDS = {
    inkscape: "Inkscape.Inkscape",
    gimp: "GIMP.GIMP.3",
    krita: "KDE.Krita",
    ffmpeg: "Gyan.FFmpeg",
    "yt-dlp": "yt-dlp.yt-dlp",
};
const BREW_CASKS = {
    inkscape: "inkscape",
    gimp: "gimp",
    krita: "krita",
};
const FLATPAK_IDS = {
    inkscape: "org.inkscape.Inkscape",
    gimp: "org.gimp.GIMP",
    krita: "org.kde.krita",
};
const LINUX_PACKAGE_NAMES = {
    inkscape: "inkscape",
    gimp: "gimp",
    krita: "krita",
    ffmpeg: "ffmpeg",
    "yt-dlp": "yt-dlp",
};
/** Base package and language-pack prefix per package manager. */
const TESSERACT_PACKAGES = {
    "apt-get": ["tesseract-ocr", "tesseract-ocr"],
    dnf: ["tesseract", "tesseract-langpack"],
    pacman: ["tesseract", "tesseract-data"],
};
const STEP_TIMEOUT_MS = 600_000;
export const FLATHUB_REPO_URL = "https://flathub.org/repo/flathub.flatpakrepo";
const WINDOWS_RESOLVED_INSTALLERS = new Set(["npm", "npx", "winget", "git", "brew", "flatpak"]);
function commandStep(file, args, timeoutMs = STEP_TIMEOUT_MS, cwd, extra = {}) {
    return {
        file,
        args,
        timeoutMs,
        ...(cwd ? { cwd } : {}),
        ...(extra.env ? { env: extra.env } : {}),
        ...(extra.onceKey ? { onceKey: extra.onceKey } : {}),
    };
}
async function resolveWindowsExecutables(deps, steps) {
    if (deps.platform !== "win32")
        return steps;
    const resolved = [];
    for (const step of steps) {
        if (!WINDOWS_RESOLVED_INSTALLERS.has(step.file)) {
            resolved.push(step);
            continue;
        }
        try {
            const found = await findOnPath(step.file, {
                platform: "win32",
                env: deps.env,
                existsSync: deps.existsSync,
                exec: deps.exec,
                extraDirs: extraPathDirs(deps),
                includeWindowsRegistryRefresh: true,
                ...(deps.signal ? { signal: deps.signal } : {}),
            });
            resolved.push(found ? { ...step, file: found } : step);
        }
        catch {
            resolved.push(step);
        }
    }
    return resolved;
}
async function linuxExecutable(deps, name) {
    try {
        const found = await findOnPath(name, {
            platform: "linux",
            env: deps.env,
            existsSync: deps.existsSync,
            exec: deps.exec,
            includeWindowsRegistryRefresh: false,
        });
        if (found)
            return found;
    }
    catch {
        // Fall through to standard system directories.
    }
    for (const candidate of [`/usr/bin/${name}`, `/bin/${name}`, `/usr/local/bin/${name}`, `/usr/sbin/${name}`]) {
        try {
            if (deps.existsSync(candidate))
                return candidate;
        }
        catch {
            // Keep checking remaining paths.
        }
    }
    return undefined;
}
async function detectLinuxPackageManager(deps, managers) {
    for (const manager of managers) {
        const path = await linuxExecutable(deps, manager);
        if (path)
            return { manager, path };
    }
    return undefined;
}
async function resolveSudo(deps) {
    return (await linuxExecutable(deps, "sudo")) ?? "sudo";
}
async function nativeInstallPlan(deps, resolved, packages) {
    const { manager, path: managerPath } = resolved;
    const sudo = await resolveSudo(deps);
    const pkgs = [packages].flat();
    const pkg = pkgs.join(" ");
    if (manager === "apt-get") {
        const aptEnv = { DEBIAN_FRONTEND: "noninteractive" };
        return {
            steps: [
                commandStep(sudo, ["-n", managerPath, "update"], STEP_TIMEOUT_MS, undefined, {
                    env: aptEnv,
                    onceKey: "apt-get-update",
                }),
                commandStep(sudo, ["-n", managerPath, "install", "-y", ...pkgs], STEP_TIMEOUT_MS, undefined, {
                    env: aptEnv,
                }),
            ],
            manualCommand: `${sudo} ${managerPath} install -y ${pkg}`,
        };
    }
    if (manager === "dnf") {
        return {
            steps: [commandStep(sudo, ["-n", managerPath, "install", "-y", ...pkgs])],
            manualCommand: `${sudo} ${managerPath} install -y ${pkg}`,
        };
    }
    return {
        steps: [commandStep(sudo, ["-n", managerPath, "-S", "--noconfirm", ...pkgs])],
        manualCommand: `${sudo} ${managerPath} -S --noconfirm ${pkg}`,
    };
}
async function planLinuxNativeInstall(deps, pkg) {
    const resolved = await detectLinuxPackageManager(deps, ["apt-get", "dnf", "pacman"]);
    if (!resolved)
        return undefined;
    return nativeInstallPlan(deps, resolved, pkg);
}
/** Plans the native Linux package-manager fallback for a target, when available. */
export async function planNativeLinuxFallback(target, deps) {
    if (deps.platform !== "linux")
        return undefined;
    const packageName = LINUX_PACKAGE_NAMES[target];
    if (!packageName)
        return undefined;
    const native = await planLinuxNativeInstall(deps, packageName);
    if (!native)
        return undefined;
    return {
        target,
        kind: "command",
        steps: native.steps,
        manualCommand: native.manualCommand,
    };
}
async function resolveBrew(deps) {
    try {
        const found = await findOnPath("brew", {
            platform: "darwin",
            env: deps.env,
            existsSync: deps.existsSync,
            exec: deps.exec,
            includeWindowsRegistryRefresh: false,
        });
        if (found)
            return found;
    }
    catch {
        // Fall through to standard Homebrew locations.
    }
    for (const candidate of ["/opt/homebrew/bin/brew", "/usr/local/bin/brew"]) {
        try {
            if (deps.existsSync(candidate))
                return candidate;
        }
        catch {
            // Keep checking remaining paths.
        }
    }
    return undefined;
}
/** Single-source per-OS silent installer catalog. */
export async function planInstallTarget(target, deps) {
    const manual = (steps) => steps.map((step) => [step.file, ...step.args].join(" ")).join(" && ");
    if (target === "krita-bridge") {
        return {
            target,
            kind: "internal",
            steps: [],
            manualCommand: "Install the oc_krita_bridge PyKrita plugin and enable it in kritarc.",
        };
    }
    if (target === "opencode-config") {
        return {
            target,
            kind: "internal",
            steps: [],
            manualCommand: "Patch opencode.json with oc-studio plugins, MCP servers, and skills.",
        };
    }
    if (target === "realesrgan") {
        return {
            target,
            kind: "internal",
            steps: [],
            manualCommand: `Download Real-ESRGAN NCNN Vulkan from ${REALESRGAN_RELEASE_PAGE_URL} and extract it into the managed tools directory.`,
        };
    }
    if (target === "cmudict") {
        const { url, sha256 } = upstream.cmudict.assets.dict;
        return { target, kind: "internal", steps: [], manualCommand: `Download ${url} into the managed CMUdict cache (SHA-256 ${sha256}).` };
    }
    if (target === "rembg") {
        const plan = await planRembgInstall(deps);
        return { target, kind: "command", steps: plan.steps, manualCommand: plan.manualCommand };
    }
    if (target === "edge-tts") {
        const plan = await planEdgeTtsInstall(deps);
        return {
            target,
            kind: "command",
            steps: await resolveWindowsExecutables(deps, plan.steps),
            manualCommand: plan.manualCommand,
        };
    }
    if (target === "ema-lightning") {
        const plan = await planEmaLightningInstall(deps);
        return { target, kind: "command", steps: plan.steps, manualCommand: plan.manualCommand };
    }
    if (target === "seslen-tts") {
        const plan = await planSeslenTtsInstall(deps);
        return { target, kind: "command", steps: plan.steps, manualCommand: plan.manualCommand };
    }
    if (target === "antv-infographic") {
        const plan = planAntvInfographicInstall(deps);
        return { target, kind: "command", steps: await resolveWindowsExecutables(deps, plan.steps), manualCommand: plan.manualCommand };
    }
    if (target === "tesseract") {
        if (deps.platform === "win32") {
            const steps = [
                commandStep("winget", [
                    "install", "-e", "--id", "tesseract-ocr.tesseract", "--silent",
                    "--accept-package-agreements", "--accept-source-agreements",
                ]),
            ];
            return { target, kind: "command", steps: await resolveWindowsExecutables(deps, steps), manualCommand: manual(steps) };
        }
        if (deps.platform === "darwin") {
            const brew = await resolveBrew(deps);
            const command = "brew install tesseract tesseract-lang";
            return brew
                ? { target, kind: "command", steps: [commandStep(brew, ["install", "tesseract", "tesseract-lang"])], manualCommand: command }
                : { target, kind: "command", steps: [], manualCommand: `Homebrew is not installed. Install Homebrew from https://brew.sh and run: ${command}` };
        }
        const resolved = await detectLinuxPackageManager(deps, ["apt-get", "dnf", "pacman"]);
        const [base, pack] = TESSERACT_PACKAGES[resolved?.manager ?? "apt-get"];
        const packages = [base, ...tesseractLangsFor(readProductionLanguages(deps)).map((lang) => `${pack}-${lang}`)];
        if (!resolved) {
            return { target, kind: "command", steps: [], manualCommand: `Install these packages: ${packages.join(" ")}` };
        }
        const native = await nativeInstallPlan(deps, resolved, packages);
        return { target, kind: "command", steps: native.steps, manualCommand: native.manualCommand };
    }
    if (target === "scenedetect") {
        const plan = await planScenedetectInstall(deps);
        return { target, kind: "command", steps: plan.steps, manualCommand: plan.manualCommand };
    }
    if (target === "makemyclip") {
        const plan = await planMakeMyClipInstall(deps);
        return { target, kind: "command", steps: await resolveWindowsExecutables(deps, plan.steps), manualCommand: plan.manualCommand };
    }
    if (target === "makemyclip-skills") {
        const plan = await planMakeMyClipSkillsInstall(deps);
        if (plan.steps.length === 0)
            return { target, kind: "internal", steps: [], manualCommand: plan.manualCommand };
        return { target, kind: "command", steps: await resolveWindowsExecutables(deps, plan.steps), manualCommand: plan.manualCommand };
    }
    if (target === "whisper-cpp") {
        if (deps.platform === "darwin") {
            const brew = await resolveBrew(deps);
            if (brew) {
                return { target, kind: "command", steps: [commandStep(brew, ["install", "whisper-cpp"])], manualCommand: "brew install whisper-cpp" };
            }
            return { target, kind: "internal", steps: [], manualCommand: "Homebrew is not installed. Install Homebrew from https://brew.sh and run: brew install whisper-cpp" };
        }
        const url = whisperCppReleaseUrl(deps.platform, process.arch);
        return {
            target, kind: "internal", steps: [],
            manualCommand: url
                ? `Download ${url} and extract it into the managed Whisper.cpp directory.`
                : `Download a Whisper.cpp ${WHISPER_CPP_RELEASE_TAG} build from ${WHISPER_CPP_RELEASE_PAGE_URL} and extract it into the managed Whisper.cpp directory.`,
        };
    }
    if (target === "whisper-model") {
        return {
            target, kind: "internal", steps: [],
            manualCommand: `Download ggml-small.bin from ${WHISPER_SMALL_MODEL_URL} to the central Whisper.cpp cache (SHA-256 ${WHISPER_SMALL_MODEL_SHA256}).`,
        };
    }
    if (target === "repo-update") {
        const api = pathApiFor(deps.platform, deps.packageRoot);
        const cwd = api.resolve(deps.packageRoot, "..", "..");
        const steps = [
            commandStep("git", ["pull", "--ff-only"], 120_000, cwd),
            commandStep("npm", ["install"], 300_000, cwd),
            commandStep("npm", ["run", "build"], 300_000, cwd),
        ];
        const resolvedSteps = await resolveWindowsExecutables(deps, steps);
        return { target, kind: "git", steps: resolvedSteps, manualCommand: manual(steps) };
    }
    if (target === "hyperframes" || target === "hyperframes-skills") {
        let steps;
        if (target === "hyperframes") {
            const existing = await findHyperframesBinary(deps);
            const env = { HYPERFRAMES_NO_TELEMETRY: "1" };
            const spec = installSpec("hyperframes");
            steps = existing && !isOlderVersion(existing.version?.version, upstream.hyperframes.version)
                ? [commandStep(existing.path, ["browser", "ensure"], STEP_TIMEOUT_MS, tmpdir(), { env })]
                : [
                    commandStep("npm", ["install", "-g", spec], STEP_TIMEOUT_MS, tmpdir()),
                    commandStep("npx", ["--yes", spec, "browser", "ensure"], STEP_TIMEOUT_MS, tmpdir(), { env }),
                ];
        }
        else {
            steps = [commandStep("npx", ["--yes", installSpec("hyperframes"), "skills", "update"], STEP_TIMEOUT_MS, tmpdir())];
        }
        const resolvedSteps = await resolveWindowsExecutables(deps, steps);
        return { target, kind: "command", steps: resolvedSteps, manualCommand: manual(steps) };
    }
    let steps = [];
    let manualText;
    if (deps.platform === "win32") {
        const id = WINGET_IDS[target];
        if (id) {
            steps = [
                commandStep("winget", [
                    "install",
                    "--id",
                    id,
                    "-e",
                    "--silent",
                    "--accept-package-agreements",
                    "--accept-source-agreements",
                ]),
            ];
        }
    }
    else if (deps.platform === "darwin") {
        const cask = BREW_CASKS[target];
        const brewArgs = cask
            ? ["install", "--cask", cask]
            : target === "ffmpeg"
                ? ["install", "ffmpeg"]
                : target === "yt-dlp"
                    ? ["install", "yt-dlp"]
                    : undefined;
        if (brewArgs) {
            const brew = await resolveBrew(deps);
            if (brew)
                steps = [commandStep(brew, brewArgs)];
            else {
                manualText = `Homebrew is not installed. Install Homebrew from https://brew.sh and run: brew ${brewArgs.join(" ")}`;
            }
        }
    }
    else {
        const packageName = LINUX_PACKAGE_NAMES[target];
        const appId = FLATPAK_IDS[target];
        if (target === "yt-dlp") {
            const native = await planLinuxNativeInstall(deps, "yt-dlp");
            if (native) {
                steps = native.steps;
                manualText = native.manualCommand;
            }
            else {
                const fallback = await planUvPipxToolInstall(deps, "yt-dlp");
                if (fallback) {
                    steps = fallback.steps;
                    manualText = fallback.manualCommand;
                }
                else {
                    manualText =
                        "Install yt-dlp with your package manager, or run: uv tool install yt-dlp (or pipx install yt-dlp).";
                }
            }
        }
        else if (target === "ffmpeg") {
            const native = packageName ? await planLinuxNativeInstall(deps, packageName) : undefined;
            if (native) {
                steps = native.steps;
                manualText = native.manualCommand;
            }
            else {
                manualText = "Install ffmpeg with your distribution package manager (apt-get, dnf, or pacman).";
            }
        }
        else if (appId) {
            const flatpak = await linuxExecutable(deps, "flatpak");
            if (flatpak) {
                steps = [
                    commandStep(flatpak, ["remote-add", "--if-not-exists", "flathub", FLATHUB_REPO_URL]),
                    commandStep(flatpak, ["install", "-y", "flathub", appId]),
                ];
            }
            else if (packageName) {
                const native = await planLinuxNativeInstall(deps, packageName);
                if (native) {
                    steps = native.steps;
                    manualText = native.manualCommand;
                }
                else {
                    manualText = `Install ${packageName} with flatpak or your distribution package manager (apt-get, dnf, or pacman).`;
                }
            }
        }
    }
    const resolvedSteps = await resolveWindowsExecutables(deps, steps);
    return {
        target,
        kind: "command",
        steps: resolvedSteps,
        manualCommand: manualText ?? manual(steps),
    };
}
//# sourceMappingURL=doctor-install-catalog.js.map