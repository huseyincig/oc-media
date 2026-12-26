import type { OcStudioConfig } from "./config.js";
import { buildCouncilPool, councilRoleIds, formatCouncilSummary } from "./creative-lab-models.js";
import { resolveModelRefParts } from "./delegation-models.js";
import { formatModelRef } from "./variants.js";

const DEFAULT_DIRECTOR_ID = "creative-director";
const NATIVE_READ_TIMEOUT_MS = 1000;
const MAX_MODEL_REF_LENGTH = 80;
const SAFE_ROLE_ID = /^[A-Za-z0-9_-]{1,64}$/;
/** Characters that could break out of the one-line, `;`-separated listing. */
const UNSAFE_REF_CHARS = /[\p{Cc}\p{Cf}\s;]/gu;

export interface SeatModelSource {
  refresh(): Promise<void>;
  scheduleRefresh(): void;
  summary(): string;
  /** Council model pool from the config and the last native reads. */
  councilModels(): string[];
}

/** Native model per role: a ref, `null` when none is assigned; absent when unknown. */
type NativeModels = ReadonlyMap<string, string | null | undefined>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function seatRoleIds(config: OcStudioConfig): string[] {
  const directorId = config.global?.directorId?.trim() || DEFAULT_DIRECTOR_ID;
  return Object.entries(config.roles ?? {})
    .filter(([id, role]) => role && role.disabled !== true && id !== directorId && id !== DEFAULT_DIRECTOR_ID)
    .map(([id]) => id)
    .filter((id) => SAFE_ROLE_ID.test(id))
    .sort();
}

function safeRef(providerID: string, modelID: string, variant?: string): string {
  const clean = (segment: string): string => segment.replace(UNSAFE_REF_CHARS, "");
  const model = clean(modelID);
  return model ? formatModelRef(clean(providerID), model, clean(variant ?? "")) : "unknown";
}

function seatModel(configured: string | null | undefined, native: string | null | undefined): string {
  const pinned = resolveModelRefParts(configured ?? undefined);
  if (pinned) return safeRef(pinned.providerID, pinned.modelID, pinned.variant);
  if (native === null) return "inherit";
  const parts = resolveModelRefParts(native);
  return parts ? safeRef(parts.providerID, parts.modelID) : "unknown";
}

/**
 * One-line seat listing for the `oc_delegate` description. Precedence follows
 * `resolveTargetBase`; output is order-independent to keep prompt caches stable.
 */
export function formatSeatSummary(config: OcStudioConfig, native: NativeModels): string {
  const seats = seatRoleIds(config).map((id) => {
    const ref = seatModel(config.roles[id]?.model, native.get(id));
    return `${id}=${ref.slice(0, MAX_MODEL_REF_LENGTH)}`;
  });
  return seats.length > 0 ? `Seat models: ${seats.join("; ")}. (inherit = parent session model)` : "";
}

/** Settles with `undefined` on failure, timeout or abort. */
function bounded(read: () => unknown, signal: AbortSignal): Promise<unknown> {
  return new Promise((resolve) => {
    const finish = (value: unknown): void => {
      clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
      resolve(value);
    };
    const onAbort = (): void => finish(undefined);
    const timer = setTimeout(onAbort, NATIVE_READ_TIMEOUT_MS);
    signal.addEventListener("abort", onAbort, { once: true });
    new Promise((settle) => settle(read())).then(finish, onAbort);
  });
}

async function readNativeModel(
  ctx: unknown,
  agentID: string,
  signal: AbortSignal,
): Promise<string | null | undefined> {
  const agent = isRecord(ctx) && isRecord(ctx.agent) ? ctx.agent : undefined;
  const getter = agent?.get;
  if (typeof getter !== "function") return undefined;
  const result = await bounded(async () => {
    // Same bare-id tolerance as `resolveTargetBase`.
    return (await getter.call(agent, { agentID })) ?? (await getter.call(agent, agentID));
  }, signal);
  if (!isRecord(result)) return undefined;
  const info = isRecord(result.data) ? result.data : result;
  if (info.model === undefined || info.model === null) return null;
  const parts = resolveModelRefParts(info.model);
  return parts ? formatModelRef(parts.providerID, parts.modelID) : undefined;
}

export function createSeatModelSource(
  ctx: unknown,
  getConfig: () => OcStudioConfig,
  signal: AbortSignal,
): SeatModelSource {
  let native: NativeModels = new Map();
  /** Last summary handed out or reloaded for, i.e. what the tool description holds. */
  let published: string | undefined;
  let queued = false;
  let chain: Promise<void> = Promise.resolve();
  let reloads: Promise<void> = Promise.resolve();

  const councilModels = (): string[] => buildCouncilPool(getConfig(), native);
  const current = (): string =>
    [formatSeatSummary(getConfig(), native), formatCouncilSummary(councilModels())].filter(Boolean).join(" ");

  const readAll = async (): Promise<void> => {
    if (signal.aborted) return;
    const config = getConfig();
    const entries = await Promise.all(
      // Seats plus the director, whose native model also counts towards the council.
      [...new Set([...seatRoleIds(config), ...councilRoleIds(config)])].map(
        async (id) => [id, await readNativeModel(ctx, id, signal)] as const,
      ),
    );
    if (signal.aborted) return;
    // A failed read keeps the last known value, so a transient error never churns the prompt cache.
    native = new Map(entries.map(([id, ref]) => [id, ref === undefined ? native.get(id) : ref]));
  };

  // Serialized so that an older read can never overwrite a newer one.
  const refresh = (): Promise<void> => {
    chain = chain.then(readAll).catch(() => {});
    return chain;
  };

  const refreshAndReload = async (): Promise<void> => {
    queued = false;
    if (signal.aborted) return;
    try {
      const before = published ?? current();
      await refresh();
      if (signal.aborted) return;
      const next = current();
      if (next === before || next === published) return;
      // Set before reloading: the replay reads `summary()` while the reload is pending.
      published = next;
      const tool = isRecord(ctx) && isRecord(ctx.tool) ? ctx.tool : undefined;
      try {
        if (typeof tool?.reload === "function") await tool.reload();
      } catch {
        // Nothing was applied, so the next refresh has to retry.
        published = before;
      }
    } catch {
      // Seat visibility is informational; a later refresh retries.
    }
  };

  return {
    refresh,
    scheduleRefresh: () => {
      if (queued || signal.aborted) return;
      queued = true;
      // Serialized so a failed reload cannot roll back a later successful one.
      queueMicrotask(() => {
        reloads = reloads.then(refreshAndReload);
      });
    },
    summary: () => (published = current()),
    councilModels,
  };
}
