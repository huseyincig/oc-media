import { isEffortTier } from "./config.js";
import type {
  EffortMode,
  EffortTier,
  LoadedConfig,
  OcMediaConfig,
  RoleConfig,
} from "./config.js";
import {
  formatModelRef,
  parseModelRef,
  resolveVariantForModel,
} from "./variants.js";
import type { ModelInfoLike } from "./variants.js";

/** Tool name registered by this module and hidden from non-director agents. */
export const DELEGATE_TOOL_NAME = "oc_delegate";

/** Built-in host tool that `oc_delegate` is rewritten to before execution. */
export const SUBAGENT_TOOL_NAME = "subagent";

const DOCTOR_APPLY_TOOL_NAME = "oc_doctor_apply";

/** Pure JSON Schema for the `oc_delegate` tool input. */
export const OC_DELEGATE_INPUT_SCHEMA = {
  type: "object",
  properties: {
    agent: { type: "string", minLength: 1 },
    description: { type: "string", minLength: 1 },
    prompt: { type: "string", minLength: 1 },
    effort: { type: "string", enum: ["low", "balanced", "deep"] },
    sessionID: { type: "string" },
  },
  required: ["agent", "description", "prompt"],
  additionalProperties: false,
} as const;

/** Input accepted by the `oc_delegate` tool. */
export interface OcDelegateInput {
  agent: string;
  description: string;
  prompt: string;
  effort?: EffortTier;
  sessionID?: string;
}

/** Result returned by a Promise tool `execute` function. */
export interface DelegatedToolResult {
  content: string;
  metadata?: Record<string, unknown>;
}

/** Structural view of one tool definition accepted by the tool editor. */
export interface DelegatedToolLike {
  name: string;
  description: string;
  input: unknown;
  options?: { codemode?: boolean };
  execute: (input: unknown) => Promise<DelegatedToolResult>;
}

/** Structural view of the host tool editor used during transforms. */
export interface ToolEditorLike {
  add(tool: DelegatedToolLike): void;
  get?(id: string): unknown;
}

/** Structural view of the session `context` hook event. */
export interface ContextHookEventLike {
  agent: string;
  tools: Record<string, { description?: string; input?: unknown }>;
}

/** Structural view of the tool `execute.before` hook event. */
export interface BeforeExecuteEventLike {
  tool: string;
  sessionID: string;
  agent?: string;
  input: unknown;
}

/** Session context hook callback shape. */
export type ContextHook = (event: ContextHookEventLike) => void;

/** Tool `execute.before` hook callback shape. */
export type BeforeExecuteHook = (event: BeforeExecuteEventLike) => Promise<void>;

/** Minimal host surface needed to resolve agent and session models. */
export interface DelegationContextLike {
  agent?: {
    get(input: unknown): Promise<unknown> | unknown;
  };
  session?: {
    get(input: { sessionID: string }): Promise<unknown> | unknown;
  };
}

/** Minimal effort-state surface needed by the delegation hook. */
export interface DelegationEffortStateLike {
  getEffortSync?(sessionID: string): EffortMode | string;
  getMode?(sessionID: string): EffortMode | string;
  getEffort?(sessionID: string): Promise<EffortMode | string>;
  getExplicitEffortSync?(sessionID: string): EffortMode | string | undefined;
  getExplicitEffort?(sessionID: string): Promise<EffortMode | string | undefined>;
  addWorker?(sessionID: string, workerID: string): unknown;
  trackWorker?(sessionID: string, workerID: string): unknown;
}

/** Options accepted by {@link createBeforeExecuteHook}. */
export interface BeforeExecuteHookOptions {
  ctx: DelegationContextLike;
  config: OcMediaConfig | LoadedConfig;
  effortState: DelegationEffortStateLike;
  getModelCatalog?: () => readonly ModelInfoLike[] | Promise<readonly ModelInfoLike[]>;
}

/** A resolved base model reference without any variant suffix. */
export interface ModelRefParts {
  providerID: string;
  modelID: string;
}

