/** Animation timeline, frame-sequence and verified preview/export MCP tools for oc-krita. */
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, realpathSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { extractKraMergedPreview } from "./kra-inspect.js";
import { errorMessage, imageResult, isObject, textResult } from "./mcp-stdio.js";
import { inspectPngFile, PNG_SIGNATURE } from "./png-inspect.js";
import { transformPngPreview } from "./png-transform.js";
import { exportWithKritaCli } from "./krita-runner.js";
import { canonicalizeWorkspaceRoot, resolveSafeOutputPath, resolveWorkspacePath, } from "./session-store.js";
import { lstatConfined } from "./session-guard.js";
import { argBool, argNumber, argString, bridgeStatus, callBridgeChecked, describeSnapshot, getRuntimeBridge, jsonResult, persistBridgeWorkingCopy, reqString, requireKritaBinary, requireRunningBridge, toPosix, } from "./tools-doc.js";
const ANIMATION_OP_KINDS = [
    "configure_timeline", "set_current_frame", "add_blank_frame", "duplicate_frame", "remove_frame",
    "toggle_onion_skin", "export_frame_sequence",
];
const MUTATING_ANIMATION_OPS = new Set(["configure_timeline", "add_blank_frame", "duplicate_frame", "remove_frame"]);
const EXPORT_FORMATS = ["png", "jpg", "jpeg", "webp", "tiff", "psd", "pdf", "kra"];
const EXPORT_PROFILES = {
    social_png_2x: { format: "png" }, web_jpg: { format: "jpg" }, print_tiff_300dpi: { format: "tiff", dpi: 300 },
    layers_png: { format: "png" }, animation_frames_png: { format: "png" },
};
const CLI_EXPORT_FORMATS = new Set(["png", "jpg", "jpeg", "webp", "pdf", "tiff", "psd"]);
const MAX_DIMENSION = 16384, MAX_FRAME = 10000, MAX_PREVIEW_FILES = 40;
const IMAGE_EXT_RE = /^\.(?:png|jpe?g|webp|tiff?)$/i;
let previewSequence = 0, stageSequence = 0;
function ensureDir(dirPath) { mkdirSync(dirPath, { recursive: true }); return dirPath; }
function safeOutput(runtime, targetPath, overwrite) {
    const root = canonicalizeWorkspaceRoot(runtime.workspaceRoot);
    const sessionsDir = canonicalizeWorkspaceRoot(runtime.store.sessionsDir);
    return resolveSafeOutputPath(root, sessionsDir, targetPath, { overwrite });
}
function normalizeFormat(value) { const lower = value.toLowerCase(); return lower === "jpeg" ? "jpg" : lower === "tif" ? "tiff" : lower; }
function validateFrameValue(value, key) {
    if (value === undefined)
        return;
    if (!Number.isInteger(value) || value < 0 || value > MAX_FRAME)
        throw new Error(`\`${key}\` must be an integer between 0 and ${MAX_FRAME}.`);
}
function parseRegion(value) {
    if (value === undefined || value === null)
        return undefined;
    if (!isObject(value))
        throw new Error("`region` must be an object with x, y, width, height.");
    const x = Number(value.x), y = Number(value.y), width = Number(value.width), height = Number(value.height);
    if (![x, y, width, height].every(Number.isFinite) || width <= 0 || height <= 0)
        throw new Error("`region` requires finite x, y and positive width, height.");
    return { x, y, width, height };
}
function resolveSingleOutput(runtime, rawTarget, outputDir, filename, defaultName, overwrite) {
    let candidate = rawTarget?.trim();
    if (!candidate)
        candidate = path.join(outputDir?.trim() || "exports", filename?.trim() || defaultName);
    else if (/[\\/]$/.test(candidate))
        candidate = path.join(candidate, filename?.trim() || defaultName);
    else {
        try {
            const resolved = resolveWorkspacePath(canonicalizeWorkspaceRoot(runtime.workspaceRoot), candidate);
            if (statSync(resolved.absolutePath).isDirectory())
                candidate = path.join(candidate, filename?.trim() || defaultName);
        }
        catch { /* resolveSafeOutputPath enforces confinement and reports the error */ }
    }
    if (!path.extname(candidate))
        candidate += path.extname(defaultName) || ".png";
    const safe = safeOutput(runtime, candidate, overwrite);
    ensureDir(path.dirname(safe.absolutePath));
    return safe;
}
function planSequenceOutput(runtime, args) {
    const explicitDir = argString(args, "outputDir") ?? argString(args, "directory");
    const rawTarget = explicitDir ?? argString(args, "outputPath") ?? argString(args, "path") ?? "animation_frames";
    const ext = path.extname(rawTarget).toLowerCase();
    let dirCandidate, pattern;
    if (IMAGE_EXT_RE.test(ext)) {
        dirCandidate = path.dirname(rawTarget) || ".";
        pattern = path.basename(rawTarget);
    }
    else {
        dirCandidate = rawTarget;
        pattern = argString(args, "pattern") ?? argString(args, "fileName") ?? "frame-%04d.png";
    }
    if (pattern.includes("/") || pattern.includes("\\") || pattern.includes("\0"))
        throw new Error(`Invalid frame sequence filename pattern: ${pattern}`);
    const probeName = pattern.replace(/\{[^}]*\}/g, "").replace(/%[0-9]*d/gi, "").replace(/[^A-Za-z0-9._-]/g, "_") || "frame.png";
    const probe = safeOutput(runtime, path.join(dirCandidate, probeName), true);
    const directory = path.dirname(probe.absolutePath);
    ensureDir(directory);
    return { directory, pattern };
}
function planLayersOutput(runtime, args) {
    const explicitDir = argString(args, "outputDir") ?? argString(args, "directory");
    const rawTarget = explicitDir ?? argString(args, "outputPath") ?? argString(args, "path") ?? "exports/layers";
    const ext = path.extname(rawTarget).toLowerCase();
    const explicitPattern = argString(args, "pattern") ?? argString(args, "fileName") ?? argString(args, "filename");
    let dirCandidate = rawTarget, pattern = explicitPattern ?? "{layer}.png";
    if (IMAGE_EXT_RE.test(ext)) {
        dirCandidate = path.dirname(rawTarget) || ".";
        if (!explicitPattern)
            pattern = path.basename(rawTarget);
    }
    if (pattern.includes("/") || pattern.includes("\\") || pattern.includes("\0"))
        throw new Error(`Invalid layers_png filename pattern: ${pattern}`);
    const probeName = pattern.replace(/\{[^}]*\}/g, "").replace(/[^A-Za-z0-9._-]/g, "_") || "layer.png";
    const probe = safeOutput(runtime, path.join(dirCandidate, probeName), true);
    const directory = path.dirname(probe.absolutePath);
    ensureDir(directory);
    return { directory, pattern };
}
function materializePattern(directory, pattern) {
    const name = pattern.replace(/\{frame(?::0?4d)?\}/gi, "0000").replace(/%0?4d/gi, "0000").replace(/%d/gi, "0000").replace(/[^A-Za-z0-9._-]/g, "_") || "frame-0000.png";
    return path.join(directory, name);
}
function verifyOutput(filePath, format) {
    let stats;
    try {
        stats = statSync(filePath);
    }
    catch {
        throw new Error(`Export output was not created: ${filePath}`);
    }
    if (!stats.isFile())
        throw new Error(`Export output is not a regular file: ${filePath}`);
    if (stats.size <= 0)
        throw new Error(`Export output is empty: ${filePath}`);
    const header = Buffer.alloc(24);
    let fd, bytes = 0;
    try {
        fd = openSync(filePath, "r");
        bytes = readSync(fd, header, 0, 24, 0);
    }
    finally {
        if (fd !== undefined)
            closeSync(fd);
    }
    const normalized = normalizeFormat(format);
    const startsWith = (values) => bytes >= values.length && values.every((value, index) => header[index] === value);
    let ok = false, width, height;
    if (normalized === "png") {
        ok = bytes >= 24 && startsWith([...PNG_SIGNATURE]) && header.toString("ascii", 12, 16) === "IHDR";
        if (ok) {
            width = header.readUInt32BE(16);
            height = header.readUInt32BE(20);
            if (!(width > 0 && height > 0))
                throw new Error(`Export PNG has invalid IHDR dimensions (${width}x${height}): ${filePath}`);
        }
    }
    else if (normalized === "jpg")
        ok = bytes >= 3 && header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff;
    else if (normalized === "webp")
        ok = bytes >= 12 && header.toString("ascii", 0, 4) === "RIFF" && header.toString("ascii", 8, 12) === "WEBP";
    else if (normalized === "tiff")
        ok = bytes >= 4 && ((header[0] === 0x49 && header[1] === 0x49 && header[2] === 0x2a && header[3] === 0x00) || (header[0] === 0x4d && header[1] === 0x4d && header[2] === 0x00 && header[3] === 0x2a));
    else if (normalized === "pdf")
        ok = bytes >= 5 && header.toString("ascii", 0, 5) === "%PDF-";
    else if (normalized === "psd")
        ok = bytes >= 4 && header.toString("ascii", 0, 4) === "8BPS";
    else if (normalized === "kra")
        ok = bytes >= 4 && header[0] === 0x50 && header[1] === 0x4b && header[2] === 0x03 && header[3] === 0x04;
    else
        throw new Error(`Unsupported export format verification: ${format}`);
    if (!ok)
        throw new Error(`Export output failed ${normalized} magic byte verification: ${filePath}`);
    return { sizeBytes: stats.size, ...(width !== undefined && height !== undefined ? { width, height } : {}) };
}
async function runCliExport(runtime, binary, inputPath, outputPath, options) {
    return runtime.exportCli ? await runtime.exportCli(binary, inputPath, outputPath, options) : await exportWithKritaCli(binary, inputPath, outputPath, options);
}
/**
 * Runs `produce` against a fresh sibling of `finalPath` and renames it into place only on success,
 * so a pre-existing file is never mistaken for new output or damaged by a failed export.
 */
