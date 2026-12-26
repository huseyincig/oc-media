import type { EffortMode, EffortTier, LoadedConfig, OcStudioConfig } from "./config.js";
import type { ModelInfoLike } from "./variants.js";
import type { WorkerChangeHandler } from "./delegation-workers.js";
import type { ChildReuseState } from "./session-reuse-fitness.js";
import type { WorkerDetailInput, WorkerDetailPatch } from "./worker-activity.js";
export { findModelInfo, resolveModelRefParts } from "./delegation-models.js";
export type { ModelRefParts } from "./delegation-models.js";
/** Tool name registered by this module and hidden from non-director agents. */
export declare const DELEGATE_TOOL_NAME = "oc_delegate";
/** Built-in host tool that `oc_delegate` is rewritten to before execution. */
export declare const SUBAGENT_TOOL_NAME = "subagent";
/** Pure JSON Schema for the `oc_delegate` tool input. */
export declare const OC_DELEGATE_INPUT_SCHEMA: {
    readonly type: "object";
    readonly properties: {
        readonly agent: {
            readonly type: "string";
            readonly minLength: 1;
            readonly description: "Specialist role ID to delegate to.";
        };
        readonly description: {
            readonly type: "string";
            readonly minLength: 1;
            readonly description: "Short label for the task.";
        };
        readonly prompt: {
            readonly type: "string";
            readonly minLength: 1;
            readonly description: "Self-contained assignment.";
        };
        readonly effort: {
            readonly type: "string";
            readonly enum: readonly ["low", "balanced", "deep"];
            readonly description: "Effort tier for this task. A session lock or a user-pinned role model variant overrides it; omitted uses the role default.";
        };
        readonly sessionID: {
            readonly type: "string";
            readonly description: "Child session to reuse for a revision of its own work; omit for new work or watchdog recovery.";
        };
        readonly seatModel: {
            readonly type: "string";
            readonly description: "Seat only: listed council model.";
        };
        readonly seatRound: {
            readonly type: "string";
            readonly enum: readonly ["ideation", "critique"];
            readonly description: "Seat round.";
        };
        readonly seatLens: {
            readonly type: "string";
            readonly maxLength: 120;
            readonly description: "Seat view.";
        };
        readonly seatLabel: {
            readonly type: "string";
            readonly maxLength: 40;
            readonly description: "Seat label.";
        };
    };
    readonly required: readonly ["agent", "description", "prompt"];
    readonly additionalProperties: false;
};
/** Input accepted by the `oc_delegate` tool. */
export interface OcDelegateInput {
    agent: string;
    description: string;
    prompt: string;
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
/** Options accepted by {@link createBeforeExecuteHook}. */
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
}
/** Options accepted by {@link createAfterExecuteHook}. */
export interface AfterExecuteHookOptions {
    effortState: DelegationEffortStateLike;
    ctx?: DelegationContextLike;
    config?: OcStudioConfig | LoadedConfig;
    /** Live config source; takes precedence over `config`. */
    getConfig?: () => OcStudioConfig | LoadedConfig;
    getModelCatalog?: () => readonly ModelInfoLike[] | Promise<readonly ModelInfoLike[]>;
    onWorkerChange?: WorkerChangeHandler;
}
type ConfigLike = OcStudioConfig | LoadedConfig;
/**
 * Registers the fallback `oc_delegate` tool. The tool is excluded from Code
 * Mode (`codemode: false`) because delegation is rewritten by the
 * `execute.before` hook into a direct `subagent` call; if that hook is not
 * active the fallback `execute` fails with a clear diagnostic instead of
 * silently doing nothing. Returns true when the tool was added.
 */
export declare function registerDelegationTool(editor: ToolEditorLike, config?: ConfigLike, options?: {
    seatSummary?: string;
}): boolean;
/**
 * Creates a session `context` hook that hides director-only tools
 * (`oc_delegate`, `oc_doctor_apply`) from every agent except the configured
 * director, `oc_icons`/`oc_infographic` from agents outside the director and visual roles,
 * and `oc_qa_check` from agents other than the director and Brand Guardian.
 * The installed host types expose a mutable `tools` record on the
 * context event, so hiding is a plain delete; when the record is absent the
 * hook is a clean no-op.
 */
export declare function createContextHook(config?: ConfigLike | (() => ConfigLike | undefined)): ContextHook;
/**
 * Creates the tool `execute.before` hook implementing effort-aware
 * delegation:
 *
 * - `oc_delegate` is director-only. Native `subagent` calls are rejected for
 *   the other agency roles and left untouched for any non-studio agent.
 * - `oc_delegate` calls are rewritten to `subagent` with a model reference
 *   whose `#variant` is verified against the live model catalog. Precedence is
 *   an explicit session lock, then a user-pinned role `#variant`, then the
 *   caller's `effort`, then the target role's `defaultEffort`, then the
 *   configured fallback default (fallback `balanced`).
 * - Every direct `subagent` call is tracked. Those that omit `model` also get
 *   the catalog-verified model for an explicit per-session tier lock injected.
 *   The configured global default effort is only a fallback for delegated
 *   calls, never a hard lock overriding role defaults. Model references are
 *   only emitted when a provider ID is available.
 */
export declare function createBeforeExecuteHook(options: BeforeExecuteHookOptions): BeforeExecuteHook;
/**
 * Creates the tool `execute.after` hook that removes the active worker
 * recorded for a completed or failed delegated call. Background launches keep
 * the worker and bind it to the child session.
 */
export declare function createAfterExecuteHook(options: AfterExecuteHookOptions): AfterExecuteHook;
//# sourceMappingURL=delegation.d.ts.map