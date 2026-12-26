import { lstatSync } from "node:fs";
import { resolveGlobalConfigFile } from "../config-paths.js";
import { isEffortMode, loadConfig } from "../config.js";
import { getAvailableVariantIds, loadModelCatalog, parseModelRef, } from "../variants.js";
import { writeFileAtomicSync } from "./doctor-config-patch.js";
import { isProjectConfigPathConfined } from "./doctor-opencode-config.js";
import { pathApiFor } from "./doctor-path.js";
import { doctorTargetTitle } from "./doctor-types.js";
const MODEL_TARGET = "oc-studio-models";
const EFFORT_TIERS = ["low", "balanced", "deep"];
const ALL_ASSIGNED_SUMMARY = "All agency roles have explicit model assignments.";
const NO_OVERRIDES_SUMMARY = "No role-specific model overrides configured; roles inherit the active session model.";
const NO_OVERRIDES_HINT = "Roles inherit the active session model. For optional explicit role models, see examples/oc-studio.example.json and examples/oc-studio.opencode-go.json.";
const PRESET_HINT = 'This recommendation is explicit-only and never included by "all". Apply it to project (.opencode/oc-studio.json) or global (~/.config/opencode/oc-studio.json) oc-studio.json with oc_doctor_apply (targets: ["oc-studio-models"], confirm: true).';
function isRecord(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}
function nonEmptyString(value) {
    return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}
function hasExplicitModel(value) {
    return nonEmptyString(value) !== undefined;
}
/**
 * The one `oc-studio.json` a doctor write targets. Both layers pick the file `loadConfig`
 * reads, so a legacy `%APPDATA%` or root project file is never shadowed.
 */
