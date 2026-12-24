import type { EffortMode, EffortTier, LoadedConfig, OcMediaConfig } from "./config.js";
import type { ModelInfoLike } from "./variants.js";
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
        };
        readonly description: {
            readonly type: "string";
            readonly minLength: 1;
        };
        readonly prompt: {
            readonly type: "string";
            readonly minLength: 1;
        };
        readonly effort: {
            readonly type: "string";
            readonly enum: readonly ["low", "balanced", "deep"];
        };
        readonly sessionID: {
            readonly type: "string";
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
}
/** Session context hook callback shape. */
export type ContextHook = (event: ContextHookEventLike) => void;
/** Tool `execute.before` hook callback shape. */
export type BeforeExecuteHook = (event: BeforeExecuteEventLike) => Promise<void>;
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
}
/** Options accepted by {@link createBeforeExecuteHook}. */
export interface BeforeExecuteHookOptions {
    ctx: DelegationContextLike;
    config: OcMediaConfig | LoadedConfig;
    effortState: DelegationEffortStateLike;
    getModelCatalog?: () => readonly ModelInfoLike[] | Promise<readonly ModelInfoLike[]>;
}
/** A resolved base model reference without any variant suffix. */
export interface ModelRefParts {
    providerID: string;
    modelID: string;
}
type ConfigLike = OcMediaConfig | LoadedConfig;
/**
 * Extracts provider and model ids from a model reference given either as a
 * `provider/model#variant` string or as a host-style model object. The
 * variant is intentionally dropped here: callers re-derive a catalog-verified
 * variant for the effective effort tier.
 */
export declare function resolveModelRefParts(value: unknown): ModelRefParts | undefined;
/**
 * Finds the catalog entry for a base model reference, matching on provider
 * first and falling back to a model-id-only match only when exactly one
 * catalog entry carries that model id. Ambiguous or missing matches return
 * undefined so callers never silently switch providers.
 */
export declare function findModelInfo(catalog: readonly ModelInfoLike[], base: ModelRefParts): ModelInfoLike | undefined;
/**
 * Registers the fallback `oc_delegate` tool. The tool is excluded from Code
 * Mode (`codemode: false`) because delegation is rewritten by the
 * `execute.before` hook into a direct `subagent` call; if that hook is not
 * active the fallback `execute` fails with a clear diagnostic instead of
 * silently doing nothing. Returns true when the tool was added.
 */
export declare function registerDelegationTool(editor: ToolEditorLike, config?: ConfigLike): boolean;
/**
 * Creates a session `context` hook that hides director-only tools
 * (`oc_delegate`, `oc_doctor_apply`) from every agent except the configured
 * director. The installed host types expose a mutable `tools` record on the
 * context event, so hiding is a plain delete; when the record is absent the
 * hook is a clean no-op.
 */
export declare function createContextHook(config?: ConfigLike): ContextHook;
/**
 * Creates the tool `execute.before` hook implementing effort-aware
 * delegation:
 *
 * - `oc_delegate` calls are rewritten to `subagent` with a model reference
 *   whose `#variant` is verified against the live model catalog. The
 *   effective tier is an explicit session lock first, then the caller's
 *   `effort`, then the target role's `defaultEffort`, then the configured
 *   fallback default (fallback `balanced`).
 * - Direct `subagent` calls that omit `model` get the catalog-verified model
 *   for an explicit per-session tier lock injected. The configured global
 *   default effort is only a fallback for delegated calls, never a hard lock
 *   overriding role defaults. Model references are only emitted when a
 *   provider ID is available.
 */
export declare function createBeforeExecuteHook(options: BeforeExecuteHookOptions): BeforeExecuteHook;
export {};
//# sourceMappingURL=delegation.d.ts.map