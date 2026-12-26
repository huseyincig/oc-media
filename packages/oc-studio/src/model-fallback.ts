/** Single-hop role model fallback: cooldowns, eligibility and selection. */
import type { FallbackConfig, OcStudioConfig, RoleConfig, VariantsByEffort } from "./config.js";
import type { ModelRefParts } from "./delegation-models.js";
import type { FailureClass } from "./failure-classifier.js";
import { parseModelRef } from "./variants.js";
import type { ModelInfoLike } from "./variants.js";

export const MAX_MODEL_COOLDOWNS = 16;

const MINUTE_MS = 60_000;

/** Lowercased `provider/model` identity used for cooldowns and comparisons. */
export function modelKey(providerID: string, modelID: string): string {
  return `${providerID}/${modelID}`.toLowerCase();
}

/** Bounded per-setup memory of models to avoid; entries expire lazily, without timers. */
export class ModelCooldownStore {
  private readonly until = new Map<string, number>();

  constructor(private readonly now: () => number = Date.now) {}

  isCooling(key: string): boolean {
    const id = key.toLowerCase();
    const until = this.until.get(id);
    if (until === undefined) return false;
    if (until > this.now()) return true;
    this.until.delete(id);
    return false;
  }

  /** An active cooldown is never extended, so repeated failures cannot pin a model out. */
  mark(key: string, durationMs: number): void {
    const id = key.toLowerCase();
    if (this.isCooling(id)) return;
    this.until.set(id, this.now() + durationMs);
    if (this.until.size > MAX_MODEL_COOLDOWNS) this.until.delete(this.until.keys().next().value!);
  }
}

/** How long to avoid a model after a failure; undefined means the failure must not fall back. */
export function cooldownDurationFor(
  failureClass: FailureClass,
  { attempt, retryAfterMs, config }: {
    attempt: number;
    retryAfterMs?: number | undefined;
    config?: FallbackConfig | undefined;
  },
): number | undefined {
  if (failureClass === "rate-limit") {
    const hint = typeof retryAfterMs === "number" && retryAfterMs > 0
      ? retryAfterMs
      : config?.rateLimitCooldownMs ?? 5 * MINUTE_MS;
    return Math.min(Math.max(hint, MINUTE_MS), 15 * MINUTE_MS);
  }
  if (failureClass === "transient") {
    return attempt >= 2 ? config?.transientCooldownMs ?? 2 * MINUTE_MS : undefined;
  }
  if (failureClass === "model-deprecated") return config?.deprecatedCooldownMs ?? 60 * MINUTE_MS;
  return undefined;
}

/**
 * Cools a role's primary after a failed delegated run, so the next one takes the fallback.
 * Does nothing unless `ran` is that primary: a failing fallback must not count against it.
 */
export function coolRolePrimary(
  config: OcStudioConfig | undefined,
  cooldowns: ModelCooldownStore | undefined,
  { agent, ran, failureClass }: { agent: string; ran: string | undefined; failureClass: FailureClass },
): void {
  if (failureClass !== "rate-limit" && failureClass !== "model-deprecated") return;
  const role = config?.roles?.[agent];
  const primary = parseModelRef(role?.model);
  const used = parseModelRef(ran);
  if (!role?.fallback || !primary || !used) return;
  const key = modelKey(primary.providerID, primary.modelID);
  const duration = cooldownDurationFor(failureClass, { attempt: 1, config: config?.global?.fallback });
  if (duration && modelKey(used.providerID, used.modelID) === key) cooldowns?.mark(key, duration);
}

/** Exact provider and model id match; an id offered by another provider does not count. */
export function hasExactCatalogModel(
  catalog: readonly ModelInfoLike[],
  providerID: string,
  modelID: string,
): boolean {
  const provider = providerID.toLowerCase();
  return (
    provider.length > 0 &&
    catalog.some(
      (entry) => entry.providerID?.toLowerCase() === provider && (entry.id ?? entry.modelID) === modelID,
    )
  );
}

export interface RoleModelSelection {
  base: ModelRefParts;
  /** The map belonging to `base`; a fallback never inherits the primary's. */
  variantsByEffort: VariantsByEffort | undefined;
  usedFallback: boolean;
}

/** The model a role should run on now; undefined when the role configures none. */
export function selectRoleModel(
  role: RoleConfig | undefined,
  catalog: readonly ModelInfoLike[],
  cooldowns?: ModelCooldownStore,
): RoleModelSelection | undefined {
  const primary = parseModelRef(role?.model);
  if (!role || !primary) return undefined;
  const selected = { base: primary, variantsByEffort: role.variantsByEffort, usedFallback: false };
  const fallback = parseModelRef(role.fallback?.model);
  if (!primary.providerID || !fallback || !hasExactCatalogModel(catalog, fallback.providerID, fallback.modelID)) {
    return selected;
  }
  const cooling = (ref: ModelRefParts): boolean => !!cooldowns?.isCooling(modelKey(ref.providerID, ref.modelID));
  const missing = !hasExactCatalogModel(catalog, primary.providerID, primary.modelID);
  if (!missing && (!cooling(primary) || cooling(fallback))) return selected;
  return { base: fallback, variantsByEffort: role.fallback?.variantsByEffort, usedFallback: true };
}

/** The variant map for the model a session runs; unrelated models keep the role's map. */
export function variantsMapForModel(
  role: RoleConfig,
  active: { providerID: string; modelID: string },
): VariantsByEffort | undefined {
  const key = modelKey(active.providerID, active.modelID);
  const matches = (ref: string | null | undefined): boolean => {
    const parsed = parseModelRef(ref);
    return !!parsed && modelKey(parsed.providerID, parsed.modelID) === key;
  };
  if (!matches(role.model) && matches(role.fallback?.model)) return role.fallback?.variantsByEffort;
  return role.variantsByEffort;
}
