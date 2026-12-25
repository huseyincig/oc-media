import { realpathSync, statSync } from "node:fs";
import { posix, win32 } from "node:path";
import { pathApiFor } from "./doctor-path.js";
import { tmpdir } from "node:os";
import { getEnvValue, scrubInstallerEnv } from "./doctor-proc.js";
import { extraPathDirs, flatpakWrappers, isSupportedNodeVersion, missingItem, parseFfmpegVersion, parseGimpVersion, parseHyperframesVersion, parseInkscapeVersion, parseKritaVersion, parseNodeVersion, probeBinary, windowsLocations, windowsUninstallCandidates, } from "./doctor-probe-helper.js";
import { probeRealesrgan, probeRembg, probeYtDlp } from "./doctor-local-tools.js";
import { doctorTargetTitle } from "./doctor-types.js";
import { installSpec, isOlderVersion, newerThanTestedNote, shortVersion, upstream } from "./upstream-manifest.js";
const INKSCAPE_MIN = shortVersion(upstream.inkscape.min);
const GIMP_MIN_MAJOR = Number.parseInt(upstream.gimp.min, 10);
const KRITA_MIN_MAJOR = Number.parseInt(upstream.krita.min, 10);
const NODE_MIN = shortVersion(upstream.node.min);
export { isSupportedNodeVersion, parseFfmpegVersion, parseGimpVersion, parseHyperframesVersion, parseInkscapeVersion, parseKritaVersion, parseNodeVersion, parseVersionParts, } from "./doctor-probe-helper.js";
export { probeEdgeTts, probeRealesrgan, probeRembg, probeYtDlp } from "./doctor-local-tools.js";
/** Upstream HyperFrames core skill set (matches HyperFrames `FALLBACK_CORE_SKILLS`). */
export const HYPERFRAMES_CORE_SKILLS = [
    "hyperframes",
    "hyperframes-cli",
    "hyperframes-registry",
    "media-use",
    "reverse-any-video",
    "style-sampling",
];
/** Core skills always refreshed by `hyperframes skills update`. */
const HYPERFRAMES_REQUIRED_CORE_SKILLS = [
    "hyperframes",
    "hyperframes-cli",
    "hyperframes-registry",
    "media-use",
];
/** Core skills plus optional upstream skills that are expected, never required. */
export const HYPERFRAMES_ALLOWED_SKILLS = [...HYPERFRAMES_CORE_SKILLS, "remotion-to-hyperframes"];
const HYPERFRAMES_CORE_SET = new Set(HYPERFRAMES_CORE_SKILLS.map((name) => name.toLowerCase()));
/** Probes Inkscape against the manifest version floor. */
export async function probeInkscape(deps) {
    const known = [];
    if (deps.platform === "win32") {
        const loc = windowsLocations(deps);
        known.push(win32.join(loc.programFiles, "Inkscape", "bin", "inkscape.com"), win32.join(loc.programFiles, "Inkscape", "bin", "inkscape.exe"), win32.join(loc.programFilesX86, "Inkscape", "bin", "inkscape.exe"), ...(loc.localAppData ? [win32.join(loc.localAppData, "Programs", "Inkscape", "bin", "inkscape.exe")] : []), ...(loc.winGetLinks ? [win32.join(loc.winGetLinks, "inkscape.exe"), win32.join(loc.winGetLinks, "inkscape.com")] : []), ...(await windowsUninstallCandidates(deps, "Inkscape", ["inkscape.exe", "inkscape.com"])));
    }
    else if (deps.platform === "darwin") {
        known.push("/Applications/Inkscape.app/Contents/MacOS/inkscape");
    }
    else {
        known.push("/usr/bin/inkscape", "/usr/local/bin/inkscape", "/snap/bin/inkscape", ...flatpakWrappers(deps, "org.inkscape.Inkscape"));
    }
    const inkscapeOverride = getEnvValue(deps.env, "INKSCAPE_BIN")?.trim();
    const found = await probeBinary(deps, ["inkscape", "inkscape.com"], known, parseInkscapeVersion, {
        preferredPaths: inkscapeOverride ? [inkscapeOverride] : [],
        supported: (version) => !isOlderVersion(version.version, upstream.inkscape.min),
    });
    if (!found?.version) {
        return missingItem("inkscape", "inkscape", doctorTargetTitle("inkscape"), "Inkscape is not installed.", "Install Inkscape with oc_doctor_apply.");
    }
    const base = { id: "inkscape", target: "inkscape", title: doctorTargetTitle("inkscape"), path: found.path, version: found.version.version };
    return !isOlderVersion(found.version.version, upstream.inkscape.min)
        ? { ...base, status: "ok", fixable: false, summary: `Inkscape ${found.version.version} is installed.` }
        : { ...base, status: "outdated", fixable: true, summary: `Inkscape ${found.version.version} is older than ${INKSCAPE_MIN}.`, hint: "Update Inkscape with oc_doctor_apply." };
}
const GIMP3_WINDOWS_EXES = [
    "gimp-console-3.2.exe",
    "gimp-console-3.0.exe",
    "gimp-console-3.exe",
    "gimp-console.exe",
    "gimp-3.2.exe",
    "gimp-3.exe",
    "gimp.exe",
];
const GIMP2_WINDOWS_EXES = ["gimp-console-2.10.exe", "gimp-2.10.exe"];
async function windowsGimpCandidates(deps) {
    const loc = windowsLocations(deps);
    const known = [];
    const gimp3Dirs = [
        ...(loc.localAppData ? [win32.join(loc.localAppData, "Programs", "GIMP 3", "bin")] : []),
        win32.join(loc.programFiles, "GIMP 3", "bin"),
        win32.join(loc.programFilesX86, "GIMP 3", "bin"),
    ];
    for (const dir of gimp3Dirs) {
        for (const exe of GIMP3_WINDOWS_EXES)
            known.push(win32.join(dir, exe));
    }
    for (const dir of [win32.join(loc.programFiles, "GIMP 2", "bin"), win32.join(loc.programFilesX86, "GIMP 2", "bin")]) {
        for (const exe of GIMP2_WINDOWS_EXES)
            known.push(win32.join(dir, exe));
    }
    const scanDirs = [...gimp3Dirs, ...(loc.winGetLinks ? [loc.winGetLinks] : [])];
    for (const dir of scanDirs) {
        let entries = [];
        try {
            entries = deps.readDir(dir);
        }
        catch {
            entries = [];
        }
        for (const entry of entries) {
            if (/^gimp-console-3.*\.exe$/i.test(entry) || /^gimp-3\..*\.exe$/i.test(entry)) {
                known.push(win32.join(dir, entry));
            }
        }
    }
    if (loc.winGetLinks) {
        for (const exe of [...GIMP3_WINDOWS_EXES, ...GIMP2_WINDOWS_EXES]) {
            known.push(win32.join(loc.winGetLinks, exe));
        }
    }
    known.push(...(await windowsUninstallCandidates(deps, "GIMP", [...GIMP3_WINDOWS_EXES, ...GIMP2_WINDOWS_EXES])));
    return known;
}
/** Probes GIMP 3.x and flags GIMP 2.x as unsupported. */
export async function probeGimp(deps) {
    const known = [];
    if (deps.platform === "win32") {
        known.push(...(await windowsGimpCandidates(deps)));
    }
    else if (deps.platform === "darwin") {
        known.push("/Applications/GIMP.app/Contents/MacOS/gimp", "/Applications/GIMP-3.app/Contents/MacOS/gimp");
    }
    else {
        known.push("/usr/bin/gimp", "/usr/local/bin/gimp", ...flatpakWrappers(deps, "org.gimp.GIMP"));
    }
    const gimpOverride = getEnvValue(deps.env, "GIMP_BIN")?.trim();
    const found = await probeBinary(deps, [
        "gimp-console-3.2",
        "gimp-console-3.0",
        "gimp-console-3",
        "gimp-console",
        "gimp-3.2",
        "gimp-3",
        "gimp-console-2.10",
        "gimp-2.10",
        "gimp",
    ], known, parseGimpVersion, {
        preferredPaths: gimpOverride ? [gimpOverride] : [],
        supported: (version) => version.major >= GIMP_MIN_MAJOR,
    });
    if (!found?.version) {
        return missingItem("gimp", "gimp", doctorTargetTitle("gimp"), "GIMP 3 is not installed.", "Install GIMP 3 with oc_doctor_apply.");
    }
    const base = { id: "gimp", target: "gimp", title: doctorTargetTitle("gimp"), path: found.path, version: found.version.version };
    if (found.version.major < GIMP_MIN_MAJOR) {
        return { ...base, status: "unsupported", fixable: true, summary: `GIMP ${found.version.version} is unsupported; GIMP ${GIMP_MIN_MAJOR}.x is required.`, hint: `Install GIMP ${GIMP_MIN_MAJOR} with oc_doctor_apply.` };
    }
    return { ...base, status: "ok", fixable: false, summary: `GIMP ${found.version.version} is installed.` };
}
/** Probes Krita and accepts 5.x and newer. */
export async function probeKrita(deps) {
    const known = [];
    const override = getEnvValue(deps.env, "KRITA_BIN")?.trim();
    if (deps.platform === "win32") {
        const loc = windowsLocations(deps);
        known.push(win32.join(loc.programFiles, "Krita (x64)", "bin", "krita.exe"), win32.join(loc.programFiles, "Krita", "bin", "krita.exe"), ...(loc.localAppData ? [win32.join(loc.localAppData, "Programs", "Krita", "bin", "krita.exe")] : []), ...(loc.winGetLinks ? [win32.join(loc.winGetLinks, "krita.exe")] : []), ...(await windowsUninstallCandidates(deps, "Krita", ["krita.exe"])));
    }
    else if (deps.platform === "darwin") {
        known.push("/Applications/krita.app/Contents/MacOS/krita");
    }
    else {
        known.push("/usr/bin/krita", "/usr/local/bin/krita", ...flatpakWrappers(deps, "org.kde.krita"));
    }
    const found = await probeBinary(deps, ["krita"], known, parseKritaVersion, {
        preferredPaths: override ? [override] : [],
        supported: (version) => version.major >= KRITA_MIN_MAJOR,
    });
    if (!found?.version) {
        return missingItem("krita", "krita", doctorTargetTitle("krita"), "Krita 5+ is not installed.", "Install Krita 5+ with oc_doctor_apply.");
    }
    const base = { id: "krita", target: "krita", title: doctorTargetTitle("krita"), path: found.path, version: found.version.version };
    if (found.version.major < KRITA_MIN_MAJOR) {
        return { ...base, status: "unsupported", fixable: true, summary: `Krita ${found.version.version} is unsupported; Krita ${KRITA_MIN_MAJOR}+ is required.`, hint: `Install Krita ${KRITA_MIN_MAJOR}+ with oc_doctor_apply.` };
    }
    return { ...base, status: "ok", fixable: false, summary: `Krita ${found.version.version} is installed.` };
}
/** Probes FFmpeg and ffprobe together; both are required. */
export async function probeFfmpeg(deps) {
    const ffmpegKnown = [];
    const ffprobeKnown = [];
    if (deps.platform === "win32") {
        const loc = windowsLocations(deps);
        const link = loc.winGetLinks;
        ffmpegKnown.push(...(link ? [win32.join(link, "ffmpeg.exe")] : []), "C:\\ProgramData\\chocolatey\\bin\\ffmpeg.exe", "C:\\ffmpeg\\bin\\ffmpeg.exe", ...(await windowsUninstallCandidates(deps, "FFmpeg", ["ffmpeg.exe"])));
        ffprobeKnown.push(...(link ? [win32.join(link, "ffprobe.exe")] : []), "C:\\ProgramData\\chocolatey\\bin\\ffprobe.exe", "C:\\ffmpeg\\bin\\ffprobe.exe", ...(await windowsUninstallCandidates(deps, "FFmpeg", ["ffprobe.exe"])));
    }
    else {
        ffmpegKnown.push("/usr/bin/ffmpeg", "/usr/local/bin/ffmpeg", "/opt/homebrew/bin/ffmpeg");
        ffprobeKnown.push("/usr/bin/ffprobe", "/usr/local/bin/ffprobe", "/opt/homebrew/bin/ffprobe");
    }
    const ffmpeg = await probeBinary(deps, ["ffmpeg"], ffmpegKnown, parseFfmpegVersion, { versionArgs: ["-version"] });
    const ffprobe = await probeBinary(deps, ["ffprobe"], ffprobeKnown, parseFfmpegVersion, { versionArgs: ["-version"] });
    if (!ffmpeg && !ffprobe) {
        return missingItem("ffmpeg", "ffmpeg", doctorTargetTitle("ffmpeg"), "FFmpeg and ffprobe are not installed.", "Install FFmpeg with oc_doctor_apply.");
    }
    if (!ffmpeg || !ffprobe) {
        const present = ffmpeg ?? ffprobe;
        return {
            id: "ffmpeg",
            target: "ffmpeg",
            title: doctorTargetTitle("ffmpeg"),
            status: "missing",
            fixable: true,
            summary: ffmpeg ? "FFmpeg is installed but ffprobe is missing." : "ffprobe is installed but ffmpeg is missing.",
            path: present.path,
            ...(present.version ? { version: present.version.version } : {}),
            hint: "Install FFmpeg (including ffprobe) with oc_doctor_apply.",
        };
    }
    return {
        id: "ffmpeg",
        target: "ffmpeg",
        title: doctorTargetTitle("ffmpeg"),
        status: "ok",
        fixable: false,
        summary: `FFmpeg ${ffmpeg.version?.version ?? "unknown"} and ffprobe are installed.`,
        path: ffmpeg.path,
        ...(ffmpeg.version ? { version: ffmpeg.version.version } : {}),
        detail: `ffprobe=${ffprobe.path}${ffprobe.version ? ` (${ffprobe.version.version})` : ""}`,
    };
}
/** Probes Node.js against the HyperFrames version floor. */
export async function probeNode(deps) {
    const known = [];
    if (deps.platform === "win32") {
        const loc = windowsLocations(deps);
        known.push(win32.join(loc.programFiles, "nodejs", "node.exe"), ...(loc.localAppData ? [win32.join(loc.localAppData, "Programs", "nodejs", "node.exe")] : []));
    }
    else {
        known.push("/usr/local/bin/node", "/opt/homebrew/bin/node", "/usr/bin/node");
    }
    const found = await probeBinary(deps, ["node"], known, parseNodeVersion, {
        supported: (version) => isSupportedNodeVersion(version),
    });
    if (!found?.version) {
        return missingItem("node", undefined, "Node.js", `Node.js was not found on PATH; Node.js >= ${NODE_MIN} is required for HyperFrames.`, `Install Node.js ${NODE_MIN} or newer manually.`, false);
    }
    if (!isSupportedNodeVersion(found.version)) {
        return {
            id: "node",
            title: "Node.js",
            status: "outdated",
            fixable: false,
            summary: `Node.js ${found.version.version} is older than ${NODE_MIN} required for HyperFrames.`,
            path: found.path,
            version: found.version.version,
            hint: `Upgrade Node.js to ${NODE_MIN} or newer, then re-run oc_doctor.`,
        };
    }
    return {
        id: "node",
        title: "Node.js",
        status: "ok",
        fixable: false,
        summary: `Node.js ${found.version.version} is installed.`,
        path: found.path,
        version: found.version.version,
    };
}
async function npmGlobalPrefixCandidates(deps) {
    try {
        const result = await deps.exec("npm", ["prefix", "-g"], {
            timeoutMs: 4_000,
            env: scrubInstallerEnv(deps.env),
            cwd: tmpdir(),
            ...(deps.signal ? { signal: deps.signal } : {}),
        });
        if (!result.ok || result.status !== 0)
            return [];
        const prefix = result.stdout.trim().split(/\r?\n/)[0]?.trim();
        if (!prefix)
            return [];
        if (deps.platform === "win32" || /^[A-Za-z]:[\\/]/.test(prefix)) {
            return [win32.join(prefix, "hyperframes.cmd"), win32.join(prefix, "hyperframes.exe")];
        }
        const api = pathApiFor(deps.platform, deps.homeDir, prefix);
        return [api.join(prefix, "bin", "hyperframes"), api.join(prefix, "hyperframes")];
    }
    catch {
        return [];
    }
}
/** Locates a runnable HyperFrames CLI without inspecting its render readiness. */
export async function findHyperframesBinary(deps) {
    const known = [];
    if (deps.platform === "win32") {
        const loc = windowsLocations(deps);
        known.push(...(loc.appData ? [win32.join(loc.appData, "npm", "hyperframes.cmd")] : []), ...(loc.winGetLinks ? [win32.join(loc.winGetLinks, "hyperframes.exe")] : []));
    }
    else {
        const api = pathApiFor(deps.platform, deps.homeDir);
        known.push("/usr/local/bin/hyperframes", "/opt/homebrew/bin/hyperframes", api.join(api.dirname(process.execPath), "hyperframes"), api.join(deps.homeDir, ".npm-global", "bin", "hyperframes"), api.join(deps.homeDir, ".local", "bin", "hyperframes"));
    }
    known.push(...(await npmGlobalPrefixCandidates(deps)));
    return probeBinary(deps, ["hyperframes"], known, parseHyperframesVersion);
}
/**
 * Reads Chrome readiness from `hyperframes doctor --json`. Never use `browser path` here: it downloads Chrome.
 * Upstream reports `ok: true` for a not-yet-downloaded Chrome, so detail and hint are checked too.
 */
