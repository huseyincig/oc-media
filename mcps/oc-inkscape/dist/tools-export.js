/** Preview rendering and verified export MCP tools for oc-inkscape with safe output paths, overwrite guards and bounded preview/icon output. */
import { mkdirSync, readdirSync, readFileSync, realpathSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { imageResult, textResult } from "./mcp-stdio.js";
import { exportWithInkscape } from "./inkscape-runner.js";
import { NEAR_WHITE_RATIO_THRESHOLD, PNG_SIGNATURE, buildPreviewOverlaySvg, inspectPngFile } from "./png-inspect.js";
import { resolveSafeOutputPath, resolveWorkspacePath } from "./session-store.js";
import { lstatConfined } from "./session-guard.js";
import { cloneSvgNode, getCanvasMetrics, getEffectiveStyle, isLayerNode, parseSvg, pruneUnusedDefs, serializeSvg } from "./svg-xml.js";
const EXPORT_FORMATS = ["png", "pdf", "svg", "plain-svg", "eps", "dxf"];
const PROFILES = {
    social_png_2x: { format: "png", dpi: 192 }, web_svg: { format: "plain-svg", pruneDefs: true },
    print_pdf_text_to_paths: { format: "pdf", textToPath: true, dpi: 300 },
    icon_pack: { format: "png", multi: "icon_pack", sizes: [32, 64, 180, 512, 1024] }, layers_png: { format: "png", multi: "layers_png" },
};
const MAX_PREVIEW_FILES = 25, MAX_ICON_SIZES = 32, MAX_ICON_PX = 4096, MAX_EXPORT_DIM = 16384, MAX_EXPORT_PIXELS = 64_000_000;
let tempSequence = 0;
function argString(args, key) { return typeof args[key] === "string" ? args[key] : undefined; }
function reqString(args, key) { const value = argString(args, key); if (!value || !value.trim())
    throw new Error(`Missing required string argument "${key}".`); return value; }
function argNumber(args, key) { const value = args[key]; if (typeof value === "number" && Number.isFinite(value))
    return value; return typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value)) ? Number(value) : undefined; }
