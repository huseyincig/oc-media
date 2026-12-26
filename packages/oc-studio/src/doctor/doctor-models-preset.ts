/** Loads the bundled role model preset and narrows it to what the live catalog offers. */
import { isEffortMode } from "../config.js";
import type { EffortMode, EffortTier, RoleFallback, VariantsByEffort } from "../config.js";
import { normalizeCreativeLabConfig } from "../creative-lab-config.js";
import type { CreativeLabConfig } from "../creative-lab-config.js";
import { normalizeFallback, normalizeVariantsByEffort } from "../model-config.js";
import {
  getAvailableVariantIds,
  loadModelCatalog,
  parseModelRef,
} from "../variants.js";
import type { ModelInfoLike, ParsedModelRef } from "../variants.js";
import { pathApiFor } from "./doctor-path.js";
import type { DoctorDeps } from "./doctor-types.js";

const EFFORT_TIERS: readonly EffortTier[] = ["low", "balanced", "deep"];
/** A council needs at least two models to compare. */
const MIN_COUNCIL_MODELS = 2;

/** One role entry loaded declaratively from the bundled recommended preset. */
export interface OcStudioModelsPresetRole {
  model: string;
  defaultEffort: EffortMode;
  variantsByEffort?: VariantsByEffort;
  fallback?: RoleFallback;
}

/** Declarative recommended role model and variant preset. */
export interface OcStudioModelsPreset {
  /** Plain global settings; the Creative Lab is kept apart because it needs catalog filtering. */
  global?: Record<string, unknown>;
  creativeLab?: CreativeLabConfig;
  roles: Record<string, OcStudioModelsPresetRole>;
}

export interface ResolvedPresetRole extends OcStudioModelsPresetRole {
  roleId: string;
}

