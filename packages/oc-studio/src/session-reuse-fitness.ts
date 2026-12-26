/** Pure decision on whether a child session may be reused for a new delegation. */

/** What the watchdog and tracker currently know about a child session. */
export interface ChildReuseState {
  interrupted: boolean;
  deleted: boolean;
  active: boolean;
}

export type ReuseBlock =
  | "child-deleted"
  | "child-interrupted"
  | "child-active"
  | "agent-mismatch"
  | "root-mismatch";

export interface ReuseFacts extends Partial<ChildReuseState> {
  childID: string;
  requestedAgent: string;
  childAgent?: string;
  childRootID?: string;
  callerRootID?: string;
}

export type ReuseDecision =
  | { action: "reuse" }
  | { action: "fresh"; reason: ReuseBlock; note: string; promptNote: string };

/** Placeholder role name that says nothing about the real agent. */
const GENERIC_AGENT = "subagent";

const REASONS: Record<ReuseBlock, string> = {
  "child-deleted": "it was deleted",
  "child-interrupted": "the watchdog interrupted it",
  "child-active": "it is still running",
  "agent-mismatch": "it belongs to a different specialist",
  "root-mismatch": "it belongs to a different conversation",
};

function known(value: string | undefined): value is string {
  return !!value && value !== GENERIC_AGENT;
}

function blockOf(facts: ReuseFacts): ReuseBlock | undefined {
  if (facts.deleted) return "child-deleted";
  if (facts.interrupted) return "child-interrupted";
  if (facts.active) return "child-active";
  const { requestedAgent, childAgent, childRootID, callerRootID } = facts;
  if (known(requestedAgent) && known(childAgent) && requestedAgent !== childAgent) {
    return "agent-mismatch";
  }
  if (childRootID && callerRootID && childRootID !== callerRootID) return "root-mismatch";
  return undefined;
}

function sanitizeId(value: string): string {
  const cleaned = value.replace(/[\r\n\t\x00-\x1f\x7f]+/g, " ").trim();
  return cleaned.length > 64 ? `${cleaned.slice(0, 61)}...` : cleaned || "unknown";
}

/** Unknown facts never block reuse. */
export function assessSessionReuse(facts: ReuseFacts): ReuseDecision {
  const reason = blockOf(facts);
  if (!reason) return { action: "reuse" };
  const plain = REASONS[reason];
  const agent = sanitizeId(facts.requestedAgent);
  const child = sanitizeId(facts.childID);
  return {
    action: "fresh",
    reason,
    note: `Fresh session for ${agent}: ${plain} (${child})`,
    promptNote:
      `[OC-Studio] The previous child session could not be reused (${plain}). ` +
      `Treat this as a new assignment and inspect existing outputs before editing.`,
  };
}