function argBool(args, key) { return typeof args[key] === "boolean" ? args[key] : undefined; }
function isRecord(value) { return typeof value === "object" && value !== null && !Array.isArray(value); }
function jsonResult(payload) { return textResult(JSON.stringify(payload, null, 2)); }
function localName(name) { return name.includes(":") ? name.split(":").pop() ?? name : name; }
function inferPreset(width, height) {
    const entries = [["ig_post_4x5", 1080, 1350], ["ig_square_1x1", 1080, 1080], ["ig_story_9x16", 1080, 1920], ["facebook_feed_ad", 1200, 628], ["youtube_thumb", 1280, 720], ["a4_portrait", 794, 1123], ["a4_landscape", 1123, 794], ["hd_16x9", 1920, 1080]];
    return entries.find(([, w, h]) => w === width && h === height)?.[0];
}
function parseRegion(value) {
    if (value === undefined || value === null)
        return undefined;
    if (!isRecord(value))
        throw new Error("`region` must be an object with x, y, width, height.");
    const x = Number(value.x), y = Number(value.y), width = Number(value.width), height = Number(value.height);
    if (![x, y, width, height].every(Number.isFinite) || width <= 0 || height <= 0)
        throw new Error("`region` requires finite x, y and positive width, height.");
    return { x, y, width, height };
}
function parseArea(value) {
    if (value === undefined)
        return undefined;
    if (typeof value === "string")
        return value.trim();
    if (isRecord(value)) {
        const x = Number(value.x), y = Number(value.y), width = Number(value.width), height = Number(value.height);
        if (![x, y, width, height].every(Number.isFinite) || width <= 0 || height <= 0)
            throw new Error("`area` rectangle requires finite x, y and positive width, height.");
        return { x, y, width, height };
    }
    throw new Error('`area` must be "page", "drawing", a rectangle or an area string.');
}
function normalizeRelative(value) { return value.split(path.sep).join("/"); }
function relativePathOf(runtime, absolutePath) { return normalizeRelative(path.relative(runtime.workspaceRoot, absolutePath)); }
function ensureDir(dirPath) { mkdirSync(dirPath, { recursive: true }); return dirPath; }
function writeTempSvg(sessionDir, prefix, content, tempFiles) {
    const file = path.join(ensureDir(sessionDir), `.${prefix.replace(/[^A-Za-z0-9_.-]+/g, "-")}-${process.pid}-${++tempSequence}.svg`);
    writeFileSync(file, content, { encoding: "utf8", flag: "wx", mode: 0o600 });
    tempFiles.push(file);
    return file;
}
function positiveStepArg(args, key) {
    if (args[key] === undefined || args[key] === null)
        return undefined;
    const value = argNumber(args, key);
    if (value === undefined || value <= 0)
        throw new Error(`\`${key}\` must be a positive finite number.`);
    return value;
}
function safeMarginRatioArg(args) {
    if (args.safeMarginRatio === undefined || args.safeMarginRatio === null)
        return undefined;
    const value = argNumber(args, "safeMarginRatio");
    if (value === undefined || value < 0 || value > 0.5)
        throw new Error("`safeMarginRatio` must be a finite number between 0 and 0.5.");
    return value;
}
function readPngIhdr(filePath) {
    try {
        const bytes = readFileSync(filePath);
        if (bytes.length < 33 || !PNG_SIGNATURE.every((value, index) => bytes[index] === value)
            || bytes.readUInt32BE(8) !== 13 || bytes.toString("ascii", 12, 16) !== "IHDR")
            return null;
        const width = bytes.readUInt32BE(16), height = bytes.readUInt32BE(20);
        if (!(width > 0 && height > 0))
            return null;
        return { width, height, bitDepth: bytes[24], colorType: bytes[25], sizeBytes: bytes.length };
    }
    catch {
        return null;
    }
}
function inspectPreviewPng(filePath) {
    try {
        return inspectPngFile(filePath);
    }
    catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (!/Unsupported PNG/i.test(message))
            throw error;
        const header = readPngIhdr(filePath);
        if (!header)
            throw error;
        return { ...header, allBlank: false, nearWhiteRatio: 0, warning: `PNG pixel inspection skipped: ${message.split(" (file:")[0]}` };
    }
}
function isHiddenNode(node) { return (getEffectiveStyle(node, "display") ?? "").toLowerCase() === "none" || (getEffectiveStyle(node, "visibility") ?? "").toLowerCase() === "hidden"; }
function assertNotAborted(signal) { if (signal?.aborted)
    throw new Error("Operation aborted: request was cancelled."); }
