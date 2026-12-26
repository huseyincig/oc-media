import { closeSync, existsSync, fstatSync, openSync, readSync, statSync } from "node:fs";
import { applyEffortMode } from "./commands.js";
import { listWorkspaceProjects, resolveSharedLibraryDir } from "./client-workspace.js";
import { isEffortMode } from "./config.js";
import { normalizeMcpEntries } from "./doctor/doctor-probes-env.js";
import { ASSET_FILTER_VALUES, PREVIEW_MODE_VALUES } from "./rpc.js";
import { isHttpUrl, resolveRootSessionId, resolveSessionWorkspaceRoot } from "./session-workspace.js";
import { resolveDirectorVariant, roleSummaries } from "./server-state.js";
import { createToolSurfaceManager } from "./tool-surfaces.js";
import { listWorkspaceAssetsListing, resolveWorkspacePath } from "./workspace-assets.js";
function isRecord(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}
function textOf(value) {
    return typeof value === "string" ? value : "";
}
function errorText(error) {
    return error instanceof Error ? error.message : String(error);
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
const MAX_BRAND_KIT_BYTES = 64 * 1024;
const BRAND_KIT_PATH = "brand/brand-kit.json";
const BRAND_VOICE_PATH = "brand/brand-voice.md";
const BRAND_PROFILE_PATH = "brand/profile.md";
const TOOL_HEALTH_TTL_MS = 300_000;
const TOOL_HEALTH_TRANSIENT_TTL_MS = 3_000;
const CONNECTED_MCP_STATUS = /^(connected|ready|ok|active|online|running|healthy)$/i;
const WORKSPACE_SCAN_TTL_MS = 1_500;
const MCP_LIST_TIMEOUT_MS = 1_500;
const toolHealthTtlMs = (v) => !v.mcpServers || v.mcpServers.length === 0 || v.mcpServers.some((s) => !CONNECTED_MCP_STATUS.test(s.status.trim()))
    ? TOOL_HEALTH_TRANSIENT_TTL_MS : TOOL_HEALTH_TTL_MS;
const BRAND_COLOR_PATTERN = /^(?:#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})|(?:rgba?|hsla?)\([0-9.,%\s/]+\))$/i;
const NAMED_COLORS = new Set("black white red green blue yellow orange purple pink gray grey brown cyan magenta navy teal lime gold silver maroon olive aqua fuchsia".split(" "));
function workspaceFile(workspaceDir, relativePath) {
    const resolved = resolveWorkspacePath(workspaceDir, relativePath);
    if (resolved === undefined)
        return undefined;
    try {
        return statSync(resolved).isFile() ? resolved : undefined;
    }
    catch {
        return undefined;
    }
}
function readCappedText(filePath, maxBytes) {
    let fd;
    try {
        fd = openSync(filePath, "r");
        const stat = fstatSync(fd);
        if (!stat.isFile() || stat.size > maxBytes)
            return undefined;
        const buffer = Buffer.alloc(stat.size);
        let offset = 0;
        while (offset < buffer.length) {
            const bytes = readSync(fd, buffer, offset, buffer.length - offset, null);
            if (bytes <= 0)
                break;
            offset += bytes;
        }
        return buffer.subarray(0, offset).toString("utf8");
    }
    catch {
        return undefined;
    }
    finally {
        if (fd !== undefined) {
            try {
                closeSync(fd);
            }
            catch { /* Best-effort close only. */ }
        }
    }
}
function collectBrandColors(value, output, seen, depth = 0) {
    if (output.length >= 6 || depth > 4)
        return;
    if (typeof value === "string") {
        const candidate = value.trim();
        if (candidate.length > 0 && candidate.length <= 40 &&
            (BRAND_COLOR_PATTERN.test(candidate) || NAMED_COLORS.has(candidate.toLowerCase())) &&
            !seen.has(candidate)) {
            seen.add(candidate);
            output.push(candidate);
        }
        return;
    }
    if (Array.isArray(value)) {
        for (const item of value)
            collectBrandColors(item, output, seen, depth + 1);
        return;
    }
    if (!isRecord(value))
        return;
    const keys = ["hex", "value", "color"];
    if (keys.some((key) => key in value)) {
        for (const key of keys)
            collectBrandColors(value[key], output, seen, depth + 1);
        return;
    }
    for (const item of Object.values(value))
        collectBrandColors(item, output, seen, depth + 1);
}
function brandSummaryFor(workspaceDir) {
    const summary = { hasKit: false, hasVoice: false };
    if (workspaceFile(workspaceDir, BRAND_PROFILE_PATH)) {
        summary.hasProfile = true;
        summary.profilePath = BRAND_PROFILE_PATH;
    }
    if (workspaceFile(workspaceDir, BRAND_VOICE_PATH)) {
        summary.hasVoice = true;
        summary.voicePath = BRAND_VOICE_PATH;
    }
    const kitPath = workspaceFile(workspaceDir, BRAND_KIT_PATH);
    if (!kitPath)
        return summary;
    summary.hasKit = true;
    summary.kitPath = BRAND_KIT_PATH;
    const text = readCappedText(kitPath, MAX_BRAND_KIT_BYTES);
    if (text === undefined)
        return summary;
    try {
        const parsed = JSON.parse(text);
        if (!isRecord(parsed))
            return summary;
        const name = [parsed.client, parsed.name, parsed.brandName].find((entry) => typeof entry === "string" && entry.trim().length > 0);
        if (name !== undefined)
            summary.brandName = name.trim();
        const colors = [];
        const seen = new Set();
        for (const key of ["colors", "palette", "colorPalette"]) {
            collectBrandColors(parsed[key], colors, seen);
            if (colors.length >= 6)
                break;
        }
        if (colors.length > 0)
            summary.colors = colors;
    }
    catch {
        // Invalid or oversized brand kits degrade to a presence-only summary.
    }
    return summary;
}
function withTimeout(promise, ms) {
    let timer;
    return Promise.race([
        promise,
        new Promise((_, reject) => {
            timer = setTimeout(() => reject(new Error("Tool health check timed out.")), ms);
            timer.unref?.();
        }),
    ]).finally(() => {
        if (timer !== undefined)
            clearTimeout(timer);
    });
}
/**
 * Builds the RPC handler surface for the oc-studio contract. Handlers are
 * session-scoped, validate input before mutating persisted state, and record
 * recent previews only after workspace containment checks succeed.
 */
export function createServerHandlers(options) {
    const { ctx, effortState, getModelCatalog, workspaceDir, emitState } = options;
    const getConfig = options.getConfig ?? (() => options.config);
    const getLoaded = options.getLoaded ?? (() => options.loaded);
    const commandCtx = ctx;
    const toolSurfaces = options.toolSurfaces ?? createToolSurfaceManager({ workspaceDir });
    let toolHealthCache;
    let toolHealthInFlight;
    let toolHealthGen = 0;
    options.onRegisterToolHealthInvalidator?.(() => { toolHealthGen += 1; toolHealthCache = undefined; toolHealthInFlight = undefined; });
    const projectCache = new Map();
    const assetCache = new Map();
    const lastAssetProject = new Map();
    const clearAssetCacheFor = (root) => {
        for (const [key, entry] of assetCache) {
            if (entry.root === root)
                assetCache.delete(key);
        }
    };
    const cachedProjects = (root, refresh) => {
        if (refresh)
            projectCache.delete(root);
        const cached = projectCache.get(root);
        if (!refresh && cached && Date.now() < cached.expiresAt)
            return cached.value;
        const value = listWorkspaceProjects(root);
        projectCache.set(root, { value, expiresAt: Date.now() + WORKSPACE_SCAN_TTL_MS });
        return value;
    };
    const emitToolSurface = async (data) => {
        try {
            await options.emitToolSurfaceUpdated?.(data);
        }
        catch {
            // Tool-surface emission is observability only and must not fail RPC calls.
        }
    };
    const computeToolHealth = async () => {
        let mcpServers;
        const mcpDomain = ctx.mcp;
        if (mcpDomain && typeof mcpDomain.list === "function") {
            try {
                const raw = await withTimeout(Promise.resolve().then(() => mcpDomain.list()), MCP_LIST_TIMEOUT_MS);
                mcpServers = normalizeMcpEntries(raw).map(({ name, status }) => ({ name, status }));
            }
            catch {
                // Live MCP status is optional; omit it on failure or timeout.
            }
        }
        const config = getConfig();
        const loaded = getLoaded();
        const configLoaded = Array.isArray(loaded.configPaths?.loaded)
            ? loaded.configPaths.loaded.length
            : Array.isArray(loaded.loadedPaths) ? loaded.loadedPaths.length : 0;
        const assetDirCount = Array.isArray(config.global?.assetDirs) ? config.global.assetDirs.length : 0;
        return {
            checkedAt: new Date().toISOString(),
            configLoaded,
            assetDirCount,
            ...(mcpServers !== undefined ? { mcpServers } : {}),
        };
    };
    const getToolHealth = async (forceRefresh = false) => {
        if (forceRefresh) {
            toolHealthGen += 1;
            toolHealthCache = undefined;
            toolHealthInFlight = undefined;
        }
        if (toolHealthCache && Date.now() < toolHealthCache.expiresAt)
            return toolHealthCache.value;
        if (toolHealthInFlight)
            return toolHealthInFlight;
        const previous = toolHealthCache?.value;
        const gen = toolHealthGen;
        const pending = (async () => {
            try {
                const value = await computeToolHealth();
                if (gen === toolHealthGen)
                    toolHealthCache = { value, expiresAt: Date.now() + toolHealthTtlMs(value) };
                return value;
            }
            catch {
                return previous ? { ...previous, stale: true } : { checkedAt: new Date().toISOString(), stale: true, configLoaded: 0, assetDirCount: 0 };
            }
            finally {
                if (gen === toolHealthGen)
                    toolHealthInFlight = undefined;
            }
        })();
        toolHealthInFlight = pending;
        return pending;
    };
    const getState = async (input) => {
        const rawSessionID = isRecord(input) ? textOf(input.sessionID) : "";
        const sessionID = await resolveRootSessionId(ctx, rawSessionID);
        const refresh = isRecord(input) && input.refresh === true;
        const toolHealthPromise = getToolHealth(refresh);
        const effortMode = await effortState.getEffort(sessionID);
        const config = getConfig();
        const loaded = getLoaded();
        const variant = await resolveDirectorVariant(ctx, config, effortState, getModelCatalog, sessionID);
        const activeWorkers = effortState.getActiveWorkers(sessionID);
        const recentPreviews = effortState.getRecentPreviews(sessionID);
        const storedDetails = typeof effortState.getWorkerDetails === "function"
            ? effortState.getWorkerDetails(sessionID) : [];
        const storedActivity = typeof effortState.getActivity === "function"
            ? effortState.getActivity(sessionID) : [];
        const workerHistory = typeof effortState.getWorkerHistory === "function"
            ? effortState.getWorkerHistory(sessionID) : [];
        const workerDetails = storedDetails.length > 0
            ? storedDetails
            : activeWorkers.map((id) => ({
                id, roleId: id.split(":")[0] || id, label: id.split(":")[0] || id, status: "running",
            }));
        const activity = storedActivity.length > 0
            ? storedActivity
            : recentPreviews.map((preview, index) => ({
                id: `preview-${index}-${preview.requestedAt}`,
                kind: "preview",
                label: `Preview requested: ${preview.path}`,
                path: preview.path,
                ...(preview.mode ? { status: preview.mode } : {}),
                timestamp: preview.requestedAt,
            }));
        const sessionWorkspace = await resolveSessionWorkspaceRoot(ctx, rawSessionID || sessionID, workspaceDir);
        if (refresh)
            clearAssetCacheFor(sessionWorkspace);
        const brandSummary = brandSummaryFor(sessionWorkspace);
        const toolHealth = await toolHealthPromise;
        let surfaceList = [];
        try {
            surfaceList = await toolSurfaces.getCachedSurfaces({ sessionID, workspaceDir: sessionWorkspace });
        }
        catch {
            surfaceList = [];
        }
        const projects = cachedProjects(sessionWorkspace, refresh);
        const sharedLibraryDir = resolveSharedLibraryDir(config.global.sharedLibraryDir);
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
            activeWorkers,
            recentPreviews: recentPreviews.map((preview) => ({
                path: preview.path,
                ...(preview.mode ? { mode: preview.mode } : {}),
                ...(preview.compareWith ? { compareWith: preview.compareWith } : {}),
                requestedAt: preview.requestedAt,
            })),
            workerDetails,
            workerHistory,
            activity,
            brandSummary,
            toolHealth,
            toolSurfaces: surfaceList,
            projects,
            ...(sharedLibraryDir !== undefined ? { sharedLibraryDir } : {}),
        };
    };
    const setEffort = async (input) => {
        const record = isRecord(input) ? input : {};
        const sessionID = await resolveRootSessionId(ctx, textOf(record.sessionID));
        const rawMode = textOf(record.mode);
        if (!isEffortMode(rawMode))
            throw new TypeError(`Invalid effort mode: ${rawMode || "(empty)"}`);
        const config = getConfig();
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
        const refresh = record.refresh === true;
        const sessionWorkspace = await resolveSessionWorkspaceRoot(ctx, sessionID, workspaceDir);
        const rawKind = textOf(record.kind);
        const kind = ASSET_FILTER_VALUES.includes(rawKind)
            ? rawKind : undefined;
        const rawLimit = record.limit;
        const limit = typeof rawLimit === "number" && Number.isFinite(rawLimit)
            ? Math.max(0, Math.min(100, Math.floor(rawLimit))) : 100;
        const project = typeof record.project === "string" ? record.project : undefined;
        const projectKey = project ?? "";
        if (lastAssetProject.get(sessionWorkspace) !== projectKey) {
            clearAssetCacheFor(sessionWorkspace);
            lastAssetProject.set(sessionWorkspace, projectKey);
        }
        if (refresh) {
            clearAssetCacheFor(sessionWorkspace);
            projectCache.delete(sessionWorkspace);
        }
        const cacheKey = JSON.stringify([sessionWorkspace, kind ?? "", limit, projectKey]);
        const cached = refresh ? undefined : assetCache.get(cacheKey);
        if (cached && Date.now() < cached.expiresAt) {
            return { ...cached.value, assets: cached.value.assets.map((asset) => ({ ...asset })) };
        }
        const listing = listWorkspaceAssetsListing(sessionWorkspace, getConfig().global.assetDirs, kind, limit, project);
        const value = {
            workspaceRoot: sessionWorkspace,
            assets: listing.assets.map((asset) => ({
                path: asset.path,
                absolutePath: asset.absolutePath,
                kind: asset.kind,
                sizeBytes: asset.sizeBytes,
                ...(asset.modifiedAt ? { modifiedAt: asset.modifiedAt } : {}),
                ...(asset.companionPreview ? { companionPreview: asset.companionPreview } : {}),
                ...(asset.assetRole ? { assetRole: asset.assetRole } : {}),
                ...(asset.directory ? { directory: asset.directory } : {}),
                ...(asset.project ? { project: asset.project } : {}),
            })),
            totalCount: listing.totalCount,
            truncated: listing.truncated,
        };
        assetCache.set(cacheKey, { root: sessionWorkspace, value, expiresAt: Date.now() + WORKSPACE_SCAN_TTL_MS });
        return { ...value, assets: value.assets.map((asset) => ({ ...asset })) };
    };
    const requestPreview = async (input) => {
        const record = isRecord(input) ? input : {};
        const rawSessionID = textOf(record.sessionID);
        const sessionID = await resolveRootSessionId(ctx, rawSessionID);
        const rawPath = textOf(record.path);
        const rawMode = textOf(record.mode);
        const mode = PREVIEW_MODE_VALUES.includes(rawMode) ? rawMode : undefined;
        if (!mode)
            return { ok: false, normalizedPath: rawPath, error: "Unsupported preview mode." };
        const rawCompare = typeof record.compareWith === "string" ? record.compareWith : undefined;
        const sessionWorkspace = await resolveSessionWorkspaceRoot(ctx, rawSessionID || sessionID, workspaceDir);
        const normalizedPath = isHttpUrl(rawPath) ? rawPath : resolveWorkspacePath(sessionWorkspace, rawPath);
        if (normalizedPath === undefined) {
            return { ok: false, normalizedPath: rawPath, error: "Path is outside the workspace." };
        }
        if (!isHttpUrl(normalizedPath)) {
            const error = previewFileError(normalizedPath);
            if (error)
                return { ok: false, normalizedPath, error };
        }
        let compareWithPath;
        if (rawCompare !== undefined && rawCompare.trim().length > 0) {
            compareWithPath = isHttpUrl(rawCompare) ? rawCompare : resolveWorkspacePath(sessionWorkspace, rawCompare);
            if (compareWithPath === undefined) {
                return { ok: false, normalizedPath, error: "compareWith path is outside the workspace." };
            }
            if (!isHttpUrl(compareWithPath)) {
                const error = previewFileError(compareWithPath);
                if (error)
                    return { ok: false, normalizedPath, error: `compareWith: ${error}` };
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
        return { ok: true, normalizedPath, ...(compareWithPath ? { compareWithPath } : {}) };
    };
    const listToolSurfaces = async (input) => {
        const record = isRecord(input) ? input : {};
        const sessionID = textOf(record.sessionID);
        const project = typeof record.project === "string" ? record.project : undefined;
        const sessionWorkspace = await resolveSessionWorkspaceRoot(ctx, sessionID, workspaceDir);
        try {
            const surfaces = await toolSurfaces.list({
                sessionID,
                workspaceDir: sessionWorkspace,
                ...(project !== undefined ? { project } : {}),
            });
            return { surfaces };
        }
        catch {
            return { surfaces: [] };
        }
    };
    const launchToolSurface = async (input) => {
        const record = isRecord(input) ? input : {};
        const sessionID = textOf(record.sessionID);
        const toolId = textOf(record.toolId);
        const project = typeof record.project === "string" ? record.project : undefined;
        const path = typeof record.path === "string" ? record.path : undefined;
        if (toolId !== "hyperframes" && toolId !== "makemyclip") {
            return { ok: false, error: `Unsupported tool surface: ${toolId || "(empty)"}.` };
        }
        const sessionWorkspace = await resolveSessionWorkspaceRoot(ctx, sessionID, workspaceDir);
        try {
            const result = await toolSurfaces.launch({
                sessionID,
                toolId,
                workspaceDir: sessionWorkspace,
                ...(project !== undefined ? { project } : {}),
                ...(path !== undefined ? { path } : {}),
            });
            if (result.surface) {
                await emitToolSurface({
                    sessionID,
                    toolId: result.surface.id,
                    status: result.surface.status,
                    ...(result.surface.url ? { url: result.surface.url } : {}),
                });
            }
            return result;
        }
        catch (error) {
            return { ok: false, error: errorText(error) };
        }
    };
    const stopToolSurface = async (input) => {
        const record = isRecord(input) ? input : {};
        const sessionID = textOf(record.sessionID);
        const toolId = textOf(record.toolId);
        const project = typeof record.project === "string" ? record.project : undefined;
        if (toolId !== "hyperframes" && toolId !== "makemyclip") {
            return { ok: false, stopped: false, error: `Unsupported tool surface: ${toolId || "(empty)"}.` };
        }
        const sessionWorkspace = await resolveSessionWorkspaceRoot(ctx, sessionID, workspaceDir);
        try {
            const result = await toolSurfaces.stop({
                sessionID,
                toolId,
                workspaceDir: sessionWorkspace,
                ...(project !== undefined ? { project } : {}),
            });
            if (result.stopped)
                await emitToolSurface({ sessionID, toolId, status: "stopped" });
            return result;
        }
        catch (error) {
            return { ok: false, stopped: false, error: errorText(error) };
        }
    };
    const readToolContext = async (input) => {
        const record = isRecord(input) ? input : {};
        const sessionID = textOf(record.sessionID);
        const toolId = textOf(record.toolId);
        const project = typeof record.project === "string" ? record.project : undefined;
        if (toolId !== "hyperframes")
            return { ok: false, error: "Only HyperFrames supports context reading." };
        const sessionWorkspace = await resolveSessionWorkspaceRoot(ctx, sessionID, workspaceDir);
        try {
            return await toolSurfaces.readContext({
                sessionID,
                toolId: "hyperframes",
                workspaceDir: sessionWorkspace,
                ...(project !== undefined ? { project } : {}),
            });
        }
        catch (error) {
            return { ok: false, error: errorText(error) };
        }
    };
    return {
        getState,
        setEffort,
        listAssets,
        requestPreview,
        listToolSurfaces,
        launchToolSurface,
        stopToolSurface,
        readToolContext,
    };
}
//# sourceMappingURL=server-handlers.js.map