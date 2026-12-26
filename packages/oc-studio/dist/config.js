import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { resolveGlobalConfigFile } from "./config-paths.js";
import { CREATIVE_LAB_SEAT_ID, normalizeCreativeLabConfig } from "./creative-lab-config.js";
import { DEFAULT_ROLES } from "./default-roles.js";
import { normalizeFallback, normalizeVariantsByEffort } from "./model-config.js";
import { applyProductionLanguages } from "./language-config.js";
import { isSafePromptFile } from "./path-containment.js";
import { applyRuntimeSections } from "./runtime-config.js";
import { normalizeHardwareConfig } from "./hardware-config.js";
import { DEFAULT_WATCHDOG_CONFIG, normalizeWatchdogConfig } from "./watchdog-config.js";
export { getGlobalConfigPath, getProjectConfigPath } from "./config-paths.js";
export { BUILT_IN_ROLES, DEFAULT_ROLES } from "./default-roles.js";
export { DEFAULT_WATCHDOG_CONFIG, resolveWatchdogConfig } from "./watchdog-config.js";
export { toolSurfaceOptions } from "./runtime-config.js";
/** Built-in asset directories searched for workspace media. */
export const DEFAULT_ASSET_DIRS = [
    "assets",
    "outputs",
    "exports",
    "deliverables",
    "brand",
    "projects",
];
const EFFORT_TIERS = ["low", "balanced", "deep"];
const ROLE_MODES = ["subagent", "primary", "all"];
/** Returns true when the value is a valid effort tier. */
export function isEffortTier(value) {
    return typeof value === "string" && EFFORT_TIERS.includes(value);
}
/** Returns true when the value is a valid effort mode. */
export function isEffortMode(value) {
    return value === "auto" || isEffortTier(value);
}
function isRecord(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}
function nonEmptyString(value) {
    return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}
