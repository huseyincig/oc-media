import type { Plugin } from "@opencode/plugin";
import type { OcStudioConfig } from "./config.js";
import type { EffortStateManager } from "./effort-state.js";
import type { ModelInfoLike } from "./variants.js";
type HostContext = Plugin.Context;
export declare function resolveDirectorVariant(ctx: HostContext, config: OcStudioConfig, effortState: EffortStateManager, getModelCatalog: () => Promise<ModelInfoLike[]>, sessionID: string): Promise<string | undefined>;
export declare function roleSummaries(config: OcStudioConfig): Record<string, unknown>[];
export {};
//# sourceMappingURL=server-state.d.ts.map