async function isHyperframesChromeMissing(deps, path) {
    try {
        const result = await deps.exec(path, ["doctor", "--json"], {
            timeoutMs: 8_000,
            cwd: tmpdir(),
            env: { ...scrubInstallerEnv(deps.env), HYPERFRAMES_NO_TELEMETRY: "1" },
            ...(deps.signal ? { signal: deps.signal } : {}),
        });
        const report = JSON.parse(result.stdout);
        const chrome = report.checks?.find((check) => String(check.name).toLowerCase() === "chrome");
        if (!chrome)
            return false;
        return (chrome.ok === false ||
            /not downloaded|not found|missing/i.test(String(chrome.detail ?? "")) ||
            /browser\s+ensure/i.test(String(chrome.hint ?? "")));
    }
    catch {
        return false;
    }
}
/** Probes the upstream HyperFrames CLI and its headless Chrome browser. */
export async function probeHyperframes(deps) {
    const found = await findHyperframesBinary(deps);
    if (!found) {
        return missingItem("hyperframes", "hyperframes", doctorTargetTitle("hyperframes"), "HyperFrames CLI is not installed.", `Install HyperFrames with oc_doctor_apply (requires Node.js >= ${NODE_MIN}).`);
    }
    const version = found.version?.version;
    const tested = upstream.hyperframes.version;
    if (isOlderVersion(version, tested)) {
        return {
            id: "hyperframes",
            target: "hyperframes",
            title: doctorTargetTitle("hyperframes"),
            status: "outdated",
            fixable: true,
            path: found.path,
            version: version,
            summary: `HyperFrames ${version} is older than the tested ${tested}.`,
            hint: 'Upgrade with oc_doctor_apply (targets: ["hyperframes"]).',
        };
    }
    const note = newerThanTestedNote(version, tested);
    if (await isHyperframesChromeMissing(deps, found.path)) {
        return {
            id: "hyperframes",
            target: "hyperframes",
            title: doctorTargetTitle("hyperframes"),
            status: "warning",
            fixable: true,
            path: found.path,
            ...(version ? { version } : {}),
            summary: version
                ? `HyperFrames ${version} is installed, but its headless Chrome browser is not downloaded yet (first render will stall).`
                : "HyperFrames CLI is installed, but its headless Chrome browser is not downloaded yet.",
            hint: 'Run oc_doctor_apply with targets: ["hyperframes"] (or run: hyperframes browser ensure).',
        };
    }
    return {
        id: "hyperframes",
        target: "hyperframes",
        title: doctorTargetTitle("hyperframes"),
        status: "ok",
        fixable: false,
        summary: version ? `HyperFrames ${version} is installed${note ? ` (${note})` : ""}.` : "HyperFrames CLI is installed.",
        path: found.path,
        ...(version ? { version } : {}),
    };
}
function hyperframesSkillRootCandidates(deps) {
    const xdg = getEnvValue(deps.env, "XDG_CONFIG_HOME")?.trim();
    const api = pathApiFor(deps.platform, deps.workspaceDir, deps.homeDir, xdg);
    const appData = deps.platform === "win32" ? getEnvValue(deps.env, "APPDATA")?.trim() : undefined;
    const raw = [
        api.join(deps.workspaceDir, ".opencode", "skills"),
        api.join(deps.homeDir, ".config", "opencode", "skills"),
        ...(xdg ? [api.join(xdg, "opencode", "skills")] : []),
        ...(appData ? [api.join(appData, "opencode", "skills")] : []),
        api.join(deps.homeDir, ".agents", "skills"),
    ];
    const seen = new Set();
    const roots = [];
    for (const root of raw) {
        const key = deps.platform === "win32" || api === win32 ? root.toLowerCase() : root;
        if (seen.has(key))
            continue;
        seen.add(key);
        roots.push(root);
    }
    return { api, roots };
}
/** Returns deduplicated OpenCode/agents skill root directories inspected for HyperFrames skills. */
export function hyperframesSkillRoots(deps) {
    return hyperframesSkillRootCandidates(deps).roots;
}
/** Existing skill roots, following symlinks (dotfile managers) since the probe only reads. */
function readableHyperframesSkillRoots(deps) {
    const { api, roots } = hyperframesSkillRootCandidates(deps);
    const seen = new Set();
    return {
        api,
        roots: roots.filter((root) => {
            try {
                const real = realpathSync(root);
                if (seen.has(real) || !statSync(real).isDirectory())
                    return false;
                seen.add(real);
                return true;
            }
            catch {
                return false;
            }
        }),
    };
}
/** Scans OpenCode and agents skill roots for installed upstream HyperFrames core skills (never deletes upstream skills). */
export async function probeHyperframesSkills(deps) {
    const matches = [];
    const foundCore = new Set();
    const { api: rootApi, roots } = readableHyperframesSkillRoots(deps);
    for (const root of roots) {
        let entries;
        try {
            entries = deps.readDir(root);
        }
        catch {
            continue;
        }
        for (const entry of entries) {
            const lower = entry.toLowerCase();
            if (!HYPERFRAMES_CORE_SET.has(lower))
                continue;
            matches.push(rootApi.join(root, entry));
            const canonical = HYPERFRAMES_CORE_SKILLS.find((name) => name.toLowerCase() === lower);
            if (canonical)
                foundCore.add(canonical);
        }
    }
    const missingCore = HYPERFRAMES_REQUIRED_CORE_SKILLS.filter((name) => !foundCore.has(name));
    if (foundCore.size === 0) {
        return missingItem("hyperframes-skills", "hyperframes-skills", doctorTargetTitle("hyperframes-skills"), `HyperFrames upstream skills were not found in OpenCode or agents skill directories. Missing core skills: ${missingCore.join(", ")}.`, `Run npx --yes ${installSpec("hyperframes")} skills update with oc_doctor_apply (targets: ["hyperframes-skills"]) to install: ${missingCore.join(", ")}.`);
    }
    if (missingCore.length > 0) {
        return {
            id: "hyperframes-skills",
            target: "hyperframes-skills",
            title: doctorTargetTitle("hyperframes-skills"),
            status: "warning",
            fixable: true,
            summary: `HyperFrames core skills incomplete: found ${[...foundCore].join(", ")}; missing ${missingCore.join(", ")}.`,
            detail: matches.join("; "),
            path: matches[0],
            hint: `Run npx --yes ${installSpec("hyperframes")} skills update with oc_doctor_apply (targets: ["hyperframes-skills"]) to restore missing core skills: ${missingCore.join(", ")}.`,
        };
    }
    return {
        id: "hyperframes-skills",
        target: "hyperframes-skills",
        title: doctorTargetTitle("hyperframes-skills"),
        status: "ok",
        fixable: false,
        summary: `HyperFrames skills found (${matches.length} path${matches.length === 1 ? "" : "s"}).`,
        path: matches[0],
        detail: matches.join("; "),
    };
}
/** Runs every application/CLI probe. */
export async function probeApps(deps) {
    return [
        await probeInkscape(deps),
        await probeGimp(deps),
        await probeKrita(deps),
        await probeFfmpeg(deps),
        await probeNode(deps),
        await probeHyperframes(deps),
        await probeHyperframesSkills(deps),
        await probeYtDlp(deps),
        await probeRealesrgan(deps),
        await probeRembg(deps),
    ];
}
//# sourceMappingURL=doctor-probes-apps.js.map