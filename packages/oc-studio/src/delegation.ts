import { isEffortTier } from "./config.js";
import type { EffortTier, LoadedConfig, OcStudioConfig } from "./config.js";
import type {
  AfterExecuteEventLike,
  AfterExecuteHook,
  AfterExecuteHookOptions,
  BeforeExecuteEventLike,
  BeforeExecuteHook,
  BeforeExecuteHookOptions,
  ContextHook,
  ContextHookEventLike,
  DelegatedToolResult,
  ToolEditorLike,
} from "./delegation-types.js";
import { coolRolePrimary, selectRoleModel } from "./model-fallback.js";
import {
  assertIdeationModelFree,
  assertNotDirectSeatCall,
  assertSeatTool,
  filterSeatTools,
  readSeatRequest,
  resolveSeatTarget,
  seatPrompt,
  seatTracking,
} from "./creative-lab-seat.js";
import { formatModelRef } from "./variants.js";
import {
  attachDelegatedChild,
  releaseDelegatedWorker,
  trackDelegatedWorker,
} from "./delegation-workers.js";
import { classifyFailure } from "./failure-classifier.js";
import type { FailureClass } from "./failure-classifier.js";
import { applyReuseDecision, prepareReuseGate } from "./session-reuse-gate.js";
import { OC_DOCTOR_APPLY_TOOL_NAME } from "./doctor/doctor-tools.js";
import { OC_ICONS_TOOL_NAME } from "./icons/icons-tool.js";
import { OC_INFOGRAPHIC_TOOL_NAME } from "./infographic/infographic-tool.js";
import { OC_QA_CHECK_TOOL_NAME } from "./qa/qa-tool.js";
import {
  effectiveTierForDelegate,
  loadCatalogSafe,
  modelMetadata,
  parentIdOf,
  pinnedVariantOf,
  readSessionState,
  resolveDelegatedModelRef,
  resolveModelRefParts,
  resolveTargetBase,
  withoutVariant,
} from "./delegation-models.js";
import type { ModelRefParts } from "./delegation-models.js";
import { attachClaimReceipt, isUnfinished, resultTextOf } from "./delegation-receipt.js";
import { resultExcerptOf } from "./result-excerpt.js";

export { findModelInfo, resolveModelRefParts } from "./delegation-models.js";
export type { ModelRefParts } from "./delegation-models.js";
export type * from "./delegation-types.js";

/** Tool name registered by this module and hidden from non-director agents. */
export const DELEGATE_TOOL_NAME = "oc_delegate";

/** Built-in host tool that `oc_delegate` is rewritten to before execution. */
export const SUBAGENT_TOOL_NAME = "subagent";

/** Pure JSON Schema for the `oc_delegate` tool input. */
export const OC_DELEGATE_INPUT_SCHEMA = {
  type: "object",
  properties: {
    agent: { type: "string", minLength: 1, description: "Specialist role ID." },
    description: { type: "string", minLength: 1, description: "Short task label." },
    prompt: { type: "string", minLength: 1, description: "Self-contained assignment." },
    skills: { type: "array", items: { type: "string", minLength: 1 }, maxItems: 5, description: "Optional skills to load first." },
    effort: { type: "string", enum: ["low", "balanced", "deep"], description: "Session lock or pinned role variant wins; default: role's." },
    sessionID: { type: "string", description: "Child to reuse for its own revision; omit for new work or watchdog recovery." },
    seatModel: { type: "string", description: "Seat only: listed council model." },
    seatRound: { type: "string", enum: ["ideation", "critique"], description: "Seat round." },
    seatLens: { type: "string", maxLength: 120, description: "Seat view." },
    seatLabel: { type: "string", maxLength: 40, description: "Seat label." },
  },
  required: ["agent", "description", "prompt"],
  additionalProperties: false,
} as const;

type ConfigLike = OcStudioConfig | LoadedConfig;

const SKILL_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*(?::[A-Za-z0-9][A-Za-z0-9._-]*)*$/;
const MAX_SKILL_NAME = 128;
const MAX_TASK_SKILLS = OC_DELEGATE_INPUT_SCHEMA.properties.skills.maxItems;

