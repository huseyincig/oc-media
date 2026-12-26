import { Rpc } from "@opencode/plugin/rpc";
import { creativeLabDecisionSchema } from "./rpc-creative-lab.js";
import { TOOL_SURFACE_RPC_EVENTS, TOOL_SURFACE_RPC_METHODS, toolSurfaceInfoSchema, } from "./rpc-tool-surfaces.js";
/** Effort modes accepted over RPC. */
export const EFFORT_MODE_VALUES = ["auto", "low", "balanced", "deep"];
/** Effort tiers accepted over RPC. */
export const EFFORT_TIER_VALUES = ["low", "balanced", "deep"];
/** Preview modes accepted by `requestPreview`. */
export const PREVIEW_MODE_VALUES = ["preview", "compare", "browser", "studio"];
/** Asset kinds accepted by `listAssets`. */
export const ASSET_KIND_VALUES = ["image", "video", "audio", "web", "document"];
/** Asset kinds accepted as filters by `listAssets`. */
export const ASSET_FILTER_VALUES = [...ASSET_KIND_VALUES, "other"];
const effortModeSchema = {
    type: "string",
    enum: [...EFFORT_MODE_VALUES],
};
const stringSchema = { type: "string" };
const roleSchema = {
    type: "object",
    properties: {
        id: stringSchema,
        name: stringSchema,
        mode: stringSchema,
        description: stringSchema,
        model: stringSchema,
        defaultEffort: effortModeSchema,
        disabled: { type: "boolean" },
        promptFile: stringSchema,
        defaultSkills: { type: "array", items: stringSchema },
        variantsByEffort: {
            type: "object",
            additionalProperties: { type: "string" },
        },
    },
    required: ["id"],
    additionalProperties: true,
};
const recentPreviewSchema = {
    type: "object",
    properties: {
        path: stringSchema,
        mode: stringSchema,
        compareWith: stringSchema,
        requestedAt: stringSchema,
    },
    required: ["path"],
    additionalProperties: true,
};
const assetSchema = {
    type: "object",
    properties: {
        path: stringSchema,
        absolutePath: stringSchema,
        kind: { type: "string", enum: [...ASSET_KIND_VALUES] },
        sizeBytes: { type: "number" },
        modifiedAt: stringSchema,
        companionPreview: stringSchema,
        assetRole: { type: "string", enum: ["master", "export", "brand"] },
        directory: stringSchema,
        project: stringSchema,
        sourceMaster: stringSchema,
        sourceNewer: { type: "boolean" },
    },
    required: ["path", "kind"],
    additionalProperties: true,
};
const projectSummarySchema = {
    type: "object",
    properties: {
        id: stringSchema,
        path: stringSchema,
        hasBrief: { type: "boolean" },
        assetCount: { type: "number" },
        modifiedAt: stringSchema,
    },
    required: ["id", "path", "hasBrief", "assetCount"],
    additionalProperties: false,
};
const workerDetailSchema = {
    type: "object",
    properties: {
        id: stringSchema,
        roleId: stringSchema,
        label: stringSchema,
        status: stringSchema,
        childSessionID: stringSchema,
        startedAt: stringSchema,
        taskSummary: stringSchema,
        endedAt: stringSchema,
        durationMs: { type: "number" },
        model: stringSchema,
        variant: stringSchema,
        effort: stringSchema,
        parentId: stringSchema,
        phase: stringSchema,
        health: stringSchema,
        stallReason: stringSchema,
        reasoningChars: { type: "number" },
        outputChars: { type: "number" },
        toolCount: { type: "number" },
        lastTool: stringSchema,
        lastEventAt: stringSchema,
        failureClass: stringSchema,
        seatLabel: stringSchema,
        seatRound: stringSchema,
        seatLens: stringSchema,
        resultExcerpt: { type: "string", maxLength: 2000 },
    },
    required: ["id", "roleId", "label", "status"],
    additionalProperties: false,
};
const activitySchema = {
    type: "object",
    properties: {
        id: stringSchema,
        kind: {
            type: "string",
            enum: ["delegation", "preview", "export", "effort", "tool", "qa"],
        },
        label: stringSchema,
        path: stringSchema,
        roleId: stringSchema,
        workerId: stringSchema,
        status: stringSchema,
        failureClass: stringSchema,
        timestamp: stringSchema,
    },
    required: ["id", "kind", "label", "timestamp"],
    additionalProperties: false,
};
const brandSummarySchema = {
    type: "object",
    properties: {
        hasKit: { type: "boolean" },
        hasVoice: { type: "boolean" },
        kitPath: stringSchema,
        voicePath: stringSchema,
        hasProfile: { type: "boolean" },
        profilePath: stringSchema,
        brandName: stringSchema,
        colors: { type: "array", items: stringSchema },
    },
    required: ["hasKit", "hasVoice"],
    additionalProperties: false,
};
const toolHealthSchema = {
    type: "object",
    properties: {
        checkedAt: stringSchema,
        stale: { type: "boolean" },
        configLoaded: { type: "number" },
        assetDirCount: { type: "number" },
        mcpServers: {
            type: "array",
            items: {
                type: "object",
                properties: { name: stringSchema, status: stringSchema },
                required: ["name", "status"],
                additionalProperties: false,
            },
        },
    },
    required: ["checkedAt", "configLoaded", "assetDirCount"],
    additionalProperties: false,
};
/**
 * Pure JSON-Schema RPC contract for the oc-studio plugin. It carries no
 * runtime behavior; server handlers are registered against this definition
 * with `ctx.rpc.register(OcStudioRpc, handlers)`.
 */
