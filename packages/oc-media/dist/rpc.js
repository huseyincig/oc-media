import { Rpc } from "@opencode/plugin/rpc";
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
    },
    required: ["path", "kind"],
    additionalProperties: true,
};
/**
 * Pure JSON-Schema RPC contract for the oc-media plugin. It carries no
 * runtime behavior; server handlers are registered against this definition
 * with `ctx.rpc.register(OcMediaRpc, handlers)`.
 */
export const OcMediaRpc = Rpc.define({
    id: "oc-media",
    methods: {
        getState: {
            input: {
                type: "object",
                properties: {
                    sessionID: { type: "string", minLength: 1 },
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
                },
                additionalProperties: false,
            },
            output: {
                type: "object",
                properties: {
                    workspaceRoot: stringSchema,
                    assets: { type: "array", items: assetSchema },
                },
                required: ["workspaceRoot", "assets"],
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
    },
});
/** RPC definition identifier. */
export const OcMediaRpcId = OcMediaRpc.id;
//# sourceMappingURL=rpc.js.map