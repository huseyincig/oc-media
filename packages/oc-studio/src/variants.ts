import type { EffortMode, EffortTier, VariantsByEffort } from "./config.js";

/** Minimal structural view of a model used for variant resolution. */
export interface ModelInfoLike {
  id?: string;
  modelID?: string;
  providerID?: string;
  variants?: readonly (string | { id?: string; name?: string })[] | Record<string, unknown> | null;
  variantIds?: readonly string[];
  availableVariants?: readonly (string | { id?: string })[];
  experimental?: {
    defaultVariant?: string | null;
  } | null;
}

/** A parsed `provider/model#variant` reference. */
export interface ParsedModelRef {
  providerID: string;
  modelID: string;
  variant?: string;
}

/** Structural context accepted by {@link loadModelCatalog}. */
export interface ModelCatalogContextLike {
  model?: { list?: unknown } | null;
  list?: unknown;
}

const LOW_LADDER: readonly string[] = ["low", "minimal", "none"];
const DEEP_LADDER: readonly string[] = ["max", "xhigh", "high", "thinking"];
const PERSISTENT_VARIANT = "persistent";

/** Returns true for the reserved persistent variant, which is never selected. */
export function isPersistentVariant(value: string | undefined | null): boolean {
  return typeof value === "string" && value.trim().toLowerCase() === PERSISTENT_VARIANT;
}

/**
 * Collects the variant ids actually advertised by a model. Accepts arrays of
 * strings or `{ id }` objects, records keyed by variant id, and defensive
 * alias fields. Unknown shapes simply yield an empty list.
 */
export function getAvailableVariantIds(
  modelInfo: ModelInfoLike | null | undefined,
): string[] {
  if (!modelInfo || typeof modelInfo !== "object") return [];
  const found: string[] = [];
  const push = (value: unknown): void => {
    if (typeof value !== "string") return;
    const id = value.trim();
    if (id.length > 0 && !found.includes(id)) found.push(id);
  };
  const pushEntry = (entry: unknown): void => {
    if (typeof entry === "string") {
      push(entry);
    } else if (entry && typeof entry === "object") {
      const record = entry as Record<string, unknown>;
      push(record.id);
      if (typeof record.id !== "string") push(record.name);
    }
  };

  const variants: unknown = modelInfo.variants;
  if (Array.isArray(variants)) {
    for (const entry of variants) pushEntry(entry);
  } else if (variants && typeof variants === "object") {
    for (const key of Object.keys(variants)) push(key);
  }
  if (Array.isArray(modelInfo.variantIds)) {
    for (const entry of modelInfo.variantIds) pushEntry(entry);
  }
  if (Array.isArray(modelInfo.availableVariants)) {
    for (const entry of modelInfo.availableVariants) pushEntry(entry);
  }
  return found;
}

/**
 * Resolves the model variant for an effort tier.
 *
 * A valid custom mapping wins first. Otherwise a deterministic ladder is used:
 * `low` prefers low/minimal/none, `balanced` prefers medium then the model's
 * non-persistent experimental default, and `deep` prefers
 * max/xhigh/high/thinking. The reserved `persistent` variant is strictly
 * excluded and variants are never invented when a model does not list them.
 */
export function resolveVariantForModel(
  modelInfo: ModelInfoLike | null | undefined,
  tier: EffortTier | EffortMode | string,
  customMap?: VariantsByEffort | Partial<Record<string, string>> | null,
): string | undefined {
  const available = getAvailableVariantIds(modelInfo);
  if (available.length === 0) return undefined;

  const custom = (customMap as Partial<Record<string, string>> | null | undefined)?.[tier];
  if (typeof custom === "string" && custom.trim().length > 0) {
    const wanted = custom.trim();
    if (!isPersistentVariant(wanted) && available.includes(wanted)) return wanted;
  }

  const effectiveTier = tier === "low" || tier === "deep" ? tier : "balanced";
  if (effectiveTier === "low") {
    return LOW_LADDER.find((candidate) => available.includes(candidate));
  }
  if (effectiveTier === "deep") {
    return DEEP_LADDER.find((candidate) => available.includes(candidate));
  }
  if (available.includes("medium")) return "medium";
  const fallback = modelInfo?.experimental?.defaultVariant;
  if (
    typeof fallback === "string" &&
    fallback.trim().length > 0 &&
    !isPersistentVariant(fallback) &&
    available.includes(fallback.trim())
  ) {
    return fallback.trim();
  }
  return undefined;
}

const BINARY_TOGGLES: ReadonlyArray<readonly [off: string, on: string]> = [
  ["off", "on"],
  ["none", "thinking"],
];

/**
 * {@link resolveVariantForModel} for request shaping: an advertised custom
 * mapping wins, then on/off style models follow the tier (`low` is off), and
 * everything else uses the ladders.
 */
