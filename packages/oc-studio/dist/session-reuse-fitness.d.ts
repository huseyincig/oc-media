/** Pure decision on whether a child session may be reused for a new delegation. */
/** What the watchdog and tracker currently know about a child session. */
export interface ChildReuseState {
    interrupted: boolean;
    deleted: boolean;
    active: boolean;
}
export type ReuseBlock = "child-deleted" | "child-interrupted" | "child-active" | "agent-mismatch" | "root-mismatch";
export interface ReuseFacts extends Partial<ChildReuseState> {
    childID: string;
    requestedAgent: string;
    childAgent?: string;
    childRootID?: string;
    callerRootID?: string;
}
export type ReuseDecision = {
    action: "reuse";
} | {
    action: "fresh";
    reason: ReuseBlock;
    note: string;
    promptNote: string;
};
/** Unknown facts never block reuse. */
export declare function assessSessionReuse(facts: ReuseFacts): ReuseDecision;
//# sourceMappingURL=session-reuse-fitness.d.ts.map