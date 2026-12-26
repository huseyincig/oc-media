import type { AfterExecuteEventLike } from "./delegation.js";
import type { SessionWorkspaceContextLike } from "./session-workspace.js";
export interface ClaimedPaths {
    declared: string[];
    mentioned: string[];
    /** Unique claims beyond the cap, which are not checked. */
    unchecked?: number;
}
export interface ClaimVerification {
    verified: string[];
    missing: string[];
    empty: string[];
    outside: string[];
    unchecked?: number;
}
export declare function extractClaimedPaths(text: string): ClaimedPaths;
export declare function verifyClaims(root: string, claims: ClaimedPaths): ClaimVerification;
export declare function formatReceipt(result: ClaimVerification): string | undefined;
export declare function isUnfinished(result: Record<string, unknown>): boolean;
/** Reply text of a subagent tool result. */
export declare function resultTextOf(result: Record<string, unknown>): string;
/**
 * Appends a file-existence receipt to a finished studio worker's reply. It is
 * informational: it never throws and never changes the call status.
 */
export declare function attachClaimReceipt(event: AfterExecuteEventLike, opts: {
    ctx?: SessionWorkspaceContextLike;
    roles: Record<string, unknown>;
}): Promise<void>;
//# sourceMappingURL=delegation-receipt.d.ts.map