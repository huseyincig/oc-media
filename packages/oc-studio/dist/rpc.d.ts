import type { WorkspaceProjectSummary } from "./client-workspace.js";
import type { CreativeLabDecision } from "./rpc-creative-lab.js";
import type { ActivityEntry, WorkerDetail } from "./worker-activity.js";
import type { ToolSurfaceInfo } from "./rpc-tool-surfaces.js";
export type { AssetsChangedEvent, LaunchToolSurfaceInput, LaunchToolSurfaceOutput, ListToolSurfacesInput, ListToolSurfacesOutput, ReadToolContextInput, ReadToolContextOutput, StopToolSurfaceInput, StopToolSurfaceOutput, ToolSurfaceId, ToolSurfaceInfo, ToolSurfaceStatus, ToolSurfaceUpdatedEvent, WorkerUpdatedEvent, } from "./rpc-tool-surfaces.js";
export type { CreativeLabDecision } from "./rpc-creative-lab.js";
/** Effort modes accepted over RPC. */
export declare const EFFORT_MODE_VALUES: readonly ["auto", "low", "balanced", "deep"];
/** Effort tiers accepted over RPC. */
export declare const EFFORT_TIER_VALUES: readonly ["low", "balanced", "deep"];
/** Preview modes accepted by `requestPreview`. */
export declare const PREVIEW_MODE_VALUES: readonly ["preview", "compare", "browser", "studio"];
/** Asset kinds accepted by `listAssets`. */
export declare const ASSET_KIND_VALUES: readonly ["image", "video", "audio", "web", "document"];
/** Asset kinds accepted as filters by `listAssets`. */
export declare const ASSET_FILTER_VALUES: readonly ["image", "video", "audio", "web", "document", "other"];
/** Input for the `getState` method. */
export interface GetStateInput {
    sessionID: string;
    refresh?: boolean;
    /** Project scope for `creativeLabDecision`. */
    projectSlug?: string;
}
/** Brand kit presence and summary extracted from the workspace. */
export interface BrandSummary {
    hasKit: boolean;
    hasVoice: boolean;
    kitPath?: string;
    voicePath?: string;
    hasProfile?: boolean;
    profilePath?: string;
    brandName?: string;
    colors?: string[];
}
/** Lightweight cached tool-health summary for the Studio state view. */
export interface ToolHealthSummary {
    checkedAt: string;
    stale?: boolean;
    configLoaded: number;
    assetDirCount: number;
    mcpServers?: Array<{
        name: string;
        status: string;
    }>;
}
/** Output for the `getState` method. */
export interface GetStateOutput {
    effortMode: string;
    resolvedDirectorVariant?: string;
    directorId: string;
    configPaths: {
        global: string;
        project?: string;
        loaded: string[];
    };
    roles: Record<string, unknown>[];
    activeWorkers: string[];
    recentPreviews: Record<string, unknown>[];
    workerDetails?: WorkerDetail[];
    workerHistory?: WorkerDetail[];
    activity?: ActivityEntry[];
    brandSummary?: BrandSummary;
    toolHealth?: ToolHealthSummary;
    toolSurfaces?: ToolSurfaceInfo[];
    projects?: WorkspaceProjectSummary[];
    sharedLibraryDir?: string;
    creativeLabDecision?: CreativeLabDecision;
}
/** Input for the `setEffort` method. */
export interface SetEffortInput {
    sessionID: string;
    mode: string;
}
/** Output for the `setEffort` method. */
export interface SetEffortOutput {
    effortMode: string;
    resolvedDirectorVariant?: string;
    appliedModel?: string;
    warning?: string;
}
/** Input for the `listAssets` method. */
export interface ListAssetsInput {
    sessionID?: string;
    kind?: string;
    limit?: number;
    project?: string;
    refresh?: boolean;
}
/** Output for the `listAssets` method. */
export interface ListAssetsOutput {
    workspaceRoot: string;
    assets: Record<string, unknown>[];
    totalCount: number;
    /** True when the scan stopped at its file cap, so results may be incomplete. */
    truncated?: boolean;
}
/** Input for the `requestPreview` method. */
export interface RequestPreviewInput {
    sessionID: string;
    path: string;
    mode: string;
    compareWith?: string;
}
/** Output for the `requestPreview` method. */
export interface RequestPreviewOutput {
    ok: boolean;
    normalizedPath: string;
    compareWithPath?: string;
    error?: string;
}
/** Payload emitted when a session state changes. */
export interface StateUpdatedEvent {
    sessionID: string;
    effortMode: string;
    resolvedDirectorVariant?: string;
    directorId?: string;
}
/** Payload emitted when a preview is requested. */
export interface PreviewRequestedEvent {
    sessionID: string;
    path: string;
    mode: string;
    compareWith?: string;
}
/**
 * Pure JSON-Schema RPC contract for the oc-studio plugin. It carries no
 * runtime behavior; server handlers are registered against this definition
 * with `ctx.rpc.register(OcStudioRpc, handlers)`.
 */