export const OcStudioRpc = Rpc.define({
    id: "oc-studio",
    methods: {
        getState: {
            input: {
                type: "object",
                properties: {
                    sessionID: { type: "string", minLength: 1 },
                    refresh: { type: "boolean" },
                    projectSlug: { type: "string", maxLength: 256 },
                },
                required: ["sessionID"],
                additionalProperties: false,
            },
            output: {
                type: "object",
                properties: {
                    effortMode: effortModeSchema,
                    resolvedDirectorVariant: stringSchema,
                    directorId: stringSchema,
                    configPaths: {
                        type: "object",
                        properties: {
                            global: stringSchema,
                            project: stringSchema,
                            loaded: { type: "array", items: stringSchema },
                        },
                        required: ["global", "loaded"],
                        additionalProperties: false,
                    },
                    roles: { type: "array", items: roleSchema },
                    activeWorkers: { type: "array", items: stringSchema },
                    recentPreviews: { type: "array", items: recentPreviewSchema },
                    workerDetails: { type: "array", items: workerDetailSchema },
                    workerHistory: { type: "array", items: workerDetailSchema },
                    activity: { type: "array", items: activitySchema },
                    brandSummary: brandSummarySchema,
                    toolHealth: toolHealthSchema,
                    toolSurfaces: { type: "array", items: toolSurfaceInfoSchema },
                    projects: { type: "array", items: projectSummarySchema },
                    sharedLibraryDir: stringSchema,
                    creativeLabDecision: creativeLabDecisionSchema,
                },
                required: [
                    "effortMode",
                    "directorId",
                    "configPaths",
                    "roles",
                    "activeWorkers",
                    "recentPreviews",
                ],
                additionalProperties: false,
            },
        },
        setEffort: {
            input: {
                type: "object",
                properties: {
                    sessionID: { type: "string", minLength: 1 },
                    mode: effortModeSchema,
                },
                required: ["sessionID", "mode"],
                additionalProperties: false,
            },
            output: {
                type: "object",
                properties: {
                    effortMode: effortModeSchema,
                    resolvedDirectorVariant: stringSchema,
                    appliedModel: stringSchema,
                    warning: stringSchema,
                },
                required: ["effortMode"],
                additionalProperties: false,
            },
        },
        listAssets: {
            input: {
                type: "object",
                properties: {
                    sessionID: stringSchema,
                    kind: { type: "string", enum: [...ASSET_FILTER_VALUES] },
                    limit: { type: "integer", minimum: 0, maximum: 100 },
                    project: stringSchema,
                    refresh: { type: "boolean" },
                },
                additionalProperties: false,
            },
            output: {
                type: "object",
                properties: {
                    workspaceRoot: stringSchema,
                    assets: { type: "array", items: assetSchema },
                    totalCount: { type: "number" },
                    truncated: { type: "boolean" },
                },
                required: ["workspaceRoot", "assets", "totalCount"],
                additionalProperties: false,
            },
        },
        requestPreview: {
            input: {
                type: "object",
                properties: {
                    sessionID: { type: "string", minLength: 1 },
                    path: { type: "string", minLength: 1 },
                    mode: { type: "string", enum: [...PREVIEW_MODE_VALUES] },
                    compareWith: stringSchema,
                },
                required: ["sessionID", "path", "mode"],
                additionalProperties: false,
            },
            output: {
                type: "object",
                properties: {
                    ok: { type: "boolean" },
                    normalizedPath: stringSchema,
                    compareWithPath: stringSchema,
                    error: stringSchema,
                },
                required: ["ok", "normalizedPath"],
                additionalProperties: false,
            },
        },
        ...TOOL_SURFACE_RPC_METHODS,
    },
    events: {
        "state.updated": {
            schema: {
                type: "object",
                properties: {
                    sessionID: stringSchema,
                    effortMode: effortModeSchema,
                    resolvedDirectorVariant: stringSchema,
                    directorId: stringSchema,
                },
                required: ["sessionID", "effortMode"],
                additionalProperties: true,
            },
        },
        "preview.requested": {
            schema: {
                type: "object",
                properties: {
                    sessionID: stringSchema,
                    path: stringSchema,
                    mode: { type: "string", enum: [...PREVIEW_MODE_VALUES] },
                    compareWith: stringSchema,
                },
                required: ["sessionID", "path", "mode"],
                additionalProperties: true,
            },
        },
        ...TOOL_SURFACE_RPC_EVENTS,
    },
});
/** RPC definition identifier. */
export const OcStudioRpcId = OcStudioRpc.id;
//# sourceMappingURL=rpc.js.map