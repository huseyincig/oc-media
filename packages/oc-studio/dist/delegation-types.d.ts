/** Structural contracts of the delegation tool and its hooks. */
import type { EffortMode, EffortTier, LoadedConfig, OcStudioConfig } from "./config.js";
import type { WorkerChangeHandler } from "./delegation-workers.js";
import type { ModelCooldownStore } from "./model-fallback.js";
import type { ChildReuseState } from "./session-reuse-fitness.js";
import type { ModelInfoLike } from "./variants.js";
import type { WorkerDetailInput, WorkerDetailPatch } from "./worker-activity.js";
/** Input accepted by the `oc_delegate` tool. */
export interface OcDelegateInput {
    agent: string;
    description: string;
    prompt: string;
    skills?: string[];
    effort?: EffortTier;
    sessionID?: string;
    seatModel?: string;
    seatRound?: "ideation" | "critique";
    seatLens?: string;
    seatLabel?: string;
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
    options?: {
        codemode?: boolean;
    };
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
    sessionID?: string;
    tools: Record<string, {
        description?: string;
        input?: unknown;
    }>;
}
/** Structural view of the tool `execute.before` hook event. */
export interface BeforeExecuteEventLike {
    tool: string;
    sessionID: string;
    agent?: string;
    input: unknown;
    id?: string;
    callID?: string;
}
/** Structural view of the tool `execute.after` hook event. */
export interface AfterExecuteEventLike {
    tool: string;
    sessionID: string;
    agent?: string;
    input?: unknown;
    id?: string;
    callID?: string;
    status?: "completed" | "error";
    result?: unknown;
    error?: unknown;
}
/** Session context hook callback shape. */
export type ContextHook = (event: ContextHookEventLike) => void;
/** Tool `execute.before` hook callback shape. */
export type BeforeExecuteHook = (event: BeforeExecuteEventLike) => Promise<void>;
/** Tool `execute.after` hook callback shape. */
export type AfterExecuteHook = (event: AfterExecuteEventLike) => Promise<void>;
/** Minimal host surface needed to resolve agent and session models. */
export interface DelegationContextLike {
    agent?: {
        get(input: unknown): Promise<unknown> | unknown;
    };
    session?: {
        get(input: {
            sessionID: string;
        }): Promise<unknown> | unknown;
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
    removeWorker?(sessionID: string, workerID: string): unknown;
    upsertWorkerDetail?(sessionID: string, detail: WorkerDetailInput): unknown;
    removeWorkerDetail?(sessionID: string, workerID: string, patch?: WorkerDetailPatch): unknown;
}
/** Options accepted by `createBeforeExecuteHook`. */
export interface BeforeExecuteHookOptions {
    ctx: DelegationContextLike;
    config: OcStudioConfig | LoadedConfig;
    /** Live config source; takes precedence over `config`. */
    getConfig?: () => OcStudioConfig | LoadedConfig;
    effortState: DelegationEffortStateLike;
    getModelCatalog?: () => readonly ModelInfoLike[] | Promise<readonly ModelInfoLike[]>;
    onWorkerChange?: WorkerChangeHandler;
    getChildReuseState?: (childID: string) => ChildReuseState | undefined;
    /** Council model pool; derived from the config alone when absent. */
    getCouncilModels?: () => readonly string[];
    /** Models to avoid for now; shared with the fallback hooks. */
    cooldowns?: ModelCooldownStore;
}
/** Options accepted by `createAfterExecuteHook`. */
export interface AfterExecuteHookOptions {
    effortState: DelegationEffortStateLike;
    ctx?: DelegationContextLike;
    config?: OcStudioConfig | LoadedConfig;
    /** Live config source; takes precedence over `config`. */
    getConfig?: () => OcStudioConfig | LoadedConfig;
    getModelCatalog?: () => readonly ModelInfoLike[] | Promise<readonly ModelInfoLike[]>;
    onWorkerChange?: WorkerChangeHandler;
    cooldowns?: ModelCooldownStore;
}
//# sourceMappingURL=delegation-types.d.ts.map