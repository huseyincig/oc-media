import { lstatSync, readdirSync, realpathSync, rmdirSync, unlinkSync } from "node:fs";
import { posix, win32 } from "node:path";
import { pathApiFor } from "./doctor-path.js";
import { getEnvValue } from "./doctor-proc.js";
import { extraPathDirs, flatpakWrappers, isSupportedNodeVersion, missingItem, parseFfmpegVersion, parseGimpVersion, parseHyperframesVersion, parseInkscapeVersion, parseKritaVersion, parseNodeVersion, probeBinary, windowsLocations, windowsUninstallCandidates, } from "./doctor-probe-helper.js";
import { probeRealesrgan, probeRembg, probeYtDlp } from "./doctor-local-tools.js";
import { doctorTargetTitle } from "./doctor-types.js";
export { isSupportedNodeVersion, parseFfmpegVersion, parseGimpVersion, parseHyperframesVersion, parseInkscapeVersion, parseKritaVersion, parseNodeVersion, parseVersionParts, } from "./doctor-probe-helper.js";
export { probeEdgeTts, probeRealesrgan, probeRembg, probeYtDlp } from "./doctor-local-tools.js";
export const HYPERFRAMES_ALLOWED_SKILLS = [
    "hyperframes",
    "hyperframes-cli",
    "hyperframes-registry",
    "style-sampling",
];
export const HYPERFRAMES_CONFLICTING_SKILLS = ["media-use", "reverse-any-video"];
const HYPERFRAMES_ALLOWED_SET = new Set(HYPERFRAMES_ALLOWED_SKILLS.map((name) => name.toLowerCase()));
const HYPERFRAMES_CONFLICTING_SET = new Set(HYPERFRAMES_CONFLICTING_SKILLS.map((name) => name.toLowerCase()));
/** Probes Inkscape (requires 1.4+). */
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
        supported: (version) => version.major > 1 || (version.major === 1 && version.minor >= 4),
    });
    if (!found?.version) {
        return missingItem("inkscape", "inkscape", doctorTargetTitle("inkscape"), "Inkscape is not installed.", "Install Inkscape with oc_doctor_apply.");
    }
    const base = { id: "inkscape", target: "inkscape", title: doctorTargetTitle("inkscape"), path: found.path, version: found.version.version };
    const supported = found.version.major > 1 || (found.version.major === 1 && found.version.minor >= 4);
    return supported
        ? { ...base, status: "ok", fixable: false, summary: `Inkscape ${found.version.version} is installed.` }
        : { ...base, status: "outdated", fixable: true, summary: `Inkscape ${found.version.version} is older than 1.4.`, hint: "Update Inkscape with oc_doctor_apply." };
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
        supported: (version) => version.major >= 3,
    });
    if (!found?.version) {
        return missingItem("gimp", "gimp", doctorTargetTitle("gimp"), "GIMP 3 is not installed.", "Install GIMP 3 with oc_doctor_apply.");
    }
    const base = { id: "gimp", target: "gimp", title: doctorTargetTitle("gimp"), path: found.path, version: found.version.version };
    if (found.version.major < 3) {
        return { ...base, status: "unsupported", fixable: true, summary: `GIMP ${found.version.version} is unsupported; GIMP 3.x is required.`, hint: "Install GIMP 3 with oc_doctor_apply." };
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
        supported: (version) => version.major >= 5,
    });
    if (!found?.version) {
        return missingItem("krita", "krita", doctorTargetTitle("krita"), "Krita 5+ is not installed.", "Install Krita 5+ with oc_doctor_apply.");
    }
    const base = { id: "krita", target: "krita", title: doctorTargetTitle("krita"), path: found.path, version: found.version.version };
    if (found.version.major < 5) {
        return { ...base, status: "unsupported", fixable: true, summary: `Krita ${found.version.version} is unsupported; Krita 5+ is required.`, hint: "Install Krita 5+ with oc_doctor_apply." };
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
/** Probes Node.js and requires >= 22.19 for HyperFrames. */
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
        return missingItem("node", undefined, "Node.js", "Node.js was not found on PATH; Node.js >= 22.19 is required for HyperFrames.", "Install Node.js 22.19 or newer manually.", false);
    }
    if (!isSupportedNodeVersion(found.version)) {
        return {
            id: "node",
            title: "Node.js",
            status: "outdated",
            fixable: false,
            summary: `Node.js ${found.version.version} is older than 22.19 required for HyperFrames.`,
            path: found.path,
            version: found.version.version,
            hint: "Upgrade Node.js to 22.19 or newer, then re-run oc_doctor.",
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
            env: deps.env,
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
/** Probes the upstream HyperFrames CLI. */
export async function probeHyperframes(deps) {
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
    const found = await probeBinary(deps, ["hyperframes"], known, parseHyperframesVersion);
    if (!found) {
        return missingItem("hyperframes", "hyperframes", doctorTargetTitle("hyperframes"), "HyperFrames CLI is not installed.", "Install HyperFrames with oc_doctor_apply (requires Node.js >= 22.19).");
    }
    const version = found.version?.version;
    return {
        id: "hyperframes",
        target: "hyperframes",
        title: doctorTargetTitle("hyperframes"),
        status: "ok",
        fixable: false,
        summary: version ? `HyperFrames ${version} is installed.` : "HyperFrames CLI is installed.",
        path: found.path,
        ...(version ? { version } : {}),
    };
}
function hyperframesSkillRootDescriptors(deps) {
    const xdg = getEnvValue(deps.env, "XDG_CONFIG_HOME")?.trim();
    const api = pathApiFor(deps.platform, deps.workspaceDir, deps.homeDir, xdg);
    const raw = [
        { base: deps.workspaceDir, segments: [".opencode", "skills"], root: api.join(deps.workspaceDir, ".opencode", "skills") },
        { base: deps.homeDir, segments: [".config", "opencode", "skills"], root: api.join(deps.homeDir, ".config", "opencode", "skills") },
        ...(xdg ? [{ base: xdg, segments: ["opencode", "skills"], root: api.join(xdg, "opencode", "skills") }] : []),
        { base: deps.homeDir, segments: [".agents", "skills"], root: api.join(deps.homeDir, ".agents", "skills") },
    ];
    const seen = new Set();
    const descriptors = [];
    for (const descriptor of raw) {
        const key = deps.platform === "win32" || api === win32 ? descriptor.root.toLowerCase() : descriptor.root;
        if (seen.has(key))
            continue;
        seen.add(key);
        descriptors.push(descriptor);
    }
    return { api, descriptors };
}
/** Returns deduplicated OpenCode/agents skill root directories inspected for HyperFrames skills. */
export function hyperframesSkillRoots(deps) {
    return hyperframesSkillRootDescriptors(deps).descriptors.map((descriptor) => descriptor.root);
}
function isConfinedRelative(api, rel, directChildOnly = false) {
    if (!rel || rel === ".." || rel.startsWith(`..${api.sep}`) || api.isAbsolute(rel))
        return false;
    if (directChildOnly && (rel.includes(api.sep) || rel.includes("/") || rel.includes("\\")))
        return false;
    return true;
}
function validateSkillRoot(deps, api, descriptor) {
    let current = api.resolve(descriptor.base);
    for (const segment of descriptor.segments) {
        current = api.join(current, segment);
        let stat;
        try {
            stat = lstatSync(current);
        }
        catch {
            return undefined;
        }
        if (stat.isSymbolicLink() || !stat.isDirectory())
            return undefined;
    }
    let realBase;
    let realRoot;
    try {
        realBase = realpathSync(api.resolve(descriptor.base));
        realRoot = realpathSync(current);
    }
    catch {
        return undefined;
    }
    const expected = api.resolve(api.join(realBase, ...descriptor.segments));
    const windowsPath = deps.platform === "win32" || api === win32;
    if (windowsPath ? realRoot.toLowerCase() !== expected.toLowerCase() : realRoot !== expected)
        return undefined;
    return realRoot;
}
function safeHyperframesSkillRoots(deps) {
    const { api, descriptors } = hyperframesSkillRootDescriptors(deps);
    const safe = [];
    for (const descriptor of descriptors) {
        const realRoot = validateSkillRoot(deps, api, descriptor);
        if (realRoot)
            safe.push({ api, root: descriptor.root, realRoot });
    }
    return safe;
}
function unlinkLinkOrFile(targetPath) {
    try {
        unlinkSync(targetPath);
        return true;
    }
    catch {
        try {
            rmdirSync(targetPath);
            return true;
        }
        catch {
            return false;
        }
    }
}
/** Safely removes a confined path bottom-up, unlinking symlinks without traversing them. */
function removeConfinedTree(api, realRoot, targetPath) {
    const resolvedRoot = api.resolve(realRoot);
    const resolvedTarget = api.resolve(targetPath);
    if (!isConfinedRelative(api, api.relative(resolvedRoot, resolvedTarget)))
        return false;
    let stat;
    try {
        stat = lstatSync(resolvedTarget);
    }
    catch {
        return false;
    }
    if (stat.isSymbolicLink() || !stat.isDirectory()) {
        return unlinkLinkOrFile(resolvedTarget);
    }
    let realTarget;
    try {
        realTarget = realpathSync(resolvedTarget);
    }
    catch {
        return false;
    }
    if (!isConfinedRelative(api, api.relative(resolvedRoot, realTarget)))
        return false;
    let entries;
    try {
        entries = readdirSync(resolvedTarget);
    }
    catch {
        return false;
    }
    for (const child of entries) {
        if (!child || child === "." || child === ".." || child.includes("/") || child.includes("\\"))
            return false;
        const childPath = api.join(resolvedTarget, child);
        if (!isConfinedRelative(api, api.relative(resolvedRoot, api.resolve(childPath))))
            return false;
        let childStat;
        try {
            childStat = lstatSync(childPath);
        }
        catch {
            return false;
        }
        if (childStat.isSymbolicLink() || !childStat.isDirectory()) {
            if (!unlinkLinkOrFile(childPath))
                return false;
            continue;
        }
        if (!removeConfinedTree(api, resolvedRoot, childPath))
            return false;
    }
    try {
        rmdirSync(resolvedTarget);
        return true;
    }
    catch {
        return false;
    }
}
/** Recursively removes only exact conflicting HyperFrames skill subdirectories inside known skill roots. */
export function pruneHyperframesConflictingSkills(deps) {
    const removed = [];
    for (const { api, root, realRoot } of safeHyperframesSkillRoots(deps)) {
        let entries;
        try {
            entries = deps.readDir(root);
        }
        catch {
            continue;
        }
        for (const entry of entries) {
            if (!entry || entry === "." || entry === ".." || entry.includes("/") || entry.includes("\\"))
                continue;
            if (!HYPERFRAMES_CONFLICTING_SET.has(entry.toLowerCase()))
                continue;
            const canonicalCandidate = api.join(realRoot, entry);
            if (!isConfinedRelative(api, api.relative(api.resolve(realRoot), api.resolve(canonicalCandidate)), true)) {
                continue;
            }
            if (removeConfinedTree(api, realRoot, canonicalCandidate)) {
                removed.push(api.join(root, entry));
            }
        }
    }
    return removed;
}
/** Scans OpenCode and agents skill roots for exact allowed HyperFrames skills and conflicting upstream skills. */
export async function probeHyperframesSkills(deps) {
    const xdg = getEnvValue(deps.env, "XDG_CONFIG_HOME")?.trim();
    const api = pathApiFor(deps.platform, deps.workspaceDir, deps.homeDir, xdg);
    const matches = [];
    const conflicts = [];
    const foundAllowed = new Set();
    for (const { api: rootApi, root } of safeHyperframesSkillRoots(deps)) {
        let entries;
        try {
            entries = deps.readDir(root);
        }
        catch {
            continue;
        }
        for (const entry of entries) {
            const lower = entry.toLowerCase();
            if (HYPERFRAMES_CONFLICTING_SET.has(lower)) {
                conflicts.push(rootApi.join(root, entry));
            }
            else if (HYPERFRAMES_ALLOWED_SET.has(lower)) {
                matches.push(rootApi.join(root, entry));
                const canonical = HYPERFRAMES_ALLOWED_SKILLS.find((name) => name.toLowerCase() === lower);
                if (canonical)
                    foundAllowed.add(canonical);
            }
        }
    }
    const missingAllowed = HYPERFRAMES_ALLOWED_SKILLS.filter((name) => !foundAllowed.has(name));
    if (conflicts.length > 0) {
        const names = [...new Set(conflicts.map((entry) => api.basename(entry)))];
        const missingNote = missingAllowed.length > 0
            ? ` Missing allowlisted HyperFrames skills: ${missingAllowed.join(", ")}.`
            : "";
        return {
            id: "hyperframes-skills",
            target: "hyperframes-skills",
            title: doctorTargetTitle("hyperframes-skills"),
            status: "warning",
            fixable: true,
            summary: `Conflicting HyperFrames upstream skills detected: ${names.join(", ")}.${missingNote}`,
            detail: conflicts.join("; "),
            path: conflicts[0],
            hint: missingAllowed.length > 0
                ? `Run oc_doctor_apply with targets: ["hyperframes-skills"] to prune conflicting upstream skills and install missing allowlisted skills: ${missingAllowed.join(", ")}.`
                : 'Run oc_doctor_apply with targets: ["hyperframes-skills"] to prune conflicting upstream skills.',
        };
    }
    if (foundAllowed.size === 0) {
        return missingItem("hyperframes-skills", "hyperframes-skills", doctorTargetTitle("hyperframes-skills"), `HyperFrames upstream skills were not found in OpenCode or agents skill directories. Missing allowlisted skills: ${missingAllowed.join(", ")}.`, `Run npx --yes hyperframes skills update with oc_doctor_apply (targets: ["hyperframes-skills"]) to install: ${missingAllowed.join(", ")}.`);
    }
    if (missingAllowed.length > 0) {
        return {
            id: "hyperframes-skills",
            target: "hyperframes-skills",
            title: doctorTargetTitle("hyperframes-skills"),
            status: "warning",
            fixable: true,
            summary: `HyperFrames skills incomplete: found ${[...foundAllowed].join(", ")}; missing ${missingAllowed.join(", ")}.`,
            detail: matches.join("; "),
            path: matches[0],
            hint: `Run npx --yes hyperframes skills update with oc_doctor_apply (targets: ["hyperframes-skills"]) to install missing allowlisted skills: ${missingAllowed.join(", ")}.`,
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