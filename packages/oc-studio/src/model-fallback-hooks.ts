/** Session hooks that apply the role fallback and the default role variant. */
import { Model } from "@opencode/plugin";
import type { Plugin } from "@opencode/plugin";
import { isEffortTier } from "./config.js";
import type { EffortTier, OcStudioConfig, RoleConfig } from "./config.js";
import { findModelInfo, pinnedVariantOf } from "./delegation-models.js";
import { delegatedEffortOf, delegatingSessionOf } from "./delegation-workers.js";
import type { EffortStateManager } from "./effort-state.js";
import { classifyFailure } from "./failure-classifier.js";
import { cooldownDurationFor, modelKey, selectRoleModel } from "./model-fallback.js";
import type { ModelCooldownStore } from "./model-fallback.js";
import {
  formatModelRef,
  getAvailableVariantIds,
  isPersistentVariant,
  parseModelRef,
  resolveEffortVariant,
} from "./variants.js";
import type { ModelInfoLike } from "./variants.js";

export interface ModelFallbackHookOptions {
  getConfig: () => OcStudioConfig;
  effortState: EffortStateManager;
  cooldowns: ModelCooldownStore;
  getModelCatalog: () => Promise<ModelInfoLike[]>;
}

interface RegistrationLike {
  dispose: () => Promise<void> | void;
}

interface ActiveModel {
  providerID: string;
  id: string;
  variant?: string | undefined;
}

/** The agent's role, only while the request still uses its configured primary. */
function primaryRoleOf(config: OcStudioConfig, agent: string, model: ActiveModel): RoleConfig | undefined {
  const role = Object.hasOwn(config.roles, agent) ? config.roles[agent] : undefined;
  const primary = parseModelRef(role?.model);
  if (!primary || modelKey(primary.providerID, primary.modelID) !== modelKey(model.providerID, model.id)) {
    return undefined;
  }
  return role;
}

async function effectiveTier(
  effortState: EffortStateManager,
  sessionID: string,
  role: RoleConfig,
  variant: string | undefined,
): Promise<EffortTier> {
  const locked = await effortState.getExplicitEffort(sessionID);
  if (isEffortTier(locked)) return locked;
  const delegated = delegatedEffortOf(effortState, sessionID);
  if (isEffortTier(delegated)) return delegated;
  const matching = variant
    ? Object.entries(role.variantsByEffort ?? {}).filter(([, mapped]) => mapped === variant)
    : [];
  if (matching.length === 1 && isEffortTier(matching[0]![0])) return matching[0]![0];
  return isEffortTier(role.defaultEffort) ? role.defaultEffort : "balanced";
}

/** A `/oc-*` lock on this session or on the one that delegated to it. */
async function isEffortLocked(effortState: EffortStateManager, sessionID: string): Promise<boolean> {
  if (isEffortTier(await effortState.getExplicitEffort(sessionID))) return true;
  const parentID = delegatingSessionOf(effortState, sessionID);
  return !!parentID && isEffortTier(await effortState.getExplicitEffort(parentID));
}

/** The replacement model for a resolving request, or undefined to leave it alone. */
async function resolveModel(
  options: ModelFallbackHookOptions,
  event: { sessionID: string; agent: string; kind: string; model: ActiveModel },
): Promise<string | undefined> {
  const { model } = event;
  const role = primaryRoleOf(options.getConfig(), event.agent, model);
  if (!role) return undefined;
  const catalog = await options.getModelCatalog();
  const selected = selectRoleModel(role, catalog, options.cooldowns);
  // The host only allows swapping to another model of the same provider.
  const swap = selected?.usedFallback && selected.base.providerID.toLowerCase() === model.providerID.toLowerCase();
  if (!swap && (event.kind !== "primary" || model.variant)) return undefined;
  const tier = await effectiveTier(options.effortState, event.sessionID, role, model.variant);
  if (swap) {
    const { base } = selected;
    const locked = await isEffortLocked(options.effortState, event.sessionID);
    const pinned = locked ? undefined : pinnedVariantOf(base.variant);
    const variant = pinned ?? resolveEffortVariant(findModelInfo(catalog, base), tier, selected.variantsByEffort);
    return formatModelRef(model.providerID, base.modelID, variant);
  }
  const mapped = role.variantsByEffort?.[tier];
  const info = findModelInfo(catalog, { providerID: model.providerID, modelID: model.id });
  if (!mapped || isPersistentVariant(mapped) || !getAvailableVariantIds(info).includes(mapped)) return undefined;
  return formatModelRef(model.providerID, model.id, mapped);
}

/** Registers both hooks; every handle is pushed at once so setup rollback sees it. */
export async function registerModelFallbackHooks(
  session: Pick<Plugin.Context["session"], "hook">,
  options: ModelFallbackHookOptions,
  handles: RegistrationLike[],
): Promise<void> {
  // Without model resolution an immediate retry would hit the same model again.
  let canSwap = false;
  handles.push(
    await session.hook("retry", async (event) => {
      try {
        const role = primaryRoleOf(options.getConfig(), event.agent, event.model);
        if (!role?.fallback) return;
        const duration = cooldownDurationFor(classifyFailure(event.error).failureClass, {
          attempt: event.attempt,
          retryAfterMs: event.error.retryAfterMs,
          config: options.getConfig().global.fallback,
        });
        if (duration === undefined) return;
        options.cooldowns.mark(modelKey(event.model.providerID, event.model.id), duration);
        if (!canSwap || event.attempt > 2) return;
        const selected = selectRoleModel(role, await options.getModelCatalog(), options.cooldowns);
        if (selected?.usedFallback && selected.base.providerID.toLowerCase() === event.model.providerID.toLowerCase()) {
          event.decision = { retry: true, delay: 0 };
        }
      } catch {
        // The host's own retry decision stands.
      }
    }),
  );
  try {
    handles.push(
      await session.hook("experimental.model.resolve", async (event) => {
        try {
          const ref = await resolveModel(options, event);
          if (ref) event.model = Model.Ref.parse(ref);
        } catch {
          // Never fail a request over model shaping.
        }
      }),
    );
    canSwap = true;
  } catch {
    console.warn(
      "[oc-studio] The host does not support the experimental.model.resolve hook; " +
        "model fallback applies to oc_delegate only.",
    );
  }
}
