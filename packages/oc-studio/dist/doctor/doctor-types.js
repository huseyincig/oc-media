import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runCapture } from "./doctor-proc.js";
/** Every concrete target accepted by `oc_doctor_apply` (plus `"all"` at the tool boundary). */
export const DOCTOR_TARGET_IDS = [
    "inkscape",
    "gimp",
    "krita",
    "krita-bridge",
    "ffmpeg",
    "hyperframes",
    "hyperframes-skills",
    "yt-dlp",
    "realesrgan",
    "rembg",
    "edge-tts",
    "tesseract",
    "ema-lightning",
    "seslen-tts",
    "cmudict",
    "antv-infographic",
    "scenedetect",
    "makemyclip",
    "makemyclip-skills",
    "whisper-cpp",
    "whisper-model",
    "opencode-config",
    "oc-studio-models",
    "repo-update",
];
/** Opt-in tools: a missing one is reported `ok` + `fixable` and is installed only when named. */
export const DOCTOR_OPTIONAL_TARGETS = ["tesseract", "ema-lightning", "seslen-tts", "cmudict", "antv-infographic"];
/** Targets expanded from `"all"`: every actionable target except the explicit-only ones. */
export const DOCTOR_ALL_TARGETS = DOCTOR_TARGET_IDS.filter((id) => id !== "repo-update" && id !== "oc-studio-models" && !DOCTOR_OPTIONAL_TARGETS.includes(id));
/** Which OpenCode config file(s) a doctor run inspects or patches. */
export const DOCTOR_SCOPES = ["all", "project", "global"];
function defaultHome(platform, env) {
    if (platform === "win32") {
        return env.USERPROFILE?.trim() || env.HOME?.trim() || homedir();
    }
    return env.HOME?.trim() || homedir();
}
function readTextSafe(candidatePath) {
    try {
        return readFileSync(candidatePath, "utf8");
    }
    catch (error) {
        const code = error.code;
        if (code === "ENOENT" || code === "ENOTDIR")
            return undefined;
        const detail = error instanceof Error ? error.message : String(error);
        const wrapped = new Error(`config-io-error: unable to read ${candidatePath}: ${detail}`);
        wrapped.code = "config-io-error";
        throw wrapped;
    }
}
function readDirSafe(candidatePath) {
    try {
        return readdirSync(candidatePath);
    }
    catch {
        return [];
    }
}
function mtimeSafe(candidatePath) {
    try {
        return statSync(candidatePath).mtimeMs;
    }
    catch {
        return undefined;
    }
}
/** Creates complete doctor dependencies, merging explicit test overrides over host defaults. */
export function createDoctorDeps(overrides = {}) {
    const platform = overrides.platform ?? process.platform;
    const env = overrides.env ?? process.env;
    const homeDir = overrides.homeDir ?? defaultHome(platform, env);
    const packageRoot = overrides.packageRoot ?? resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
    const workspaceDir = overrides.workspaceDir ?? process.cwd();
    const fetchImpl = overrides.fetchImpl ?? ((input, init) => fetch(input, init));
    return {
        platform,
        env,
        homeDir,
        workspaceDir,
        packageRoot,
        exec: overrides.exec ?? runCapture,
        existsSync: overrides.existsSync ?? existsSync,
        readText: overrides.readText ?? readTextSafe,
        readDir: overrides.readDir ?? readDirSafe,
        mtimeMs: overrides.mtimeMs ?? mtimeSafe,
        fetchImpl,
        ...(overrides.signal ? { signal: overrides.signal } : {}),
        ...(overrides.mcpList ? { mcpList: overrides.mcpList } : {}),
        ...(overrides.listModels ? { listModels: overrides.listModels } : {}),
        ...(overrides.reloadMcp ? { reloadMcp: overrides.reloadMcp } : {}),
        ...(overrides.reloadSkill ? { reloadSkill: overrides.reloadSkill } : {}),
        ...(overrides.reloadAgent ? { reloadAgent: overrides.reloadAgent } : {}),
        ...(overrides.hardwareConfig ? { hardwareConfig: overrides.hardwareConfig } : {}),
        ...(overrides.system ? { system: overrides.system } : {}),
        ...(typeof overrides.pluginOptions === "object" && overrides.pluginOptions !== null
            ? { pluginOptions: overrides.pluginOptions }
            : {}),
    };
}
/** Returns the canonical label for a target, used in reports, prompts, and messages. */
export function doctorTargetTitle(target) {
    const titles = {
        inkscape: "Inkscape",
        gimp: "GIMP 3",
        krita: "Krita 5+",
        "krita-bridge": "Krita bridge plugin",
        ffmpeg: "FFmpeg + ffprobe",
        hyperframes: "HyperFrames CLI",
        "hyperframes-skills": "HyperFrames skills",
        "yt-dlp": "yt-dlp",
        realesrgan: "Real-ESRGAN NCNN Vulkan",
        rembg: "rembg (Background Removal)",
        "edge-tts": "Edge TTS (multilingual voiceover & captions)",
        tesseract: "Tesseract OCR + tessdata (optional)",
        "ema-lightning": "EMA Lightning offline Turkish TTS (optional)",
        "seslen-tts": "Seslen TTS expressive Turkish voiceover (optional)",
        cmudict: "CMUdict English pronunciation dictionary",
        "antv-infographic": "AntV Infographic (@antv/infographic)",
        scenedetect: "PySceneDetect (scenedetect-headless)",
        makemyclip: "MakeMyClip Editor CLI & MCP",
        "makemyclip-skills": "MakeMyClip upstream skill",
        "whisper-cpp": "Whisper.cpp (whisper-cli)",
        "whisper-model": "Whisper.cpp multilingual model (ggml-small.bin)",
        "opencode-config": "OpenCode configuration",
        "oc-studio-models": "Role Model & Variant Preset",
        "repo-update": "Repository update",
    };
    return titles[target];
}
//# sourceMappingURL=doctor-types.js.map