/** Creates a fresh deep copy of the built-in default configuration. */
export function createDefaultConfig() {
    return {
        global: {
            defaultEffort: "auto",
            directorId: "creative-director",
            assetDirs: [...DEFAULT_ASSET_DIRS],
        },
        roles: JSON.parse(JSON.stringify(DEFAULT_ROLES)),
    };
}
/** Built-in defaults; use {@link createDefaultConfig} to mutate. */
export const DEFAULT_CONFIG = createDefaultConfig();
function sanitizeWarning(message) {
    const firstLine = message.split(/\r?\n/)[0] ?? message;
    return firstLine.slice(0, 200);
}
function sanitizePermissions(value, warnings, label) {
    if (Array.isArray(value)) {
        const rules = [];
        for (const entry of value) {
            if (!isRecord(entry))
                continue;
            const action = nonEmptyString(entry.action);
            const resource = nonEmptyString(entry.resource) ?? "*";
            const effect = entry.effect;
            if (action && (effect === "allow" || effect === "deny" || effect === "ask")) {
                rules.push({ action, resource, effect });
            }
        }
        return rules;
    }
    if (isRecord(value)) {
        const copy = {};
        for (const [key, entry] of Object.entries(value)) {
            if (key.trim().length > 0)
                copy[key] = entry;
        }
        return copy;
    }
    if (value !== undefined) {
        warnings.push(`Ignoring invalid permissions for ${label}.`);
    }
    return undefined;
}
/** Sanitizes one role layer onto the current merged role. */
function sanitizeRole(raw, current, warnings, roleId, promptRoots) {
    const next = { ...current };
    if (!isRecord(raw)) {
        warnings.push(`Ignoring role "${roleId}" because it is not an object.`);
        return next;
    }
    const name = nonEmptyString(raw.name);
    if (name !== undefined)
        next.name = name;
    if (typeof raw.mode === "string" && ROLE_MODES.includes(raw.mode)) {
        next.mode = raw.mode;
    }
    else if (raw.mode !== undefined) {
        warnings.push(`Ignoring invalid mode for role "${roleId}".`);
    }
    const description = nonEmptyString(raw.description);
    if (description !== undefined)
        next.description = description;
    if (raw.model === null) {
        next.model = null;
    }
    else {
        const model = nonEmptyString(raw.model);
        if (model !== undefined)
            next.model = model;
    }
    if (isEffortMode(raw.defaultEffort)) {
        next.defaultEffort = raw.defaultEffort;
    }
    else if (raw.defaultEffort !== undefined) {
        warnings.push(`Ignoring invalid defaultEffort for role "${roleId}".`);
    }
    const variants = normalizeVariantsByEffort(raw.variantsByEffort);
    if (variants)
        next.variantsByEffort = variants;
    const fallback = normalizeFallback(raw.fallback, next.fallback, warnings, roleId);
    if (fallback !== undefined)
        next.fallback = fallback;
    const promptFile = nonEmptyString(raw.promptFile);
    if (promptFile !== undefined) {
        if (!isSafePromptFile(promptFile, promptRoots.workspaceDir, promptRoots.packageRoot)) {
            warnings.push(`Ignoring promptFile for role "${roleId}" because it is not a safe relative path inside the workspace or package root.`);
        }
        else {
            next.promptFile = promptFile;
        }
    }
    if (Array.isArray(raw.defaultSkills)) {
        next.defaultSkills = raw.defaultSkills.filter((skill) => typeof skill === "string" && skill.trim().length > 0);
    }
    if (typeof raw.disabled === "boolean")
        next.disabled = raw.disabled;
    if (typeof raw.instructions === "string")
        next.instructions = raw.instructions;
    if (raw.permissions !== undefined) {
        const permissions = sanitizePermissions(raw.permissions, warnings, `role "${roleId}"`);
        if (permissions !== undefined)
            next.permissions = permissions;
    }
    return next;
}
/** Applies one parsed JSON layer (global then roles) onto the draft config. */
function applyLayer(raw, config, warnings, source, promptRoots) {
    if (!isRecord(raw)) {
        if (raw !== undefined)
            warnings.push(`Ignoring config in ${source} because it is not an object.`);
        return;
    }
    const globalRaw = isRecord(raw.global) ? raw.global : raw;
    if (isRecord(globalRaw)) {
        if (isEffortMode(globalRaw.defaultEffort)) {
            config.global.defaultEffort = globalRaw.defaultEffort;
        }
        const directorId = nonEmptyString(globalRaw.directorId);
        if (directorId !== undefined)
            config.global.directorId = directorId;
        if (Array.isArray(globalRaw.assetDirs)) {
            config.global.assetDirs = globalRaw.assetDirs.filter((dir) => typeof dir === "string" && dir.trim().length > 0);
        }
        const sharedLibraryDir = nonEmptyString(globalRaw.sharedLibraryDir);
        if (sharedLibraryDir !== undefined) {
            config.global.sharedLibraryDir = sharedLibraryDir;
        }
        else if (globalRaw.sharedLibraryDir !== undefined) {
            warnings.push("Ignoring invalid sharedLibraryDir in global config.");
        }
        if (globalRaw.productionLanguages !== undefined)
            applyProductionLanguages(config.global, globalRaw.productionLanguages, warnings, source);
        if (globalRaw.watchdog !== undefined) {
            const base = config.global.watchdog ?? { ...DEFAULT_WATCHDOG_CONFIG };
            config.global.watchdog = normalizeWatchdogConfig(globalRaw.watchdog, base, warnings, `watchdog in ${source}`);
        }
        if (globalRaw.hardware !== undefined) {
            config.global.hardware = normalizeHardwareConfig(globalRaw.hardware, config.global.hardware, warnings, `hardware in ${source}`);
        }
        if (globalRaw.creativeLab !== undefined) {
            config.global.creativeLab = normalizeCreativeLabConfig(globalRaw.creativeLab, config.global.creativeLab, warnings, `creativeLab in ${source}`);
        }
        applyRuntimeSections(config.global, globalRaw, warnings, source);
    }
    if (isRecord(raw.roles)) {
        for (const [roleId, rawRole] of Object.entries(raw.roles)) {
            if (roleId.trim().length === 0)
                continue;
            if (roleId.trim() === CREATIVE_LAB_SEAT_ID) {
                warnings.push(`Ignoring role "${CREATIVE_LAB_SEAT_ID}" in ${source} because the id is reserved.`);
                continue;
            }
            const current = config.roles[roleId] ?? {
                mode: "subagent",
                defaultEffort: "balanced",
                promptFile: `prompts/${roleId}.md`,
                defaultSkills: [],
                disabled: false,
            };
            config.roles[roleId] = sanitizeRole(rawRole, current, warnings, roleId, promptRoots);
        }
    }
}
function readJsonLayer(path, warnings) {
    let text;
    try {
        text = readFileSync(path, "utf8");
    }
    catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        warnings.push(`Failed to read config at ${path}: ${sanitizeWarning(message)}`);
        return undefined;
    }
    try {
        return JSON.parse(text);
    }
    catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        warnings.push(`Failed to parse config at ${path}: ${sanitizeWarning(message)}`);
        return undefined;
    }
}
function unwrapPluginOptions(value) {
    if (isRecord(value) && isRecord(value.config) && !isRecord(value.global) && !isRecord(value.roles)) {
        return value.config;
    }
    return value;
}
/**
 * Loads the layered configuration: built-in defaults, then the global file,
 * then the project file, then plugin options. Malformed user JSON never
 * throws; a sanitized warning is recorded instead.
 */
