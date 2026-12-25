/** Document lifecycle, bridge setup and inspection MCP tools for oc-krita with offline KRA fallbacks. */
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, readFileSync, statSync, unlinkSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { KRITA_CANVAS_PRESETS, KRITA_PRESET_ALIASES } from "./types.js";
import { buildKritaInstallGuidance } from "./krita-discovery.js";
import { checkGlyphCoverage, discoverSystemFonts, NAMED_GLYPH_SETS } from "./fonts-cmap.js";
import { extractKraMergedPreview, inspectKraFile } from "./kra-inspect.js";
import { errorMessage } from "./mcp-stdio.js";
import { inspectPngBuffer, inspectPngFile, MAX_HEIGHT, MAX_PIXELS, MAX_WIDTH } from "./png-inspect.js";
import { resolveWorkspacePath } from "./session-store.js";
import { argBool, argNumber, argString, auditDocumentFonts, BRIDGE_SETUP_HINT, bridgeNotRunningMessage, bridgeStatus, callBridgeChecked, describeSnapshot, getRuntimeBridge, GLYPH_SET_NAMES, jsonResult, mergeGlyphTarget, parseGlyphSet, reqString, requireKritaBinary, requireRunningBridge, syncLiveDocumentToWorkingCopy, throwIfAborted, toPosix, } from "./tools-runtime.js";
export { argBool, argNumber, argString, BRIDGE_SETUP_HINT, bridgeStatus, callBridgeChecked, callLiveBridge, describeSnapshot, findInstalledFont, getRuntimeBridge, jsonResult, longGermanCompounds, mergeGlyphTarget, parseGlyphSet, persistBridgeWorkingCopy, reqString, requireKritaBinary, requireRunningBridge, throwIfAborted, toPosix, } from "./tools-runtime.js";
const PRESET_NAMES = [...Object.keys(KRITA_CANVAS_PRESETS), ...Object.keys(KRITA_PRESET_ALIASES), "custom"];
const COLOR_DEPTHS = ["U8", "U16", "F16", "F32"];
const OPEN_EXTENSIONS = new Set([".kra", ".png", ".jpg", ".jpeg", ".psd", ".ora"]);
let tempSequence = 0;
function snapshotMatch(snapshots, reference) {
    const needle = reference.trim(), lower = needle.toLowerCase();
    if (lower === "latest") {
        const latest = [...snapshots].sort((a, b) => a.number - b.number).pop();
        if (!latest)
            throw new Error("No snapshots available for diff.");
        return latest;
    }
    const match = snapshots.find((snapshot) => snapshot.id === needle || snapshot.fileName === needle || String(snapshot.number) === needle || `snapshot-${snapshot.id}` === lower || `snapshot-${snapshot.number}` === lower);
    if (!match)
        throw new Error(`Snapshot not found: ${reference}`);
    return match;
}
/** Build the eight document tools bound to one runtime. */
export function createDocTools(runtime) {
    const status = { name: "krita_status", description: "Probe local Krita 5.x binary/version/platform/supported, install guidance, bridge plugin/discovery/live status, and optionally system fonts with cmap coverage.",
        inputSchema: { type: "object", properties: { refresh: { type: "boolean" }, includeFonts: { type: "boolean" }, fontQuery: { type: "string" }, glyphSet: { type: "string", enum: GLYPH_SET_NAMES }, checkText: { type: "string" } } },
        async handler(args, context) {
            const refresh = argBool(args, "refresh") === true;
            throwIfAborted(context?.signal);
            const info = await runtime.resolveBinary(refresh), bridge = await bridgeStatus(runtime, context?.signal);
            throwIfAborted(context?.signal);
            const platform = info?.platform ?? process.platform, glyphSet = parseGlyphSet(argString(args, "glyphSet")), checkText = argString(args, "checkText");
            const query = (argString(args, "fontQuery") ?? "").trim().toLowerCase(), wantFonts = argBool(args, "includeFonts") === true || query.length > 0 || glyphSet !== undefined || checkText !== undefined;
            const payload = {
                installed: info !== null, available: info !== null && info.supported === true, supported: info?.supported === true,
                binary: info, platform, bridge,
                autoLaunchBridge: Boolean(runtime.backgroundBridge?.enabled && info?.supported && bridge?.installed && bridge?.enabledInKritaRc),
                backgroundBridgeActive: Boolean(runtime.backgroundBridge?.isManagedRunning()),
            };
            if (info)
                Object.assign(payload, { cliPath: info.executablePath, executablePath: info.executablePath, version: info.version, versionParts: info.versionParts, source: info.source, rawVersion: info.rawVersion });
            if (!info || !info.supported)
                payload.installGuidance = buildKritaInstallGuidance(platform, info?.version);
            else if (bridge && !bridge.installed)
                payload.bridgeSetupHint = BRIDGE_SETUP_HINT;
            if (wantFonts) {
                const all = discoverSystemFonts(runtime.fontDirs ?? [], { forceRefresh: refresh === true }), text = checkText ?? (glyphSet ? NAMED_GLYPH_SETS[glyphSet] : ""), wantsCheck = checkText !== undefined || glyphSet !== undefined;
                const matched = query ? all.filter((font) => [font.family, font.subfamily, font.fullName, font.postScriptName, font.fileName, font.path].some((value) => typeof value === "string" && value.toLowerCase().includes(query))) : all;
                const fonts = matched.map((font) => {
                    const entry = { family: font.family, subfamily: font.subfamily, fullName: font.fullName, postScriptName: font.postScriptName, path: font.path, filePath: font.filePath, fileName: font.fileName, format: font.format, glyphCount: font.glyphCount, sizeBytes: font.sizeBytes };
                    if (font.error)
                        entry.error = font.error;
                    if (wantsCheck) {
                        const result = checkGlyphCoverage(font, mergeGlyphTarget(glyphSet, text));
                        entry.glyphCheck = result;
                        entry.missing = result.missing;
                        entry.complete = result.complete;
                    }
                    return entry;
                });
                const families = [...new Set(matched.map((font) => font.family).filter((name) => typeof name === "string" && name.length > 0))].sort();
                payload.fonts = fonts;
                payload.fontFamilies = families;
                payload.fontCount = fonts.length;
                payload.totalFontFiles = all.length;
                if (wantsCheck)
                    payload.glyphCheck = { glyphSet: glyphSet ?? null, text, matchedFonts: fonts.length, completeFonts: fonts.filter((entry) => entry.complete === true).length, incompleteFonts: fonts.filter((entry) => entry.complete === false).length };
            }
            return jsonResult(payload);
        } };
    const bridgeSetup = { name: "krita_bridge_setup", description: "Inspect, install and enable, or uninstall the bundled authenticated oc_krita_bridge PyKrita plugin. install and uninstall require explicit confirmInstall: true after user approval.",
        inputSchema: { type: "object", properties: { action: { type: "string", enum: ["status", "install", "uninstall"] }, confirmInstall: { type: "boolean" } }, required: ["action"] },
        async handler(args, context) {
            const action = reqString(args, "action");
            if (!["status", "install", "uninstall"].includes(action))
                throw new Error(`Unsupported krita_bridge_setup action: ${action}. Use status, install or uninstall.`);
            const client = getRuntimeBridge(runtime);
            if (action === "status")
                return jsonResult({ ok: true, action, bridge: await client.status({ ...(context?.signal ? { signal: context.signal } : {}) }) });
            if (argBool(args, "confirmInstall") !== true)
                throw new Error(`krita_bridge_setup action "${action}" modifies Krita plugin files and requires explicit user approval. Re-run with confirmInstall: true only after the user approves.`);
            const result = action === "install" ? await client.install({ confirmInstall: true }) : await client.uninstall({ confirmInstall: true }), bridge = await bridgeStatus(runtime, context?.signal);
            return jsonResult({ ...result, ok: true, action, bridge: bridge ?? result });
        } };
    const create = { name: "doc_create", description: "Create a new editable Krita 5.x .kra session from an exact canvas preset/alias or explicit width/height/DPI/color model/depth/profile/FPS, with semantic layers enabled by default.",
        inputSchema: { type: "object", properties: { preset: { type: "string", enum: PRESET_NAMES }, width: { type: "number" }, height: { type: "number" }, dpi: { type: "number" }, colorModel: { type: "string" }, colorDepth: { type: "string", enum: COLOR_DEPTHS }, colorProfile: { type: "string" }, fps: { type: "number" }, title: { type: "string" }, semanticLayers: { type: "boolean" } } },
        async handler(args, context) {
            throwIfAborted(context?.signal);
            const rawPreset = argString(args, "preset")?.trim().toLowerCase();
            let presetKey, spec;
            if (rawPreset && rawPreset !== "custom") {
                presetKey = KRITA_PRESET_ALIASES[rawPreset] ?? rawPreset;
                spec = KRITA_CANVAS_PRESETS[presetKey];
                if (!spec)
                    throw new Error(`Unknown canvas preset: ${rawPreset}. Use one of ${PRESET_NAMES.join(", ")}.`);
            }
            else if (rawPreset === "custom")
                presetKey = "custom";
            const width = Math.round(argNumber(args, "width") ?? spec?.width ?? 1080), height = Math.round(argNumber(args, "height") ?? spec?.height ?? 1080), dpi = argNumber(args, "dpi") ?? spec?.dpi ?? 72;
            if (!(width > 0) || !(height > 0))
                throw new Error("Canvas width and height must be positive numbers.");
            if (width > MAX_WIDTH || height > MAX_HEIGHT || width * height > MAX_PIXELS)
                throw new Error(`Canvas dimensions ${width}x${height} exceed limits (max ${MAX_WIDTH}x${MAX_HEIGHT} and ${MAX_PIXELS} total pixels).`);
            if (!(dpi > 0))
                throw new Error("Canvas dpi must be a positive number.");
            const colorModel = (argString(args, "colorModel") ?? spec?.colorModel ?? "RGBA").trim() || "RGBA", colorDepth = (argString(args, "colorDepth") ?? spec?.colorDepth ?? "U8").trim();
            if (!COLOR_DEPTHS.includes(colorDepth))
                throw new Error(`Unsupported colorDepth "${colorDepth}". Use ${COLOR_DEPTHS.join(", ")}.`);
            const colorProfile = argString(args, "colorProfile") ?? "", rawFps = argNumber(args, "fps") ?? spec?.fps;
            if (rawFps !== undefined && (!Number.isFinite(rawFps) || rawFps < 1 || rawFps > 120))
                throw new Error("`fps` must be between 1 and 120.");
            const fps = rawFps, semanticLayers = argBool(args, "semanticLayers") ?? true, title = argString(args, "title")?.trim() || spec?.label || "Untitled";
            const { client } = await requireRunningBridge(runtime, context?.signal);
            throwIfAborted(context?.signal);
            const session = runtime.store.createSession({ title });
            const data = await callBridgeChecked(runtime, client, "doc_create", { name: session.workingPath, width, height, dpi, colorModel, colorDepth, colorProfile, ...(fps !== undefined ? { fps } : {}), preset: presetKey ?? "custom", semanticLayers }, context?.signal);
            await callBridgeChecked(runtime, client, "doc_save", { document: session.workingPath, path: session.workingPath }, context?.signal);
            const savedBytes = existsSync(session.workingPath) ? statSync(session.workingPath).size : 0;
            const updated = savedBytes > 0 ? runtime.store.touchSession(session.id) : runtime.store.getSession(session.id);
            return jsonResult({ ok: true, docId: session.id, title, width, height, dpi, colorModel, colorDepth, colorProfile, ...(fps !== undefined ? { fps } : {}), preset: presetKey ?? "custom", semanticLayers, ...(spec ? { safeMarginPx: spec.safeMarginPx, ...(spec.storySafeZone ? { storySafeZone: spec.storySafeZone } : {}) } : {}), workingPath: updated.workingPath, originalPath: updated.originalPath, inspect: data, ...(Array.isArray(data.layers) ? { layers: data.layers } : {}), ...(typeof data.layerCount === "number" ? { layerCount: data.layerCount } : {}) });
        } };
    const open = { name: "doc_open", description: "Open an existing workspace .kra/.png/.jpg/.jpeg/.psd/.ora into a managed session working copy without mutating the original; opens .kra offline for inspection when the bridge is offline.",
        inputSchema: { type: "object", properties: { path: { type: "string" }, filePath: { type: "string" }, title: { type: "string" } }, required: ["path"] },
        async handler(args, context) {
            throwIfAborted(context?.signal);
            const target = argString(args, "path") ?? argString(args, "filePath");
            if (!target)
                throw new Error('Missing required string argument "path".');
            const resolved = resolveWorkspacePath(runtime.workspaceRoot, target), stats = statSync(resolved.absolutePath);
            if (!stats.isFile())
                throw new Error(`Source path is not a regular file: ${resolved.relativePath}`);
            const ext = path.extname(resolved.absolutePath).toLowerCase();
            if (!OPEN_EXTENSIONS.has(ext))
                throw new Error(`Unsupported image format "${ext || "(none)"}". Open .kra, .png, .jpg, .jpeg, .psd or .ora.`);
            const title = argString(args, "title")?.trim() || path.basename(resolved.absolutePath, ext), bridge = await bridgeStatus(runtime, context?.signal), running = bridge?.running === true;
            throwIfAborted(context?.signal);
            if (!running && ext !== ".kra")
                throw new Error(`${bridgeNotRunningMessage(bridge)} Offline mode can only open .kra files; "${ext}" requires the live bridge.`);
            const session = runtime.store.createSession({ title, sourcePath: resolved.relativePath });
            if (!running) {
                throwIfAborted(context?.signal);
                const inspect = inspectKraFile(session.workingPath);
                return jsonResult({ ok: true, ...inspect, inspect, docId: session.id, title, mode: "offline-kra", offline: true, sourcePath: toPosix(resolved.relativePath), workingPath: session.workingPath, originalPath: session.originalPath });
            }
            const client = getRuntimeBridge(runtime);
            let stagedPath;
            try {
                let openTarget = session.workingPath;
                if (ext !== ".kra") {
                    stagedPath = path.join(session.sessionDir, `source${ext}`);
                    copyFileSync(session.workingPath, stagedPath);
                    openTarget = stagedPath;
                }
                const opened = await callBridgeChecked(runtime, client, "doc_open", { path: openTarget, document: openTarget }, context?.signal);
                let savedWorkingCopy;
                if (openTarget !== session.workingPath) {
                    savedWorkingCopy = await callBridgeChecked(runtime, client, "doc_save", { document: openTarget, path: session.workingPath }, context?.signal);
                    throwIfAborted(context?.signal);
                    if (existsSync(session.workingPath) && statSync(session.workingPath).size > 0)
                        runtime.store.touchSession(session.id);
                }
                return jsonResult({ ok: true, ...opened, inspect: opened, ...(savedWorkingCopy ? { savedWorkingCopy } : {}), docId: session.id, title, mode: "bridge", offline: false, sourcePath: toPosix(resolved.relativePath), workingPath: session.workingPath, originalPath: session.originalPath });
            }
            finally {
                if (stagedPath) {
                    try {
                        unlinkSync(stagedPath);
                    }
                    catch { /* staged source is removed */ }
                }
            }
        } };
    const inspect = { name: "doc_inspect", description: "Inspect dimensions, DPI, color model/depth/profile, layer tree, animation frames/FPS and referenced fonts; falls back to pure-TS offline KRA inspection, optional cmap/font checks and merged-preview histogram.",
        inputSchema: { type: "object", properties: { docId: { type: "string" }, checkFonts: { type: "boolean" }, glyphSet: { type: "string", enum: GLYPH_SET_NAMES }, includeHistogram: { type: "boolean" } }, required: ["docId"] },
        async handler(args, context) {
            const docId = reqString(args, "docId"), session = runtime.store.getSession(docId), glyphSet = parseGlyphSet(argString(args, "glyphSet"));
            const shouldCheckFonts = argBool(args, "checkFonts") === true || glyphSet !== undefined, bridge = await bridgeStatus(runtime, context?.signal);
            let data = null, bridgeError;
            if (bridge?.running) {
                try {
                    runtime.backgroundBridge?.touch();
                    const releaseActivity = runtime.backgroundBridge?.beginActivity?.();
                    let response;
                    try {
                        response = await getRuntimeBridge(runtime).call("doc_inspect", { document: session.workingPath }, { allowedRoot: runtime.workspaceRoot, ...(context?.signal ? { signal: context.signal } : {}) });
                    }
                    finally {
                        releaseActivity?.();
                        runtime.backgroundBridge?.touch();
                    }
                    if (response?.ok)
                        data = response.data ?? {};
                    else
                        bridgeError = response?.error ?? response?.code ?? "unknown bridge error";
                }
                catch (error) {
                    if (context?.signal?.aborted)
                        throw error;
                    bridgeError = errorMessage(error);
                }
            }
            if (!data) {
                try {
                    data = inspectKraFile(session.workingPath);
                }
                catch (error) {
                    throw new Error(`${bridgeError ? `Krita bridge doc_inspect failed: ${bridgeError}. ` : ""}Offline KRA inspection failed: ${errorMessage(error)}`);
                }
            }
            if (shouldCheckFonts && !Array.isArray(data.fontFamiliesReferenced)) {
                try {
                    const offline = inspectKraFile(session.workingPath);
                    if (offline.fontFamiliesReferenced)
                        data = { ...data, fontFamiliesReferenced: offline.fontFamiliesReferenced };
                }
                catch { /* live-only inspection may not have a persisted font list */ }
            }
            const payload = { ...data, docId, workingPath: session.workingPath, inspect: data, snapshotCount: session.snapshotCount, snapshots: session.snapshots.map(describeSnapshot) };
            if (shouldCheckFonts) {
                const audit = auditDocumentFonts(runtime, data, glyphSet);
                payload.fontChecks = audit.fontChecks;
                payload.warnings = audit.warnings;
                if (glyphSet)
                    payload.glyphSet = glyphSet;
            }
            if (argBool(args, "includeHistogram") === true) {
                let histogram = null, histogramError;
                const tempPath = path.join(session.sessionDir, `.inspect-${process.pid}-${Date.now()}-${++tempSequence}.png`);
                if (bridge?.running) {
                    try {
                        await callBridgeChecked(runtime, getRuntimeBridge(runtime), "doc_render_export", { document: session.workingPath, mode: "preview", format: "png", outputPath: tempPath }, context?.signal);
                        if (existsSync(tempPath))
                            histogram = inspectPngFile(tempPath);
                    }
                    catch (error) {
                        if (context?.signal?.aborted)
                            throw error;
                        histogramError = errorMessage(error);
                    }
                    finally {
                        try {
                            unlinkSync(tempPath);
                        }
                        catch { /* temporary preview may not exist */ }
                    }
                }
                if (!histogram) {
                    try {
                        const preview = extractKraMergedPreview(readFileSync(session.workingPath));
                        if (preview) {
                            histogram = inspectPngBuffer(preview);
                            histogramError = undefined;
                        }
                        else if (!histogramError)
                            histogramError = "No mergedimage.png preview found in the working .kra archive.";
                    }
                    catch (error) {
                        histogramError = histogramError ?? errorMessage(error);
                    }
                }
                payload.histogram = histogram;
                if (!histogram && histogramError)
                    payload.histogramError = histogramError;
            }
            return jsonResult(payload);
        } };
    const save = { name: "doc_save", description: "Save the working .kra (syncing through the live bridge when available), create a snapshot checkpoint, and atomically copy to a workspace-confined .kra path returning its POSIX relativePath.",
        inputSchema: { type: "object", properties: { docId: { type: "string" }, path: { type: "string" }, outputPath: { type: "string" }, label: { type: "string" } }, required: ["docId"] },
        async handler(args, context) {
            throwIfAborted(context?.signal);
            const docId = reqString(args, "docId"), session = runtime.store.getSession(docId), chosen = argString(args, "path") ?? argString(args, "outputPath") ?? session.savedPath ?? `${session.id}.kra`;
            const bridge = await bridgeStatus(runtime, context?.signal);
            let bridgeSaved = false, bridgeWarning;
            throwIfAborted(context?.signal);
            if (bridge?.running) {
                try {
                    const data = await syncLiveDocumentToWorkingCopy(runtime, getRuntimeBridge(runtime), session, context?.signal);
                    bridgeSaved = data !== null;
                }
                catch (error) {
                    if (context?.signal?.aborted)
                        throw error;
                    bridgeWarning = errorMessage(error);
                }
            }
            throwIfAborted(context?.signal);
            const checkpoint = runtime.store.snapshotWorkingCopy(docId, argString(args, "label") ?? "doc_save"), saved = runtime.store.save(docId, chosen);
            return jsonResult({ ok: true, docId, savedPath: saved.path, path: saved.path, relativePath: toPosix(saved.relativePath), sizeBytes: saved.sizeBytes, workingPath: saved.session.workingPath, savedAt: saved.session.updatedAt, snapshotId: checkpoint.id, snapshot: describeSnapshot(checkpoint), snapshotCount: saved.session.snapshotCount, bridgeSaved, ...(bridgeWarning ? { bridgeWarning } : {}) });
        } };
    const history = { name: "doc_history", description: "List snapshots, create a checkpoint, undo steps, restore a snapshot, or diff two binary .kra states using reversible snapshots.",
        inputSchema: { type: "object", properties: { docId: { type: "string" }, action: { type: "string", enum: ["list", "snapshot", "undo", "restore", "diff"] }, steps: { type: "number" }, snapshotId: { type: "string" }, label: { type: "string" }, fromSnapshotId: { type: "string" }, toSnapshotId: { type: "string" } }, required: ["docId", "action"] },
        async handler(args) {
            const docId = reqString(args, "docId"), action = reqString(args, "action");
            if (action === "list") {
                const session = runtime.store.getSession(docId);
                return jsonResult({ docId, action, count: session.snapshots.length, snapshots: session.snapshots.map(describeSnapshot), workingPath: session.workingPath });
            }
            if (action === "snapshot") {
                const created = runtime.store.snapshotWorkingCopy(docId, argString(args, "label") ?? "manual snapshot"), session = runtime.store.getSession(docId);
                return jsonResult({ docId, action, snapshotId: created.id, snapshot: describeSnapshot(created), count: session.snapshots.length, workingPath: session.workingPath });
            }
            if (action === "undo") {
                const steps = argNumber(args, "steps") ?? 1, outcome = runtime.store.undo(docId, steps);
                return jsonResult({ docId, action, steps, snapshotId: outcome.restoredSnapshot.id, restoredSnapshotId: outcome.restoredSnapshot.id, restoredSnapshot: describeSnapshot(outcome.restoredSnapshot), preRestoreSnapshot: describeSnapshot(outcome.preRestoreSnapshot), count: outcome.session.snapshots.length, workingPath: outcome.session.workingPath });
            }
            if (action === "restore") {
                const outcome = runtime.store.restore(docId, argString(args, "snapshotId") ?? "latest");
                return jsonResult({ docId, action, snapshotId: outcome.restoredSnapshot.id, restoredSnapshotId: outcome.restoredSnapshot.id, restoredSnapshot: describeSnapshot(outcome.restoredSnapshot), snapshot: describeSnapshot(outcome.restoredSnapshot), preRestoreSnapshot: describeSnapshot(outcome.preRestoreSnapshot), count: outcome.session.snapshots.length, workingPath: outcome.session.workingPath });
            }
            if (action === "diff") {
                const session = runtime.store.getSession(docId), snapshots = runtime.store.listSnapshots(docId);
                const fromRef = argString(args, "fromSnapshotId") ?? argString(args, "snapshotId") ?? argString(args, "baseSnapshotId") ?? argString(args, "from");
                const toRef = argString(args, "toSnapshotId") ?? argString(args, "compareSnapshotId") ?? argString(args, "targetSnapshotId") ?? argString(args, "to");
                let beforeSnap, afterSnap, before, after;
                if (!fromRef) {
                    if (!snapshots.length)
                        throw new Error("No snapshots available for diff.");
                    beforeSnap = snapshotMatch(snapshots, "latest");
                    before = readFileSync(beforeSnap.path);
                    afterSnap = toRef ? snapshotMatch(snapshots, toRef) : undefined;
                    after = afterSnap ? readFileSync(afterSnap.path) : readFileSync(session.workingPath);
                }
                else if (!toRef) {
                    beforeSnap = snapshotMatch(snapshots, fromRef);
                    before = readFileSync(beforeSnap.path);
                    after = readFileSync(session.workingPath);
                }
                else {
                    beforeSnap = snapshotMatch(snapshots, fromRef);
                    afterSnap = snapshotMatch(snapshots, toRef);
                    before = readFileSync(beforeSnap.path);
                    after = readFileSync(afterSnap.path);
                }
                const hash = (bytes) => createHash("sha256").update(bytes).digest("hex"), beforePath = beforeSnap?.path ?? session.workingPath, afterPath = afterSnap?.path ?? session.workingPath;
                return jsonResult({ docId, action, changed: !before.equals(after), beforePath, afterPath, paths: { before: beforePath, after: afterPath },
                    before: { snapshotId: beforeSnap?.id ?? "working", label: beforeSnap?.label ?? "current working copy", path: beforePath, sizeBytes: before.length, sha256: hash(before) },
                    after: { snapshotId: afterSnap?.id ?? "working", label: afterSnap?.label ?? "current working copy", path: afterPath, sizeBytes: after.length, sha256: hash(after) }, delta: { sizeBytes: after.length - before.length } });
            }
            throw new Error(`Unsupported doc_history action: ${action}`);
        } };
    const openGui = { name: "doc_open_in_krita", description: "Launch the session working .kra or saved .kra file in the detached desktop Krita GUI.",
        inputSchema: { type: "object", properties: { docId: { type: "string" }, useSaved: { type: "boolean" }, path: { type: "string" } }, required: ["docId"] },
        async handler(args) {
            const docId = reqString(args, "docId"), session = runtime.store.getSession(docId), explicitPath = argString(args, "path");
            let filePath = session.workingPath;
            if (argBool(args, "useSaved") === true || argBool(args, "saved") === true) {
                if (!session.savedPath)
                    throw new Error("Session has no saved file yet. Call doc_save first.");
                filePath = resolveWorkspacePath(runtime.workspaceRoot, session.savedPath).absolutePath;
            }
            else if (explicitPath)
                filePath = resolveWorkspacePath(runtime.workspaceRoot, explicitPath).absolutePath;
            if (!existsSync(filePath))
                throw new Error(`KRA file not found: ${filePath}`);
            if (runtime.backgroundBridge?.isManagedRunning()) {
                runtime.backgroundBridge.stopManaged();
                await new Promise((resolve) => setTimeout(resolve, 350));
            }
            const binary = await requireKritaBinary(runtime);
            let launched;
            try {
                launched = await runtime.launchGui(binary, filePath);
            }
            catch (error) {
                throw new Error(`Failed to launch Krita GUI: ${errorMessage(error)}`);
            }
            if (launched.ok === false)
                throw new Error(`Failed to launch Krita GUI: ${launched.error ?? "unknown spawn error"}`);
            return jsonResult({ ok: true, docId, filePath, executablePath: binary.executablePath, pid: launched.pid ?? null, command: launched.command ?? binary.executablePath, args: launched.args ?? [filePath] });
        } };
    return [status, bridgeSetup, create, open, inspect, save, history, openGui];
}
//# sourceMappingURL=tools-doc.js.map