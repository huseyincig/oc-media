/** Layer, paint, editable SVG vector text and color/filter editing MCP tools for oc-krita. */
import { existsSync, statSync } from "node:fs";
import { checkGlyphCoverage, discoverSystemFonts } from "./fonts-cmap.js";
import { sanitizeKritaSvg } from "./kra-inspect.js";
import { errorMessage, isObject } from "./mcp-stdio.js";
import { MAX_HEIGHT, MAX_PIXELS, MAX_WIDTH } from "./png-inspect.js";
import { resolveWorkspacePath } from "./session-store.js";
import { argBool, argNumber, argString, callBridgeChecked, describeSnapshot, findInstalledFont, jsonResult, longGermanCompounds, mergeGlyphTarget, parseGlyphSet, persistBridgeWorkingCopy, reqString, requireRunningBridge, throwIfAborted, } from "./tools-doc.js";
const LAYER_OP_KINDS = [
    "add_paint_layer", "add_vector_layer", "add_group_layer", "add_filter_layer", "add_transparency_mask",
    "add_filter_mask", "import_file_layer", "duplicate_layer", "delete_layer", "reorder_layer", "set_layer_props",
    "merge_down", "flatten", "crop_canvas", "resize_canvas",
];
const PAINT_OP_KINDS = [
    "list_brush_presets", "set_brush", "paint_stroke", "paint_shape", "flood_fill", "gradient_fill", "erase_stroke",
    "clear_layer", "set_selection", "clear_selection", "invert_selection", "grow_selection", "shrink_selection",
    "feather_selection",
];
const FILTER_OP_KINDS = [
    "levels", "curves", "hsv_adjustment", "color_balance", "gaussian_blur", "unsharp_mask", "sharpen",
    "desaturate", "invert", "convert_color_space", "list_filters", "describe_filter",
];
const COLOR_DEPTHS = ["U8", "U16", "F16", "F32"];
const OP_KEYS = ["op", "operation", "action", "opKind", "type", "kind"];
const FILTER_NESTED_KEYS = ["levels", "curves", "hsv", "hsvAdjustment", "balance", "colorBalance", "blur", "sharpen", "colorSpace", "color_space"];
const MAX_STROKE_POINTS = 4096;
const MAX_SVG_CHARS = 1_000_000;
const MAX_SELECTION_RADIUS = 500;
const SELECTION_MODES = ["replace", "add", "subtract", "intersect"];
function opKindOf(value) {
    for (const key of OP_KEYS) {
        const raw = value[key];
        if (typeof raw === "string" && raw.trim())
            return raw.trim();
    }
    return undefined;
}
function paramRecord(args) {
    const record = {};
    for (const [key, value] of Object.entries(args))
        if (key !== "docId" && key !== "ops" && key !== "label" && value !== undefined)
            record[key] = value;
    return record;
}
function normalizeOps(args, allowed, kindLabel) {
    const single = args.ops === undefined;
    let rawOps;
    if (single) {
        const base = paramRecord(args);
        if (!opKindOf(base)) {
            const kind = opKindOf(args);
            if (!kind)
                throw new Error(`Missing required ${kindLabel}.`);
            base.op = kind;
        }
        rawOps = [base];
    }
    else {
        if (!Array.isArray(args.ops))
            throw new Error("`ops` must be an array of operations.");
        if (args.ops.length < 1 || args.ops.length > 64)
            throw new Error("`ops` must contain between 1 and 64 operations.");
        rawOps = args.ops;
    }
    return rawOps.map((raw, index) => {
        if (!isObject(raw))
            throw new Error(`${single ? "" : `ops[${index}] `}must be an object.`);
        const copy = { ...raw }, kind = opKindOf(copy), prefix = single ? "" : `ops[${index}] `;
        if (!kind || !allowed.includes(kind))
            throw new Error(`${prefix}has unsupported ${kindLabel}: ${kind ?? "(missing)"}. Allowed: ${allowed.join(", ")}.`);
        for (const key of OP_KEYS)
            if (key !== "op" && copy[key] === kind)
                delete copy[key];
        copy.op = kind;
        return copy;
    });
}
function enrichBatchFailure(action, error, appliedOps, total, failedIndex, failedOp, snapshotId) {
    if (appliedOps.length === 0)
        return error instanceof Error ? error : new Error(String(error));
    const appliedList = appliedOps.join(", ");
    const snapshotNote = snapshotId ? `; pre-batch snapshotId=${snapshotId} restores the committed prefix cleanly` : "";
    const message = `${action} batch failed at ops[${Math.max(0, failedIndex)}] (${failedOp}) after applied ${appliedOps.length}/${total} operation(s) [${appliedList}]${snapshotNote}: ${errorMessage(error)}`;
    const wrapped = new Error(message, { cause: error });
    if (error instanceof Error) {
        wrapped.name = error.name;
        const code = error.code;
        if (typeof code === "string")
            wrapped.code = code;
    }
    return wrapped;
}
function resolveImportLayerPaths(runtime, op, prefix) {
    const copy = { ...op }, keys = ["path", "sourcePath", "file"].filter((key) => typeof copy[key] === "string" && copy[key].trim().length > 0);
    if (keys.length === 0)
        throw new Error(`${prefix}import_file_layer requires a workspace-confined path/sourcePath/file.`);
    const resolved = keys.map((key) => ({ key, absolutePath: resolveWorkspacePath(runtime.workspaceRoot, copy[key]).absolutePath }));
    const primary = resolved[0].absolutePath;
    if (!existsSync(primary))
        throw new Error(`${prefix}import_file_layer source file not found: ${primary}`);
    if (!statSync(primary).isFile())
        throw new Error(`${prefix}import_file_layer source is not a regular file: ${primary}`);
    for (const item of resolved)
        copy[item.key] = item.absolutePath;
    copy.path = primary;
    return copy;
}
function validatePoint(value, label) {
    if (Array.isArray(value)) {
        if (value.length < 2 || value.length > 3)
            throw new Error(`${label} must be [x, y] or [x, y, pressure].`);
        for (const coordinate of value)
            if (typeof coordinate !== "number" || !Number.isFinite(coordinate))
                throw new Error(`${label} coordinates must be finite numbers.`);
        return;
    }
    if (!isObject(value))
        throw new Error(`${label} must be an object { x, y, pressure? } or an [x, y] tuple.`);
    for (const key of ["x", "y"])
        if (typeof value[key] !== "number" || !Number.isFinite(value[key]))
            throw new Error(`${label}.${key} must be a finite number.`);
    if (value.pressure !== undefined && (typeof value.pressure !== "number" || !Number.isFinite(value.pressure)))
        throw new Error(`${label}.pressure must be a finite number.`);
}
function validatePaintParams(op, prefix) {
    const kind = op.op;
    let hasPoints = false;
    if (kind === "paint_shape" && op.stroke !== undefined && typeof op.stroke !== "string")
        throw new Error(`${prefix}paint_shape \`stroke\` must be a color string.`);
    for (const key of kind === "paint_stroke" || kind === "erase_stroke" ? ["points", "path", "stroke"] : ["points", "path"]) {
        const value = op[key];
        if (value === undefined)
            continue;
        if (!Array.isArray(value))
            throw new Error(`${prefix}\`${key}\` must be an array of points.`);
        if (value.length > MAX_STROKE_POINTS)
            throw new Error(`${prefix}\`${key}\` exceeds the ${MAX_STROKE_POINTS} point limit per stroke.`);
        value.forEach((point, index) => validatePoint(point, `${prefix}${key}[${index}]`));
        hasPoints = hasPoints || value.length > 0;
    }
    if ((kind === "paint_stroke" || kind === "erase_stroke") && !hasPoints)
        throw new Error(`${prefix}${kind} requires 1..${MAX_STROKE_POINTS} stroke points.`);
    if (kind === "set_brush") {
        const preset = argString(op, "name") ?? argString(op, "preset") ?? argString(op, "brush");
        if (!preset || !preset.trim())
            throw new Error(`${prefix}set_brush requires a brush preset name/preset/brush.`);
    }
    for (const key of ["size", "brushSize", "strokeWidth", "lineWidth"]) {
        const value = argNumber(op, key);
        if (value !== undefined && !(value > 0))
            throw new Error(`${prefix}\`${key}\` must be a positive number.`);
    }
    for (const key of ["opacity", "flow"]) {
        const value = argNumber(op, key);
        if (value !== undefined && (value < 0 || value > 1))
            throw new Error(`${prefix}\`${key}\` must be between 0 and 1.`);
    }
    if (kind === "paint_shape") {
        const shape = (argString(op, "shape") ?? "").trim().toLowerCase();
        if (shape === "line" && !hasPoints)
            throw new Error(`${prefix}paint_shape line requires points.`);
        for (const key of ["width", "height"]) {
            const value = argNumber(op, key);
            if (value !== undefined && !(value > 0))
                throw new Error(`${prefix}\`${key}\` must be a positive number for shapes.`);
        }
    }
    if (kind === "paint_stroke" && op.fallback !== undefined && op.fallback !== "raster")
        throw new Error(`${prefix}\`fallback\` must be "raster" when provided.`);
    if (kind === "grow_selection" || kind === "shrink_selection" || kind === "feather_selection") {
        for (const key of kind === "feather_selection" ? ["radius"] : ["xRadius", "yRadius"]) {
            const value = argNumber(op, key) ?? argNumber(op, "radius");
            if (value === undefined || !Number.isInteger(value) || value < 1 || value > MAX_SELECTION_RADIUS)
                throw new Error(`${prefix}${kind} requires an integer \`radius\` between 1 and ${MAX_SELECTION_RADIUS}.`);
        }
    }
    if (kind === "set_selection") {
        if (op.mode !== undefined && !SELECTION_MODES.includes(op.mode))
            throw new Error(`${prefix}selection \`mode\` must be one of: ${SELECTION_MODES.join(", ")}.`);
        if (op.ellipse !== undefined)
            op.ellipse = selectionRect(op.ellipse, prefix);
        else if (op.bounds === undefined && op.rect !== undefined)
            op.bounds = selectionRect(op.rect, prefix);
    }
}
function selectionRect(raw, prefix) {
    let x, y, width, height;
    if (Array.isArray(raw)) {
        const numbers = raw.slice(0, 4).map(Number);
        if (raw.length < 4 || numbers.some((n) => !Number.isFinite(n)))
            throw new Error(`${prefix}selection rect/ellipse must provide [x, y, width, height] with positive size.`);
        [x, y, width, height] = numbers;
    }
    else if (isObject(raw)) {
        x = argNumber(raw, "x") ?? 0;
        y = argNumber(raw, "y") ?? 0;
        width = argNumber(raw, "width");
        height = argNumber(raw, "height");
    }
    else
        throw new Error(`${prefix}selection rect/ellipse must be an object or [x, y, width, height] array.`);
    if (width === undefined || height === undefined || width <= 0 || height <= 0)
        throw new Error(`${prefix}selection rect/ellipse requires positive width and height.`);
    return { x: x, y: y, width, height };
}
function validateCanvasParams(op, prefix) {
    if (op.op !== "crop_canvas" && op.op !== "resize_canvas")
        return;
    for (const key of ["x", "y", "width", "height"]) {
        const value = argNumber(op, key);
        if (value === undefined || !Number.isInteger(value) || Math.abs(value) > MAX_WIDTH)
            throw new Error(`${prefix}${op.op} requires integer x, y, width and height within ${MAX_WIDTH}.`);
        op[key] = value;
    }
    const width = op.width, height = op.height;
    if (width <= 0 || height <= 0 || height > MAX_HEIGHT || width * height > MAX_PIXELS)
        throw new Error(`${prefix}canvas dimensions ${width}x${height} exceed limits (1..${MAX_WIDTH} per side and ${MAX_PIXELS} total pixels).`);
}
function escapeXml(value) {
    const map = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" };
    return value.replace(/[&<>"']/g, (ch) => map[ch]);
}
function compileTextSvg(args, text) {
    const x = argNumber(args, "x") ?? 0, y = argNumber(args, "y") ?? 0, fontSize = argNumber(args, "fontSize") ?? 32;
    if (!(fontSize > 0))
        throw new Error("`fontSize` must be a positive number.");
    const fontFamily = (argString(args, "fontFamily") ?? "sans-serif").trim() || "sans-serif", fill = (argString(args, "fill") ?? "#000000").trim() || "#000000";
    const align = (argString(args, "align") ?? "left").trim().toLowerCase(), anchor = align === "center" || align === "middle" ? "middle" : align === "right" || align === "end" ? "end" : "start";
    return `<svg xmlns="http://www.w3.org/2000/svg"><text x="${x}" y="${y}" font-family="${escapeXml(fontFamily)}" font-size="${fontSize}" fill="${escapeXml(fill)}" text-anchor="${anchor}" xml:space="preserve">${escapeXml(text)}</text></svg>`;
}
function extractSvgFamilies(svg) {
    const families = [], push = (raw) => {
        for (const part of raw.split(",")) {
            const family = part.trim().replace(/^["']+|["']+$/g, "").trim();
            if (family && !families.includes(family))
                families.push(family);
        }
    };
    const attrRe = /font-family\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>"']+))/gi, cssRe = /font-family\s*:\s*([^;}]+)/gi;
    let match;
    while ((match = attrRe.exec(svg)) !== null)
        push(match[1] ?? match[2] ?? match[3] ?? "");
    while ((match = cssRe.exec(svg)) !== null)
        push(match[1]);
    return families;
}
function extractSvgText(svg) {
    const body = svg.replace(/<\s*(?:script|style)\b[^>]*>[\s\S]*?<\s*\/\s*(?:script|style)\s*>/gi, " ").replace(/<[^>]+>/g, " ");
    return body.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (whole, entity) => {
        const lower = entity.toLowerCase();
        if (lower.startsWith("#")) {
            const hex = lower.startsWith("#x"), code = Number.parseInt(entity.slice(hex ? 2 : 1), hex ? 16 : 10);
            return Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
        }
        return { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" }[lower] ?? whole;
    }).replace(/\s+/g, " ").trim();
}
function buildVectorFontCheck(runtime, families, text, glyphSet) {
    const fonts = discoverSystemFonts(runtime.fontDirs ?? []), fontChecks = [], warnings = [];
    const target = mergeGlyphTarget(glyphSet, text);
    const german = glyphSet === "german" || /[äöüÄÖÜßẞ]/.test(text), turkish = glyphSet === "turkish" || /[ğüşöçıİĞÜŞÖÇ]/.test(text);
    for (const family of families) {
        const font = findInstalledFont(fonts, family);
        if (!font) {
            fontChecks.push({ family, installed: false, complete: false, ok: false, missing: [], missingCodePoints: [] });
            warnings.push({ code: "font_not_installed", severity: "error", family, message: `Font family "${family}" is not installed on this host; choose an exact installed family.` });
            continue;
        }
        const coverage = checkGlyphCoverage(font, target);
        fontChecks.push({ family, installed: true, fontPath: font.path, format: font.format, glyphCount: font.glyphCount, ...(glyphSet ? { glyphSet } : {}), coverage: coverage.coverage, complete: coverage.complete, ok: coverage.ok, missing: coverage.missing, missingCodePoints: coverage.missingCodePoints, glyphCheck: coverage });
        if (!coverage.complete)
            warnings.push({ code: "missing_glyphs", severity: "error", family, missing: coverage.missing, missingCodePoints: coverage.missingCodePoints, message: `Font "${family}" is missing glyphs for the SVG text: ${coverage.missing.join(" ")}` });
        if (german && coverage.missing.includes("ẞ"))
            warnings.push({ code: "german_uppercase_eszett", severity: "warning", family, message: `Font "${family}" lacks uppercase Eszett ẞ (U+1E9E); use explicit "SS" for uppercase German headlines and record the substitution.` });
        if (turkish && (coverage.missing.includes("İ") || coverage.missing.includes("ı")))
            warnings.push({ code: "turkish_dotted_i", severity: "warning", family, missing: coverage.missing.filter((ch) => ch === "İ" || ch === "ı"), message: `Font "${family}" lacks Turkish dotted İ (U+0130) or dotless ı (U+0131); keep them distinct and choose a fully covered family.` });
    }
    for (const token of longGermanCompounds(text))
        warnings.push({ code: "german_komposita", severity: "warning", token, message: `Long German Kompositum "${token}" may overflow narrow canvases; verify margins/safe zones and hyphenate only at morpheme boundaries.` });
    return { glyphSet: glyphSet ?? null, families, text, target, fontChecks, warnings, complete: fontChecks.every((check) => check.complete === true), ok: warnings.every((warning) => warning.severity !== "error") };
}
/** Build the four editing tools bound to one runtime. */
export function createEditTools(runtime) {
    const layerOps = { name: "doc_layer_ops", description: "Apply one layer operation or 1..64 operation batch: paint/vector/group/filter layers, masks, confined file import, duplicate, delete, reorder, properties (opacity 0..1), merge_down, flatten, crop_canvas/resize_canvas {x,y,width,height}. add_filter_layer/add_filter_mask honor explicit `filter` (for example gaussian_blur, unsharp_mask, or libkis IDs \"gaussian blur\"/\"unsharp\"). Snapshots before mutation.",
        inputSchema: { type: "object", properties: { docId: { type: "string" }, op: { type: "string", enum: LAYER_OP_KINDS }, ops: { type: "array", maxItems: 64, items: { type: "object" } }, filter: { type: "string", description: "Explicit filter ID/name for add_filter_layer and add_filter_mask (gaussian_blur/gaussian blur, unsharp_mask/unsharp, levels, curves, ...)." }, x: { type: "number" }, y: { type: "number" }, width: { type: "number" }, height: { type: "number" }, label: { type: "string" } }, required: ["docId"] },
        async handler(args, context) {
            const docId = reqString(args, "docId"), ops = normalizeOps(args, LAYER_OP_KINDS, "layer operation");
            throwIfAborted(context?.signal);
            ops.forEach((op, index) => validateCanvasParams(op, ops.length > 1 ? `ops[${index}] ` : ""));
            const normalized = ops.map((op, index) => op.op === "import_file_layer" ? resolveImportLayerPaths(runtime, op, ops.length > 1 ? `ops[${index}] ` : "") : op);
            const label = argString(args, "label") ?? `doc_layer_ops:${normalized.length === 1 ? String(normalized[0].op) : "batch"}`;
            const { client } = await requireRunningBridge(runtime, context?.signal), snapshot = runtime.store.snapshotWorkingCopy(docId, label);
            let current = runtime.store.getSession(docId);
            const results = [];
            let mutated = false;
            let failedIndex = -1, failedOp = "";
            try {
                for (let index = 0; index < normalized.length; index += 1) {
                    const op = normalized[index];
                    failedIndex = index;
                    failedOp = op.op;
                    const data = await callBridgeChecked(runtime, client, "doc_layer_ops", { ...op, document: current.workingPath }, context?.signal);
                    mutated = true;
                    current = await persistBridgeWorkingCopy(runtime, client, current, context?.signal);
                    results.push({ op: op.op, ...data });
                }
            }
            catch (error) {
                if (!mutated)
                    runtime.store.deleteSnapshot(docId, snapshot.id);
                throw enrichBatchFailure("doc_layer_ops", error, results.map((result) => String(result.op)), normalized.length, failedIndex, failedOp, mutated ? snapshot.id : null);
            }
            return jsonResult({ ok: true, docId, action: "doc_layer_ops", ...(normalized.length === 1 ? { op: normalized[0].op } : {}), applied: results.length, opCount: normalized.length, results, snapshotId: snapshot.id, snapshot: describeSnapshot(snapshot), workingPath: current.workingPath, snapshotCount: current.snapshotCount });
        } };
    const paintOps = { name: "doc_paint_ops", description: "List brush presets (read-only) or run 1..64 paint operations: set_brush, paint_stroke, paint_shape, flood_fill, gradient_fill, erase_stroke, clear_layer, set_selection (bounds, ellipse or polygon points; mode replace|add|subtract|intersect), clear_selection, invert_selection, grow_selection/shrink_selection/feather_selection (radius 1..500). Omit `preset` for raster strokes; native brush strokes (`preset`) are disabled by default and fail unless fallback=\"raster\". Strokes are capped at 4096 points; mutations snapshot first.",
        inputSchema: { type: "object", properties: { docId: { type: "string" }, op: { type: "string", enum: PAINT_OP_KINDS }, ops: { type: "array", maxItems: 64, items: { type: "object" } }, brush: { type: "string" }, preset: { type: "string" }, size: { type: "number" }, opacity: { type: "number" }, flow: { type: "number" }, color: { type: "string" }, points: { type: "array", maxItems: MAX_STROKE_POINTS }, shape: { type: "string" }, rect: {}, ellipse: {}, bounds: {}, mode: { type: "string", enum: SELECTION_MODES }, radius: { type: "number" }, fallback: { type: "string", enum: ["raster"] }, query: { type: "string" }, limit: { type: "number" }, label: { type: "string" } }, required: ["docId"] },
        async handler(args, context) {
            const docId = reqString(args, "docId"), ops = normalizeOps(args, PAINT_OP_KINDS, "paint operation");
            throwIfAborted(context?.signal);
            ops.forEach((op, index) => validatePaintParams(op, ops.length > 1 ? `ops[${index}] ` : ""));
            const label = argString(args, "label") ?? `doc_paint_ops:${ops.length === 1 ? String(ops[0].op) : "batch"}`;
            const { client } = await requireRunningBridge(runtime, context?.signal);
            let current = runtime.store.getSession(docId), snapshot, mutated = false;
            const results = [];
            let failedIndex = -1, failedOp = "";
            try {
                for (let index = 0; index < ops.length; index += 1) {
                    const op = ops[index];
                    failedIndex = index;
                    failedOp = op.op;
                    const mutating = op.op !== "list_brush_presets";
                    if (mutating && !snapshot)
                        snapshot = runtime.store.snapshotWorkingCopy(docId, label);
                    const data = await callBridgeChecked(runtime, client, "doc_paint_ops", { ...op, document: current.workingPath }, context?.signal);
                    if (mutating) {
                        mutated = true;
                        current = await persistBridgeWorkingCopy(runtime, client, current, context?.signal);
                    }
                    results.push({ op: op.op, ...data });
                }
            }
            catch (error) {
                if (snapshot && !mutated)
                    runtime.store.deleteSnapshot(docId, snapshot.id);
                throw enrichBatchFailure("doc_paint_ops", error, results.map((result) => String(result.op)), ops.length, failedIndex, failedOp, snapshot && mutated ? snapshot.id : null);
            }
            return jsonResult({ ok: true, docId, action: "doc_paint_ops", ...(ops.length === 1 ? { op: ops[0].op } : {}), applied: results.length, opCount: ops.length, results, snapshotId: snapshot?.id ?? null, snapshot: snapshot ? describeSnapshot(snapshot) : null, workingPath: current.workingPath, snapshotCount: current.snapshotCount });
        } };
    const vectorText = { name: "doc_vector_text", description: "Insert editable SVG vector shapes/text via addShapesFromSvg on a vector layer. Accepts sanitized raw SVG or structured text compiled to clean UTF-8 NFC SVG; returns cmap fontCheck warnings for German ẞ/Komposita and Turkish İ/ı.",
        inputSchema: { type: "object", properties: { docId: { type: "string" }, op: { type: "string", enum: ["addShapesFromSvg"] }, layerName: { type: "string" }, layer: { type: "string" }, svg: { type: "string" }, text: { type: "string" }, x: { type: "number" }, y: { type: "number" }, fontFamily: { type: "string" }, fontSize: { type: "number" }, fill: { type: "string" }, align: { type: "string", enum: ["left", "center", "right", "start", "middle", "end"] }, glyphSet: { type: "string", enum: ["german", "turkish", "latin_ext"] }, label: { type: "string" } }, required: ["docId"] },
        async handler(args, context) {
            const docId = reqString(args, "docId"), layerName = argString(args, "layerName") ?? argString(args, "layer"), glyphSet = parseGlyphSet(argString(args, "glyphSet"));
            throwIfAborted(context?.signal);
            const opName = (argString(args, "op") ?? "addShapesFromSvg").trim();
            if (opName !== "addShapesFromSvg")
                throw new Error(`Unsupported doc_vector_text operation: ${opName}. Use addShapesFromSvg.`);
            let rawSvg = argString(args, "svg"), text = "";
            if (rawSvg === undefined || rawSvg.length === 0) {
                const structured = argString(args, "text");
                if (!structured || !structured.trim())
                    throw new Error("doc_vector_text requires `svg` or structured `text`.");
                rawSvg = compileTextSvg(args, structured);
                text = structured;
            }
            else {
                if (!rawSvg.trim())
                    throw new Error("`svg` must be a non-empty string.");
                text = extractSvgText(rawSvg);
            }
            const normalized = rawSvg.normalize("NFC");
            if (normalized.length > MAX_SVG_CHARS)
                throw new Error(`SVG markup exceeds the ${MAX_SVG_CHARS} character limit.`);
            const clean = sanitizeKritaSvg(normalized).normalize("NFC");
            if (!clean.trim())
                throw new Error("SVG markup is empty after sanitization.");
            const cleanText = text.normalize("NFC"), families = extractSvgFamilies(clean), fontCheck = buildVectorFontCheck(runtime, families, cleanText, glyphSet);
            const { client } = await requireRunningBridge(runtime, context?.signal), session = runtime.store.getSession(docId);
            const snapshot = runtime.store.snapshotWorkingCopy(docId, argString(args, "label") ?? "doc_vector_text");
            let data, updated, mutated = false;
            try {
                data = await callBridgeChecked(runtime, client, "doc_vector_text", { document: session.workingPath, op: "addShapesFromSvg", ...(layerName ? { layer: layerName } : {}), svg: clean, ...(glyphSet ? { glyphSet } : {}) }, context?.signal);
                mutated = true;
                updated = await persistBridgeWorkingCopy(runtime, client, session, context?.signal);
            }
            catch (error) {
                if (!mutated)
                    runtime.store.deleteSnapshot(docId, snapshot.id);
                throw error;
            }
            return jsonResult({ ok: true, docId, action: "doc_vector_text", op: "addShapesFromSvg", ...(layerName ? { layerName } : {}), svgLength: clean.length, normalized: true, ...(typeof data.shapeCount === "number" ? { shapeCount: data.shapeCount } : {}), result: data, fontCheck, snapshotId: snapshot.id, snapshot: describeSnapshot(snapshot), workingPath: updated.workingPath, snapshotCount: updated.snapshotCount });
        } };
    const filterColor = { name: "doc_filter_color", description: "Apply allowlisted color/filter ops (levels, curves, HSV, color balance, blur, unsharp mask, sharpen, desaturate, invert, explicit color-space conversion), or read-only list_filters and describe_filter {filter}. Snapshots before mutation; nonDestructive defaults true for filter layer/mask workflows.",
        inputSchema: { type: "object", properties: { docId: { type: "string" }, op: { type: "string", enum: FILTER_OP_KINDS }, layer: { type: "string" }, filter: { type: "string", description: "Filter name for describe_filter." }, nonDestructive: { type: "boolean" }, levels: {}, curves: {}, hsv: {}, balance: {}, blur: {}, sharpen: {}, colorSpace: {}, colorModel: { type: "string" }, colorDepth: { type: "string", enum: COLOR_DEPTHS }, colorProfile: { type: "string" }, label: { type: "string" } }, required: ["docId", "op"] },
        async handler(args, context) {
            const docId = reqString(args, "docId"), op = reqString(args, "op").trim();
            throwIfAborted(context?.signal);
            if (!FILTER_OP_KINDS.includes(op))
                throw new Error(`Unsupported doc_filter_color operation: ${op}. Allowed: ${FILTER_OP_KINDS.join(", ")}.`);
            const session = runtime.store.getSession(docId);
            if (op === "list_filters" || op === "describe_filter") {
                const filter = op === "describe_filter" ? reqString(args, "filter") : undefined;
                const { client } = await requireRunningBridge(runtime, context?.signal);
                const data = await callBridgeChecked(runtime, client, "doc_filter_color", { op, document: session.workingPath, ...(filter ? { filter } : {}) }, context?.signal);
                return jsonResult({ ok: true, docId, action: "doc_filter_color", op, ...data });
            }
            const params = { ...paramRecord(args), op };
            for (const sourceKey of FILTER_NESTED_KEYS) {
                const source = args[sourceKey];
                if (!isObject(source))
                    continue;
                for (const [key, value] of Object.entries(source))
                    if (value !== undefined && params[key] === undefined)
                        params[key] = value;
            }
            if (op === "convert_color_space") {
                const colorModel = (argString(params, "colorModel") ?? argString(params, "color_model") ?? argString(params, "model") ?? "").trim();
                const colorDepth = (argString(params, "colorDepth") ?? argString(params, "color_depth") ?? argString(params, "depth") ?? "").trim();
                const colorProfile = (argString(params, "colorProfile") ?? argString(params, "color_profile") ?? argString(params, "profile") ?? "").trim();
                if (!colorModel || !colorDepth || !colorProfile)
                    throw new Error("convert_color_space requires explicit colorModel, colorDepth and colorProfile (for example RGBA, U8/U16/F16 and sRGB-elle-V2-srgbtrc.icc).");
                if (!COLOR_DEPTHS.includes(colorDepth))
                    throw new Error(`Unsupported colorDepth "${colorDepth}". Use ${COLOR_DEPTHS.join(", ")}.`);
                params.colorModel = colorModel;
                params.colorDepth = colorDepth;
                params.colorProfile = colorProfile;
            }
            params.nonDestructive = argBool(args, "nonDestructive") ?? op !== "convert_color_space";
            const label = argString(args, "label") ?? `doc_filter_color:${op}`, { client } = await requireRunningBridge(runtime, context?.signal);
            const snapshot = runtime.store.snapshotWorkingCopy(docId, label);
            let data, updated, mutated = false;
            try {
                data = await callBridgeChecked(runtime, client, "doc_filter_color", { ...params, op, document: session.workingPath }, context?.signal);
                mutated = true;
                updated = await persistBridgeWorkingCopy(runtime, client, session, context?.signal);
            }
            catch (error) {
                if (!mutated)
                    runtime.store.deleteSnapshot(docId, snapshot.id);
                throw error;
            }
            return jsonResult({ ok: true, docId, action: "doc_filter_color", op, nonDestructive: params.nonDestructive, ...data, snapshotId: snapshot.id, snapshot: describeSnapshot(snapshot), workingPath: updated.workingPath, snapshotCount: updated.snapshotCount });
        } };
    return [layerOps, paintOps, vectorText, filterColor];
}
//# sourceMappingURL=tools-edit.js.map