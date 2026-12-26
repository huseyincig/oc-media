/** Gathers child session facts from the host before a delegation reuses it. */
import { safeCall } from "./delegation-workers-model.js";
import type { DelegationWorkerStateLike } from "./delegation-workers-model.js";
import { isChildTracked } from "./delegation-workers.js";
import { assessSessionReuse } from "./session-reuse-fitness.js";
import type { ChildReuseState, ReuseDecision } from "./session-reuse-fitness.js";

const LOOKUP_DEADLINE_MS = 2_000;
const MAX_PARENT_HOPS = 8;

export interface ReuseGateInput {
  ctx: { session?: { get(input: { sessionID: string }): Promise<unknown> | unknown } };
  effortState: object;
  childID: string;
  requestedAgent: string;
  callerSessionID: string;
  getChildReuseState?: (childID: string) => ChildReuseState | undefined;
}

type SessionRecord = Record<string, unknown>;
type Lookup = (sessionID: string) => Promise<SessionRecord | undefined>;

function isRecord(value: unknown): value is SessionRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

const parentOf = (record: SessionRecord) => text(record.parentID) ?? text(record.parentId);

/** Root of an ancestor chain, `stopAt` when it is met, or undefined when unknown. */
async function rootOf(lookup: Lookup, from: string, stopAt?: string): Promise<string | undefined> {
  let current = from;
  for (let hops = 0; hops < MAX_PARENT_HOPS; hops += 1) {
    if (current === stopAt) return current;
    const record = await lookup(current);
    if (!record) return undefined;
    const parent = parentOf(record);
    if (!parent) return current;
    current = parent;
  }
  return undefined;
}

async function lookupFacts(input: ReuseGateInput, lookup: Lookup) {
  const { childID, callerSessionID } = input;
  const child = await lookup(childID);
  if (!child) return {};
  const childAgent = text(child.agent) ?? text(child.agentID);
  const parent = parentOf(child);
  const childRootID = parent ? await rootOf(lookup, parent, callerSessionID) : childID;
  const callerRootID =
    childRootID === callerSessionID
      ? callerSessionID
      : childRootID && callerSessionID
        ? await rootOf(lookup, callerSessionID)
        : undefined;
  return { childAgent, childRootID, callerRootID };
}

/** Turns a `fresh` decision into a new-session call and records it in the feed. */
export function applyReuseDecision(
  decision: ReuseDecision,
  input: SessionRecord,
  effortState: object,
  sessionID: string,
  agent: string,
): void {
  if (decision.action !== "fresh") return;
  delete input.sessionID;
  input.prompt = `${decision.promptNote}\n\n${text(input.prompt) ?? ""}`;
  if (!sessionID) return;
  const state = effortState as DelegationWorkerStateLike;
  safeCall(() =>
    state.recordActivity?.(sessionID, {
      kind: "delegation",
      label: decision.note,
      roleId: agent,
      status: "rotated",
    }),
  );
}

/**
 * Resolves host facts, then returns a synchronous decision. Call it in the same
 * tick as `trackDelegatedWorker` so parallel calls cannot both claim one child.
 */
export async function prepareReuseGate(input: ReuseGateInput): Promise<() => ReuseDecision> {
  const { ctx, effortState, childID, requestedAgent } = input;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), LOOKUP_DEADLINE_MS);
    timer.unref?.();
  });
  const lookup: Lookup = async (sessionID) => {
    try {
      const raw = await Promise.race([
        Promise.resolve().then(() => ctx.session?.get({ sessionID })),
        deadline,
      ]);
      const record = isRecord(raw) && isRecord(raw.data) ? raw.data : raw;
      // Only a record for the requested session is definitive.
      return isRecord(record) && record.id === sessionID ? record : undefined;
    } catch {
      return undefined;
    }
  };
  let facts: Awaited<ReturnType<typeof lookupFacts>>;
  try {
    facts = await lookupFacts(input, lookup);
  } finally {
    clearTimeout(timer);
  }
  return () => {
    const state = input.getChildReuseState?.(childID);
    return assessSessionReuse({
      ...facts,
      ...state,
      childID,
      requestedAgent,
      active: state?.active === true || isChildTracked(effortState, childID),
    });
  };
}