type ConfigLike = OcMediaConfig | LoadedConfig;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stringValue(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function unwrapConfig(config: ConfigLike | undefined): OcMediaConfig | undefined {
  if (!config) return undefined;
  const maybe = config as { config?: unknown };
  if (isRecord(maybe.config) && !("roles" in config)) {
    return maybe.config as unknown as OcMediaConfig;
  }
  return config as OcMediaConfig;
}

function directorIdOf(config: OcMediaConfig | undefined): string {
  return config?.global?.directorId?.trim() ? config.global.directorId.trim() : "creative-director";
}

/**
 * Extracts provider and model ids from a model reference given either as a
 * `provider/model#variant` string or as a host-style model object. The
 * variant is intentionally dropped here: callers re-derive a catalog-verified
 * variant for the effective effort tier.
 */
export function resolveModelRefParts(value: unknown): ModelRefParts | undefined {
  if (typeof value === "string") {
    const parsed = parseModelRef(value);
    return parsed ? { providerID: parsed.providerID, modelID: parsed.modelID } : undefined;
  }
  if (!isRecord(value)) return undefined;
  const modelID = stringValue(value.id) ?? stringValue(value.modelID);
  if (!modelID) return undefined;
  return { providerID: stringValue(value.providerID) ?? "", modelID };
}

/**
 * Finds the catalog entry for a base model reference, matching on provider
 * first and falling back to a model-id-only match only when exactly one
 * catalog entry carries that model id. Ambiguous or missing matches return
 * undefined so callers never silently switch providers.
 */
export function findModelInfo(
  catalog: readonly ModelInfoLike[],
  base: ModelRefParts,
): ModelInfoLike | undefined {
  const matchesId = (entry: ModelInfoLike): boolean =>
    (entry.id ?? entry.modelID) === base.modelID;
  const matches = catalog.filter(matchesId);
  const wantedProvider = base.providerID.trim().toLowerCase();
  if (wantedProvider.length > 0) {
    const exact = matches.find(
      (entry) => (entry.providerID ?? "").trim().toLowerCase() === wantedProvider,
    );
    if (exact) return exact;
  }
  return matches.length === 1 ? matches[0] : undefined;
}

async function loadCatalogSafe(
  getModelCatalog: BeforeExecuteHookOptions["getModelCatalog"],
): Promise<ModelInfoLike[]> {
  if (typeof getModelCatalog !== "function") return [];
  try {
    const catalog = await getModelCatalog();
    if (!Array.isArray(catalog)) return [];
    return catalog.filter((entry) => isRecord(entry));
  } catch {
    return [];
  }
}

interface SessionModeState {
  mode?: string;
  explicit?: string;
}

async function readSessionState(
  effortState: DelegationEffortStateLike,
  sessionID: string,
): Promise<SessionModeState> {
  try {
    let mode: string | undefined;
    if (typeof effortState.getEffort === "function") {
      mode = await effortState.getEffort(sessionID);
    } else if (typeof effortState.getMode === "function") {
      mode = effortState.getMode(sessionID);
    } else if (typeof effortState.getEffortSync === "function") {
      mode = effortState.getEffortSync(sessionID);
    }
    let explicit: string | undefined;
    if (typeof effortState.getExplicitEffort === "function") {
      explicit = await effortState.getExplicitEffort(sessionID);
    } else if (typeof effortState.getExplicitEffortSync === "function") {
      explicit = effortState.getExplicitEffortSync(sessionID);
    } else {
      // Legacy doubles without explicit-lock accessors keep the old behavior.
      explicit = mode;
    }
    return { mode, explicit };
  } catch {
    return {};
  }
}

function recordWorker(
  effortState: DelegationEffortStateLike,
  sessionID: string,
  workerID: string,
): void {
  try {
    if (typeof effortState.addWorker === "function") {
      effortState.addWorker(sessionID, workerID);
    } else if (typeof effortState.trackWorker === "function") {
      effortState.trackWorker(sessionID, workerID);
    }
  } catch {
    // Worker tracking is observability only; it must never block delegation.
  }
}

function unwrapInfoModel(result: unknown): unknown {
  if (!isRecord(result)) return undefined;
  const data = isRecord(result.data) ? result.data : result;
  return data.model;
}

async function agentModelParts(
  ctx: DelegationContextLike,
  agent: string,
): Promise<ModelRefParts | undefined> {
  const getter = ctx.agent?.get;
  if (typeof getter !== "function" || agent.length === 0) return undefined;
  try {
    let result: unknown = await getter.call(ctx.agent, { agentID: agent });
    if (result === undefined || result === null) {
      // Tolerate host doubles that accept a bare agent id instead of the
      // documented `{ agentID }` input object.
      result = await getter.call(ctx.agent, agent);
    }
    return resolveModelRefParts(unwrapInfoModel(result));
  } catch {
    return undefined;
  }
}

async function sessionModelParts(
  ctx: DelegationContextLike,
  sessionID: string,
): Promise<ModelRefParts | undefined> {
  const getter = ctx.session?.get;
  if (typeof getter !== "function" || sessionID.length === 0) return undefined;
  try {
    const result: unknown = await getter.call(ctx.session, { sessionID });
    return resolveModelRefParts(unwrapInfoModel(result));
  } catch {
    return undefined;
  }
}

async function resolveTargetBase(
  ctx: DelegationContextLike,
  config: OcMediaConfig | undefined,
  agent: string,
  sessionID: string,
): Promise<ModelRefParts | undefined> {
  const role = agent.length > 0 ? config?.roles?.[agent] : undefined;
  const configured = resolveModelRefParts(role?.model ?? undefined);
  if (configured) return configured;
  const fromAgent = await agentModelParts(ctx, agent);
  if (fromAgent) return fromAgent;
  return sessionModelParts(ctx, sessionID);
}

function effectiveTierForDelegate(
  sessionLock: string | undefined,
  inputEffort: unknown,
  role: RoleConfig | undefined,
  fallbackMode?: string,
): EffortTier {
  if (isEffortTier(sessionLock)) return sessionLock;
  if (isEffortTier(inputEffort)) return inputEffort;
  if (role && isEffortTier(role.defaultEffort)) return role.defaultEffort;
  if (isEffortTier(fallbackMode)) return fallbackMode;
  return "balanced";
}

function resolveDelegatedModelRef(
  base: ModelRefParts,
  catalog: readonly ModelInfoLike[],
  tier: EffortTier,
  variantsByEffort?: RoleConfig["variantsByEffort"],
): string | undefined {
  const info = findModelInfo(catalog, base);
  const catalogProvider =
    typeof info?.providerID === "string" ? info.providerID.trim() : "";
  const providerID = catalogProvider.length > 0 ? catalogProvider : base.providerID.trim();
  if (providerID.length === 0) return undefined;
  const variant = resolveVariantForModel(info, tier, variantsByEffort);
  return formatModelRef(providerID, base.modelID, variant);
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
    `before execution.`;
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

/**
 * Creates a session `context` hook that hides director-only tools
 * (`oc_delegate`, `oc_doctor_apply`) from every agent except the configured
 * director. The installed host types expose a mutable `tools` record on the
 * context event, so hiding is a plain delete; when the record is absent the
 * hook is a clean no-op.
 */
export function createContextHook(config?: ConfigLike): ContextHook {
  const directorId = directorIdOf(unwrapConfig(config));
  return (event: ContextHookEventLike): void => {
    try {
      if (!event || typeof event !== "object") return;
      const tools: unknown = (event as ContextHookEventLike).tools;
      if (!tools || typeof tools !== "object" || Array.isArray(tools)) return;
      if (String(event.agent ?? "") !== directorId) {
        const record = tools as Record<string, unknown>;
        delete record[DELEGATE_TOOL_NAME];
        delete record[DOCTOR_APPLY_TOOL_NAME];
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
 * - `oc_delegate` calls are rewritten to `subagent` with a model reference
 *   whose `#variant` is verified against the live model catalog. The
 *   effective tier is an explicit session lock first, then the caller's
 *   `effort`, then the target role's `defaultEffort`, then the configured
 *   fallback default (fallback `balanced`).
 * - Direct `subagent` calls that omit `model` get the catalog-verified model
 *   for an explicit per-session tier lock injected. The configured global
 *   default effort is only a fallback for delegated calls, never a hard lock
 *   overriding role defaults. Model references are only emitted when a
 *   provider ID is available.
 */
export function createBeforeExecuteHook(
  options: BeforeExecuteHookOptions,
): BeforeExecuteHook {
  const config = unwrapConfig(options.config);
  const { ctx, effortState, getModelCatalog } = options;
  return async (event: BeforeExecuteEventLike): Promise<void> => {
    if (!event || typeof event !== "object") return;
    if (event.tool !== DELEGATE_TOOL_NAME && event.tool !== SUBAGENT_TOOL_NAME) return;
    if (!isRecord(event.input)) return;
    const input = event.input;
    const sessionID = typeof event.sessionID === "string" ? event.sessionID : "";

    if (event.tool === DELEGATE_TOOL_NAME) {
      const agent = stringValue(input.agent);
      if (!agent) return;
      const role = config?.roles?.[agent];
      const sessionState = await readSessionState(effortState, sessionID);
      const tier = effectiveTierForDelegate(
        sessionState.explicit,
        input.effort,
        role,
        sessionState.mode,
      );
      const base = await resolveTargetBase(ctx, config, agent, sessionID);
      let resolvedModelRef: string | undefined;
      if (base) {
        const catalog = await loadCatalogSafe(getModelCatalog);
        resolvedModelRef = resolveDelegatedModelRef(
          base,
          catalog,
          tier,
          role?.variantsByEffort,
        );
      }
      const childSessionID = stringValue(input.sessionID);
      event.tool = SUBAGENT_TOOL_NAME;
      event.input = {
        agent,
        description: stringValue(input.description) ?? "",
        prompt: stringValue(input.prompt) ?? "",
        ...(resolvedModelRef ? { model: resolvedModelRef } : {}),
        ...(childSessionID ? { sessionID: childSessionID } : {}),
      };
      recordWorker(effortState, sessionID, childSessionID ?? agent);
      return;
    }

    // Direct `subagent` call: only inject when the caller omitted `model`.
    const existingModel: unknown = input.model;
    if (typeof existingModel === "string" && existingModel.trim().length > 0) return;
    if (isRecord(existingModel)) return;
    const sessionState = await readSessionState(effortState, sessionID);
    if (!isEffortTier(sessionState.explicit)) return;
    const agent = stringValue(input.agent) ?? "";
    const role = agent.length > 0 ? config?.roles?.[agent] : undefined;
    const base = await resolveTargetBase(ctx, config, agent, sessionID);
    if (!base) return;
    const catalog = await loadCatalogSafe(getModelCatalog);
    const resolvedModelRef = resolveDelegatedModelRef(
      base,
      catalog,
      sessionState.explicit,
      role?.variantsByEffort,
    );
    if (resolvedModelRef) input.model = resolvedModelRef;
    recordWorker(effortState, sessionID, stringValue(input.sessionID) ?? (agent || "subagent"));
  };
}
