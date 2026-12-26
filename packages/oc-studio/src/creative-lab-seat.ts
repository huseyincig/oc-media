/** The hidden read-only council seat: agent registration, tool guard and `oc_delegate` rules. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { OcStudioConfig, VariantsByEffort } from "./config.js";
import { CREATIVE_LAB_SEAT_ID } from "./creative-lab-config.js";
import { bareModelKey, buildCouncilPool, usableCouncilPool } from "./creative-lab-models.js";
import type {
  BeforeExecuteEventLike,
  BeforeExecuteHookOptions,
  ContextHookEventLike,
} from "./delegation.js";
import { loadCatalogSafe, resolveModelRefParts, resolveTargetBase } from "./delegation-models.js";
import type { ModelRefParts } from "./delegation-models.js";
import { isTrackedChildOf, runningSeatModels } from "./delegation-workers.js";
import { registerRoles } from "./roles.js";
import type { AgentEditorLike, ResolvedPrompts } from "./roles.js";
import { formatModelRef } from "./variants.js";
import type { ModelInfoLike } from "./variants.js";

// No grep: searching a directory would return lines of the chair record inside it.
const SEAT_TOOLS: ReadonlySet<string> = new Set(["read", "glob", "list", "skill"]);
const SEAT_FIELDS = ["seatModel", "seatRound", "seatLens", "seatLabel"] as const;
const SEARCH_TOOLS: ReadonlySet<string> = new Set(["read", "glob", "list"]);
const PATH_ARGS = ["path", "filePath", "pattern", "file", "dir", "directory", "include"] as const;
/** The chair's record, which holds rankings and peer syntheses. */
const CHAIR_RECORD = "concepts.md";
const MAX_SEAT_SESSIONS = 500;
/** Child sessions the context hook saw running as a seat. */
const seatSessions = new Set<string>();
const FALLBACK_PROMPT =
  "You are an independent council seat. Work only from the assignment, load the skill it names, " +
  "do not modify anything, and return your result as text.";

export type SeatRound = "ideation" | "critique";

export interface SeatRequest {
  round: SeatRound;
  model?: string;
  lens?: string;
  label?: string;
}

function isSeat(agent: unknown): boolean {
  return typeof agent === "string" && agent.trim() === CREATIVE_LAB_SEAT_ID;
}

function loadSeatPrompt(packageRoot: string): string {
  try {
    const text = readFileSync(join(packageRoot, "prompts", `${CREATIVE_LAB_SEAT_ID}.md`), "utf8").trim();
    return text || FALLBACK_PROMPT;
  } catch {
    return FALLBACK_PROMPT;
  }
}

/** Registers the agency roles and the hidden seat; a pre-existing user agent wins. */
export function registerStudioAgents(
  editor: AgentEditorLike,
  config: OcStudioConfig,
  prompts: ResolvedPrompts,
  packageRoot: string,
  ownedRoleIds: Set<string>,
): void {
  registerRoles(editor, config, prompts, { ownedRoleIds });
  if (editor.get(CREATIVE_LAB_SEAT_ID) !== undefined && !ownedRoleIds.has(CREATIVE_LAB_SEAT_ID)) return;
  const instructions = loadSeatPrompt(packageRoot);
  editor.update(CREATIVE_LAB_SEAT_ID, (agent) => {
    agent.id = CREATIVE_LAB_SEAT_ID;
    agent.name = "Creative Lab Seat";
    agent.mode = "subagent";
    agent.hidden = true;
    agent.description = "Independent read-only council seat; launched only through oc_delegate.";
    agent.instructions = {
      selected: instructions,
      unselected: "You are no longer acting as a council seat.",
    };
  });
  ownedRoleIds.add(CREATIVE_LAB_SEAT_ID);
}

/** Leaves the seat only its read-only tools; returns false for every other agent. */
export function filterSeatTools(event: ContextHookEventLike): boolean {
  if (!isSeat(event?.agent)) return false;
  if (event.sessionID) {
    seatSessions.add(event.sessionID);
    if (seatSessions.size > MAX_SEAT_SESSIONS) seatSessions.delete(seatSessions.values().next().value!);
  }
  for (const name of Object.keys(event.tools ?? {})) {
    if (!SEAT_TOOLS.has(name)) delete event.tools[name];
  }
  return true;
}

/** Without an agent on the event, the session decides, so the guard cannot be skipped. */
function isSeatCaller(event: BeforeExecuteEventLike, effortState: object): boolean {
  if (typeof event.agent === "string" && event.agent.trim()) return isSeat(event.agent);
  return (
    seatSessions.has(event.sessionID) ||
    isTrackedChildOf(effortState, event.sessionID, CREATIVE_LAB_SEAT_ID)
  );
}

function targetsChairRecord(input: unknown): boolean {
  if (typeof input !== "object" || input === null) return false;
  return PATH_ARGS.some((name) => {
    const value = (input as Record<string, unknown>)[name];
    if (typeof value !== "string") return false;
    return value.split(/[\\/{},]/).some((segment) => segment.trim().toLowerCase() === CHAIR_RECORD);
  });
}