/** Names are interpolated into the child prompt, so anything but a plain skill id is rejected. */
function readTaskSkills(value: unknown): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > MAX_TASK_SKILLS) {
    throw new Error(`skills must be an array of at most ${MAX_TASK_SKILLS} skill names.`);
  }
  const names = value.map((entry: unknown, index) => {
    const name = typeof entry === "string" ? entry.trim() : "";
    if (name.length > MAX_SKILL_NAME || !SKILL_NAME.test(name)) {
      throw new Error(
        `Invalid skill name at skills[${index}]: use at most ${MAX_SKILL_NAME} letters, digits, ".", "_" or "-", optionally ":"-namespaced; each part starts with a letter or digit.`,
      );
    }
    return name;
  });
  return [...new Set(names)];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stringValue(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function unwrapConfig(config: ConfigLike | undefined): OcStudioConfig | undefined {
  if (!config) return undefined;
  const maybe = config as { config?: unknown };
  if (isRecord(maybe.config) && !("roles" in config)) {
    return maybe.config as unknown as OcStudioConfig;
  }
  return config as OcStudioConfig;
}

function directorIdOf(config: OcStudioConfig | undefined): string {
  return config?.global?.directorId?.trim() ? config.global.directorId.trim() : "creative-director";
}

/**
 * Registers the fallback `oc_delegate` tool. The tool is excluded from Code
 * Mode (`codemode: false`) because delegation is rewritten by the
 * `execute.before` hook into a direct `subagent` call; if that hook is not
 * active the fallback `execute` fails with a clear diagnostic instead of
 * silently doing nothing. Returns true when the tool was added.
 */
export function registerDelegationTool(
  editor: ToolEditorLike,
  config?: ConfigLike,
  options?: { seatSummary?: string },
): boolean {
  if (typeof editor.get === "function") {
    try {
      const existing: unknown = editor.get(DELEGATE_TOOL_NAME);
      if (existing !== undefined && existing !== null) return false;
    } catch {
      // A failing lookup must not prevent registration.
    }
  }
  const directorId = directorIdOf(unwrapConfig(config));
  const description =
    `Delegate a focused task to an agency specialist subagent. ` +
    `Available to the Creative Director (${directorId}); the call is rewritten ` +
    `to the built-in subagent tool with a catalog-verified model variant ` +
    `before execution.` +
    (options?.seatSummary ? ` ${options.seatSummary}` : "");
  editor.add({
    name: DELEGATE_TOOL_NAME,
    description,
    input: OC_DELEGATE_INPUT_SCHEMA,
    options: { codemode: false },
    execute: async (input: unknown): Promise<DelegatedToolResult> => {
      const agent =
        isRecord(input) && typeof input.agent === "string" ? input.agent : "unknown";
      throw new Error(
        `oc_delegate for agent "${agent}" was not rewritten to the subagent tool: ` +
          `the execute.before delegation hook is not active. ` +
          `Register createBeforeExecuteHook on ctx.tool.hook("execute.before") so ` +
          `oc_delegate calls are rewritten before execution.`,
      );
    },
  });
  return true;
}

/** Roles besides the director that may see `oc_icons` and `oc_infographic`. */
const ICON_ROLE_IDS = new Set(["art-director", "motion-designer"]);

/**
 * Creates a session `context` hook that hides director-only tools
 * (`oc_delegate`, `oc_doctor_apply`) from every agent except the configured
 * director, `oc_icons`/`oc_infographic` from agents outside the director and visual roles,
 * and `oc_qa_check` from agents other than the director and Brand Guardian.
 * The installed host types expose a mutable `tools` record on the
 * context event, so hiding is a plain delete; when the record is absent the
 * hook is a clean no-op.
 */
export function createContextHook(
  config?: ConfigLike | (() => ConfigLike | undefined),
): ContextHook {
  return (event: ContextHookEventLike): void => {
    try {
      if (filterSeatTools(event)) return;
      const directorId = directorIdOf(
        unwrapConfig(typeof config === "function" ? config() : config),
      );
      if (!event || typeof event !== "object") return;
      const tools: unknown = (event as ContextHookEventLike).tools;
      if (!tools || typeof tools !== "object" || Array.isArray(tools)) return;
      if (String(event.agent ?? "") !== directorId) {
        const record = tools as Record<string, unknown>;
        delete record[DELEGATE_TOOL_NAME];
        delete record[OC_DOCTOR_APPLY_TOOL_NAME];
        if (!ICON_ROLE_IDS.has(String(event.agent ?? ""))) {
          delete record[OC_ICONS_TOOL_NAME];
          delete record[OC_INFOGRAPHIC_TOOL_NAME];
        }
        if (String(event.agent ?? "") !== "brand-guardian") delete record[OC_QA_CHECK_TOOL_NAME];
      }
    } catch {
      // Hiding is best-effort visibility shaping only.
    }
  };
}

/**
 * Creates the tool `execute.before` hook implementing effort-aware
 * delegation:
 *
 * - `oc_delegate` is director-only. Native `subagent` calls are rejected for
 *   the other agency roles and left untouched for any non-studio agent.
 * - `oc_delegate` calls are rewritten to `subagent` with a model reference
 *   whose `#variant` is verified against the live model catalog. Precedence is
 *   an explicit session lock, then a user-pinned role `#variant`, then the
 *   caller's `effort`, then the target role's `defaultEffort`, then the
 *   configured fallback default (fallback `balanced`).
 * - Every direct `subagent` call is tracked. Those that omit `model` also get
 *   the catalog-verified model for an explicit per-session tier lock injected.
 *   The configured global default effort is only a fallback for delegated
 *   calls, never a hard lock overriding role defaults. Model references are
 *   only emitted when a provider ID is available.
 */
export function createBeforeExecuteHook(
  options: BeforeExecuteHookOptions,
): BeforeExecuteHook {
  const { ctx, effortState, getModelCatalog } = options;
  const reuseGate = (childID: string | undefined, requestedAgent: string, callerSessionID: string) =>
    childID
      ? prepareReuseGate({
          ctx,
          effortState,
          childID,
          requestedAgent,
          callerSessionID,
          getChildReuseState: options.getChildReuseState,
        })
      : undefined;
  return async (event: BeforeExecuteEventLike): Promise<void> => {
    if (!event || typeof event !== "object") return;
    // Before the tool-name filter: the seat is limited to its allowlist for every tool.
    assertSeatTool(event, effortState);
    if (event.tool !== DELEGATE_TOOL_NAME && event.tool !== SUBAGENT_TOOL_NAME) return;
    const callerAgent = typeof event.agent === "string" ? event.agent.trim() : "";
    const config = unwrapConfig(options.getConfig?.() ?? options.config);
    const directorId = directorIdOf(config);
    if (callerAgent.length > 0 && callerAgent !== directorId) {
      const studioRole = Object.hasOwn(config?.roles ?? {}, callerAgent);
      if (event.tool === SUBAGENT_TOOL_NAME && !studioRole) return;
      throw new Error(
        `${event.tool} is restricted to the configured director agent "${directorId}" (got "${callerAgent}").`,
      );
    }
    if (!isRecord(event.input)) return;
    const input = event.input;
    const sessionID = typeof event.sessionID === "string" ? event.sessionID : "";

    if (event.tool === DELEGATE_TOOL_NAME) {
      const agent = stringValue(input.agent);
      if (!agent) return;
      const seat = readSeatRequest(input);
      const skills = readTaskSkills(input.skills);
      const role = config?.roles?.[agent];
      const sessionState = await readSessionState(effortState, sessionID);
      const tier = effectiveTierForDelegate(
        sessionState.explicit,
        input.effort,
        role,
        sessionState.mode,
      );
      const seatTarget = seat && (await resolveSeatTarget(seat, { ...options, config, sessionID }));
      const catalog = seatTarget?.catalog ?? (await loadCatalogSafe(getModelCatalog));
      // Seats never fall back: their model is an explicit council choice.
      const selected = seatTarget ? undefined : selectRoleModel(role, catalog, options.cooldowns);
      const base = seatTarget
        ? seatTarget.base
        : (selected?.base ?? (await resolveTargetBase(ctx, config, agent, sessionID)));
      // Precedence: session lock > user-pinned role variant > director effort > role default.
      const locked = isEffortTier(sessionState.explicit);
      const pinWins = !locked && !!pinnedVariantOf(base?.variant);
      let resolvedModelRef: string | undefined;
      if (base) {
        resolvedModelRef = resolveDelegatedModelRef(
          locked ? withoutVariant(base) : base,
          catalog,
          tier,
          seatTarget ? seatTarget.variantsByEffort : selected ? selected.variantsByEffort : role?.variantsByEffort,
        );
      }
      const requestedChild = stringValue(input.sessionID);
      const gate = await reuseGate(requestedChild, agent, sessionID);
      // No await from here to tracking: parallel calls must see each other.
      if (seat) assertIdeationModelFree(seat, effortState, sessionID, resolvedModelRef);
      event.tool = SUBAGENT_TOOL_NAME;
      const prompt = stringValue(input.prompt) ?? "";
      const rewritten: Record<string, unknown> = {
        agent,
        description: stringValue(input.description) ?? "",
        prompt: seat ? seatPrompt(seat, prompt) : prompt,
        ...(resolvedModelRef ? { model: resolvedModelRef } : {}),
        ...(requestedChild ? { sessionID: requestedChild } : {}),
      };
      event.input = rewritten;
      if (gate) applyReuseDecision(gate(), rewritten, effortState, sessionID, agent);
      const childSessionID = stringValue(rewritten.sessionID);
      // Revision turns already loaded them; repeating the line would churn the child's context.
      if (skills.length > 0 && !childSessionID) {
        rewritten.prompt = `[Task skills] Call the skill tool first for: ${skills.join(", ")}.\n\n${String(rewritten.prompt)}`;
      }
      trackDelegatedWorker(effortState, event, agent, childSessionID, {
        ...(options.onWorkerChange ? { onWorkerChange: options.onWorkerChange } : {}),
        ...modelMetadata(resolvedModelRef, base, pinWins ? undefined : tier, parentIdOf(input)),
        ...seatTracking(seat),
      });
      return;
    }

    // Direct `subagent` call: always tracked; a model is only injected when the
    // caller omitted one and the session has an explicit tier lock.
    const agent = stringValue(input.agent) ?? "";
    assertNotDirectSeatCall(agent);
    const explicitModel = resolveModelRefParts(input.model);
    let base: ModelRefParts | undefined;
    let modelRef = explicitModel
      ? formatModelRef(explicitModel.providerID, explicitModel.modelID, explicitModel.variant)
      : undefined;
    let effort: EffortTier | undefined;
    if (!explicitModel && !isRecord(input.model)) {
      const sessionState = await readSessionState(effortState, sessionID);
      if (isEffortTier(sessionState.explicit)) {
        effort = sessionState.explicit;
        const catalog = await loadCatalogSafe(getModelCatalog);
        const role = config?.roles?.[agent];
        const selected = selectRoleModel(role, catalog, options.cooldowns);
        base = selected?.base ?? (await resolveTargetBase(ctx, config, agent, sessionID));
        if (base) {
          modelRef = resolveDelegatedModelRef(
            withoutVariant(base),
            catalog,
            effort,
            selected ? selected.variantsByEffort : role?.variantsByEffort,
          );
          if (modelRef) input.model = modelRef;
        }
      }
    }
    const role = agent || "subagent";
    const gate = await reuseGate(stringValue(input.sessionID), role, sessionID);
    if (gate) applyReuseDecision(gate(), input, effortState, sessionID, role);
    trackDelegatedWorker(effortState, event, role, stringValue(input.sessionID), {
      ...(options.onWorkerChange ? { onWorkerChange: options.onWorkerChange } : {}),
      ...modelMetadata(modelRef, base, modelRef ? effort : undefined, parentIdOf(input)),
    });
  };
}

/** Child session id of a `subagent` call that returned while the child is still running. */
function backgroundChildOf(event: AfterExecuteEventLike): string | undefined {
  if (event.status === "error" || !isRecord(event.result)) return undefined;
  for (const candidate of [event.result, event.result.output, event.result.metadata]) {
    if (!isRecord(candidate) || candidate.status !== "running") continue;
    const sessionID = stringValue(candidate.sessionID);
    if (sessionID) return sessionID;
  }
  return undefined;
}

/** Remembers a failing primary so the next delegation takes the role fallback. */
function coolFailedPrimary(
  options: AfterExecuteHookOptions,
  event: AfterExecuteEventLike,
  failureClass: FailureClass,
): void {
  const config = unwrapConfig(options.getConfig?.() ?? options.config);
  const input = isRecord(event.input) ? event.input : {};
  const agent = stringValue(input.agent) ?? "";
  const explicit = resolveModelRefParts(input.model);
  const ran =
    input.model === undefined
      ? (config?.roles?.[agent]?.model ?? undefined)
      : explicit && formatModelRef(explicit.providerID, explicit.modelID);
  coolRolePrimary(config, options.cooldowns, { agent, ran, failureClass });
}

/**
 * Creates the tool `execute.after` hook that removes the active worker
 * recorded for a completed or failed delegated call. Background launches keep
 * the worker and bind it to the child session.
 */
export function createAfterExecuteHook(
  options: AfterExecuteHookOptions,
): AfterExecuteHook {
  const { effortState } = options;
  return async (event: AfterExecuteEventLike): Promise<void> => {
    if (!event || typeof event !== "object") return;
    if (event.tool !== DELEGATE_TOOL_NAME && event.tool !== SUBAGENT_TOOL_NAME) return;
    const backgroundChild = backgroundChildOf(event);
    if (backgroundChild) {
      attachDelegatedChild(effortState, event, backgroundChild, options.onWorkerChange);
      return;
    }
    const failure =
      event.status === "error" ? classifyFailure(event.error ?? event.result) : undefined;
    if (failure) coolFailedPrimary(options, event, failure.failureClass);
    // Read before the receipt is appended to the reply.
    const resultExcerpt =
      !failure && isRecord(event.result) && !isUnfinished(event.result)
        ? resultExcerptOf(resultTextOf(event.result))
        : undefined;
    releaseDelegatedWorker(effortState, event, {
      ...(resultExcerpt ? { resultExcerpt } : {}),
      ...(options.onWorkerChange ? { onWorkerChange: options.onWorkerChange } : {}),
      ...(failure
        ? { failureClass: failure.failureClass, errorSummary: failure.summary }
        : {}),
    });
    try {
      const config = unwrapConfig(options.getConfig?.() ?? options.config);
      await attachClaimReceipt(event, { ctx: options.ctx, roles: config?.roles ?? {} });
    } catch {
      // The receipt is informational; the worker slot is already released.
    }
  };
}