export function resolveEffortVariant(
  modelInfo: ModelInfoLike | null | undefined,
  tier: EffortTier | EffortMode | string,
  customMap?: VariantsByEffort | Partial<Record<string, string>> | null,
): string | undefined {
  const available = getAvailableVariantIds(modelInfo).filter((id) => !isPersistentVariant(id));
  if (available.length === 0) return undefined;
  const custom = (customMap as Partial<Record<string, string>> | null | undefined)?.[tier]?.trim();
  if (custom && available.includes(custom)) return custom;
  const toggle = BINARY_TOGGLES.find(
    (pair) => available.length === pair.length && pair.every((id) => available.includes(id)),
  );
  if (toggle) return tier === "low" ? toggle[0] : toggle[1];
  return resolveVariantForModel(modelInfo, tier, customMap);
}

/**
 * Parses a model reference in `provider/model#variant` form. The model id may
 * itself contain slashes; only the first slash separates the provider.
 */
export function parseModelRef(raw: string | null | undefined): ParsedModelRef | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (trimmed.length === 0) return undefined;

  let main = trimmed;
  let variant: string | undefined;
  const hashIndex = trimmed.lastIndexOf("#");
  if (hashIndex > 0 && hashIndex < trimmed.length - 1) {
    main = trimmed.slice(0, hashIndex);
    variant = trimmed.slice(hashIndex + 1).trim() || undefined;
  }

  const slashIndex = main.indexOf("/");
  if (slashIndex === -1) {
    return { providerID: "", modelID: main, ...(variant ? { variant } : {}) };
  }
  const providerID = main.slice(0, slashIndex).trim();
  const modelID = main.slice(slashIndex + 1).trim();
  if (providerID.length === 0 || modelID.length === 0) return undefined;
  return { providerID, modelID, ...(variant ? { variant } : {}) };
}

/** Formats a model reference as `provider/model#variant` (variant optional). */
export function formatModelRef(
  providerID: string,
  modelID: string,
  variant?: string | null,
): string {
  const base = providerID ? `${providerID}/${modelID}` : modelID;
  const cleanVariant = typeof variant === "string" ? variant.trim() : "";
  return cleanVariant.length > 0 ? `${base}#${cleanVariant}` : base;
}

function normalizeCatalog(raw: unknown): ModelInfoLike[] {
  const collect = (value: unknown): ModelInfoLike[] => {
    if (Array.isArray(value)) {
      return value.filter(
        (entry): entry is ModelInfoLike =>
          typeof entry === "object" && entry !== null,
      );
    }
    if (value && typeof value === "object") {
      return Object.values(value as Record<string, unknown>).filter(
        (entry): entry is ModelInfoLike =>
          typeof entry === "object" && entry !== null && !Array.isArray(entry),
      );
    }
    return [];
  };
  if (Array.isArray(raw)) return collect(raw);
  if (raw && typeof raw === "object") {
    const record = raw as Record<string, unknown>;
    if (record.data !== undefined) return collect(record.data);
    if (Array.isArray(record.models)) return collect(record.models);
    if (Array.isArray(record.items)) return collect(record.items);
  }
  return [];
}

interface CatalogCacheEntry {
  method: unknown;
  expiresAt: number;
  promise: Promise<ModelInfoLike[]>;
}

const MODEL_CATALOG_TTL_MS = 5_000;
const catalogCache = new WeakMap<object, CatalogCacheEntry>();

function resolveCatalogLoader(
  ctx: ModelCatalogContextLike | null | undefined,
): { owner: object; method: unknown } | undefined {
  if (!ctx || typeof ctx !== "object") return undefined;
  const model: unknown = ctx.model;
  if (model && typeof model === "object") {
    const candidate = (model as { list?: unknown }).list;
    if (typeof candidate === "function") return { owner: model, method: candidate };
  }
  const direct = (ctx as { list?: unknown }).list;
  if (typeof direct === "function") return { owner: ctx, method: direct };
  return undefined;
}

/**
 * Loads the model catalog through `ctx.model.list()`, defensively handling an
 * array response, a `{ data }` envelope, and a record payload. Failures and
 * unexpected shapes resolve to an empty catalog instead of throwing. Results
 * are cached per model/context instance for 5 seconds with in-flight
 * deduplication so concurrent callers share one host round-trip.
 */
export async function loadModelCatalog(
  ctx: ModelCatalogContextLike | null | undefined,
): Promise<ModelInfoLike[]> {
  const loader = resolveCatalogLoader(ctx);
  if (!loader) return [];
  const now = Date.now();
  const cached = catalogCache.get(loader.owner);
  if (cached && cached.method === loader.method && cached.expiresAt > now) {
    return cached.promise;
  }
  let rawPromise: Promise<unknown>;
  try {
    rawPromise = Promise.resolve((loader.method as () => unknown).call(loader.owner));
  } catch {
    return [];
  }
  const entry: CatalogCacheEntry = {
    method: loader.method,
    expiresAt: now + MODEL_CATALOG_TTL_MS,
    promise: Promise.resolve([]),
  };
  entry.promise = rawPromise.then(normalizeCatalog).catch(() => {
    if (catalogCache.get(loader.owner) === entry) catalogCache.delete(loader.owner);
    return [];
  });
  catalogCache.set(loader.owner, entry);
  return entry.promise;
}