export function loadConfig(options) {
    const workspaceDir = options.workspaceDir || process.cwd();
    const packageRoot = options.packageRoot || workspaceDir;
    const promptRoots = { workspaceDir, packageRoot };
    const userConfigDir = options.userConfigDir;
    const warnings = [];
    const loaded = [];
    const config = createDefaultConfig();
    const globalPath = resolveGlobalConfigFile(userConfigDir);
    if (existsSync(globalPath)) {
        const layer = readJsonLayer(globalPath, warnings);
        if (layer !== undefined) {
            loaded.push(globalPath);
            applyLayer(layer, config, warnings, globalPath, promptRoots);
        }
    }
    const preferredProject = join(workspaceDir, ".opencode", "oc-studio.json");
    const rootProject = join(workspaceDir, "oc-studio.json");
    const projectPath = existsSync(preferredProject) ? preferredProject : existsSync(rootProject) ? rootProject : undefined;
    if (projectPath !== undefined) {
        const layer = readJsonLayer(projectPath, warnings);
        if (layer !== undefined) {
            loaded.push(projectPath);
            applyLayer(layer, config, warnings, projectPath, promptRoots);
        }
    }
    const pluginLayer = unwrapPluginOptions(options.pluginOptions);
    if (pluginLayer !== undefined) {
        applyLayer(pluginLayer, config, warnings, "plugin options", promptRoots);
    }
    if (config.global.watchdog === undefined) {
        config.global.watchdog = { ...DEFAULT_WATCHDOG_CONFIG };
    }
    const director = config.roles[config.global.directorId];
    if (director === undefined) {
        warnings.push(`Director role "${config.global.directorId}" is not defined; check directorId in oc-studio.json.`);
    }
    else if (director.disabled === true) {
        warnings.push(`Director role "${config.global.directorId}" is disabled.`);
    }
    const configPaths = { global: globalPath, loaded };
    if (projectPath !== undefined)
        configPaths.project = projectPath;
    return {
        config,
        warnings,
        configPaths,
        globalPath,
        ...(projectPath !== undefined ? { projectPath } : {}),
        loadedPaths: loaded,
    };
}
//# sourceMappingURL=config.js.map