/** Execution-time half of the allowlist, for tools that reach the seat anyway. */
export function assertSeatTool(event: BeforeExecuteEventLike, effortState: object): void {
  if (!isSeatCaller(event, effortState)) return;
  if (!SEAT_TOOLS.has(event.tool)) {
    throw new Error(`The council seat is read-only; "${event.tool}" is not available to it.`);
  }
  if (SEARCH_TOOLS.has(event.tool) && targetsChairRecord(event.input)) {
    throw new Error(
      `Council seats work blind: ${CHAIR_RECORD} holds chair records and peer syntheses and cannot be accessed.`,
    );
  }
}

export function assertNotDirectSeatCall(agent: unknown): void {
  if (isSeat(agent)) {
    throw new Error(`Launch ${CREATIVE_LAB_SEAT_ID} through oc_delegate, not the native subagent tool.`);
  }
}

function oneLine(value: unknown, max: number): string | undefined {
  if (typeof value !== "string") return undefined;
  return value.replace(/[\p{Cc}\p{Cf}\s]+/gu, " ").trim().slice(0, max) || undefined;
}

/** Validates the seat fields of an `oc_delegate` input; undefined for every other agent. */
export function readSeatRequest(input: Record<string, unknown>): SeatRequest | undefined {
  const present = (value: unknown): boolean => value !== undefined && value !== null && value !== "";
  if (!isSeat(input.agent)) {
    const field = SEAT_FIELDS.find((name) => present(input[name]));
    if (field) throw new Error(`${field} is only valid for agent "${CREATIVE_LAB_SEAT_ID}".`);
    return undefined;
  }
  if (Array.isArray(input.skills) && input.skills.length > 0) {
    throw new Error(`skills is not valid for ${CREATIVE_LAB_SEAT_ID}; council seats load only their round skill.`);
  }
  const round = input.seatRound;
  if (round !== "ideation" && round !== "critique") {
    throw new Error('A council seat requires seatRound "ideation" or "critique".');
  }
  if (present(input.sessionID)) {
    throw new Error("Every council seat starts a fresh session; omit sessionID.");
  }
  const model = oneLine(input.seatModel, 200);
  const lens = oneLine(input.seatLens, 120);
  const label = oneLine(input.seatLabel, 40);
  return { round, ...(model ? { model } : {}), ...(lens ? { lens } : {}), ...(label ? { label } : {}) };
}

/**
 * Picks the seat's base model. A listed model always comes from the usable
 * pool; a critique without one uses the session model. The returned catalog is
 * limited to that provider so variant resolution can never switch providers.
 */
export async function resolveSeatTarget(
  seat: SeatRequest,
  options: Pick<BeforeExecuteHookOptions, "ctx" | "getCouncilModels" | "getModelCatalog"> & {
    config: OcStudioConfig | undefined;
    sessionID: string;
  },
): Promise<{
  base: ModelRefParts | undefined;
  catalog: ModelInfoLike[];
  variantsByEffort: VariantsByEffort | undefined;
}> {
  const { config } = options;
  const pool = options.getCouncilModels?.() ?? (config ? buildCouncilPool(config, new Map()) : []);
  const all = await loadCatalogSafe(options.getModelCatalog);
  const usable = usableCouncilPool(pool, all);
  if (seat.round === "ideation" && (!seat.model || usable.length < 2)) {
    throw new Error(
      "Council ideation needs seatModel and at least 2 usable council models; " +
        `usable: ${usable.join("; ") || "none"}. Otherwise use single-model ideation.`,
    );
  }
  let base: ModelRefParts | undefined;
  if (seat.model) {
    const wanted = bareModelKey(seat.model);
    const match = usable.find((ref) => bareModelKey(ref) === wanted);
    if (!match) {
      throw new Error(`seatModel is not a usable council model. Valid: ${usable.join("; ") || "none"}.`);
    }
    base = resolveModelRefParts(match);
  } else {
    base = await resolveTargetBase(options.ctx, options.config, CREATIVE_LAB_SEAT_ID, options.sessionID);
  }
  const catalog = all.filter((entry) => entry.providerID === base?.providerID);
  const key = base ? bareModelKey(formatModelRef(base.providerID, base.modelID)) : "";
  return { base, catalog, variantsByEffort: config?.global.creativeLab?.variantsByModel?.[key] };
}

/** Must run in the same synchronous block as tracking, so parallel calls see each other. */
export function assertIdeationModelFree(
  seat: SeatRequest,
  effortState: object,
  sessionID: string,
  modelRef: string | undefined,
): void {
  if (seat.round !== "ideation" || !modelRef) return;
  if (runningSeatModels(effortState, sessionID, "ideation").some((model) => bareModelKey(model) === bareModelKey(modelRef))) {
    throw new Error("An ideation seat with this model is already running; choose another council model.");
  }
}

/** Prefixes the assignment. The header never names a model or another seat. */
export function seatPrompt(seat: SeatRequest, prompt: string): string {
  const lens = seat.lens ? ` Lens: ${seat.lens}` : "";
  return `[Council ${seat.round} seat] Load skill oc-creative-${seat.round}.${lens}\n\n${prompt}`;
}

/** Worker telemetry fields for a seat. */
export function seatTracking(seat: SeatRequest | undefined) {
  if (!seat) return {};
  return {
    seatRound: seat.round,
    ...(seat.label ? { seatLabel: seat.label } : {}),
    ...(seat.lens ? { seatLens: seat.lens } : {}),
  };
}
