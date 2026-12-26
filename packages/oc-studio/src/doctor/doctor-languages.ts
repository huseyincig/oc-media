/** Reads and persists `productionLanguages` in the existing `oc-studio.json` files. */
import { loadConfig } from "../config.js";
import { normalizeProductionLanguages } from "../language-config.js";
import { writeFileAtomicSync } from "./doctor-config-patch.js";
import { isFlatConfigDoc, readTargetDocument, studioConfigPath, unsafeProjectTarget } from "./doctor-models.js";
import { pathApiFor } from "./doctor-path.js";
import type { DoctorDeps, DoctorScope } from "./doctor-types.js";

export interface SavedProductionLanguages {
  status: "saved" | "unchanged";
  path: string;
  languages: string[];
  /** What a fresh load resolves; differs when a project file or plugin option overrides the save. */
  effective: string[];
}

/** Loads from disk on every call: the plugin's cached config is stale right after a save. */
export function readProductionLanguages(deps: DoctorDeps): string[] | undefined {
  const globalPath = studioConfigPath(deps, "global");
  return loadConfig({
    workspaceDir: deps.workspaceDir,
    packageRoot: deps.packageRoot,
    userConfigDir: pathApiFor(deps.platform, globalPath).dirname(globalPath),
    pluginOptions: deps.pluginOptions,
  }).config.global.productionLanguages;
}

function assertSafeTarget(deps: DoctorDeps, scope: DoctorScope, path: string): void {
  // Only an explicit project scope writes inside the workspace.
  if (scope !== "project") return;
  const refused = unsafeProjectTarget(deps, scope, path);
  if (refused) throw new Error(refused.message);
}

export function saveProductionLanguages(
  deps: DoctorDeps,
  scope: DoctorScope,
  languages: string[],
): SavedProductionLanguages {
  const warnings: string[] = [];
  const normalized = normalizeProductionLanguages(languages, warnings, "the requested languages");
  if (normalized === undefined) throw new Error(`config-invalid: ${warnings.join(" ")}`);
  const path = studioConfigPath(deps, scope === "project" ? "project" : "global");
  assertSafeTarget(deps, scope, path);
  const loaded = readTargetDocument(deps, path);
  if (!loaded.ok) throw new Error(loaded.action.message);
  const doc = loaded.doc;
  const global = doc.global as Record<string, unknown> | undefined;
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
    } catch (error) {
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