interface CatalogIdentity {
  modelID: string;
  providerID: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function parsePresetRole(roleId: string, raw: unknown): OcStudioModelsPresetRole | undefined {
  if (!isRecord(raw)) return undefined;
  const model = nonEmptyString(raw.model);
  if (model === undefined) return undefined;
  const variantsByEffort = normalizeVariantsByEffort(raw.variantsByEffort);
  const fallback = normalizeFallback(raw.fallback, undefined, [], roleId);
  return {
    model,
    defaultEffort: isEffortMode(raw.defaultEffort) ? raw.defaultEffort : "balanced",
    ...(variantsByEffort && Object.keys(variantsByEffort).length > 0 ? { variantsByEffort } : {}),
    ...(fallback ? { fallback } : {}),
  };
}

/** Loads the recommended preset declaratively from the package examples directory. */
export function loadOcStudioModelsPreset(deps: DoctorDeps): OcStudioModelsPreset | undefined {
  const api = pathApiFor(deps.platform, deps.packageRoot);
  let parsed: unknown;
  try {
    const text = deps.readText(api.join(deps.packageRoot, "examples", "oc-studio.opencode-go.json"));
    if (text === undefined) return undefined;
    parsed = JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
  if (!isRecord(parsed) || !isRecord(parsed.roles)) return undefined;
  const roles: Record<string, OcStudioModelsPresetRole> = {};
  for (const [roleId, rawRole] of Object.entries(parsed.roles)) {
    const role = parsePresetRole(roleId, rawRole);
    if (role) roles[roleId] = role;
  }
  if (!isRecord(parsed.global)) return { roles };
  const { creativeLab, ...global } = parsed.global;
  return {
    global,
    ...(creativeLab !== undefined ? { creativeLab: normalizeCreativeLabConfig(creativeLab) } : {}),
    roles,
  };
}

export async function loadLiveCatalog(deps: DoctorDeps): Promise<ModelInfoLike[]> {
  if (typeof deps.listModels !== "function") return [];
  return loadModelCatalog({ list: () => deps.listModels!() });
}

function catalogIdentity(entry: ModelInfoLike): CatalogIdentity | undefined {
  const rawId =
    nonEmptyString(entry.modelID) ??
    nonEmptyString(entry.id);
  if (rawId === undefined) return undefined;
  const parsed = rawId.includes("/") ? parseModelRef(rawId) : undefined;
  const modelID = parsed?.modelID ?? rawId;
  const providerID = nonEmptyString(entry.providerID) ?? parsed?.providerID ?? "";
  return { modelID, providerID };
}

function findCatalogModel(
  catalog: readonly ModelInfoLike[],
  ref: ParsedModelRef,
): ModelInfoLike | undefined {
  const wantedModel = ref.modelID.trim();
  const wantedProvider = ref.providerID.trim().toLowerCase();
  const candidates = catalog.filter((entry) => {
    const identity = catalogIdentity(entry);
    if (!identity || identity.modelID !== wantedModel) return false;
    const provider = identity.providerID.trim().toLowerCase();
    return (
      provider.length === 0 ||
      wantedProvider.length === 0 ||
      provider === wantedProvider
    );
  });
  if (candidates.length === 0) return undefined;
  if (wantedProvider.length > 0) {
    const exact = candidates.find((entry) => {
      const provider = (catalogIdentity(entry)?.providerID ?? "").trim().toLowerCase();
      return provider === wantedProvider;
    });
    if (exact) return exact;
  }
  return candidates.length === 1 ? candidates[0] : undefined;
}

/** Fallbacks and council models must be offered by exactly the named provider. */
function findExactModel(catalog: readonly ModelInfoLike[], model: string): ModelInfoLike | undefined {
  const ref = parseModelRef(model);
  if (!ref?.providerID) return undefined;
  return catalog.find((entry) => {
    const identity = catalogIdentity(entry);
    return identity?.modelID === ref.modelID
      && identity.providerID.toLowerCase() === ref.providerID.toLowerCase();
  });
}

function filterVariants(
  variants: VariantsByEffort | undefined,
  modelInfo: ModelInfoLike,
): VariantsByEffort | undefined {
  if (!variants) return undefined;
  const available = getAvailableVariantIds(modelInfo);
  const filtered: VariantsByEffort = {};
  for (const tier of EFFORT_TIERS) {
    const candidate = nonEmptyString(variants[tier]);
    if (candidate !== undefined && available.includes(candidate)) filtered[tier] = candidate;
  }
  return Object.keys(filtered).length > 0 ? filtered : undefined;
}

function resolveFallback(
  fallback: RoleFallback | null | undefined,
  catalog: readonly ModelInfoLike[],
): RoleFallback | undefined {
  if (!fallback) return undefined;
  const modelInfo = findExactModel(catalog, fallback.model);
  if (!modelInfo) return undefined;
  const variantsByEffort = filterVariants(fallback.variantsByEffort, modelInfo);
  return { model: fallback.model, ...(variantsByEffort ? { variantsByEffort } : {}) };
}

/** Undefined when the primary is unavailable; a fallback never stands in for it. */
export function resolvePresetRole(
  roleId: string,
  role: OcStudioModelsPresetRole,
  catalog: readonly ModelInfoLike[],
): ResolvedPresetRole | undefined {
  const ref = parseModelRef(role.model);
  if (!ref || ref.providerID.length === 0 || ref.modelID.length === 0) return undefined;
  const modelInfo = findCatalogModel(catalog, ref);
  if (!modelInfo) return undefined;
  const variantsByEffort = filterVariants(role.variantsByEffort, modelInfo);
  const fallback = resolveFallback(role.fallback, catalog);
  return {
    roleId,
    model: role.model,
    defaultEffort: role.defaultEffort,
    ...(variantsByEffort ? { variantsByEffort } : {}),
    ...(fallback ? { fallback } : {}),
  };
}

export function resolvePresetCreativeLab(
  lab: CreativeLabConfig | undefined,
  catalog: readonly ModelInfoLike[],
): CreativeLabConfig | undefined {
  const models = (lab?.models ?? []).filter((model) => findExactModel(catalog, model));
  if (models.length < MIN_COUNCIL_MODELS) return undefined;
  const entries = models.flatMap((model) => {
    const key = model.split("#")[0]!.toLowerCase();
    const variants = filterVariants(lab?.variantsByModel?.[key], findExactModel(catalog, model)!);
    return variants ? [[key, variants] as const] : [];
  });
  return { models, ...(entries.length > 0 ? { variantsByModel: Object.fromEntries(entries) } : {}) };
}

function formatVariants(variants: VariantsByEffort | undefined): string {
  const parts = EFFORT_TIERS.filter((tier) => nonEmptyString(variants?.[tier]) !== undefined).map(
    (tier) => `${tier}=${variants![tier]}`,
  );
  return parts.length > 0 ? parts.join(", ") : "no effort variants";
}

export function formatPresetRole(entry: ResolvedPresetRole): string {
  const fallback = entry.fallback
    ? `; fallback ${entry.fallback.model} (${formatVariants(entry.fallback.variantsByEffort)})`
    : "";
  return `${entry.roleId} -> ${entry.model} (${formatVariants(entry.variantsByEffort)})${fallback}`;
}
