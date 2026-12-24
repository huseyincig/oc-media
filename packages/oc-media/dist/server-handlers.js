import { existsSync, statSync } from "node:fs";
import { applyEffortMode } from "./commands.js";
import { isEffortMode } from "./config.js";
import { ASSET_FILTER_VALUES, PREVIEW_MODE_VALUES } from "./rpc.js";
import { isHttpUrl, resolveSessionWorkspaceRoot } from "./session-workspace.js";
import { resolveDirectorVariant, roleSummaries } from "./server-state.js";
import { listWorkspaceAssets, resolveWorkspacePath } from "./workspace-assets.js";
function isRecord(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}
function textOf(value) {
    return typeof value === "string" ? value : "";
}
function previewFileError(filePath) {
    try {
        if (!existsSync(filePath))
            return "Preview file does not exist.";
        if (!statSync(filePath).isFile())
            return "Preview path is not a file.";
    }
    catch {
        return "Preview file could not be inspected.";
    }
    return undefined;
}
/**
 * Builds the RPC handler surface for the oc-media contract. Handlers are
 * session-scoped, validate input before mutating persisted state, and record
 * recent previews only after workspace containment checks succeed.
 */
export function createServerHandlers(options) {
    const { ctx, config, loaded, effortState, getModelCatalog, workspaceDir, emitState } = options;
    const commandCtx = ctx;
    const getState = async (input) => {
        const sessionID = isRecord(input) ? textOf(input.sessionID) : "";
        const effortMode = await effortState.getEffort(sessionID);
        const variant = await resolveDirectorVariant(ctx, config, effortState, getModelCatalog, sessionID);
        return {
            effortMode,
            ...(variant ? { resolvedDirectorVariant: variant } : {}),
            directorId: config.global.directorId,
            configPaths: {
                global: loaded.configPaths.global,
                ...(loaded.configPaths.project ? { project: loaded.configPaths.project } : {}),
                loaded: [...loaded.configPaths.loaded],
            },
            roles: roleSummaries(config),
            activeWorkers: effortState.getActiveWorkers(sessionID),
            recentPreviews: effortState.getRecentPreviews(sessionID).map((preview) => ({
                path: preview.path,
                ...(preview.mode ? { mode: preview.mode } : {}),
                ...(preview.compareWith ? { compareWith: preview.compareWith } : {}),
                requestedAt: preview.requestedAt,
            })),
        };
    };
    const setEffort = async (input) => {
        const record = isRecord(input) ? input : {};
        const sessionID = textOf(record.sessionID);
        const rawMode = textOf(record.mode);
        if (!isEffortMode(rawMode)) {
            throw new TypeError(`Invalid effort mode: ${rawMode || "(empty)"}`);
        }
        const result = await applyEffortMode({ ctx: commandCtx, config, effortState, getModelCatalog }, sessionID, rawMode);
        await emitState(sessionID);
        const variant = await resolveDirectorVariant(ctx, config, effortState, getModelCatalog, sessionID);
        return {
            effortMode: result.effortMode,
            ...(variant ? { resolvedDirectorVariant: variant } : {}),
            ...(result.appliedModel ? { appliedModel: result.appliedModel } : {}),
            ...(result.warning ? { warning: result.warning } : {}),
        };
    };
    const listAssets = async (input) => {
        const record = isRecord(input) ? input : {};
        const sessionID = textOf(record.sessionID);
        const sessionWorkspace = await resolveSessionWorkspaceRoot(ctx, sessionID, workspaceDir);
        const rawKind = textOf(record.kind);
        const kind = ASSET_FILTER_VALUES.includes(rawKind)
            ? rawKind
            : undefined;
        const rawLimit = record.limit;
        const limit = typeof rawLimit === "number" && Number.isFinite(rawLimit)
            ? Math.max(0, Math.min(100, Math.floor(rawLimit)))
            : 100;
        const assets = listWorkspaceAssets(sessionWorkspace, config.global.assetDirs, kind, limit);
        return {
            workspaceRoot: sessionWorkspace,
            assets: assets.map((asset) => ({
                path: asset.path,
                absolutePath: asset.absolutePath,
                kind: asset.kind,
                sizeBytes: asset.sizeBytes,
                ...(asset.modifiedAt ? { modifiedAt: asset.modifiedAt } : {}),
            })),
        };
    };
    const requestPreview = async (input) => {
        const record = isRecord(input) ? input : {};
        const sessionID = textOf(record.sessionID);
        const rawPath = textOf(record.path);
        const rawMode = textOf(record.mode);
        const mode = PREVIEW_MODE_VALUES.includes(rawMode)
            ? rawMode
            : undefined;
        if (!mode) {
            return {
                ok: false,
                normalizedPath: rawPath,
                error: "Unsupported preview mode.",
            };
        }
        const rawCompare = typeof record.compareWith === "string" ? record.compareWith : undefined;
        const sessionWorkspace = await resolveSessionWorkspaceRoot(ctx, sessionID, workspaceDir);
        const normalizedPath = isHttpUrl(rawPath)
            ? rawPath
            : resolveWorkspacePath(sessionWorkspace, rawPath);
        if (normalizedPath === undefined) {
            return {
                ok: false,
                normalizedPath: rawPath,
                error: "Path is outside the workspace.",
            };
        }
        if (!isHttpUrl(normalizedPath)) {
            const error = previewFileError(normalizedPath);
            if (error)
                return { ok: false, normalizedPath, error };
        }
        let compareWithPath;
        if (rawCompare !== undefined && rawCompare.trim().length > 0) {
            compareWithPath = isHttpUrl(rawCompare)
                ? rawCompare
                : resolveWorkspacePath(sessionWorkspace, rawCompare);
            if (compareWithPath === undefined) {
                return {
                    ok: false,
                    normalizedPath,
                    error: "compareWith path is outside the workspace.",
                };
            }
            if (!isHttpUrl(compareWithPath)) {
                const error = previewFileError(compareWithPath);
                if (error) {
                    return {
                        ok: false,
                        normalizedPath,
                        error: `compareWith: ${error}`,
                    };
                }
            }
        }
        effortState.addRecentPreview(sessionID, {
            path: normalizedPath,
            mode,
            ...(compareWithPath ? { compareWith: compareWithPath } : {}),
        });
        try {
            await options.emitPreview({
                sessionID,
                path: normalizedPath,
                mode,
                ...(compareWithPath ? { compareWith: compareWithPath } : {}),
            });
        }
        catch {
            // Preview recording already succeeded; emission is best-effort.
        }
        return {
            ok: true,
            normalizedPath,
            ...(compareWithPath ? { compareWithPath } : {}),
        };
    };
    return { getState, setEffort, listAssets, requestPreview };
}
//# sourceMappingURL=server-handlers.js.map