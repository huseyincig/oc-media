import type { EffortMode, OcStudioConfig } from "./config.js";
import type { ModelInfoLike } from "./variants.js";
/** One slash command that pins a fixed effort tier for a session. */
export interface OcEffortCommand {
    /** Command name without the leading slash, for example `oc-low`. */
    name: string;
    mode: EffortMode;
    description: string;
}
/** The four effort slash commands, in display order. */
export declare const OC_EFFORT_COMMANDS: readonly OcEffortCommand[];
/** Structural view of one command definition accepted by the command editor. */
export interface CommandDefinitionLike {
    name: string;
    description?: string;
    execute: (input: {
        sessionID: string;
    }) => Promise<void>;
}
/** Structural view of the host command editor used during transforms. */
export interface CommandEditorLike {
    add(definition: CommandDefinitionLike): void;
}
/** Minimal effort writer surface; the real manager exposes `setEffort`. */
export interface CommandEffortStateLike {
    setEffort?(sessionID: string, mode: EffortMode): Promise<unknown> | unknown;
    set?(sessionID: string, mode: EffortMode): Promise<unknown> | unknown;
    setEffortSync?(sessionID: string, mode: EffortMode): EffortMode | string;
}
/** Model object accepted by `ctx.session.switchModel`. */
export interface SwitchModelLike {
    id: string;
    providerID: string;
    variant?: string;
}
/** Minimal host session surface needed by the effort commands. */
export interface CommandContextLike {
    session: {
        get(input: {
            sessionID: string;
        }): Promise<unknown> | unknown;
        switchModel(input: {
            sessionID: string;
            model: SwitchModelLike;
        }): Promise<unknown> | unknown;
    };
}
/** Options accepted by {@link registerCommands} and {@link applyEffortMode}. */
export interface RegisterCommandsOptions {
    ctx: CommandContextLike;
    config?: OcStudioConfig;
    /** Live config source; takes precedence over `config`. */
    getConfig?: () => OcStudioConfig;
    effortState: CommandEffortStateLike;
    getModelCatalog?: () => readonly ModelInfoLike[] | Promise<readonly ModelInfoLike[]>;
    onStateChange?: (sessionID: string) => void | Promise<void>;
}
/** Result returned by {@link applyEffortMode}. */
export interface ApplyEffortResult {
    effortMode: EffortMode;
    appliedModel?: string;
    warning?: string;
}
/**
 * Persists the effort mode for a session and switches the session model to
 * the catalog-verified variant for that tier (or the resolved default variant
 * on `/oc-auto`, unpinning the base model when none resolves) on the session's
 * active model. Switching is best-effort: failures are reported as a
 * `warning` instead of throwing, mirroring the RPC `setEffort` contract.
 */
export declare function applyEffortMode(options: RegisterCommandsOptions, sessionID: string, mode: EffortMode): Promise<ApplyEffortResult>;
/**
 * Registers `/oc-low`, `/oc-balanced`, `/oc-deep`, and `/oc-auto` through the
 * command editor. Each command persists the session effort, switches the
 * session model when a fixed tier is chosen, and notifies `onStateChange` so
 * the RPC layer can emit `state.updated`. Returns the registered names.
 */
export declare function registerCommands(editor: CommandEditorLike, options: RegisterCommandsOptions): string[];
//# sourceMappingURL=commands.d.ts.map