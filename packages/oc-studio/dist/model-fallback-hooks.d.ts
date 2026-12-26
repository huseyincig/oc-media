import type { Plugin } from "@opencode/plugin";
import type { OcStudioConfig } from "./config.js";
import type { EffortStateManager } from "./effort-state.js";
import type { ModelCooldownStore } from "./model-fallback.js";
import type { ModelInfoLike } from "./variants.js";
export interface ModelFallbackHookOptions {
    getConfig: () => OcStudioConfig;
    effortState: EffortStateManager;
    cooldowns: ModelCooldownStore;
    getModelCatalog: () => Promise<ModelInfoLike[]>;
}
interface RegistrationLike {
    dispose: () => Promise<void> | void;
}
/** Registers both hooks; every handle is pushed at once so setup rollback sees it. */
export declare function registerModelFallbackHooks(session: Pick<Plugin.Context["session"], "hook">, options: ModelFallbackHookOptions, handles: RegistrationLike[]): Promise<void>;
export {};
//# sourceMappingURL=model-fallback-hooks.d.ts.map