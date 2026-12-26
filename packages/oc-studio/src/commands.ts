import { isEffortMode, isEffortTier } from "./config.js";
import type { EffortMode, OcStudioConfig } from "./config.js";
import { findModelInfo, resolveModelRefParts } from "./delegation.js";
import { variantsMapForModel } from "./model-fallback.js";
import { formatModelRef, resolveEffortVariant } from "./variants.js";
import type { ModelInfoLike } from "./variants.js";

/** One slash command that pins a fixed effort tier for a session. */
export interface OcEffortCommand {
  /** Command name without the leading slash, for example `oc-low`. */
  name: string;
  mode: EffortMode;
  description: string;
}

/** The four effort slash commands, in display order. */
export const OC_EFFORT_COMMANDS: readonly OcEffortCommand[] = [
  {
    name: "oc-low",
    mode: "low",
    description: "Pin oc-studio effort to low for this session (fast, catalog-verified variant).",
  },
  {
    name: "oc-balanced",
    mode: "balanced",
    description: "Pin oc-studio effort to balanced for this session (catalog-verified variant).",
  },
  {
    name: "oc-deep",
    mode: "deep",
    description: "Pin oc-studio effort to deep for this session (catalog-verified variant).",
  },
  {
    name: "oc-auto",
    mode: "auto",
    description: "Restore automatic oc-studio effort calibration for this session.",
  },
];

/** Structural view of one command definition accepted by the command editor. */
export interface CommandDefinitionLike {
  name: string;
  description?: string;
  execute: (input: { sessionID: string }) => Promise<void>;
}

/** Structural view of the host command editor used during transforms. */
export interface CommandEditorLike {
  add(definition: CommandDefinitionLike): void;
}

/** Minimal effort writer surface; the real manager exposes `setEffort`. */
export interface CommandEffortStateLike {
  setEffort?(sessionID: string, mode: EffortMode): Promise<unknown> | unknown;
  set?(sessionID: string, mode: EffortMode): Promise<unknown> | unknown;
  setEffortSync?(sessionID: string, mode: EffortMode): EffortMode | string;
}

/** Model object accepted by `ctx.session.switchModel`. */
export interface SwitchModelLike {
  id: string;
  providerID: string;
  variant?: string;
}

/** Minimal host session surface needed by the effort commands. */
export interface CommandContextLike {
  session: {
    get(input: { sessionID: string }): Promise<unknown> | unknown;
    switchModel(input: {
      sessionID: string;
      model: SwitchModelLike;
    }): Promise<unknown> | unknown;
  };
}

/** Options accepted by {@link registerCommands} and {@link applyEffortMode}. */
export interface RegisterCommandsOptions {
  ctx: CommandContextLike;
  config?: OcStudioConfig;
  /** Live config source; takes precedence over `config`. */
  getConfig?: () => OcStudioConfig;
  effortState: CommandEffortStateLike;
  getModelCatalog?: () => readonly ModelInfoLike[] | Promise<readonly ModelInfoLike[]>;
  onStateChange?: (sessionID: string) => void | Promise<void>;
}

/** Result returned by {@link applyEffortMode}. */
export interface ApplyEffortResult {
  effortMode: EffortMode;
  appliedModel?: string;
  warning?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const pendingEffortModes = new Map<string, Promise<void>>();

function serializePerSession<T>(sessionID: string, task: () => Promise<T>): Promise<T> {
  const previous = pendingEffortModes.get(sessionID) ?? Promise.resolve();
  const run = previous.then(task);
  const settled = run.then(
    () => undefined,
    () => undefined,
  );
  pendingEffortModes.set(sessionID, settled);
  void settled.then(() => {
    if (pendingEffortModes.get(sessionID) === settled) pendingEffortModes.delete(sessionID);
  });
  return run;
}

function errorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.split(/\r?\n/)[0]?.slice(0, 200) ?? message;
}

