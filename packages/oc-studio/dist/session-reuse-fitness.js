/** Pure decision on whether a child session may be reused for a new delegation. */
/** Placeholder role name that says nothing about the real agent. */
const GENERIC_AGENT = "subagent";
const REASONS = {
    "child-deleted": "it was deleted",
    "child-interrupted": "the watchdog interrupted it",
    "child-active": "it is still running",
    "agent-mismatch": "it belongs to a different specialist",
    "root-mismatch": "it belongs to a different conversation",
};
function known(value) {
    return !!value && value !== GENERIC_AGENT;
}
function blockOf(facts) {
    if (facts.deleted)
        return "child-deleted";
    if (facts.interrupted)
        return "child-interrupted";
    if (facts.active)
        return "child-active";
    const { requestedAgent, childAgent, childRootID, callerRootID } = facts;
    if (known(requestedAgent) && known(childAgent) && requestedAgent !== childAgent) {
        return "agent-mismatch";
    }
    if (childRootID && callerRootID && childRootID !== callerRootID)
        return "root-mismatch";
    return undefined;
}
function sanitizeId(value) {
    const cleaned = value.replace(/[\r\n\t\x00-\x1f\x7f]+/g, " ").trim();
    return cleaned.length > 64 ? `${cleaned.slice(0, 61)}...` : cleaned || "unknown";
}
/** Unknown facts never block reuse. */
export function assessSessionReuse(facts) {
    const reason = blockOf(facts);
    if (!reason)
        return { action: "reuse" };
    const plain = REASONS[reason];
    const agent = sanitizeId(facts.requestedAgent);
    const child = sanitizeId(facts.childID);
    return {
        action: "fresh",
        reason,
        note: `Fresh session for ${agent}: ${plain} (${child})`,
        promptNote: `[OC-Studio] The previous child session could not be reused (${plain}). ` +
            `Treat this as a new assignment and inspect existing outputs before editing.`,
    };
}
//# sourceMappingURL=session-reuse-fitness.js.map