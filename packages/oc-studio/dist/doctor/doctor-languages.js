/** Reads and persists `productionLanguages` in the existing `oc-studio.json` files. */
import { loadConfig } from "../config.js";
import { normalizeProductionLanguages } from "../language-config.js";
import { writeFileAtomicSync } from "./doctor-config-patch.js";
import { isFlatConfigDoc, readTargetDocument, studioConfigPath, unsafeProjectTarget } from "./doctor-models.js";
import { pathApiFor } from "./doctor-path.js";
/** Loads from disk on every call: the plugin's cached config is stale right after a save. */
export function readProductionLanguages(deps) {
    const globalPath = studioConfigPath(deps, "global");
    return loadConfig({
        workspaceDir: deps.workspaceDir,
        packageRoot: deps.packageRoot,
        userConfigDir: pathApiFor(deps.platform, globalPath).dirname(globalPath),
        pluginOptions: deps.pluginOptions,
    }).config.global.productionLanguages;
}
function assertSafeTarget(deps, scope, path) {
    // Only an explicit project scope writes inside the workspace.
    if (scope !== "project")
        return;
    const refused = unsafeProjectTarget(deps, scope, path);
    if (refused)
        throw new Error(refused.message);
}
export function saveProductionLanguages(deps, scope, languages) {
    const warnings = [];
    const normalized = normalizeProductionLanguages(languages, warnings, "the requested languages");
    if (normalized === undefined)
        throw new Error(`config-invalid: ${warnings.join(" ")}`);
    const path = studioConfigPath(deps, scope === "project" ? "project" : "global");
    assertSafeTarget(deps, scope, path);
    const loaded = readTargetDocument(deps, path);
    if (!loaded.ok)
        throw new Error(loaded.action.message);
    const doc = loaded.doc;
    const global = doc.global;
    const flat = isFlatConfigDoc(doc);
    const current = (flat ? doc : global)?.productionLanguages;
    const unchanged = JSON.stringify(current) === JSON.stringify(normalized);
    if (!unchanged) {
        const next = flat
            ? { ...doc, productionLanguages: normalized }
            : { ...doc, global: { ...global, productionLanguages: normalized } };
        assertSafeTarget(deps, scope, path);
        try {
            writeFileAtomicSync(path, `${JSON.stringify(next, null, 2)}\n`);
        }
        catch (error) {
            const detail = error instanceof Error ? error.message : String(error);
            throw new Error(`config-io-error: unable to write ${path}: ${detail}`);
        }
    }
    return {
        status: unchanged ? "unchanged" : "saved",
        path,
        languages: normalized,
        effective: readProductionLanguages(deps) ?? normalized,
    };
}
//# sourceMappingURL=doctor-languages.js.map