export declare const OcStudioRpc: {
    readonly id: "oc-studio";
    readonly methods: {
        readonly listToolSurfaces: {
            readonly input: {
                readonly type: "object";
                readonly properties: {
                    readonly sessionID: {
                        readonly type: "string";
                        readonly minLength: 1;
                    };
                    readonly project: {
                        readonly type: "string";
                    };
                };
                readonly required: readonly ["sessionID"];
                readonly additionalProperties: false;
            };
            readonly output: {
                readonly type: "object";
                readonly properties: {
                    readonly surfaces: {
                        readonly type: "array";
                        readonly items: {
                            readonly type: "object";
                            readonly properties: {
                                readonly id: {
                                    readonly type: "string";
                                };
                                readonly title: {
                                    readonly type: "string";
                                };
                                readonly status: {
                                    readonly type: "string";
                                    readonly enum: readonly ["running", "stopped", "available", "unavailable"];
                                };
                                readonly url: {
                                    readonly type: "string";
                                };
                                readonly projectDir: {
                                    readonly type: "string";
                                };
                                readonly capabilities: {
                                    readonly type: "array";
                                    readonly items: {
                                        readonly type: "string";
                                    };
                                };
                                readonly detail: {
                                    readonly type: "string";
                                };
                                readonly launchable: {
                                    readonly type: "boolean";
                                };
                            };
                            readonly required: readonly ["id", "title", "status"];
                            readonly additionalProperties: false;
                        };
                    };
                };
                readonly required: readonly ["surfaces"];
                readonly additionalProperties: false;
            };
        };
        readonly launchToolSurface: {
            readonly input: {
                readonly type: "object";
                readonly properties: {
                    readonly sessionID: {
                        readonly type: "string";
                        readonly minLength: 1;
                    };
                    readonly toolId: {
                        readonly type: "string";
                        readonly enum: readonly ["hyperframes", "makemyclip"];
                    };
                    readonly project: {
                        readonly type: "string";
                    };
                    readonly path: {
                        readonly type: "string";
                    };
                };
                readonly required: readonly ["sessionID", "toolId"];
                readonly additionalProperties: false;
            };
            readonly output: {
                readonly type: "object";
                readonly properties: {
                    readonly ok: {
                        readonly type: "boolean";
                    };
                    readonly surface: {
                        readonly type: "object";
                        readonly properties: {
                            readonly id: {
                                readonly type: "string";
                            };
                            readonly title: {
                                readonly type: "string";
                            };
                            readonly status: {
                                readonly type: "string";
                                readonly enum: readonly ["running", "stopped", "available", "unavailable"];
                            };
                            readonly url: {
                                readonly type: "string";
                            };
                            readonly projectDir: {
                                readonly type: "string";
                            };
                            readonly capabilities: {
                                readonly type: "array";
                                readonly items: {
                                    readonly type: "string";
                                };
                            };
                            readonly detail: {
                                readonly type: "string";
                            };
                            readonly launchable: {
                                readonly type: "boolean";
                            };
                        };
                        readonly required: readonly ["id", "title", "status"];
                        readonly additionalProperties: false;
                    };
                    readonly error: {
                        readonly type: "string";
                    };
                };
                readonly required: readonly ["ok"];
                readonly additionalProperties: false;
            };
        };
        readonly stopToolSurface: {
            readonly input: {
                readonly type: "object";
                readonly properties: {
                    readonly sessionID: {
                        readonly type: "string";
                        readonly minLength: 1;
                    };
                    readonly toolId: {
                        readonly type: "string";
                        readonly enum: readonly ["hyperframes", "makemyclip"];
                    };
                    readonly project: {
                        readonly type: "string";
                    };
                };
                readonly required: readonly ["sessionID", "toolId"];
                readonly additionalProperties: false;
            };
            readonly output: {
                readonly type: "object";
                readonly properties: {
                    readonly ok: {
                        readonly type: "boolean";
                    };
                    readonly stopped: {
                        readonly type: "boolean";
                    };
                    readonly error: {
                        readonly type: "string";
                    };
                };
                readonly required: readonly ["ok", "stopped"];
                readonly additionalProperties: false;
            };
        };
        readonly readToolContext: {
            readonly input: {
                readonly type: "object";
                readonly properties: {
                    readonly sessionID: {
                        readonly type: "string";
                        readonly minLength: 1;
                    };
                    readonly toolId: {
                        readonly type: "string";
                        readonly enum: readonly ["hyperframes"];
                    };
                    readonly project: {
                        readonly type: "string";
                    };
                };
                readonly required: readonly ["sessionID", "toolId"];
                readonly additionalProperties: false;
            };
            readonly output: {
                readonly type: "object";
                readonly properties: {
                    readonly ok: {
                        readonly type: "boolean";
                    };
                    readonly selection: {};
                    readonly context: {};
                    readonly summary: {
                        readonly type: "string";
                    };
                    readonly error: {
                        readonly type: "string";
                    };
                };
                readonly required: readonly ["ok"];
                readonly additionalProperties: false;
            };
        };
        readonly getState: {
            readonly input: {
                readonly type: "object";
                readonly properties: {
                    readonly sessionID: {
                        readonly type: "string";
                        readonly minLength: 1;
                    };
                    readonly refresh: {
                        readonly type: "boolean";
                    };
                    readonly projectSlug: {
                        readonly type: "string";
                        readonly maxLength: 256;
                    };
                };
                readonly required: readonly ["sessionID"];
                readonly additionalProperties: false;
            };
            readonly output: {
                readonly type: "object";
                readonly properties: {
                    readonly effortMode: {
                        readonly type: "string";
                        readonly enum: readonly ["auto", "low", "balanced", "deep"];
                    };
                    readonly resolvedDirectorVariant: {
                        readonly type: "string";
                    };
                    readonly directorId: {
                        readonly type: "string";
                    };
                    readonly configPaths: {
                        readonly type: "object";
                        readonly properties: {
                            readonly global: {
                                readonly type: "string";
                            };
                            readonly project: {
                                readonly type: "string";
                            };
                            readonly loaded: {
                                readonly type: "array";
                                readonly items: {
                                    readonly type: "string";
                                };
                            };
                        };
                        readonly required: readonly ["global", "loaded"];
                        readonly additionalProperties: false;
                    };
                    readonly roles: {
                        readonly type: "array";
                        readonly items: {
                            readonly type: "object";
                            readonly properties: {
                                readonly id: {
                                    readonly type: "string";
                                };
                                readonly name: {
                                    readonly type: "string";
                                };
                                readonly mode: {
                                    readonly type: "string";
                                };
                                readonly description: {
                                    readonly type: "string";
                                };
                                readonly model: {
                                    readonly type: "string";
                                };
                                readonly defaultEffort: {
                                    readonly type: "string";
                                    readonly enum: readonly ["auto", "low", "balanced", "deep"];
                                };
                                readonly disabled: {
                                    readonly type: "boolean";
                                };
                                readonly promptFile: {
                                    readonly type: "string";
                                };
                                readonly defaultSkills: {
                                    readonly type: "array";
                                    readonly items: {
                                        readonly type: "string";
                                    };
                                };
                                readonly variantsByEffort: {
                                    readonly type: "object";
                                    readonly additionalProperties: {
                                        readonly type: "string";
                                    };
                                };
                            };
                            readonly required: readonly ["id"];
                            readonly additionalProperties: true;
                        };
                    };
                    readonly activeWorkers: {
                        readonly type: "array";
                        readonly items: {
                            readonly type: "string";
                        };
                    };
                    readonly recentPreviews: {
                        readonly type: "array";
                        readonly items: {
                            readonly type: "object";
                            readonly properties: {
                                readonly path: {
                                    readonly type: "string";
                                };
                                readonly mode: {
                                    readonly type: "string";
                                };
                                readonly compareWith: {
                                    readonly type: "string";
                                };
                                readonly requestedAt: {
                                    readonly type: "string";
                                };
                            };
                            readonly required: readonly ["path"];
                            readonly additionalProperties: true;
                        };
                    };
                    readonly workerDetails: {
                        readonly type: "array";
                        readonly items: {
                            readonly type: "object";
                            readonly properties: {
                                readonly id: {
                                    readonly type: "string";
                                };
                                readonly roleId: {
                                    readonly type: "string";
                                };
                                readonly label: {
                                    readonly type: "string";
                                };
                                readonly status: {
                                    readonly type: "string";
                                };
                                readonly childSessionID: {
                                    readonly type: "string";
                                };
                                readonly startedAt: {
                                    readonly type: "string";
                                };
                                readonly taskSummary: {
                                    readonly type: "string";
                                };
                                readonly endedAt: {
                                    readonly type: "string";
                                };
                                readonly durationMs: {
                                    readonly type: "number";
                                };
                                readonly model: {
                                    readonly type: "string";
                                };
                                readonly variant: {
                                    readonly type: "string";
                                };
                                readonly effort: {
                                    readonly type: "string";
                                };
                                readonly parentId: {
                                    readonly type: "string";
                                };
                                readonly phase: {
                                    readonly type: "string";
                                };
                                readonly health: {
                                    readonly type: "string";
                                };
                                readonly stallReason: {
                                    readonly type: "string";
                                };
                                readonly reasoningChars: {
                                    readonly type: "number";
                                };
                                readonly outputChars: {
                                    readonly type: "number";
                                };
                                readonly toolCount: {
                                    readonly type: "number";
                                };
                                readonly lastTool: {
                                    readonly type: "string";
                                };
                                readonly lastEventAt: {
                                    readonly type: "string";
                                };
                                readonly failureClass: {
                                    readonly type: "string";
                                };
                                readonly seatLabel: {
                                    readonly type: "string";
                                };
                                readonly seatRound: {
                                    readonly type: "string";
                                };
                                readonly seatLens: {
                                    readonly type: "string";
                                };
                                readonly resultExcerpt: {
                                    readonly type: "string";
                                    readonly maxLength: 2000;
                                };
                            };
                            readonly required: readonly ["id", "roleId", "label", "status"];
                            readonly additionalProperties: false;
                        };
                    };
                    readonly workerHistory: {
                        readonly type: "array";
                        readonly items: {
                            readonly type: "object";
                            readonly properties: {
                                readonly id: {
                                    readonly type: "string";
                                };
                                readonly roleId: {
                                    readonly type: "string";
                                };
                                readonly label: {
                                    readonly type: "string";
                                };
                                readonly status: {
                                    readonly type: "string";
                                };
                                readonly childSessionID: {
                                    readonly type: "string";
                                };
                                readonly startedAt: {
                                    readonly type: "string";
                                };
                                readonly taskSummary: {
                                    readonly type: "string";
                                };
                                readonly endedAt: {
                                    readonly type: "string";
                                };
                                readonly durationMs: {
                                    readonly type: "number";
                                };
                                readonly model: {
                                    readonly type: "string";
                                };
                                readonly variant: {
                                    readonly type: "string";
                                };
                                readonly effort: {
                                    readonly type: "string";
                                };
                                readonly parentId: {
                                    readonly type: "string";
                                };
                                readonly phase: {
                                    readonly type: "string";
                                };
                                readonly health: {
                                    readonly type: "string";
                                };
                                readonly stallReason: {
                                    readonly type: "string";
                                };
                                readonly reasoningChars: {
                                    readonly type: "number";
                                };
                                readonly outputChars: {
                                    readonly type: "number";
                                };
                                readonly toolCount: {
                                    readonly type: "number";
                                };
                                readonly lastTool: {
                                    readonly type: "string";
                                };
                                readonly lastEventAt: {
                                    readonly type: "string";
                                };
                                readonly failureClass: {
                                    readonly type: "string";
                                };
                                readonly seatLabel: {
                                    readonly type: "string";
                                };
                                readonly seatRound: {
                                    readonly type: "string";
                                };
                                readonly seatLens: {
                                    readonly type: "string";
                                };
                                readonly resultExcerpt: {
                                    readonly type: "string";
                                    readonly maxLength: 2000;
                                };
                            };
                            readonly required: readonly ["id", "roleId", "label", "status"];
                            readonly additionalProperties: false;
                        };
                    };
                    readonly activity: {
                        readonly type: "array";
                        readonly items: {
                            readonly type: "object";
                            readonly properties: {
                                readonly id: {
                                    readonly type: "string";
                                };
                                readonly kind: {
                                    readonly type: "string";
                                    readonly enum: readonly ["delegation", "preview", "export", "effort", "tool", "qa"];
                                };
                                readonly label: {
                                    readonly type: "string";
                                };
                                readonly path: {
                                    readonly type: "string";
                                };
                                readonly roleId: {
                                    readonly type: "string";
                                };
                                readonly workerId: {
                                    readonly type: "string";
                                };
                                readonly status: {
                                    readonly type: "string";
                                };
                                readonly failureClass: {
                                    readonly type: "string";
                                };
                                readonly timestamp: {
                                    readonly type: "string";
                                };
                            };
                            readonly required: readonly ["id", "kind", "label", "timestamp"];
                            readonly additionalProperties: false;
                        };
                    };
                    readonly brandSummary: {
                        readonly type: "object";
                        readonly properties: {
                            readonly hasKit: {
                                readonly type: "boolean";
                            };
                            readonly hasVoice: {
                                readonly type: "boolean";
                            };
                            readonly kitPath: {
                                readonly type: "string";
                            };
                            readonly voicePath: {
                                readonly type: "string";
                            };
                            readonly hasProfile: {
                                readonly type: "boolean";
                            };
                            readonly profilePath: {
                                readonly type: "string";
                            };
                            readonly brandName: {
                                readonly type: "string";
                            };
                            readonly colors: {
                                readonly type: "array";
                                readonly items: {
                                    readonly type: "string";
                                };
                            };
                        };
                        readonly required: readonly ["hasKit", "hasVoice"];
                        readonly additionalProperties: false;
                    };
                    readonly toolHealth: {
                        readonly type: "object";
                        readonly properties: {
                            readonly checkedAt: {
                                readonly type: "string";
                            };
                            readonly stale: {
                                readonly type: "boolean";
                            };
                            readonly configLoaded: {
                                readonly type: "number";
                            };
                            readonly assetDirCount: {
                                readonly type: "number";
                            };
                            readonly mcpServers: {
                                readonly type: "array";
                                readonly items: {
                                    readonly type: "object";
                                    readonly properties: {
                                        readonly name: {
                                            readonly type: "string";
                                        };
                                        readonly status: {
                                            readonly type: "string";
                                        };
                                    };
                                    readonly required: readonly ["name", "status"];
                                    readonly additionalProperties: false;
                                };
                            };
                        };
                        readonly required: readonly ["checkedAt", "configLoaded", "assetDirCount"];
                        readonly additionalProperties: false;
                    };
                    readonly toolSurfaces: {
                        readonly type: "array";
                        readonly items: {
                            readonly type: "object";
                            readonly properties: {
                                readonly id: {
                                    readonly type: "string";
                                };
                                readonly title: {
                                    readonly type: "string";
                                };
                                readonly status: {
                                    readonly type: "string";
                                    readonly enum: readonly ["running", "stopped", "available", "unavailable"];
                                };
                                readonly url: {
                                    readonly type: "string";
                                };
                                readonly projectDir: {
                                    readonly type: "string";
                                };
                                readonly capabilities: {
                                    readonly type: "array";
                                    readonly items: {
                                        readonly type: "string";
                                    };
                                };
                                readonly detail: {
                                    readonly type: "string";
                                };
                                readonly launchable: {
                                    readonly type: "boolean";
                                };
                            };
                            readonly required: readonly ["id", "title", "status"];
                            readonly additionalProperties: false;
                        };
                    };
                    readonly projects: {
                        readonly type: "array";
                        readonly items: {
                            readonly type: "object";
                            readonly properties: {
                                readonly id: {
                                    readonly type: "string";
                                };
                                readonly path: {
                                    readonly type: "string";
                                };
                                readonly hasBrief: {
                                    readonly type: "boolean";
                                };
                                readonly assetCount: {
                                    readonly type: "number";
                                };
                                readonly modifiedAt: {
                                    readonly type: "string";
                                };
                            };
                            readonly required: readonly ["id", "path", "hasBrief", "assetCount"];
                            readonly additionalProperties: false;
                        };
                    };
                    readonly sharedLibraryDir: {
                        readonly type: "string";
                    };
                    readonly creativeLabDecision: {
                        readonly type: "object";
                        readonly properties: {
                            readonly projectId: {
                                readonly type: "string";
                            };
                            readonly path: {
                                readonly type: "string";
                                readonly maxLength: 1024;
                            };
                            readonly title: {
                                readonly type: "string";
                                readonly maxLength: 160;
                            };
                            readonly updatedAt: {
                                readonly type: "string";
                            };
                            readonly excerpt: {
                                readonly type: "string";
                                readonly maxLength: 4000;
                            };
                            readonly hasRecommendation: {
                                readonly type: "boolean";
                            };
                            readonly truncated: {
                                readonly type: "boolean";
                            };
                            readonly mediaPaths: {
                                readonly type: "array";
                                readonly maxItems: 6;
                                readonly items: {
                                    readonly type: "string";
                                };
                            };
                        };
                        readonly required: readonly ["path", "updatedAt", "excerpt", "hasRecommendation"];
                        readonly additionalProperties: false;
                    };
                };
                readonly required: readonly ["effortMode", "directorId", "configPaths", "roles", "activeWorkers", "recentPreviews"];
                readonly additionalProperties: false;
            };
        };
        readonly setEffort: {
            readonly input: {
                readonly type: "object";
                readonly properties: {
                    readonly sessionID: {
                        readonly type: "string";
                        readonly minLength: 1;
                    };
                    readonly mode: {
                        readonly type: "string";
                        readonly enum: readonly ["auto", "low", "balanced", "deep"];
                    };
                };
                readonly required: readonly ["sessionID", "mode"];
                readonly additionalProperties: false;
            };
            readonly output: {
                readonly type: "object";
                readonly properties: {
                    effortMode: {
                        readonly type: "string";
                        readonly enum: readonly ["auto", "low", "balanced", "deep"];
                    };
                    resolvedDirectorVariant: {
                        readonly type: "string";
                    };
                    appliedModel: {
                        readonly type: "string";
                    };
                    warning: {
                        readonly type: "string";
                    };
                };
                readonly required: readonly ["effortMode"];
                readonly additionalProperties: false;
            };
        };
        readonly listAssets: {
            readonly input: {
                readonly type: "object";
                readonly properties: {
                    readonly sessionID: {
                        readonly type: "string";
                    };
                    readonly kind: {
                        readonly type: "string";
                        readonly enum: readonly ["image", "video", "audio", "web", "document", "other"];
                    };
                    readonly limit: {
                        readonly type: "integer";
                        readonly minimum: 0;
                        readonly maximum: 100;
                    };
                    readonly project: {
                        readonly type: "string";
                    };
                    readonly refresh: {
                        readonly type: "boolean";
                    };
                };
                readonly additionalProperties: false;
            };
            readonly output: {
                readonly type: "object";
                readonly properties: {
                    readonly workspaceRoot: {
                        readonly type: "string";
                    };
                    readonly assets: {
                        readonly type: "array";
                        readonly items: {
                            readonly type: "object";
                            readonly properties: {
                                readonly path: {
                                    readonly type: "string";
                                };
                                readonly absolutePath: {
                                    readonly type: "string";
                                };
                                readonly kind: {
                                    readonly type: "string";
                                    readonly enum: readonly ["image", "video", "audio", "web", "document"];
                                };
                                readonly sizeBytes: {
                                    readonly type: "number";
                                };
                                readonly modifiedAt: {
                                    readonly type: "string";
                                };
                                readonly companionPreview: {
                                    readonly type: "string";
                                };
                                readonly assetRole: {
                                    readonly type: "string";
                                    readonly enum: readonly ["master", "export", "brand"];
                                };
                                readonly directory: {
                                    readonly type: "string";
                                };
                                readonly project: {
                                    readonly type: "string";
                                };
                                readonly sourceMaster: {
                                    readonly type: "string";
                                };
                                readonly sourceNewer: {
                                    readonly type: "boolean";
                                };
                            };
                            readonly required: readonly ["path", "kind"];
                            readonly additionalProperties: true;
                        };
                    };
                    readonly totalCount: {
                        readonly type: "number";
                    };
                    readonly truncated: {
                        readonly type: "boolean";
                    };
                };
                readonly required: readonly ["workspaceRoot", "assets", "totalCount"];
                readonly additionalProperties: false;
            };
        };
        readonly requestPreview: {
            readonly input: {
                readonly type: "object";
                readonly properties: {
                    readonly sessionID: {
                        readonly type: "string";
                        readonly minLength: 1;
                    };
                    readonly path: {
                        readonly type: "string";
                        readonly minLength: 1;
                    };
                    readonly mode: {
                        readonly type: "string";
                        readonly enum: readonly ["preview", "compare", "browser", "studio"];
                    };
                    readonly compareWith: {
                        readonly type: "string";
                    };
                };
                readonly required: readonly ["sessionID", "path", "mode"];
                readonly additionalProperties: false;
            };
            readonly output: {
                readonly type: "object";
                readonly properties: {
                    readonly ok: {
                        readonly type: "boolean";
                    };
                    readonly normalizedPath: {
                        readonly type: "string";
                    };
                    readonly compareWithPath: {
                        readonly type: "string";
                    };
                    readonly error: {
                        readonly type: "string";
                    };
                };
                readonly required: readonly ["ok", "normalizedPath"];
                readonly additionalProperties: false;
            };
        };
    };
    readonly events: {
        readonly "worker.updated": {
            readonly schema: {
                readonly type: "object";
                readonly properties: {
                    readonly sessionID: {
                        readonly type: "string";
                    };
                    readonly workerId: {
                        readonly type: "string";
                    };
                    readonly roleId: {
                        readonly type: "string";
                    };
                    readonly status: {
                        readonly type: "string";
                    };
                };
                readonly required: readonly ["sessionID", "workerId", "roleId", "status"];
                readonly additionalProperties: true;
            };
        };
        readonly "assets.changed": {
            readonly schema: {
                readonly type: "object";
                readonly properties: {
                    readonly sessionID: {
                        readonly type: "string";
                    };
                    readonly project: {
                        readonly type: "string";
                    };
                };
                readonly required: readonly ["sessionID"];
                readonly additionalProperties: true;
            };
        };
        readonly "toolSurface.updated": {
            readonly schema: {
                readonly type: "object";
                readonly properties: {
                    readonly sessionID: {
                        readonly type: "string";
                    };
                    readonly toolId: {
                        readonly type: "string";
                    };
                    readonly status: {
                        readonly type: "string";
                    };
                    readonly url: {
                        readonly type: "string";
                    };
                };
                readonly required: readonly ["sessionID", "toolId", "status"];
                readonly additionalProperties: true;
            };
        };
        readonly "state.updated": {
            readonly schema: {
                readonly type: "object";
                readonly properties: {
                    sessionID: {
                        readonly type: "string";
                    };
                    effortMode: {
                        readonly type: "string";
                        readonly enum: readonly ["auto", "low", "balanced", "deep"];
                    };
                    resolvedDirectorVariant: {
                        readonly type: "string";
                    };
                    directorId: {
                        readonly type: "string";
                    };
                };
                readonly required: readonly ["sessionID", "effortMode"];
                readonly additionalProperties: true;
            };
        };
        readonly "preview.requested": {
            readonly schema: {
                readonly type: "object";
                readonly properties: {
                    readonly sessionID: {
                        readonly type: "string";
                    };
                    readonly path: {
                        readonly type: "string";
                    };
                    readonly mode: {
                        readonly type: "string";
                        readonly enum: readonly ["preview", "compare", "browser", "studio"];
                    };
                    readonly compareWith: {
                        readonly type: "string";
                    };
                };
                readonly required: readonly ["sessionID", "path", "mode"];
                readonly additionalProperties: true;
            };
        };
    };
};
/** RPC definition identifier. */
export declare const OcStudioRpcId: "oc-studio";
//# sourceMappingURL=rpc.d.ts.map