function expectedSingleDims(width, height) {
    const valid = (v) => v !== undefined && Number.isFinite(v) && v >= 1 && v <= MAX_EXPORT_DIM;
    if (width !== undefined && height !== undefined && (!valid(width) || !valid(height) || width * height > MAX_EXPORT_PIXELS))
        return {};
    return { ...(valid(width) ? { width: Math.round(width) } : {}), ...(valid(height) ? { height: Math.round(height) } : {}) };
}
function verifyOutput(filePath, format, expected = {}) {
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
    if (format !== "png")
        return { sizeBytes: stats.size };
    const bytes = readFileSync(filePath);
    if (bytes.length < 24 || !PNG_SIGNATURE.every((value, index) => bytes[index] === value) || bytes.readUInt32BE(8) !== 13 || bytes.toString("ascii", 12, 16) !== "IHDR")
        throw new Error(`Export output is not a valid PNG with IHDR: ${filePath}`);
    const width = bytes.readUInt32BE(16), height = bytes.readUInt32BE(20);
    if (!(width > 0 && height > 0))
        throw new Error(`Export PNG has invalid IHDR dimensions (${width}x${height}): ${filePath}`);
    if (expected.width !== undefined && width !== expected.width)
        throw new Error(`Export PNG width ${width} does not match requested width ${expected.width}: ${filePath}`);
    if (expected.height !== undefined && height !== expected.height)
        throw new Error(`Export PNG height ${height} does not match requested height ${expected.height}: ${filePath}`);
    return { sizeBytes: stats.size, width, height };
}
function resolveSafe(runtime, targetPath, overwrite) {
    return resolveSafeOutputPath(runtime.workspaceRoot, runtime.store.sessionsDir, targetPath, { overwrite });
}
function assertNotInternal(runtime, resolved, rawPath) {
    const segments = resolved.relativePath.split(path.sep).map((segment) => segment.toLowerCase());
    if (segments.includes(".git"))
        throw new Error(`Refusing to write inside .git: ${rawPath}`);
    if (segments[0] === ".oc-inkscape" && segments[1] === "sessions")
        throw new Error(`Refusing to write inside internal session storage: ${rawPath}`);
    const rel = path.relative(runtime.store.sessionsDir, resolved.absolutePath);
    if (rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel)))
        throw new Error(`Refusing to write inside internal session storage: ${rawPath}`);
}
function safeBaseDir(runtime, rawPath) {
    const trimmed = rawPath.trim();
    if (trimmed === "." || trimmed === "./")
        return runtime.workspaceRoot;
    const resolved = resolveWorkspacePath(runtime.workspaceRoot, rawPath);
    assertNotInternal(runtime, resolved, rawPath);
    return ensureDir(resolved.absolutePath);
}
function resolveSingleOutput(runtime, rawPath, outputDir, filename, defaultName, overwrite) {
    let candidate = rawPath?.trim();
    if (!candidate)
        candidate = path.join(outputDir?.trim() || "exports", filename?.trim() || defaultName);
    else if (/[\\/]$/.test(candidate))
        candidate = path.join(candidate, filename?.trim() || defaultName);
    else {
        try {
            const resolved = resolveWorkspacePath(runtime.workspaceRoot, candidate);
            if (statSync(resolved.absolutePath).isDirectory())
                candidate = path.join(candidate, filename?.trim() || defaultName);
        }
        catch { /* new file or unsafe path; resolveSafe enforces safety */ }
    }
    const safe = resolveSafe(runtime, candidate, overwrite);
    ensureDir(path.dirname(safe.absolutePath));
    return safe;
}
function resolveMultiBase(runtime, rawTarget, outputDir, fallbackPrefix) {
    if (outputDir && !rawTarget)
        return { dir: safeBaseDir(runtime, outputDir), prefix: fallbackPrefix };
    if (!rawTarget)
        return { dir: safeBaseDir(runtime, "exports"), prefix: fallbackPrefix };
    const resolved = resolveWorkspacePath(runtime.workspaceRoot, rawTarget);
    assertNotInternal(runtime, resolved, rawTarget);
    if (/[\\/]$/.test(rawTarget))
        return { dir: ensureDir(resolved.absolutePath), prefix: fallbackPrefix };
    try {
        if (statSync(resolved.absolutePath).isDirectory())
            return { dir: ensureDir(resolved.absolutePath), prefix: fallbackPrefix };
    }
    catch { /* not existing yet */ }
    const ext = path.extname(resolved.absolutePath);
    if (ext) {
        const dirRel = path.dirname(resolved.relativePath);
        return { dir: dirRel === "." ? runtime.workspaceRoot : safeBaseDir(runtime, dirRel), prefix: path.basename(resolved.absolutePath, ext) };
    }
    return { dir: ensureDir(resolved.absolutePath), prefix: fallbackPrefix };
}
function plannedOutput(runtime, dir, name, overwrite) {
    const safe = resolveSafe(runtime, path.join(dir, name), overwrite);
    ensureDir(path.dirname(safe.absolutePath));
    return safe;
}
function prunePreviews(workspaceRoot, currentPath) {
    let root, dirPath, entries;
    try {
        root = realpathSync(workspaceRoot);
        dirPath = path.join(root, ".oc-inkscape", "previews");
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
    items.sort((a, b) => (b.mtime - a.mtime) || (a.full === currentPath ? -1 : b.full === currentPath ? 1 : b.name.localeCompare(a.name)));
    for (const item of items.slice(MAX_PREVIEW_FILES)) {
        try {
            if (lstatConfined(root, item.full, "file", dirPath))
                unlinkSync(item.full);
        }
        catch { /* best effort retention cleanup */ }
    }
}
/** Build preview and export tools bound to one runtime. */
export function createExportTools(runtime) {
    const renderPreview = {
        name: "doc_render_preview",
        description: "Render PNG previews of page, object or region with optional grid/safe-zone guides, auto-dark backdrop and inline image return.",
        inputSchema: { type: "object", properties: { docId: { type: "string" }, objectId: { type: "string" }, region: { type: "object", properties: { x: { type: "number" }, y: { type: "number" }, width: { type: "number" }, height: { type: "number" } } }, grid: { type: "boolean" }, minorGrid: { type: "boolean" }, majorStep: { type: "number" }, minorStep: { type: "number" }, safeZone: { oneOf: [{ type: "boolean" }, { type: "string" }] }, preset: { type: "string" }, safeMarginRatio: { type: "number" }, background: { type: "string" }, backgroundOpacity: { type: "number" }, dpi: { type: "number" }, width: { type: "number" }, height: { type: "number" }, autoDarkBackdrop: { type: "boolean" }, inlineImage: { type: "boolean" }, outputPath: { type: "string" }, path: { type: "string" }, overwrite: { type: "boolean" } }, required: ["docId"] },
        async handler(args, context) {
            const docId = reqString(args, "docId"), session = runtime.store.getSession(docId), svg = runtime.store.readWorkingCopy(docId);
            const root = parseSvg(svg), metrics = getCanvasMetrics(root), region = parseRegion(args.region), objectId = argString(args, "objectId");
            if (region && objectId)
                throw new Error("Specify either `region` or `objectId`, not both.");
            const majorStep = positiveStepArg(args, "majorStep"), minorStep = positiveStepArg(args, "minorStep"), safeMarginRatio = safeMarginRatioArg(args);
            const binary = await runtime.resolveBinary();
            if (!binary)
                throw new Error("Inkscape binary not found. Run inkscape_status for platform install guidance and ask the user for approval before installing Inkscape.");
            assertNotAborted(context?.signal);
            const grid = argBool(args, "grid") === true, safeRaw = args.safeZone, safeZone = typeof safeRaw === "string" || typeof safeRaw === "boolean" ? safeRaw : false;
            const preset = argString(args, "preset") ?? inferPreset(metrics.width, metrics.height), tempFiles = [];
            let renderSvgPath = session.workingPath;
            try {
                if (grid || safeZone === true || typeof safeZone === "string") {
                    const overlayOptions = {
                        grid, safeZone: safeZone, ...(preset ? { preset: preset } : {}),
                        ...(argBool(args, "minorGrid") === false ? { minorGrid: false } : {}),
                        ...(majorStep !== undefined ? { majorStep } : {}),
                        ...(minorStep !== undefined ? { minorStep } : {}),
                        ...(safeMarginRatio !== undefined ? { safeMarginRatio } : {}),
                    };
                    const overlay = buildPreviewOverlaySvg(metrics.width, metrics.height, metrics.viewBox, overlayOptions);
                    for (const child of parseSvg(`<svg xmlns="http://www.w3.org/2000/svg">${overlay}</svg>`).children) {
                        const copy = cloneSvgNode(child);
                        copy.parent = root;
                        root.children.push(copy);
                    }
                    renderSvgPath = writeTempSvg(session.sessionDir, "preview-guides", serializeSvg(root), tempFiles);
                }
                const requested = argString(args, "outputPath") ?? argString(args, "path"), overwrite = argBool(args, "overwrite") === true;
                const previewPath = requested
                    ? resolveSafe(runtime, requested, overwrite).absolutePath
                    : resolveSafe(runtime, path.join(runtime.workspaceRoot, ".oc-inkscape", "previews", `${session.id}-${Date.now()}-${++tempSequence}.png`), overwrite).absolutePath;
                ensureDir(path.dirname(previewPath));
                const background = argString(args, "background"), opacity = argNumber(args, "backgroundOpacity"), dpi = argNumber(args, "dpi"), width = argNumber(args, "width"), height = argNumber(args, "height"), outputOptions = runtime.runOptions(context?.signal);
                const spec = { format: "png", ...(region ? { area: region } : objectId ? {} : { area: "page" }), ...(objectId ? { exportId: objectId, exportIdOnly: true } : {}), ...(dpi !== undefined ? { dpi } : {}), ...(width !== undefined ? { width } : {}), ...(height !== undefined ? { height } : {}), ...(background !== undefined ? { background } : {}), ...(opacity !== undefined ? { backgroundOpacity: opacity } : {}) };
                await exportWithInkscape(binary, renderSvgPath, previewPath, { ...spec, ...outputOptions });
                let inspection = inspectPreviewPng(previewPath), autoDark = false, finalBackground = background;
                if (inspection.nearWhiteRatio >= NEAR_WHITE_RATIO_THRESHOLD && argBool(args, "autoDarkBackdrop") !== false && background === undefined) {
                    assertNotAborted(context?.signal);
                    await exportWithInkscape(binary, renderSvgPath, previewPath, { ...spec, background: "#333333", backgroundOpacity: 1, ...outputOptions });
                    autoDark = true;
                    finalBackground = "#333333";
                    inspection = inspectPreviewPng(previewPath);
                }
                prunePreviews(runtime.workspaceRoot, previewPath);
                const metadata = {
                    docId, previewPath, width: inspection.width, height: inspection.height, allBlank: inspection.allBlank, nearWhiteRatio: inspection.nearWhiteRatio,
                    autoDarkBackdrop: autoDark, region: region ?? null, ...(objectId ? { objectId } : {}), sizeBytes: inspection.sizeBytes, bitDepth: inspection.bitDepth,
                    colorType: inspection.colorType, background: finalBackground ?? null, grid, safeZone: typeof safeZone === "string" ? safeZone : safeZone === true,
                    ...(inspection.warning ? { warning: inspection.warning } : {}),
                };
                const text = JSON.stringify(metadata, null, 2);
                if (argBool(args, "inlineImage") === false)
                    return textResult(text);
                return imageResult(readFileSync(previewPath).toString("base64"), "image/png", text);
            }
            finally {
                for (const file of tempFiles) {
                    try {
                        unlinkSync(file);
                    }
                    catch { /* already removed */ }
                }
            }
        },
    };
    const exportTool = {
        name: "doc_export",
        description: "Export verified SVG, PDF, PNG, EPS or DXF deliverables, agency profiles, icon packs and per-layer PNGs with safe paths.",
        inputSchema: { type: "object", properties: { docId: { type: "string" }, format: { type: "string", enum: EXPORT_FORMATS }, profile: { type: "string", enum: Object.keys(PROFILES) }, outputPath: { type: "string" }, path: { type: "string" }, outputDir: { type: "string" }, filename: { type: "string" }, overwrite: { type: "boolean" }, textToPath: { type: "boolean" }, text_to_path: { type: "boolean" }, dpi: { type: "number" }, area: { oneOf: [{ type: "string" }, { type: "object" }] }, objectId: { type: "string" }, exportId: { type: "string" }, exportIdOnly: { type: "boolean" }, pruneDefs: { type: "boolean" }, background: { type: "string" }, backgroundOpacity: { type: "number" }, width: { type: "number" }, height: { type: "number" }, sizes: { type: "array", items: { type: "number" } } }, required: ["docId"] },
        async handler(args, context) {
            const docId = reqString(args, "docId"), session = runtime.store.getSession(docId), binary = await runtime.resolveBinary();
            if (!binary)
                throw new Error("Inkscape binary not found. Run inkscape_status for platform install guidance and ask the user for approval before installing Inkscape.");
            const profileArg = argString(args, "profile"), formatArg = argString(args, "format"), rawTarget = argString(args, "outputPath") ?? argString(args, "path");
            const outputDir = argString(args, "outputDir"), filenameArg = argString(args, "filename"), overwrite = argBool(args, "overwrite") === true;
            if (formatArg && !EXPORT_FORMATS.includes(formatArg))
                throw new Error(`Unsupported export format: ${formatArg}`);
            const profile = profileArg ? PROFILES[profileArg] : undefined;
            if (profileArg && !profile)
                throw new Error(`Unsupported export profile: ${profileArg}`);
            let format;
            if (profile)
                format = profile.format;
            else if (formatArg)
                format = formatArg;
            else {
                const ext = path.extname((rawTarget ?? filenameArg ?? "").toLowerCase());
                format = ext === ".pdf" ? "pdf" : ext === ".eps" ? "eps" : ext === ".dxf" ? "dxf" : ext === ".svg" ? "svg" : "png";
            }
            const prune = (argBool(args, "pruneDefs") ?? argBool(args, "prune_defs") ?? profile?.pruneDefs) === true;
            const textToPath = (argBool(args, "textToPath") ?? argBool(args, "text_to_path") ?? profile?.textToPath) === true;
            const dpi = argNumber(args, "dpi") ?? profile?.dpi, area = parseArea(args.area);
            const objectId = argString(args, "objectId") ?? argString(args, "exportId"), background = argString(args, "background"), backgroundOpacity = argNumber(args, "backgroundOpacity");
            const width = argNumber(args, "width"), height = argNumber(args, "height");
            const baseSpec = {
                format, ...(textToPath ? { textToPath: true } : {}), ...(dpi !== undefined ? { dpi } : {}), ...(area !== undefined ? { area } : {}),
                ...(objectId ? { exportId: objectId, exportIdOnly: argBool(args, "exportIdOnly") !== false } : {}), ...(background !== undefined ? { background } : {}),
                ...(backgroundOpacity !== undefined ? { backgroundOpacity } : {}), ...(width !== undefined ? { width } : {}), ...(height !== undefined ? { height } : {}),
                ...(format === "plain-svg" ? { plainSvg: true } : {}),
            };
            const originalSvg = runtime.store.readWorkingCopy(docId), tempFiles = [];
            try {
                assertNotAborted(context?.signal);
                let sourceSvg = originalSvg, prunedDefs, root;
                if (prune) {
                    root = parseSvg(originalSvg);
                    prunedDefs = pruneUnusedDefs(root);
                    sourceSvg = serializeSvg(root);
                }
                const sourceSvgPath = prune ? writeTempSvg(session.sessionDir, "export", sourceSvg, tempFiles) : session.workingPath;
                const outputOptions = runtime.runOptions(context?.signal);
                if (profile?.multi === "layers_png") {
                    const layerRoot = root ?? parseSvg(originalSvg);
                    const layers = layerRoot.children.filter((child) => child.type === "element" && isLayerNode(child));
                    const fallback = layerRoot.children.filter((child) => child.type === "element" && localName(child.name).toLowerCase() === "g" && Boolean(child.attrs.id));
                    const visible = (layers.length > 0 ? layers : fallback).filter((layer) => !isHiddenNode(layer) && Boolean(layer.attrs.id));
                    if (visible.length === 0)
                        throw new Error("No visible top-level layers found for layers_png export.");
                    const base = resolveMultiBase(runtime, rawTarget, outputDir, session.id);
                    const planned = visible.map((layer) => {
                        const layerId = layer.attrs.id, suffix = layerId.replace(/[^A-Za-z0-9_.-]+/g, "-");
                        return { layer, layerId, safe: plannedOutput(runtime, base.dir, `${base.prefix}-${suffix}.png`, overwrite) };
                    });
                    const outputs = [];
                    for (const item of planned) {
                        assertNotAborted(context?.signal);
                        const clone = cloneSvgNode(layerRoot);
                        clone.children = clone.children.filter((child) => {
                            if (child.type !== "element")
                                return false;
                            const tag = localName(child.name).toLowerCase();
                            return tag === "defs" || tag === "metadata" || child.attrs.id === item.layerId;
                        });
                        for (const child of clone.children)
                            child.parent = clone;
                        const layerSvgPath = writeTempSvg(session.sessionDir, `layer-${item.layerId}`, serializeSvg(clone), tempFiles), outPath = item.safe.absolutePath;
                        await exportWithInkscape(binary, layerSvgPath, outPath, { ...baseSpec, area: "page", exportId: item.layerId, exportIdOnly: false, ...outputOptions });
                        const verified = verifyOutput(outPath, "png");
                        outputs.push({ layerId: item.layerId, label: item.layer.attrs["inkscape:label"] ?? item.layer.attrs.label ?? item.layerId, outputPath: outPath, relativePath: relativePathOf(runtime, outPath), ...verified });
                    }
                    return jsonResult({ docId, ok: true, format: "png", profile: "layers_png", outputs, layers: outputs, files: outputs.map((entry) => entry.outputPath), count: outputs.length, ...(prunedDefs !== undefined ? { prunedDefs } : {}) });
                }
                if (profile?.multi === "icon_pack") {
                    const requested = Array.isArray(args.sizes) ? args.sizes.map(Number).filter((value) => Number.isFinite(value) && value > 0) : [];
                    const rawSizes = requested.length > 0 ? requested : profile.sizes ?? [32, 64, 180, 512, 1024];
                    const sizes = Array.from(new Set(rawSizes.map((value) => Math.max(1, Math.min(MAX_ICON_PX, Math.round(value)))))).slice(0, MAX_ICON_SIZES);
                    if (sizes.length === 0)
                        throw new Error("icon_pack requires at least one positive size.");
                    const iconRoot = root ?? parseSvg(sourceSvg), metrics = getCanvasMetrics(iconRoot);
                    const square = Math.abs(metrics.width - metrics.height) <= 1e-6 * Math.max(metrics.width, metrics.height, 1);
                    const base = resolveMultiBase(runtime, rawTarget, outputDir, session.id);
                    const planned = sizes.map((size) => ({ size, safe: plannedOutput(runtime, base.dir, `${base.prefix}-${size}.png`, overwrite) }));
                    const { height: _ignoredHeight, ...withoutHeight } = baseSpec, outputs = [];
                    for (const item of planned) {
                        assertNotAborted(context?.signal);
                        const outPath = item.safe.absolutePath;
                        const spec = square
                            ? { ...baseSpec, format: "png", width: item.size, height: item.size, ...outputOptions }
                            : { ...withoutHeight, format: "png", width: item.size, ...outputOptions };
                        await exportWithInkscape(binary, sourceSvgPath, outPath, spec);
                        const verified = verifyOutput(outPath, "png");
                        outputs.push({ size: item.size, outputPath: outPath, relativePath: relativePathOf(runtime, outPath), ...verified });
                    }
                    return jsonResult({ docId, ok: true, format: "png", profile: "icon_pack", square, outputs, files: outputs.map((entry) => entry.outputPath), count: outputs.length, ...(prunedDefs !== undefined ? { prunedDefs } : {}) });
                }
                const safe = resolveSingleOutput(runtime, rawTarget, outputDir, filenameArg, `${session.id}.${format === "plain-svg" ? "svg" : format}`, overwrite), outPath = safe.absolutePath;
                assertNotAborted(context?.signal);
                await exportWithInkscape(binary, sourceSvgPath, outPath, { ...baseSpec, ...outputOptions });
                const verified = verifyOutput(outPath, format, format === "png" ? expectedSingleDims(width, height) : {});
                const entry = { outputPath: outPath, relativePath: relativePathOf(runtime, outPath), ...verified };
                return jsonResult({
                    docId, ok: true, format, ...(profileArg ? { profile: profileArg } : {}), outputPath: outPath, path: outPath, relativePath: entry.relativePath,
                    sizeBytes: verified.sizeBytes, ...(verified.width !== undefined ? { width: verified.width, height: verified.height } : {}), verified: true,
                    outputs: [entry], files: [outPath], ...(textToPath ? { textToPath: true } : {}), ...(dpi !== undefined ? { dpi } : {}),
                    ...(objectId ? { objectId } : {}), ...(prunedDefs !== undefined ? { prunedDefs } : {}),
                });
            }
            finally {
                for (const file of tempFiles) {
                    try {
                        unlinkSync(file);
                    }
                    catch { /* already removed */ }
                }
            }
        },
    };
    return [renderPreview, exportTool];
}
//# sourceMappingURL=tools-export.js.map