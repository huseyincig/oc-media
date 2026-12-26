/** Pure council model pool rules. */
import type { OcStudioConfig } from "./config.js";
import { formatModelRef, parseModelRef } from "./variants.js";
import type { ModelInfoLike } from "./variants.js";

const DEFAULT_DIRECTOR_ID = "creative-director";
const MAX_LISTED_REF_LENGTH = 80;
const UNSAFE_REF_CHARS = /[\p{Cc}\p{Cf}\s;]/u;

/** Identity of a model for council purposes: lowercased `provider/model`, no variant. */
export function bareModelKey(ref: string): string {
  const parsed = parseModelRef(ref);
  return parsed ? formatModelRef(parsed.providerID, parsed.modelID).toLowerCase() : "";
}

/** Enabled roles plus the configured director. */
export function councilRoleIds(config: OcStudioConfig): string[] {
  const directorId = config.global?.directorId?.trim() || DEFAULT_DIRECTOR_ID;
  return Object.entries(config.roles ?? {})
    .filter(([id, role]) => role && (role.disabled !== true || id === directorId))
    .map(([id]) => id);
}

function distinct(refs: readonly string[]): string[] {
  const byKey = new Map<string, string>();
  for (const ref of refs) {
    const key = bareModelKey(ref);
    if (key && !byKey.has(key)) byKey.set(key, ref);
  }
  return [...byKey.values()];
}

/**
 * A non-empty `global.creativeLab.models` wins, in user order. Otherwise each
 * council role contributes its configured model, else its native agent model,
 * without the variant. Inherited session models are not counted.
 */
export function buildCouncilPool(
  config: OcStudioConfig,
  native: ReadonlyMap<string, string | null | undefined>,
): string[] {
  const configured = config.global?.creativeLab?.models;
  if (configured && configured.length > 0) return distinct(configured);
  const derived: string[] = [];
  for (const id of councilRoleIds(config)) {
    const parsed = parseModelRef(config.roles[id]?.model?.trim() || native.get(id));
    if (!parsed?.providerID) continue;
    const ref = formatModelRef(parsed.providerID, parsed.modelID);
    if (!UNSAFE_REF_CHARS.test(ref)) derived.push(ref);
  }
  const order = (a: string, b: string): number => {
    const left = `${bareModelKey(a)}\n${a}`;
    const right = `${bareModelKey(b)}\n${b}`;
    return left < right ? -1 : left > right ? 1 : 0;
  };
  return distinct(derived.sort(order));
}

/** Pool entries the catalog offers under exactly that provider and model id. */
export function usableCouncilPool(pool: readonly string[], catalog: readonly ModelInfoLike[]): string[] {
  return pool.filter((ref) => {
    const parsed = parseModelRef(ref);
    return (
      !!parsed &&
      catalog.some(
        (entry) => entry.providerID === parsed.providerID && (entry.id ?? entry.modelID) === parsed.modelID,
      )
    );
  });
}

/** One-line, cache-stable pool listing for the `oc_delegate` description. */
export function formatCouncilSummary(pool: readonly string[]): string {
  if (pool.length < 2) return "Council models: fewer than 2 distinct; use single-model ideation.";
  const listed = pool.map((ref) => ref.split("#")[0]!.slice(0, MAX_LISTED_REF_LENGTH));
  return `Council models (${listed.length} distinct): ${listed.join("; ")}.`;
}