async function withStagedOutput(finalPath, produce) {
    // The real extension stays last because Krita picks the export format from it.
    const ext = path.extname(finalPath), stem = path.basename(finalPath, ext).slice(0, 64);
    const staged = path.join(path.dirname(finalPath), `.${stem}.oc-${process.pid}-${++stageSequence}.tmp${ext}`);
    const discard = () => rmSync(staged, { force: true });
    try {
        discard();
        const result = await produce(staged, discard);
        renameSync(staged, finalPath);
        return result;
    }
    catch (error) {
        if (error instanceof Error)
            error.message = error.message.split(staged).join(finalPath);
        throw error;
    }
    finally {
        discard();
    }
}
function framePayload(docId, op, data, extra = {}) {
    return jsonResult({ ok: true, docId, action: "doc_animation_ops", op, ...data, ...extra });
}
function escapeRegExp(value) { return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }
function sequencePatternRegex(pattern) {
    const token = "\u0000";
    const source = pattern.replace(/\{[^}]*\}/g, token).replace(/%[0-9]*d/gi, token)
        .split(token).map(escapeRegExp).join("\\d+");
    if (!source.includes("\\d+")) {
        const ext = path.extname(pattern), stem = ext ? pattern.slice(0, -ext.length) : pattern, prefix = stem.replace(/\d+$/, "");
        if (prefix !== stem)
            return new RegExp(`^${escapeRegExp(prefix)}\\d+${escapeRegExp(ext)}$`, "i");
    }
    return new RegExp(`^${source}$`, "i");
}
function scanFrameSequence(directory, pattern) {
    const regex = sequencePatternRegex(pattern);
    try {
        return readdirSync(directory).filter((name) => regex.test(name)).sort().map((name) => path.join(directory, name));
    }
    catch {
        return [];
    }
}
function collectSequenceFrames(runtime, directory, pattern, fallbackPath) {
    const discovered = scanFrameSequence(directory, pattern);
    const paths = discovered.length > 0 ? discovered : [fallbackPath];
    return paths.map((filePath) => {
        const relativeInput = path.relative(runtime.workspaceRoot, filePath) || path.basename(filePath);
        const safe = safeOutput(runtime, relativeInput, true), verified = verifyOutput(safe.absolutePath, "png");
        return { outputPath: safe.absolutePath, path: safe.absolutePath, relativePath: toPosix(safe.relativePath), ...verified };
    });
}
function prunePreviews(workspaceRoot, currentPath) {
    let root, dirPath, entries;
    try {
        root = realpathSync(workspaceRoot);
        dirPath = path.join(root, ".oc-krita", "previews");
        if (!lstatConfined(root, dirPath, "directory"))
            return;
        entries = readdirSync(dirPath, { withFileTypes: true });
    }
    catch {
        return;
    }
    const items = entries.filter((entry) => entry.isFile() && /\.png$/i.test(entry.name)).map((entry) => {
        const full = path.join(dirPath, entry.name);
        try {
            return { full, name: entry.name, mtime: statSync(full).mtimeMs };
        }
        catch {
            return null;
        }
    }).filter((item) => item !== null);
    items.sort((a, b) => (b.mtime - a.mtime) || (a.full === currentPath ? -1 : b.full === currentPath ? 1 : a.name.localeCompare(b.name)));
    for (const item of items.slice(MAX_PREVIEW_FILES)) {
        try {
            if (lstatConfined(root, item.full, "file", dirPath))
                unlinkSync(item.full);
        }
        catch { /* best effort retention cleanup */ }
    }
}
/** Build the two animation and render/export tools bound to one runtime. */
export function createAnimExportTools(runtime) {
    const animationOps = { name: "doc_animation_ops", description: "Configure timeline FPS/frame range, set current frame, add/duplicate/remove frames, toggle onion skin, or export a workspace-confined numbered frame sequence via bridge or headless CLI --export-sequence fallback.",
        inputSchema: { type: "object", properties: { docId: { type: "string" }, op: { type: "string", enum: ANIMATION_OP_KINDS }, fps: { type: "number" }, frame: { type: "number" }, startFrame: { type: "number" }, endFrame: { type: "number" }, currentFrame: { type: "number" }, enabled: { type: "boolean" }, layer: { type: "string" }, outputDir: { type: "string" }, outputPath: { type: "string" }, path: { type: "string" }, pattern: { type: "string" }, fileName: { type: "string" } }, required: ["docId", "op"] },
        async handler(args, context) {
            const docId = reqString(args, "docId"), op = reqString(args, "op").trim();
            if (!ANIMATION_OP_KINDS.includes(op))
                throw new Error(`Unsupported doc_animation_ops operation: ${op}. Allowed: ${ANIMATION_OP_KINDS.join(", ")}.`);
            const animationOp = op, session = runtime.store.getSession(docId), fps = argNumber(args, "fps");
            if (fps !== undefined && (!Number.isFinite(fps) || fps < 1 || fps > 120))
                throw new Error("`fps` must be between 1 and 120.");
            const startFrame = argNumber(args, "startFrame"), endFrame = argNumber(args, "endFrame");
            validateFrameValue(argNumber(args, "frame"), "frame");
            validateFrameValue(argNumber(args, "currentFrame"), "currentFrame");
            validateFrameValue(startFrame, "startFrame");
            validateFrameValue(endFrame, "endFrame");
            if (startFrame !== undefined && endFrame !== undefined && endFrame < startFrame)
                throw new Error("`endFrame` must be greater than or equal to `startFrame`.");
            if (animationOp === "export_frame_sequence") {
                const plan = planSequenceOutput(runtime, args), bridge = await bridgeStatus(runtime, context?.signal);
                if (bridge?.running) {
                    const bridgeArgs = { ...args, document: session.workingPath, op: animationOp, outputDir: plan.directory, pattern: plan.pattern };
                    delete bridgeArgs.docId;
                    const data = await callBridgeChecked(runtime, getRuntimeBridge(runtime), "doc_animation_ops", bridgeArgs, context?.signal);
                    return framePayload(docId, animationOp, data, { mode: "bridge", outputDir: plan.directory, pattern: plan.pattern, workingPath: session.workingPath });
                }
                const binary = await requireKritaBinary(runtime), targetPath = materializePattern(plan.directory, plan.pattern);
                const safeTarget = safeOutput(runtime, targetPath, true);
                ensureDir(path.dirname(safeTarget.absolutePath));
                const result = await runCliExport(runtime, binary, session.workingPath, safeTarget.absolutePath, { exportSequence: true, format: "png", ...(context?.signal ? { signal: context.signal } : {}) });
                const frames = collectSequenceFrames(runtime, plan.directory, plan.pattern, safeTarget.absolutePath);
                const primary = frames.find((frame) => frame.outputPath === safeTarget.absolutePath) ?? frames[0];
                const frameList = frames.map((frame, index) => ({ frame: (startFrame ?? 0) + index, ...frame }));
                return framePayload(docId, animationOp, { outputPath: primary.outputPath, relativePath: primary.relativePath, sizeBytes: primary.sizeBytes, ...(primary.width !== undefined ? { width: primary.width } : {}), ...(primary.height !== undefined ? { height: primary.height } : {}), exportSequence: result.sequence, cliArgs: result.args }, { mode: "krita-cli", outputDir: plan.directory, pattern: plan.pattern, workingPath: session.workingPath, verified: true, frames: frameList, count: frameList.length, outputs: frameList, files: frameList.map((frame) => frame.outputPath), relativePaths: frameList.map((frame) => frame.relativePath) });
            }
            const { client } = await requireRunningBridge(runtime, context?.signal), mutating = MUTATING_ANIMATION_OPS.has(animationOp);
            const snapshot = mutating ? runtime.store.snapshotWorkingCopy(docId, argString(args, "label") ?? `doc_animation_ops:${animationOp}`) : undefined;
            let data, updated, mutated = false;
            try {
                data = await callBridgeChecked(runtime, client, "doc_animation_ops", { ...args, document: session.workingPath, op: animationOp }, context?.signal);
                if (mutating)
                    mutated = true;
                updated = mutating ? await persistBridgeWorkingCopy(runtime, client, session, context?.signal) : session;
            }
            catch (error) {
                if (snapshot && !mutated)
                    runtime.store.deleteSnapshot(docId, snapshot.id);
                throw error;
            }
            return framePayload(docId, animationOp, data, { ...(snapshot ? { snapshotId: snapshot.id, snapshot: describeSnapshot(snapshot) } : {}), workingPath: updated.workingPath, snapshotCount: updated.snapshotCount });
        } };
    const renderExport = { name: "doc_render_export", description: "Render a workspace PNG preview (live bridge, offline mergedimage.png extraction or headless Krita CLI fallback) with PngInspectionResult diagnostics and inline base64 image, or export verified png/jpg/webp/tiff/psd/pdf/kra deliverables confined inside the workspace.",
        inputSchema: { type: "object", properties: { docId: { type: "string" }, mode: { type: "string", enum: ["preview", "export"] }, format: { type: "string", enum: EXPORT_FORMATS }, profile: { type: "string", enum: Object.keys(EXPORT_PROFILES) }, outputPath: { type: "string" }, path: { type: "string" }, outputDir: { type: "string" }, filename: { type: "string" }, pattern: { type: "string" }, overwrite: { type: "boolean" }, maxDimension: { type: "number" }, region: { type: "object", properties: { x: { type: "number" }, y: { type: "number" }, width: { type: "number" }, height: { type: "number" } } }, quality: { type: "number" }, inlineImage: { type: "boolean" } }, required: ["docId"] },
        async handler(args, context) {
            const docId = reqString(args, "docId"), session = runtime.store.getSession(docId);
            const modeRaw = (argString(args, "mode") ?? "preview").trim().toLowerCase();
            if (modeRaw !== "preview" && modeRaw !== "export")
                throw new Error('`mode` must be "preview" or "export".');
            const mode = modeRaw, formatArg = argString(args, "format")?.trim().toLowerCase();
            if (formatArg && !EXPORT_FORMATS.includes(formatArg))
                throw new Error(`Unsupported export format: ${formatArg}. Allowed: ${EXPORT_FORMATS.join(", ")}.`);
            const profileArg = argString(args, "profile")?.trim(), profile = profileArg ? EXPORT_PROFILES[profileArg] : undefined;
            if (profileArg && !profile)
                throw new Error(`Unsupported export profile: ${profileArg}. Allowed: ${Object.keys(EXPORT_PROFILES).join(", ")}.`);
            const rawTarget = argString(args, "outputPath") ?? argString(args, "path"), filenameArg = argString(args, "filename"), outputDirArg = argString(args, "outputDir");
            const inferredExt = path.extname((rawTarget ?? filenameArg ?? "").toLowerCase()).replace(/^\./, "");
            const inferredFormat = normalizeFormat(inferredExt) === "jpeg" ? "jpeg" : normalizeFormat(inferredExt);
            let format = profile?.format ?? (formatArg ? formatArg : EXPORT_FORMATS.includes(inferredFormat) ? inferredFormat : "png");
            if (mode === "preview")
                format = "png";
            const overwrite = argBool(args, "overwrite") === true, quality = argNumber(args, "quality");
            if (quality !== undefined && (!Number.isFinite(quality) || quality < 0 || quality > 100))
                throw new Error("`quality` must be between 0 and 100.");
            const rawMaxDimension = argNumber(args, "maxDimension") ?? (mode === "preview" ? 1280 : undefined);
            let maxDimension;
            if (rawMaxDimension !== undefined) {
                if (!Number.isFinite(rawMaxDimension) || !(rawMaxDimension > 0))
                    throw new Error("`maxDimension` must be a positive number.");
                maxDimension = Math.min(MAX_DIMENSION, Math.round(rawMaxDimension));
            }
            const region = parseRegion(args.region), bridge = await bridgeStatus(runtime, context?.signal);
            if (mode === "preview") {
                const requested = rawTarget?.trim(), previewName = filenameArg?.trim() || `${session.id}-preview-${Date.now()}-${++previewSequence}.png`;
                const safe = requested
                    ? resolveSingleOutput(runtime, requested, outputDirArg, filenameArg, previewName, overwrite)
                    : resolveSingleOutput(runtime, path.join(".oc-krita", "previews", previewName), undefined, undefined, previewName, true);
                let source = "offline-merged", bridgeWarning, written = false, transformed = false, transformResult;
                await withStagedOutput(safe.absolutePath, async (staged, discard) => {
                    if (bridge?.running) {
                        try {
                            await callBridgeChecked(runtime, getRuntimeBridge(runtime), "doc_render_export", { document: session.workingPath, mode: "preview", format: "png", outputPath: staged, ...(maxDimension !== undefined ? { maxDimension } : {}), ...(region ? { region } : {}), ...(quality !== undefined ? { quality } : {}) }, context?.signal);
                            if (existsSync(staged)) {
                                written = true;
                                source = "bridge";
                            }
                        }
                        catch (error) {
                            if (context?.signal?.aborted)
                                throw error;
                            bridgeWarning = errorMessage(error);
                        }
                    }
                    if (!written) {
                        discard();
                        try {
                            const merged = extractKraMergedPreview(readFileSync(session.workingPath));
                            if (merged) {
                                writeFileSync(staged, merged, { mode: 0o600 });
                                written = true;
                                source = "offline-merged";
                                bridgeWarning = undefined;
                            }
                        }
                        catch (error) {
                            bridgeWarning = bridgeWarning ?? errorMessage(error);
                        }
                    }
                    if (!written) {
                        discard();
                        const binary = await requireKritaBinary(runtime);
                        await runCliExport(runtime, binary, session.workingPath, staged, { format: "png", ...(context?.signal ? { signal: context.signal } : {}) });
                        written = true;
                        source = "krita-cli";
                        bridgeWarning = undefined;
                    }
                    if (written && source === "bridge" && (region || maxDimension !== undefined))
                        transformed = true;
                    else if (written && source !== "bridge" && (region || maxDimension !== undefined)) {
                        try {
                            transformResult = transformPngPreview(staged, region, maxDimension);
                            transformed = transformResult.transformed;
                            if (!transformed && transformResult.reason)
                                bridgeWarning = bridgeWarning ?? `Local preview transform skipped: ${transformResult.reason}`;
                        }
                        catch (error) {
                            bridgeWarning = bridgeWarning ?? `Local preview transform failed: ${errorMessage(error)}`;
                        }
                    }
                    verifyOutput(staged, "png");
                });
                const inspection = inspectPngFile(safe.absolutePath);
                prunePreviews(runtime.workspaceRoot, safe.absolutePath);
                const metadata = { ok: true, docId, action: "doc_render_export", mode: "preview", format: "png", outputPath: safe.absolutePath, relativePath: toPosix(safe.relativePath), source, transformed, transform: transformResult ?? null, ...inspection, inspection, mimeType: "image/png", maxDimension: maxDimension ?? null, region: region ?? null, ...(quality !== undefined ? { quality } : {}), ...(bridgeWarning ? { bridgeWarning } : {}) };
                const text = JSON.stringify(metadata, null, 2);
                if (argBool(args, "inlineImage") === false)
                    return textResult(text);
                return imageResult(readFileSync(safe.absolutePath).toString("base64"), "image/png", text);
            }
            if (profileArg === "animation_frames_png") {
                const plan = planSequenceOutput(runtime, args);
                if (bridge?.running) {
                    const data = await callBridgeChecked(runtime, getRuntimeBridge(runtime), "doc_animation_ops", {
                        document: session.workingPath, op: "export_frame_sequence", outputDir: plan.directory, pattern: plan.pattern,
                        ...(argNumber(args, "startFrame") !== undefined ? { startFrame: argNumber(args, "startFrame") } : {}),
                        ...(argNumber(args, "endFrame") !== undefined ? { endFrame: argNumber(args, "endFrame") } : {}),
                    }, context?.signal);
                    return jsonResult({ ok: true, docId, action: "doc_render_export", mode: "export", format: "png", profile: "animation_frames_png", outputDir: plan.directory, pattern: plan.pattern, source: "bridge", ...data });
                }
                const binary = await requireKritaBinary(runtime), targetPath = materializePattern(plan.directory, plan.pattern);
                const safeTarget = safeOutput(runtime, targetPath, true);
                ensureDir(path.dirname(safeTarget.absolutePath));
                const result = await runCliExport(runtime, binary, session.workingPath, safeTarget.absolutePath, { exportSequence: true, format: "png", ...(context?.signal ? { signal: context.signal } : {}) });
                const frames = collectSequenceFrames(runtime, plan.directory, plan.pattern, safeTarget.absolutePath);
                const primary = frames.find((frame) => frame.outputPath === safeTarget.absolutePath) ?? frames[0];
                const frameList = frames.map((frame, index) => ({ frame: (argNumber(args, "startFrame") ?? 0) + index, ...frame }));
                return jsonResult({
                    ok: true, docId, action: "doc_render_export", mode: "export", format: "png", profile: "animation_frames_png",
                    outputDir: plan.directory, pattern: plan.pattern, ...primary, source: "krita-cli",
                    exportSequence: result.sequence, cliArgs: result.args, verified: true,
                    frames: frameList, count: frameList.length, outputs: frameList, files: frameList.map((frame) => frame.outputPath), relativePaths: frameList.map((frame) => frame.relativePath),
                });
            }
            if (profileArg === "layers_png") {
                const plan = planLayersOutput(runtime, args);
                if (!bridge?.running)
                    throw new Error('Export profile "layers_png" requires the running Krita live bridge.');
                const params = {
                    document: session.workingPath, mode: "export", format: "png", profile: "layers_png",
                    outputDir: plan.directory, pattern: plan.pattern, ...(quality !== undefined ? { quality } : {}),
                    ...(maxDimension !== undefined ? { maxDimension } : {}), ...(region ? { region } : {}),
                };
                const data = await callBridgeChecked(runtime, getRuntimeBridge(runtime), "doc_render_export", params, context?.signal);
                const rawOutputs = Array.isArray(data.outputs) ? data.outputs : Array.isArray(data.files) ? data.files : [];
                const entries = [];
                for (const item of rawOutputs) {
                    const rawPath = typeof item === "string" ? item : isObject(item) ? (item.outputPath ?? item.path ?? item.filePath) : undefined;
                    if (typeof rawPath !== "string" || !rawPath.trim())
                        continue;
                    const safeOutputPath = safeOutput(runtime, rawPath, true);
                    const verified = verifyOutput(safeOutputPath.absolutePath, "png"), relativePath = toPosix(safeOutputPath.relativePath);
                    entries.push({ outputPath: safeOutputPath.absolutePath, path: safeOutputPath.absolutePath, relativePath, ...verified });
                }
                if (entries.length === 0)
                    throw new Error("Krita bridge layers_png export returned no output files.");
                return jsonResult({
                    ok: true, docId, action: "doc_render_export", mode: "export", format: "png", profile: "layers_png",
                    outputDir: plan.directory, pattern: plan.pattern, verified: true, outputs: entries,
                    files: entries.map((entry) => entry.outputPath), relativePaths: entries.map((entry) => entry.relativePath),
                    count: entries.length, overwrite: true, ...(maxDimension !== undefined ? { maxDimension } : {}), region: region ?? null,
                    ...(quality !== undefined ? { quality } : {}), ...(data.layers !== undefined ? { layers: data.layers } : {}),
                });
            }
            const extension = format === "jpeg" ? "jpg" : format, defaultName = `${session.id}.${extension}`;
            const safe = resolveSingleOutput(runtime, rawTarget, outputDirArg, filenameArg, defaultName, overwrite), outPath = safe.absolutePath;
            const params = { document: session.workingPath, mode: "export", format, ...(quality !== undefined ? { quality } : {}), ...(maxDimension !== undefined ? { maxDimension } : {}), ...(region ? { region } : {}), ...(profileArg ? { profile: profileArg } : {}), ...(profile?.dpi ? { dpi: profile.dpi } : {}) };
            let source = "bridge", bridgeWarning, exported = false;
            const verified = await withStagedOutput(outPath, async (staged, discard) => {
                if (bridge?.running) {
                    try {
                        await callBridgeChecked(runtime, getRuntimeBridge(runtime), "doc_render_export", { ...params, outputPath: staged }, context?.signal);
                        if (existsSync(staged))
                            exported = true;
                        else
                            bridgeWarning = "Krita bridge export did not create the output file.";
                    }
                    catch (error) {
                        if (context?.signal?.aborted)
                            throw error;
                        bridgeWarning = errorMessage(error).split(staged).join(outPath);
                    }
                }
                if (!exported) {
                    discard();
                    if (format === "kra") {
                        const content = readFileSync(session.workingPath);
                        if (content.length === 0)
                            throw new Error("Working .kra is empty; cannot export KRA.");
                        writeFileSync(staged, content, { mode: 0o600 });
                        source = "local-copy";
                    }
                    else if (CLI_EXPORT_FORMATS.has(format)) {
                        const binary = await requireKritaBinary(runtime);
                        await runCliExport(runtime, binary, session.workingPath, staged, { format: normalizeFormat(format), ...(context?.signal ? { signal: context.signal } : {}) });
                        source = "krita-cli";
                    }
                    else
                        throw new Error(`${bridgeWarning ?? "Krita live bridge is not running"} Format "${format}" requires the live bridge or an available Krita 5.x CLI export.`);
                }
                return verifyOutput(staged, format);
            }), entry = { outputPath: outPath, path: outPath, relativePath: toPosix(safe.relativePath), ...verified };
            return jsonResult({ ok: true, docId, action: "doc_render_export", mode: "export", format, ...(profileArg ? { profile: profileArg } : {}), ...(profile?.dpi ? { dpi: profile.dpi } : {}), ...entry, source, verified: true, outputs: [entry], files: [outPath], relativePaths: [entry.relativePath], ...(quality !== undefined ? { quality } : {}), ...(maxDimension !== undefined ? { maxDimension } : {}), region: region ?? null, overwrite, ...(bridgeWarning ? { bridgeWarning } : {}) });
        } };
    return [animationOps, renderExport];
}
//# sourceMappingURL=tools-anim-export.js.map