async function writeEffort(
  effortState: CommandEffortStateLike,
  sessionID: string,
  mode: EffortMode,
): Promise<void> {
  if (typeof effortState.setEffort === "function") {
    await effortState.setEffort(sessionID, mode);
    return;
  }
  if (typeof effortState.set === "function") {
    await effortState.set(sessionID, mode);
    return;
  }
  if (typeof effortState.setEffortSync === "function") {
    effortState.setEffortSync(sessionID, mode);
    return;
  }
  throw new Error("effortState does not expose setEffort, set, or setEffortSync.");
}

async function sessionModelOf(
  ctx: CommandContextLike,
  sessionID: string,
): Promise<{ providerID: string; modelID: string } | undefined> {
  const result: unknown = await ctx.session.get({ sessionID });
  if (!isRecord(result)) return undefined;
  const info = isRecord(result.data) ? result.data : result;
  return resolveModelRefParts(info.model);
}

async function loadCatalogSafe(
  getModelCatalog: RegisterCommandsOptions["getModelCatalog"],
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

/**
 * Persists the effort mode for a session and switches the session model to
 * the catalog-verified variant for that tier (or the resolved default variant
 * on `/oc-auto`, unpinning the base model when none resolves) on the session's
 * active model. Switching is best-effort: failures are reported as a
 * `warning` instead of throwing, mirroring the RPC `setEffort` contract.
 */
export async function applyEffortMode(
  options: RegisterCommandsOptions,
  sessionID: string,
  mode: EffortMode,
): Promise<ApplyEffortResult> {
  if (!isEffortMode(mode)) {
    throw new TypeError(`Invalid effort mode: ${String(mode)}`);
  }
  return serializePerSession(sessionID, () => applyEffortModeSerialized(options, sessionID, mode));
}

async function applyEffortModeSerialized(
  options: RegisterCommandsOptions,
  sessionID: string,
  mode: EffortMode,
): Promise<ApplyEffortResult> {
  await writeEffort(options.effortState, sessionID, mode);

  let warning: string | undefined;
  let appliedModel: string | undefined;
  try {
    const base = await sessionModelOf(options.ctx, sessionID);
    if (!base || base.providerID.length === 0) {
      if (mode !== "auto") {
        warning = "No active session model is available to switch; effort lock recorded only.";
      }
    } else {
      const catalog = await loadCatalogSafe(options.getModelCatalog);
      const config = options.getConfig?.() ?? options.config;
      const director = config?.roles?.[config.global.directorId];
      const globalDefault = config?.global?.defaultEffort;
      const tier = mode === "auto"
        ? isEffortTier(director?.defaultEffort)
          ? director.defaultEffort
          : isEffortTier(globalDefault)
            ? globalDefault
            : "balanced"
        : mode;
      const variant = resolveEffortVariant(
        findModelInfo(catalog, base),
        tier,
        director ? variantsMapForModel(director, base) : undefined,
      );
      const model: SwitchModelLike = {
        id: base.modelID,
        providerID: base.providerID,
        ...(variant ? { variant } : {}),
      };
      await options.ctx.session.switchModel({ sessionID, model });
      appliedModel = formatModelRef(base.providerID, base.modelID, variant);
    }
  } catch (error) {
    warning = `Could not switch the session model for effort "${mode}": ${errorMessage(error)}`;
  }
  return {
    effortMode: mode,
    ...(appliedModel ? { appliedModel } : {}),
    ...(warning ? { warning } : {}),
  };
}

/**
 * Registers `/oc-low`, `/oc-balanced`, `/oc-deep`, and `/oc-auto` through the
 * command editor. Each command persists the session effort, switches the
 * session model when a fixed tier is chosen, and notifies `onStateChange` so
 * the RPC layer can emit `state.updated`. Returns the registered names.
 */
export function registerCommands(
  editor: CommandEditorLike,
  options: RegisterCommandsOptions,
): string[] {
  const registered: string[] = [];
  for (const command of OC_EFFORT_COMMANDS) {
    editor.add({
      name: command.name,
      description: command.description,
      execute: async (input: { sessionID: string }): Promise<void> => {
        const sessionID = input.sessionID;
        await applyEffortMode(options, sessionID, command.mode);
        await options.onStateChange?.(sessionID);
      },
    });
    registered.push(command.name);
  }
  return registered;
}
