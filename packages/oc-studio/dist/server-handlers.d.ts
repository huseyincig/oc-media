import type { Plugin } from "@opencode/plugin";
import type { LoadedConfig, OcStudioConfig } from "./config.js";
import type { EffortStateManager } from "./effort-state.js";
import type { BrandSummary, ToolHealthSummary, ToolSurfaceUpdatedEvent } from "./rpc.js";
import type { ToolSurfaceManager } from "./tool-surfaces.js";
import type { ModelInfoLike } from "./variants.js";
import type { AssetKind } from "./workspace-assets.js";
type HostContext = Plugin.Context;
export interface ServerHandlerOptions {
    ctx: HostContext;
    config: OcStudioConfig;
    loaded: LoadedConfig;
    /** Live config sources; take precedence over `config` and `loaded`. */
    getConfig?: () => OcStudioConfig;
    getLoaded?: () => LoadedConfig;
    effortState: EffortStateManager;
    getModelCatalog: () => Promise<ModelInfoLike[]>;
    workspaceDir: string;
    emitState: (sessionID: string) => Promise<void>;
    emitPreview: (data: Record<string, unknown>) => Promise<void>;
    toolSurfaces?: ToolSurfaceManager;
    emitToolSurfaceUpdated?: (data: ToolSurfaceUpdatedEvent) => Promise<void>;
    onRegisterToolHealthInvalidator?: (invalidate: () => void) => void;
}
/**
 * Builds the RPC handler surface for the oc-studio contract. Handlers are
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
        workerDetails: {
            id: string;
            roleId: string;
            label: string;
            status: string;
        }[];
        workerHistory: import("./worker-activity.js").WorkerDetail[];
        activity: import("./worker-activity.js").ActivityEntry[] | {
            id: string;
            kind: "preview";
            label: string;
            path: string;
            status?: string | undefined;
            timestamp: string;
        }[];
        brandSummary: BrandSummary;
        toolHealth: ToolHealthSummary;
        toolSurfaces: import("./rpc-tool-surfaces.js").ToolSurfaceInfo[];
        projects: import("./client-workspace.js").WorkspaceProjectSummary[];
        sharedLibraryDir?: string | undefined;
    }>;
    setEffort: (input: unknown) => Promise<{
        effortMode: import("./config.js").EffortMode;
        resolvedDirectorVariant?: string | undefined;
        appliedModel?: string | undefined;
        warning?: string | undefined;
    }>;
    listAssets: (input: unknown) => Promise<{
        workspaceRoot: string;
        totalCount: number;
        truncated: boolean;
        assets: {
            [x: string]: unknown;
        }[];
    } | {
        workspaceRoot: string;
        totalCount: number;
        truncated: boolean;
        assets: {
            path: string;
            absolutePath: string;
            kind: AssetKind;
            sizeBytes: number;
            modifiedAt?: string | undefined;
            companionPreview?: string | undefined;
            assetRole?: import("./workspace-assets.js").AssetRole | undefined;
            directory?: string | undefined;
            project?: string | undefined;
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
    listToolSurfaces: (input: unknown) => Promise<{
        surfaces: import("./rpc-tool-surfaces.js").ToolSurfaceInfo[];
    }>;
    launchToolSurface: (input: unknown) => Promise<import("./rpc-tool-surfaces.js").LaunchToolSurfaceOutput>;
    stopToolSurface: (input: unknown) => Promise<import("./rpc-tool-surfaces.js").StopToolSurfaceOutput>;
    readToolContext: (input: unknown) => Promise<import("./rpc-tool-surfaces.js").ReadToolContextOutput>;
};
export {};
//# sourceMappingURL=server-handlers.d.ts.map