export function studioConfigPath(deps, layer) {
    if (layer === "global")
        return resolveGlobalConfigFile(undefined, deps.env, deps.platform, deps.homeDir);
    const api = pathApiFor(deps.platform, deps.workspaceDir);
    const preferred = api.join(deps.workspaceDir, ".opencode", "oc-studio.json");
    const root = api.join(deps.workspaceDir, "oc-studio.json");
    return !deps.existsSync(preferred) && deps.existsSync(root) ? root : preferred;
}
/** Without a `global` object the loader reads top-level settings; adding one would silence them. */
export function isFlatConfigDoc(doc) {
    return doc.global === undefined && Object.keys(doc).some((key) => key !== "roles");
}
function effectiveConfigFor(deps) {
    const globalPath = studioConfigPath(deps, "global");
    const api = pathApiFor(deps.platform, globalPath);
    return loadConfig({
        workspaceDir: deps.workspaceDir,
        packageRoot: deps.packageRoot,
        userConfigDir: api.dirname(globalPath),
    });
}
function targetConfigPathFor(deps, scope) {
    return studioConfigPath(deps, scope === "global" ? "global" : "project");
}
function presetPathFor(deps) {
    const api = pathApiFor(deps.platform, deps.packageRoot);
    return api.join(deps.packageRoot, "examples", "oc-studio.opencode-go.json");
}
/** Loads the recommended preset declaratively from the package examples directory. */
export function loadOcStudioModelsPreset(deps) {
    let text;
    try {
        text = deps.readText(presetPathFor(deps));
    }
    catch {
        return undefined;
    }
    if (text === undefined)
        return undefined;
    let parsed;
    try {
        parsed = JSON.parse(text);
    }
    catch {
        return undefined;
    }
    if (!isRecord(parsed) || !isRecord(parsed.roles))
        return undefined;
    const roles = {};
    for (const [roleId, rawRole] of Object.entries(parsed.roles)) {
        if (!isRecord(rawRole))
            continue;
        const model = nonEmptyString(rawRole.model);
        if (model === undefined)
            continue;
        const defaultEffort = isEffortMode(rawRole.defaultEffort) ? rawRole.defaultEffort : "balanced";
        const variantsByEffort = {};
        if (isRecord(rawRole.variantsByEffort)) {
            for (const tier of EFFORT_TIERS) {
                const variant = nonEmptyString(rawRole.variantsByEffort[tier]);
                if (variant !== undefined)
                    variantsByEffort[tier] = variant;
            }
        }
        roles[roleId] = {
            model,
            defaultEffort,
            ...(Object.keys(variantsByEffort).length > 0 ? { variantsByEffort } : {}),
        };
    }
    return {
        ...(isRecord(parsed.global) ? { global: { ...parsed.global } } : {}),
        roles,
    };
}
async function loadLiveCatalog(deps) {
    if (typeof deps.listModels !== "function")
        return [];
    return loadModelCatalog({ list: () => deps.listModels() });
}
function catalogIdentity(entry) {
    const rawId = nonEmptyString(entry.modelID) ??
        nonEmptyString(entry.id);
    if (rawId === undefined)
        return undefined;
    const parsed = rawId.includes("/") ? parseModelRef(rawId) : undefined;
    const modelID = parsed?.modelID ?? rawId;
    const providerID = nonEmptyString(entry.providerID) ?? parsed?.providerID ?? "";
    return { modelID, providerID };
}
function findCatalogModel(catalog, ref) {
    const wantedModel = ref.modelID.trim();
    const wantedProvider = ref.providerID.trim().toLowerCase();
    const candidates = catalog.filter((entry) => {
        const identity = catalogIdentity(entry);
        if (!identity || identity.modelID !== wantedModel)
            return false;
        const provider = identity.providerID.trim().toLowerCase();
        return (provider.length === 0 ||
            wantedProvider.length === 0 ||
            provider === wantedProvider);
    });
    if (candidates.length === 0)
        return undefined;
    if (wantedProvider.length > 0) {
        const exact = candidates.find((entry) => {
            const provider = (catalogIdentity(entry)?.providerID ?? "").trim().toLowerCase();
            return provider === wantedProvider;
        });
        if (exact)
            return exact;
    }
    return candidates.length === 1 ? candidates[0] : undefined;
}
function filterVariants(variants, modelInfo) {
    if (!variants)
        return undefined;
    const available = getAvailableVariantIds(modelInfo);
    const filtered = {};
    for (const tier of EFFORT_TIERS) {
        const candidate = nonEmptyString(variants[tier]);
        if (candidate !== undefined && available.includes(candidate))
            filtered[tier] = candidate;
    }
    return Object.keys(filtered).length > 0 ? filtered : undefined;
}
function resolvePresetRole(roleId, role, catalog) {
    const ref = parseModelRef(role.model);
    if (!ref || ref.providerID.length === 0 || ref.modelID.length === 0)
        return undefined;
    const modelInfo = findCatalogModel(catalog, ref);
    if (!modelInfo)
        return undefined;
    const variantsByEffort = filterVariants(role.variantsByEffort, modelInfo);
    return {
        roleId,
        model: role.model,
        defaultEffort: role.defaultEffort,
        ...(variantsByEffort ? { variantsByEffort } : {}),
    };
}
function formatVariants(variants) {
    const parts = EFFORT_TIERS.filter((tier) => nonEmptyString(variants?.[tier]) !== undefined).map((tier) => `${tier}=${variants[tier]}`);
    return parts.length > 0 ? parts.join(", ") : "no effort variants";
}
function baseItem(deps, scope) {
    return {
        id: MODEL_TARGET,
        target: MODEL_TARGET,
        title: doctorTargetTitle(MODEL_TARGET),
        status: "ok",
        summary: NO_OVERRIDES_SUMMARY,
        fixable: false,
        path: targetConfigPathFor(deps, scope),
    };
}
/** Probes whether catalog-verified recommended role model presets can be suggested. */
export async function probeOcStudioModels(deps, scope = "all") {
    const base = baseItem(deps, scope);
    const preset = loadOcStudioModelsPreset(deps);
    if (!preset || Object.keys(preset.roles).length === 0) {
        return { ...base, hint: NO_OVERRIDES_HINT };
    }
    const effective = effectiveConfigFor(deps);
    const unconfigured = Object.entries(preset.roles).filter(([roleId]) => !hasExplicitModel(effective.config.roles[roleId]?.model));
    if (unconfigured.length === 0) {
        return { ...base, summary: ALL_ASSIGNED_SUMMARY };
    }
    const catalog = await loadLiveCatalog(deps);
    const matched = unconfigured
        .map(([roleId, role]) => resolvePresetRole(roleId, role, catalog))
        .filter((entry) => entry !== undefined);
    if (matched.length === 0) {
        return { ...base, hint: NO_OVERRIDES_HINT };
    }
    return {
        ...base,
        status: "warning",
        fixable: true,
        summary: `Recommended role model presets are available for ${matched.length} unconfigured role(s): ${matched.map((entry) => entry.roleId).join(", ")}.`,
        detail: matched
            .map((entry) => `${entry.roleId} -> ${entry.model} (${formatVariants(entry.variantsByEffort)})`)
            .join("\n"),
        hint: PRESET_HINT,
    };
}
function failedModelAction(message, errorCode) {
    return { target: MODEL_TARGET, status: "failed", message, errorCode };
}
function isSymlink(candidatePath) {
    try {
        return lstatSync(candidatePath).isSymbolicLink();
    }
    catch {
        return false;
    }
}
/** Refuses a project target reached through a symlink, including one that stays inside the workspace. */
export function unsafeProjectTarget(deps, scope, targetPath) {
    if (scope === "global")
        return undefined;
    const directory = pathApiFor(deps.platform, deps.workspaceDir).dirname(targetPath);
    if (!isSymlink(directory) &&
        !isSymlink(targetPath) &&
        isProjectConfigPathConfined(deps, targetPath)) {
        return undefined;
    }
    return failedModelAction(`config-io-error: refusing to use a symlinked or out-of-workspace project config path: ${targetPath}.`, "config-io-error");
}
export function readTargetDocument(deps, targetPath) {
    let exists = false;
    try {
        exists = deps.existsSync(targetPath);
    }
    catch {
        exists = false;
    }
    if (!exists)
        return { ok: true, doc: {} };
    let text;
    try {
        text = deps.readText(targetPath);
    }
    catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        return {
            ok: false,
            action: failedModelAction(`config-io-error: unable to read ${targetPath}: ${detail}`, "config-io-error"),
        };
    }
    if (text === undefined) {
        return {
            ok: false,
            action: failedModelAction(`config-io-error: unable to read ${targetPath}.`, "config-io-error"),
        };
    }
    let parsed;
    try {
        parsed = JSON.parse(text);
    }
    catch {
        // Parser messages quote the input, so they are never forwarded.
        return {
            ok: false,
            action: failedModelAction(`config-invalid: existing oc-studio.json at ${targetPath} is not valid JSON.`, "config-invalid"),
        };
    }
    if (!isRecord(parsed)) {
        return {
            ok: false,
            action: failedModelAction(`config-invalid: existing oc-studio.json at ${targetPath} must be a JSON object.`, "config-invalid"),
        };
    }
    if (parsed.global !== undefined && !isRecord(parsed.global)) {
        return {
            ok: false,
            action: failedModelAction(`config-invalid: "global" in ${targetPath} must be an object.`, "config-invalid"),
        };
    }
    if (parsed.roles !== undefined && !isRecord(parsed.roles)) {
        return {
            ok: false,
            action: failedModelAction(`config-invalid: "roles" in ${targetPath} must be an object.`, "config-invalid"),
        };
    }
    return { ok: true, doc: parsed };
}
/** Applies catalog-verified recommended role model presets to the target config file. */
export async function applyOcStudioModels(deps, scope = "all") {
    const target = MODEL_TARGET;
    const targetPath = targetConfigPathFor(deps, scope);
    const refused = unsafeProjectTarget(deps, scope, targetPath);
    if (refused)
        return refused;
    const loaded = readTargetDocument(deps, targetPath);
    if (!loaded.ok)
        return loaded.action;
    const preset = loadOcStudioModelsPreset(deps);
    if (!preset || Object.keys(preset.roles).length === 0) {
        return failedModelAction("Unable to load the role model preset from examples/oc-studio.opencode-go.json.", "not-found");
    }
    const effective = effectiveConfigFor(deps);
    const targetRoles = isRecord(loaded.doc.roles) ? loaded.doc.roles : {};
    const unconfigured = Object.entries(preset.roles).filter(([roleId]) => {
        const targetRole = targetRoles[roleId];
        if (isRecord(targetRole) && hasExplicitModel(targetRole.model))
            return false;
        return !hasExplicitModel(effective.config.roles[roleId]?.model);
    });
    if (unconfigured.length === 0) {
        return {
            target,
            status: "already_ok",
            message: `All agency roles already have explicit model assignments in ${targetPath}.`,
        };
    }
    const catalog = await loadLiveCatalog(deps);
    const matched = unconfigured
        .map(([roleId, role]) => resolvePresetRole(roleId, role, catalog))
        .filter((entry) => entry !== undefined);
    if (matched.length === 0) {
        return failedModelAction("not-found: none of the preset models are available in the active OpenCode catalog; no file was written. See examples/oc-studio.example.json for manual role model configuration.", "not-found");
    }
    const flat = isFlatConfigDoc(loaded.doc);
    // A flat file takes the preset settings it lacks at top level instead of a `global` object.
    const nextDoc = flat ? { ...preset.global, ...loaded.doc } : { ...loaded.doc };
    if (!flat && !isRecord(nextDoc.global) && preset.global) {
        nextDoc.global = { ...preset.global };
    }
    const nextRoles = { ...targetRoles };
    const applied = [];
    for (const match of matched) {
        const existing = isRecord(nextRoles[match.roleId])
            ? nextRoles[match.roleId]
            : {};
        const nextRole = { ...existing, model: match.model };
        if (existing.defaultEffort === undefined)
            nextRole.defaultEffort = match.defaultEffort;
        if (existing.variantsByEffort === undefined && match.variantsByEffort) {
            nextRole.variantsByEffort = match.variantsByEffort;
        }
        nextRoles[match.roleId] = nextRole;
        applied.push(match.roleId);
    }
    nextDoc.roles = nextRoles;
    // Checked again because the path can change while the model catalog loads.
    const swapped = unsafeProjectTarget(deps, scope, targetPath);
    if (swapped)
        return swapped;
    try {
        writeFileAtomicSync(targetPath, `${JSON.stringify(nextDoc, null, 2)}\n`);
    }
    catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        return failedModelAction(`config-io-error: unable to write ${targetPath}: ${detail}`, "config-io-error");
    }
    return {
        target,
        status: "fixed",
        message: `Applied role model presets to ${targetPath} for ${applied.join(", ")}.`,
    };
}
//# sourceMappingURL=doctor-models.js.map