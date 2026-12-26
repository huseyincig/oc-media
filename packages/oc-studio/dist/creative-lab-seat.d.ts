import type { OcStudioConfig, VariantsByEffort } from "./config.js";
import type { BeforeExecuteEventLike, BeforeExecuteHookOptions, ContextHookEventLike } from "./delegation.js";
import type { ModelRefParts } from "./delegation-models.js";
import type { AgentEditorLike, ResolvedPrompts } from "./roles.js";
import type { ModelInfoLike } from "./variants.js";
export type SeatRound = "ideation" | "critique";
export interface SeatRequest {
    round: SeatRound;
    model?: string;
    lens?: string;
    label?: string;
}
/** Registers the agency roles and the hidden seat; a pre-existing user agent wins. */
export declare function registerStudioAgents(editor: AgentEditorLike, config: OcStudioConfig, prompts: ResolvedPrompts, packageRoot: string, ownedRoleIds: Set<string>): void;
/** Leaves the seat only its read-only tools; returns false for every other agent. */
export declare function filterSeatTools(event: ContextHookEventLike): boolean;
/** Execution-time half of the allowlist, for tools that reach the seat anyway. */
export declare function assertSeatTool(event: BeforeExecuteEventLike, effortState: object): void;
export declare function assertNotDirectSeatCall(agent: unknown): void;
/** Validates the seat fields of an `oc_delegate` input; undefined for every other agent. */
export declare function readSeatRequest(input: Record<string, unknown>): SeatRequest | undefined;
/**
 * Picks the seat's base model. A listed model always comes from the usable
 * pool; a critique without one uses the session model. The returned catalog is
 * limited to that provider so variant resolution can never switch providers.
 */
export declare function resolveSeatTarget(seat: SeatRequest, options: Pick<BeforeExecuteHookOptions, "ctx" | "getCouncilModels" | "getModelCatalog"> & {
    config: OcStudioConfig | undefined;
    sessionID: string;
}): Promise<{
    base: ModelRefParts | undefined;
    catalog: ModelInfoLike[];
    variantsByEffort: VariantsByEffort | undefined;
}>;
/** Must run in the same synchronous block as tracking, so parallel calls see each other. */
export declare function assertIdeationModelFree(seat: SeatRequest, effortState: object, sessionID: string, modelRef: string | undefined): void;
/** Prefixes the assignment. The header never names a model or another seat. */
export declare function seatPrompt(seat: SeatRequest, prompt: string): string;
/** Worker telemetry fields for a seat. */
export declare function seatTracking(seat: SeatRequest | undefined): {};
//# sourceMappingURL=creative-lab-seat.d.ts.map