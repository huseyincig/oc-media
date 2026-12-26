import { isEffortMode } from "../config.js";
import { normalizeHardwareConfig } from "../hardware-config.js";
import { normalizeProductionLanguages } from "../language-config.js";
import { probeCmudict } from "./doctor-cmudict.js";
import { readProductionLanguages } from "./doctor-languages.js";
import { buildLanguageInstallPlan } from "./language-plan.js";
import { probeHardwareFacts } from "./doctor-hardware.js";
import { buildHardwareReport, formatHardwareSummary } from "./hardware-profile.js";
import { OPENCODE_MCP_SERVERS } from "./doctor-config-patch.js";
import { pathApiFor } from "./doctor-path.js";
import { getEnvValue } from "./doctor-proc.js";
import { probeApps, probeFfmpeg } from "./doctor-probes-apps.js";
import { probeKritaBridge } from "./doctor-krita-bridge.js";
import { probeEdgeTts } from "./doctor-local-tools.js";
import { probeOcStudioModels } from "./doctor-models.js";
import { probeAntvInfographic, probeEmaLightning, probeTesseract } from "./doctor-optional-tools.js";
import { makeMyClipSkillRootDir, probeOpenCodeConfig } from "./doctor-opencode-config.js";
import { probeRepoUpdate } from "./doctor-repo-probe.js";
import { probeSeslenTts } from "./doctor-seslen-tts.js";
import { DOCTOR_SCOPES } from "./doctor-types.js";
import { isMakeMyClipInstalled, probeMakeMyClip, probeMakeMyClipSkills, probeScenedetect, probeWhisperCpp, probeWhisperModel, } from "./doctor-video-tools.js";
export { detectMakeMyClipConfig, inspectOpenCodeConfig, isProjectConfigPath, opencodeConfigCandidates, probeOpenCodeConfig, selectOpenCodeConfigPath, } from "./doctor-opencode-config.js";
export { probeHyperframes } from "./doctor-probes-apps.js";
export { probeEdgeTts } from "./doctor-local-tools.js";
export { distNeedsRebuild, probeRepoUpdate, staleWorkspacePackages } from "./doctor-repo-probe.js";
export { probeMakeMyClip, probeMakeMyClipSkills, probeScenedetect, probeWhisperCpp, probeWhisperModel } from "./doctor-video-tools.js";
function isRecord(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}
function normalizeMcpStatus(value) {
    if (typeof value === "string")
        return { status: value };
    if (!isRecord(value))
        return { status: "unknown" };
    const inner = isRecord(value.status) ? value.status : value;
    const status = typeof value.status === "string"
        ? value.status
        : typeof inner.status === "string"
            ? inner.status
            : typeof inner.state === "string"
                ? inner.state
                : typeof value.state === "string"
                    ? value.state
                    : "unknown";
    const errorValue = value.error ?? inner.error;
    return {
        status,
        ...(typeof errorValue === "string" && errorValue.length > 0 ? { error: errorValue } : {}),
    };
}
/** Normalizes `ctx.mcp.list()` output from verified `{data:[]}` and defensive map/array shapes. */
export function normalizeMcpEntries(raw) {
    const out = [];
    const seen = new Set();
    const add = (name, value) => {
        if (!name || seen.has(name))
            return;
        seen.add(name);
        out.push({ name, ...normalizeMcpStatus(value) });
    };
    const visit = (value, depth) => {
        if (depth > 4 || value === null || value === undefined)
            return;
        if (Array.isArray(value)) {
            for (const entry of value) {
                if (!isRecord(entry))
                    continue;
                const name = typeof entry.name === "string"
                    ? entry.name
                    : typeof entry.server === "string"
                        ? entry.server
                        : "";
                if (name)
                    add(name, entry);
            }
            return;
        }
        if (!isRecord(value))
            return;
        if (typeof value.name === "string" && ("status" in value || "state" in value)) {
            add(value.name, value);
            return;
        }
        if ("data" in value)
            visit(value.data, depth + 1);
        if ("servers" in value)
            visit(value.servers, depth + 1);
        if ("items" in value)
            visit(value.items, depth + 1);
        if (out.length > 0)
            return;
        for (const [key, entry] of Object.entries(value)) {
            if (["location", "data", "servers", "items", "list"].includes(key))
                continue;
            if (typeof entry === "string" || isRecord(entry))
                add(key, entry);
        }
    };
    visit(raw, 0);
    return out;
}
/** Probes live `ctx.mcp.list()` status for the four oc-studio MCP servers. */
export async function probeOpenCodeMcp(deps) {
    const base = {
        id: "opencode-mcp",
        title: "OpenCode MCP status",
        status: "warning",
        summary: "Live MCP status is unavailable.",
        fixable: false,
    };
    if (typeof deps.mcpList !== "function") {
        return { ...base, hint: "Run inside OpenCode to inspect live MCP connections." };
    }
    let entries;
    try {
        entries = normalizeMcpEntries(await deps.mcpList());
    }
    catch (error) {
        return {
            ...base,
            summary: `Failed to read live MCP status: ${error instanceof Error ? error.message : String(error)}`,
        };
    }
    const lines = [];
    const notConnected = [];
    for (const server of OPENCODE_MCP_SERVERS) {
        const entry = entries.find((candidate) => candidate.name === server);
        if (!entry) {
            lines.push(`${server}: not registered`);
            notConnected.push(server);
            continue;
        }
        const text = entry.error ? `${entry.status} (${entry.error})` : entry.status;
        lines.push(`${server}: ${text}`);
        if (entry.status !== "connected")
            notConnected.push(server);
    }
    if (notConnected.length === 0) {
        return {
            ...base,
            status: "ok",
            summary: "All oc-studio MCP servers are connected.",
            detail: lines.join("; "),
        };
    }
    return {
        ...base,
        status: "warning",
        summary: `MCP servers not connected: ${notConnected.join(", ")}.`,
        detail: lines.join("; "),
        hint: "Register missing MCP servers with opencode-config, then reload OpenCode.",
    };
}
const BUILT_IN_ROLE_IDS = new Set([
    "creative-director",
    "brand-strategist",
    "copywriter",
    "art-director",
    "motion-designer",
    "brand-guardian",
]);
/** Validates `oc-studio.json` files and surfaces loader-compatible warnings. */
export function probeOcStudioConfig(deps) {
    const xdg = getEnvValue(deps.env, "XDG_CONFIG_HOME")?.trim();
    const api = pathApiFor(deps.platform, deps.homeDir, deps.workspaceDir, xdg);
    const globalDir = xdg ? api.join(xdg, "opencode") : api.join(deps.homeDir, ".config", "opencode");
    const candidates = [
        api.join(globalDir, "oc-studio.json"),
        api.join(deps.workspaceDir, ".opencode", "oc-studio.json"),
        api.join(deps.workspaceDir, "oc-studio.json"),
    ];
    if (deps.platform === "win32" && !xdg) {
        const appData = getEnvValue(deps.env, "APPDATA")?.trim();
        if (appData)
            candidates.push(api.join(appData, "opencode", "oc-studio.json"));
    }
    const warnings = [];
    let existingPath;
    for (const candidate of candidates) {
        let exists = false;
        try {
            exists = deps.existsSync(candidate);
        }
        catch {
            exists = false;
        }
        if (!exists)
            continue;
        existingPath ??= candidate;
        const text = (() => {
            try {
                return deps.readText(candidate);
            }
            catch (error) {
                const detail = error instanceof Error ? error.message : String(error);
                warnings.push(`${candidate}: unable to read oc-studio.json (${detail}).`);
                return undefined;
            }
        })();
        if (text === undefined)
            continue;
        let parsed;
        try {
            parsed = JSON.parse(text);
        }
        catch {
            warnings.push(`${candidate}: failed to parse oc-studio.json.`);
            continue;
        }
        if (!isRecord(parsed)) {
            warnings.push(`${candidate}: config must be a JSON object.`);
            continue;
        }
        if (parsed.global !== undefined && !isRecord(parsed.global)) {
            warnings.push(`${candidate}: global config must be an object.`);
        }
        if (parsed.roles !== undefined && !isRecord(parsed.roles)) {
            warnings.push(`${candidate}: roles config must be an object.`);
        }
        const global = isRecord(parsed.global) ? parsed.global : parsed;
        if (global.defaultEffort !== undefined && !isEffortMode(global.defaultEffort)) {
            warnings.push(`${candidate}: invalid global.defaultEffort.`);
        }
        normalizeHardwareConfig(global.hardware, {}, warnings, `${candidate}: global.hardware`);
        if (global.productionLanguages !== undefined) {
            normalizeProductionLanguages(global.productionLanguages, warnings, `${candidate}: global.productionLanguages`);
        }
        const roles = isRecord(parsed.roles) ? parsed.roles : {};
        const directorId = isRecord(parsed.global) && typeof parsed.global.directorId === "string"
            ? parsed.global.directorId
            : "creative-director";
        if (parsed.global !== undefined && !(directorId in roles) && !BUILT_IN_ROLE_IDS.has(directorId)) {
            warnings.push(`${candidate}: director role "${directorId}" is not defined.`);
        }
        if (isRecord(parsed.roles)) {
            for (const [roleId, rawRole] of Object.entries(parsed.roles)) {
                if (!isRecord(rawRole)) {
                    warnings.push(`${candidate}: role "${roleId}" is not an object.`);
                    continue;
                }
                if (rawRole.mode !== undefined && !["subagent", "primary", "all"].includes(String(rawRole.mode))) {
                    warnings.push(`${candidate}: invalid mode for role "${roleId}".`);
                }
                if (rawRole.defaultEffort !== undefined && !isEffortMode(rawRole.defaultEffort)) {
                    warnings.push(`${candidate}: invalid defaultEffort for role "${roleId}".`);
                }
                if (rawRole.defaultSkills !== undefined && !Array.isArray(rawRole.defaultSkills)) {
                    warnings.push(`${candidate}: invalid defaultSkills for role "${roleId}".`);
                }
            }
        }
    }
    if (warnings.length === 0) {
        return {
            id: "oc-studio-config",
            title: "oc-studio.json configuration",
            status: "ok",
            fixable: false,
            summary: existingPath
                ? "oc-studio.json configuration is valid."
                : "No oc-studio.json found; built-in defaults are active.",
            ...(existingPath ? { path: existingPath } : {}),
        };
    }
    return {
        id: "oc-studio-config",
        title: "oc-studio.json configuration",
        status: "warning",
        fixable: false,
        summary: warnings[0],
        detail: warnings.join("\n"),
        ...(existingPath ? { path: existingPath } : {}),
    };
}
/** Runs environment/configuration probes in deterministic order. */
export async function probeEnvironment(deps, scope = "all", context = {}) {
    const makeMyClip = context.makeMyClip ?? (await probeMakeMyClip(deps));
    const makeMyClipSkills = makeMyClip.status === "unsupported"
        ? undefined
        : context.makeMyClipSkills ?? (await probeMakeMyClipSkills(deps));
    const makeMyClipSkillDir = makeMyClipSkills?.status === "ok" && makeMyClipSkills.path
        ? makeMyClipSkillRootDir(deps.platform, makeMyClipSkills.path)
        : undefined;
    let makeMyClipOptions;
    if (isMakeMyClipInstalled(makeMyClip)) {
        const [ffmpeg, whisper, model] = await Promise.all([
            probeFfmpeg(deps),
            probeWhisperCpp(deps),
            probeWhisperModel(deps),
        ]);
        makeMyClipOptions = {
            ...(scope !== "global" ? { workspaceDir: deps.workspaceDir } : {}),
            ...(ffmpeg.status === "ok" && ffmpeg.path ? { ffmpegPath: ffmpeg.path } : {}),
            ...(whisper.status === "ok" && whisper.path ? { whisperPath: whisper.path } : {}),
            ...(model.status === "ok" && model.path ? { whisperModelPath: model.path } : {}),
            ...(makeMyClipSkillDir ? { skillDir: makeMyClipSkillDir } : {}),
        };
    }
    return [
        makeMyClip,
        ...(makeMyClipSkills ? [makeMyClipSkills] : []),
        probeOpenCodeConfig(deps, scope, {
            makeMyClipInstalled: isMakeMyClipInstalled(makeMyClip),
            ...(makeMyClipSkillDir ? { makeMyClipSkillDir } : {}),
            ...(makeMyClipOptions ? { makeMyClip: makeMyClipOptions } : {}),
        }),
        await probeOpenCodeMcp(deps),
        probeOcStudioConfig(deps),
        await probeRepoUpdate(deps),
    ];
}
/** Informational item: it has no target and is always `ok`, so it never affects apply or `report.ok`. */
async function probeHardware(deps, ffmpeg) {
    const hardware = buildHardwareReport(await probeHardwareFacts(deps, ffmpeg), deps.hardwareConfig?.());
    const item = {
        id: "hardware",
        title: "Hardware profile",
        status: "ok",
        fixable: false,
        summary: formatHardwareSummary(hardware),
    };
    return { item, hardware };
}
/** Runs all doctor probes and builds the normalized report consumed by tools and `/oc-doctor`. */
export async function runDoctor(deps, options = {}) {
    const scope = options.scope ?? "all";
    if (!DOCTOR_SCOPES.includes(scope))
        throw new TypeError(`invalid-scope: ${String(scope)}`);
    if (options.section === "hardware") {
        const ffmpeg = await probeFfmpeg(deps);
        const { item, hardware } = await probeHardware(deps, ffmpeg);
        return { ...buildReport(deps, scope, [ffmpeg, item]), section: "hardware", hardware };
    }
    const apps = await probeApps(deps);
    const ffmpeg = apps.find((entry) => entry.id === "ffmpeg") ?? (await probeFfmpeg(deps));
    const items = [
        ...apps,
        await probeKritaBridge(deps),
        await probeScenedetect(deps),
        await probeEdgeTts(deps),
        await probeSeslenTts(deps),
        probeCmudict(deps),
        await probeTesseract(deps),
        await probeEmaLightning(deps),
        await probeAntvInfographic(deps),
        ...(await probeEnvironment(deps, scope)),
        await probeWhisperCpp(deps),
        await probeWhisperModel(deps),
        await probeOcStudioModels(deps, scope),
    ];
    const { item, hardware } = await probeHardware(deps, ffmpeg);
    const report = buildReport(deps, scope, [...items, item]);
    const languagePlan = buildLanguageInstallPlan(readProductionLanguages(deps), hardware, report.items);
    return { ...report, hardware, languagePlan };
}
function buildReport(deps, scope, items) {
    const missing = [];
    const outdated = [];
    const warnings = [];
    for (const item of items) {
        if (item.target && item.status === "missing")
            missing.push(item.target);
        if (item.target && (item.status === "outdated" || item.status === "unsupported")) {
            outdated.push(item.target);
        }
        if (item.status === "warning" || item.status === "error") {
            warnings.push(`${item.title}: ${item.summary}`);
        }
    }
    return {
        ok: items.every((item) => item.status === "ok" || item.status === "skipped"),
        platform: deps.platform,
        scope,
        workspaceDir: deps.workspaceDir,
        items,
        missing: [...new Set(missing)],
        outdated: [...new Set(outdated)],
        warnings,
    };
}
//# sourceMappingURL=doctor-probes-env.js.map