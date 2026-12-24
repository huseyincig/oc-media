import type { Plugin } from "@opencode/plugin";
import type { OcMediaConfig } from "./config.js";
import type { EffortStateManager } from "./effort-state.js";
import type { ModelInfoLike } from "./variants.js";
type HostContext = Plugin.Context;
export declare function resolveDirectorVariant(ctx: HostContext, config: OcMediaConfig, effortState: EffortStateManager, getModelCatalog: () => Promise<ModelInfoLike[]>, sessionID: string): Promise<string | undefined>;
export declare function roleSummaries(config: OcMediaConfig): Record<string, unknown>[];
export {};
//# sourceMappingURL=server-state.d.ts.map