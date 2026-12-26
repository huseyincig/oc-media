/** Layer, mask, selection, color-grading and GEGL filter editing MCP tools for oc-gimp with pre-mutation snapshots and atomic XCF commits. */
import { chmodSync, copyFileSync, unlinkSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { MAX_DIM } from "./types.js";
import { isObject, textResult } from "./mcp-stdio.js";
import { runGimpJob } from "./gimp-runner.js";
import { resolveWorkspacePath } from "./session-store.js";
import { requireGimpBinary } from "./tools-doc.js";
const EDIT_OP_KINDS = [
    "add_layer", "import_layer", "duplicate_layer", "delete_layer", "reorder_layer", "set_layer_props", "merge_down",
    "flatten", "crop", "resize_canvas", "scale_image", "scale_layer", "rotate_layer", "flip_layer", "trim_to_content",
    "add_text_layer", "edit_text_layer", "fill_layer", "gradient_fill",
];
const MASK_OP_KINDS = [
    "add_mask", "apply_mask", "remove_mask", "invert_mask", "feather_mask", "levels_mask", "knockout_color",
    "luminosity_lights", "luminosity_midtones", "luminosity_darks",
];
const MASK_TYPES = ["white", "black", "alpha", "selection", "grayscale_copy"];
const SELECTION_OP_KINDS = [
    "select_rect", "select_ellipse", "select_by_color", "select_contiguous", "select_polygon", "select_all", "select_none", "invert",
    "grow", "shrink", "feather", "sharpen", "clear_selection", "fill_selection", "mask_from_selection",
];
const COLOR_GRADE_OPS = [
    "levels", "curves", "exposure", "brightness_contrast", "hue_saturation", "color_balance", "color_temperature",
    "desaturate", "auto_white_balance", "stretch_contrast", "invert",
];
const FILTER_OPS = ["add_filter", "list_filters", "edit_filter", "remove_filter", "merge_filters", "smart_sharpen"];
const FILTER_OP_ALLOWLIST = new Set([
    "gegl:gaussian-blur", "gegl:unsharp-mask", "gegl:dropshadow", "gegl:vignette", "gegl:noise-reduction",
    "gegl:high-pass", "gegl:bloom", "gegl:emboss", "gegl:lens-blur", "gegl:color-to-alpha", "gegl:median-blur",
    "gegl:motion-blur-linear", "gegl:pixelize", "gegl:oilify", "gegl:ripple", "gegl:exposure", "gegl:levels",
    "gegl:color-temperature", "gegl:stretch-contrast", "gegl:invert-gamma", "gimp:levels", "gimp:curves",
    "gimp:brightness-contrast", "gimp:hue-saturation", "gimp:color-balance", "gimp:desaturate",
]);
const FORBIDDEN_FILTER_PROP_RE = /(?:path|file|uri|url|output|input|dir|folder)/i;
const BLOCKED_SINGLE_OP_KEYS = new Set(["docId", "ops", "operations", "actions", "steps"]);
const MAX_PIXELS = 64_000_000;
let mutationSequence = 0;
function argString(args, key) { return typeof args[key] === "string" ? args[key] : undefined; }
function reqString(args, key) {
    const value = argString(args, key);
    if (!value || !value.trim())
        throw new Error(`Missing required string argument "${key}".`);
    return value;
}
function argBool(args, key) { return typeof args[key] === "boolean" ? args[key] : undefined; }
function jsonResult(payload) { return textResult(JSON.stringify(payload, null, 2)); }
function describeSnapshot(snapshot) {
    return { id: snapshot.id, number: snapshot.number, fileName: snapshot.fileName, path: snapshot.path, label: snapshot.label, createdAt: snapshot.createdAt, sizeBytes: snapshot.sizeBytes };
}
function opKind(op) {
    for (const key of ["kind", "op", "type", "action", "opKind"]) {
        const value = op[key];
        if (typeof value === "string" && value.trim())
            return value.trim();
    }
    return undefined;
}
function requireOp(value, allowed, label) {
    if (!allowed.includes(value))
        throw new Error(`Unsupported ${label}: ${value}`);
    return value;
}
function paramRecord(args) {
    const record = {};
    for (const [key, value] of Object.entries(args))
        if (!BLOCKED_SINGLE_OP_KEYS.has(key) && value !== undefined)
            record[key] = value;
    return record;
}
function toFiniteNumber(value) {
    if (typeof value === "number" && Number.isFinite(value))
        return value;
    if (typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value)))
        return Number(value);
    return undefined;
}
function assertDimensions(record, label) {
    for (const name of ["width", "height"]) {
        const raw = record[name];
        if (raw === undefined || raw === null)
            continue;
        const value = toFiniteNumber(raw);
        if (value === undefined || value <= 0)
            throw new Error(`${label}.${name} must be a positive finite number.`);
        if (value > MAX_DIM)
            throw new Error(`${label}.${name} exceeds maximum ${MAX_DIM}px.`);
    }
    const width = toFiniteNumber(record.width), height = toFiniteNumber(record.height);
    if (width !== undefined && height !== undefined && width * height > MAX_PIXELS) {
        throw new Error(`${label} exceeds maximum ${MAX_PIXELS} pixels.`);
    }
}
function validateFilterProps(value, label = "props") {
    if (value === undefined)
        return;
    if (!isObject(value))
        throw new Error(`\`${label}\` must be an object.`);
    for (const [key, raw] of Object.entries(value)) {
        if (FORBIDDEN_FILTER_PROP_RE.test(key))
            throw new Error(`Filter property "${key}" is not allowed.`);
        const ok = typeof raw === "number" ? Number.isFinite(raw)
            : typeof raw === "boolean" ? true
                : typeof raw === "string" ? raw.length <= 256 : false;
        if (!ok)
            throw new Error(`Filter property "${key}" must be a finite number, boolean, or string of at most 256 characters.`);
    }
}
function validatePolygon(points) {
    if (!Array.isArray(points) || points.length < 3 || points.length > 1024)
        throw new Error("`points` must contain between 3 and 1024 {x, y} points.");
    points.forEach((point, index) => {
        if (!isObject(point) || !Number.isFinite(point.x) || !Number.isFinite(point.y))
            throw new Error(`points[${index}] requires finite numeric x and y.`);
    });
}
function validateFilterEdit(args) {
    const { index, filterName, opacity, visible } = args;
    if (index !== undefined && !(Number.isInteger(index) && index >= 0))
        throw new Error("`index` must be a non-negative integer.");
    if (filterName !== undefined && !(typeof filterName === "string" && filterName))
        throw new Error("`filterName` must be a non-empty string.");
    if (index === undefined && filterName === undefined)
        throw new Error("edit_filter requires `index` or `filterName`.");
    if (opacity !== undefined && !(typeof opacity === "number" && opacity >= 0 && opacity <= 1))
        throw new Error("`opacity` must be a number from 0 to 1.");
    if (visible !== undefined && typeof visible !== "boolean")
        throw new Error("`visible` must be a boolean.");
    const hasProps = ["props", "properties", "settings"].some((key) => isObject(args[key]) && Object.keys(args[key]).length > 0);
    if (!hasProps && opacity === undefined && visible === undefined)
        throw new Error("edit_filter requires `props`, `opacity` or `visible`.");
}
async function listFilters(runtime, docId, params, context) {
    const binary = await requireGimpBinary(runtime), session = runtime.store.getSession(docId);
    const options = runtime.runOptions ? runtime.runOptions(context?.signal) : (context?.signal ? { signal: context.signal } : {});
    const result = await runGimpJob(binary, { action: "filter_list", workingXcfPath: session.workingPath, params }, options);
    if (!result.ok)
        throw new Error(result.error ?? "GIMP filter_list failed.");
    return jsonResult({ ...result.data, docId, action: "filter_ops", op: "list_filters", ok: true, workingPath: session.workingPath, snapshotCount: session.snapshotCount });
}
function fillMissing(target, source) {
    if (!isObject(source))
        return;
    for (const [key, value] of Object.entries(source)) {
        if (!BLOCKED_SINGLE_OP_KEYS.has(key) && value !== undefined && target[key] === undefined)
            target[key] = value;
    }
}
function fillGeometry(target, args) {
    for (const key of ["geometry", "region"]) {
        const box = args[key];
        if (!isObject(box))
            continue;
        for (const field of ["x", "y", "width", "height"])
            if (target[field] === undefined && box[field] !== undefined)
                target[field] = box[field];
    }
}
async function executeMutation(runtime, docId, action, params, label, context) {
    const binary = await requireGimpBinary(runtime), session = runtime.store.getSession(docId);
    const snapshot = runtime.store.snapshotWorkingCopy(docId, label);
    const tempPath = path.join(session.sessionDir, `.${action}-${process.pid}-${Date.now()}-${++mutationSequence}.xcf`);
    let committed = false;
    try {
        copyFileSync(session.workingPath, tempPath);
        try {
            chmodSync(tempPath, 0o600);
        }
        catch { /* best effort on Windows */ }
        const options = runtime.runOptions ? runtime.runOptions(context?.signal) : (context?.signal ? { signal: context.signal } : {});
        const result = await runGimpJob(binary, { action, workingXcfPath: tempPath, params }, options);
        if (!result.ok)
            throw new Error(result.error ?? `GIMP ${action} failed.`);
        const updated = runtime.store.commitWorkingFile(docId, tempPath, { snapshot: false });
        committed = true;
        return { snapshot, updated, data: result.data ?? {} };
    }
    catch (error) {
        if (!committed)
            runtime.store.deleteSnapshot(docId, snapshot.id);
        throw error;
    }
    finally {
        try {
            unlinkSync(tempPath);
        }
        catch { /* committed or removed temp file */ }
    }
}
function mutationResult(docId, action, outcome, extra = {}) {
    return jsonResult({
        ...outcome.data, ...extra, docId, action, ok: true, snapshotId: outcome.snapshot.id,
        snapshot: describeSnapshot(outcome.snapshot), workingPath: outcome.updated.workingPath,
        snapshotCount: outcome.updated.snapshotCount, inspect: outcome.data.inspect ?? outcome.data,
    });
}
/** Build the five editing tools bound to one runtime. */
export function createEditTools(runtime) {
    const editBatch = {
        name: "doc_edit_batch",
        description: "Apply 1..64 typed layer, canvas, transform, fill and text operations in one GIMP batch with snapshot rollback and workspace-confined imports.",
        inputSchema: { type: "object", properties: { docId: { type: "string" }, ops: { type: "array", items: { type: "object", properties: { kind: { type: "string", enum: EDIT_OP_KINDS }, lineSpacing: { type: "number" }, justification: { type: "string", enum: ["left", "right", "center", "fill"] }, letterSpacing: { type: "number" } } } }, label: { type: "string" } }, required: ["docId", "ops"] },
        async handler(args, context) {
            const docId = reqString(args, "docId");
            if (!Array.isArray(args.ops))
                throw new Error("`ops` must be an array of edit operations.");
            if (args.ops.length < 1 || args.ops.length > 64)
                throw new Error("`ops` must contain between 1 and 64 operations.");
            const normalizedOps = args.ops.map((raw, index) => {
                if (!isObject(raw))
                    throw new Error(`ops[${index}] must be an object.`);
                const copy = { ...raw };
                const kind = opKind(copy);
                if (!kind || !EDIT_OP_KINDS.includes(kind))
                    throw new Error(`ops[${index}] has unsupported edit operation: ${kind ?? "(missing)"}`);
                assertDimensions(copy, `ops[${index}]`);
                if (kind === "import_layer") {
                    const sourceKeys = ["path", "sourcePath", "file"].filter((key) => typeof copy[key] === "string" && copy[key].trim().length > 0);
                    if (sourceKeys.length === 0)
                        throw new Error(`ops[${index}] import_layer requires a workspace-relative path/sourcePath/file.`);
                    for (const key of sourceKeys)
                        copy[key] = resolveWorkspacePath(runtime.workspaceRoot, copy[key]).absolutePath;
                }
                return copy;
            });
            const label = argString(args, "label") ?? "doc_edit_batch";
            const outcome = await executeMutation(runtime, docId, "edit_batch", { ops: normalizedOps }, label, context);
            const applied = typeof outcome.data.applied === "number" ? outcome.data.applied : normalizedOps.length;
            return mutationResult(docId, "edit_batch", outcome, { applied, label, opCount: normalizedOps.length });
        },
    };
    const maskOps = {
        name: "doc_mask_ops",
        description: "Add, invert, feather, levels-adjust, apply or remove layer masks; create luminosity masks or knockout a uniform background color.",
        inputSchema: { type: "object", properties: { docId: { type: "string" }, op: { type: "string", enum: MASK_OP_KINDS }, layer: { oneOf: [{ type: "string" }, { type: "number" }] }, maskType: { type: "string", enum: MASK_TYPES }, color: { type: "string" }, threshold: { type: "number" }, feather: { type: "number" }, levels: { type: "object" }, merge: { type: "boolean", description: "Bake GEGL-backed mask effects into the layer instead of keeping them non-destructive (knockout_color defaults to true)." }, label: { type: "string" } }, required: ["docId", "op"] },
        async handler(args, context) {
            const docId = reqString(args, "docId"), op = requireOp(reqString(args, "op"), MASK_OP_KINDS, "mask operation");
            const params = paramRecord(args);
            params.op = op;
            params.kind = op;
            if (args.maskType !== undefined && args.maskType !== null) {
                const normalized = typeof args.maskType === "string" ? args.maskType.trim().toLowerCase() : "";
                if (!MASK_TYPES.includes(normalized))
                    throw new Error(`Unsupported maskType: ${String(args.maskType)}. Allowed: ${MASK_TYPES.join(", ")}.`);
                params.maskType = normalized;
            }
            fillMissing(params, args.levels);
            if (op === "knockout_color" && params.transparencyThreshold === undefined && params.threshold !== undefined)
                params.transparencyThreshold = params.threshold;
            assertDimensions(params, "mask");
            const label = argString(args, "label") ?? `doc_mask_ops:${op}`;
            const outcome = await executeMutation(runtime, docId, "mask_ops", params, label, context);
            return mutationResult(docId, "mask_ops", outcome, { op, label });
        },
    };
    const selectionOps = {
        name: "doc_selection_ops",
        description: "Create geometric, polygon or color selections, grow/shrink/feather/sharpen them, clear or fill selections, and convert selections to layer masks.",
        inputSchema: { type: "object", properties: { docId: { type: "string" }, op: { type: "string", enum: SELECTION_OP_KINDS }, x: { type: "number" }, y: { type: "number" }, width: { type: "number" }, height: { type: "number" }, geometry: { type: "object" }, region: { type: "object" }, points: { type: "array", minItems: 3, maxItems: 1024, items: { type: "object", properties: { x: { type: "number" }, y: { type: "number" } }, required: ["x", "y"] } }, color: { type: "string" }, threshold: { type: "number" }, sampleMerged: { type: "boolean" }, selectTransparent: { type: "boolean" }, diagonal: { type: "boolean" }, antialias: { type: "boolean" }, radius: { type: "number" }, steps: { type: "number" }, layer: { oneOf: [{ type: "string" }, { type: "number" }] }, operation: { type: "string" }, fillType: { type: "string" }, label: { type: "string" } }, required: ["docId", "op"] },
        async handler(args, context) {
            const docId = reqString(args, "docId"), op = requireOp(reqString(args, "op"), SELECTION_OP_KINDS, "selection operation");
            const params = paramRecord(args);
            params.op = op;
            params.kind = op;
            fillGeometry(params, args);
            assertDimensions(params, "selection");
            if (op === "select_polygon")
                validatePolygon(args.points);
            const label = argString(args, "label") ?? `doc_selection_ops:${op}`;
            const outcome = await executeMutation(runtime, docId, "selection_ops", params, label, context);
            return mutationResult(docId, "selection_ops", outcome, { op, label });
        },
    };
    const colorGrade = {
        name: "doc_color_grade",
        description: "Grade tone and color with levels, curves, exposure, brightness/contrast, hue/saturation, color balance, temperature, desaturate, auto white balance, stretch contrast or invert; non-destructive DrawableFilter by default.",
        inputSchema: { type: "object", properties: { docId: { type: "string" }, op: { type: "string", enum: COLOR_GRADE_OPS }, layer: { oneOf: [{ type: "string" }, { type: "number" }] }, merge: { type: "boolean" }, channel: { type: "string" }, levels: { type: "object" }, curves: {}, exposure: {}, balance: { type: "object" }, temp: {}, brightness: { type: "number" }, contrast: { type: "number" }, hue: { type: "number", description: "Degrees, -180..180." }, saturation: { type: "number", description: "-100..100." }, lightness: { type: "number", description: "-100..100." }, shadow: { type: "number" }, shadows: { type: "object", description: "color_balance {cyanRed, magentaGreen, yellowBlue}, each -100..100." }, midtones: { description: "color_balance object, same units as shadows." }, highlights: { description: "color_balance object, same units as shadows." }, preserveLuminosity: { type: "boolean" }, mode: { type: "string" }, label: { type: "string" } }, required: ["docId", "op"] },
        async handler(args, context) {
            const docId = reqString(args, "docId"), op = requireOp(reqString(args, "op"), COLOR_GRADE_OPS, "color grade operation");
            const params = paramRecord(args);
            params.op = op;
            params.kind = op;
            params.merge = argBool(args, "merge") === true;
            fillMissing(params, args.levels);
            if (isObject(args.curves))
                fillMissing(params, args.curves);
            if (isObject(args.exposure)) {
                for (const [key, value] of Object.entries(args.exposure))
                    if (!BLOCKED_SINGLE_OP_KEYS.has(key) && key !== "exposure" && value !== undefined && params[key] === undefined)
                        params[key] = value;
                const legacy = args.exposure.exposure ?? args.exposure.ev;
                if (typeof legacy === "number")
                    params.exposure = legacy;
                else
                    delete params.exposure;
            }
            fillMissing(params, args.balance);
            if (isObject(args.temp))
                fillMissing(params, args.temp);
            else if (typeof args.temp === "number" && params.temperature === undefined)
                params.temperature = args.temp;
            const label = argString(args, "label") ?? `doc_color_grade:${op}`;
            const outcome = await executeMutation(runtime, docId, "color_grade", params, label, context);
            const graded = Array.isArray(outcome.data.results) && isObject(outcome.data.results[0]) ? outcome.data.results[0] : {};
            return mutationResult(docId, "color_grade", outcome, {
                op, label, merge: params.merge === true, destructive: graded.destructive === true,
                ...(graded.fallbackReason ? { fallbackReason: graded.fallbackReason } : {}),
            });
        },
    };
    const filterOps = {
        name: "doc_filter_ops",
        description: "Manage non-destructive GEGL DrawableFilter stacks and run luminosity-focused smart_sharpen using validated gegl:* or gimp:* operation names only. list_filters is read-only; edit_filter changes props/opacity/visible in place, selected by index or a unique filterName.",
        inputSchema: { type: "object", properties: { docId: { type: "string" }, op: { type: "string", enum: FILTER_OPS }, layer: { oneOf: [{ type: "string" }, { type: "number" }] }, filter: { type: "string" }, filterName: { type: "string" }, index: { type: "integer", minimum: 0 }, opacity: { type: "number", minimum: 0, maximum: 1 }, visible: { type: "boolean" }, props: { type: "object" }, radius: { type: "number" }, amount: { type: "number" }, threshold: { type: "number" }, label: { type: "string" } }, required: ["docId", "op"] },
        async handler(args, context) {
            const docId = reqString(args, "docId"), op = requireOp(reqString(args, "op"), FILTER_OPS, "filter operation");
            if (args.filter !== undefined && typeof args.filter !== "string")
                throw new Error("`filter` must be an allowlisted gegl:* or gimp:* operation name.");
            const filterName = argString(args, "filter") ?? argString(args, "operation");
            if (filterName !== undefined && !FILTER_OP_ALLOWLIST.has(filterName)) {
                throw new Error(`Unsupported filter operation "${filterName}". Use an allowlisted operation name (for example gegl:unsharp-mask).`);
            }
            if (op === "add_filter" && !filterName)
                throw new Error("doc_filter_ops add_filter requires an allowlisted `filter` operation name such as gegl:unsharp-mask.");
            for (const key of ["props", "properties", "settings"])
                validateFilterProps(args[key], key);
            const params = paramRecord(args);
            params.op = op;
            params.kind = op;
            if (op === "add_filter" && typeof args.filterName === "string" && params.name === undefined)
                params.name = args.filterName;
            if (op === "list_filters")
                return listFilters(runtime, docId, params, context);
            if (op === "edit_filter")
                validateFilterEdit(args);
            const label = argString(args, "label") ?? `doc_filter_ops:${op}`;
            const outcome = await executeMutation(runtime, docId, "filter_ops", params, label, context);
            return mutationResult(docId, "filter_ops", outcome, { op, ...(filterName ? { filter: filterName } : {}), label });
        },
    };
    return [editBatch, maskOps, selectionOps, colorGrade, filterOps];
}
//# sourceMappingURL=tools-edit.js.map