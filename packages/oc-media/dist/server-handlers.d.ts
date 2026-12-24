import type { Plugin } from "@opencode/plugin";
import type { LoadedConfig, OcMediaConfig } from "./config.js";
import type { EffortStateManager } from "./effort-state.js";
import type { ModelInfoLike } from "./variants.js";
import type { AssetKind } from "./workspace-assets.js";
type HostContext = Plugin.Context;
export interface ServerHandlerOptions {
    ctx: HostContext;
    config: OcMediaConfig;
    loaded: LoadedConfig;
    effortState: EffortStateManager;
    getModelCatalog: () => Promise<ModelInfoLike[]>;
    workspaceDir: string;
    emitState: (sessionID: string) => Promise<void>;
    emitPreview: (data: Record<string, unknown>) => Promise<void>;
}
/**
 * Builds the RPC handler surface for the oc-media contract. Handlers are
 * session-scoped, validate input before mutating persisted state, and record
 * recent previews only after workspace containment checks succeed.
 */
export declare function createServerHandlers(options: ServerHandlerOptions): {
    getState: (input: unknown) => Promise<{
        effortMode: import("./config.js").EffortMode;
        resolvedDirectorVariant?: string | undefined;
        directorId: string;
        configPaths: {
            global: string;
            project?: string | undefined;
            loaded: string[];
        };
        roles: Record<string, unknown>[];
        activeWorkers: string[];
        recentPreviews: {
            path: string;
            mode?: string | undefined;
            compareWith?: string | undefined;
            requestedAt: string;
        }[];
    }>;
    setEffort: (input: unknown) => Promise<{
        effortMode: import("./config.js").EffortMode;
        resolvedDirectorVariant?: string | undefined;
        appliedModel?: string | undefined;
        warning?: string | undefined;
    }>;
    listAssets: (input: unknown) => Promise<{
        workspaceRoot: string;
        assets: {
            path: string;
            absolutePath: string;
            kind: AssetKind;
            sizeBytes: number;
            modifiedAt?: string | undefined;
        }[];
    }>;
    requestPreview: (input: unknown) => Promise<{
        ok: boolean;
        normalizedPath: string;
        error: string;
    } | {
        error?: undefined;
        ok: boolean;
        normalizedPath: string;
        compareWithPath?: string | undefined;
    }>;
};
export {};
//# sourceMappingURL=server-handlers.d.ts.map