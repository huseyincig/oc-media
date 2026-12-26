import type { ChildReuseState, ReuseDecision } from "./session-reuse-fitness.js";
export interface ReuseGateInput {
    ctx: {
        session?: {
            get(input: {
                sessionID: string;
            }): Promise<unknown> | unknown;
        };
    };
    effortState: object;
    childID: string;
    requestedAgent: string;
    callerSessionID: string;
    getChildReuseState?: (childID: string) => ChildReuseState | undefined;
}
type SessionRecord = Record<string, unknown>;
/** Turns a `fresh` decision into a new-session call and records it in the feed. */
export declare function applyReuseDecision(decision: ReuseDecision, input: SessionRecord, effortState: object, sessionID: string, agent: string): void;
/**
 * Resolves host facts, then returns a synchronous decision. Call it in the same
 * tick as `trackDelegatedWorker` so parallel calls cannot both claim one child.
 */
export declare function prepareReuseGate(input: ReuseGateInput): Promise<() => ReuseDecision>;
export {};
//# sourceMappingURL=session-reuse-gate.d.ts.map