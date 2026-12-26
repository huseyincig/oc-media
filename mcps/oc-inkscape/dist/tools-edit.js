/** Editing, alignment, path operation and Live Path Effect MCP tools for oc-inkscape. */
import { statSync } from "node:fs";
import { textResult } from "./mcp-stdio.js";
import { queryAllGeometry, runPathOps } from "./inkscape-runner.js";
import { findById, getEffectiveStyle, parseSvg, removeNode, serializeSvg, walkNodes } from "./svg-xml.js";
import { applyAlignDistribute, applyEditBatch } from "./svg-edit.js";
import { applyLpeToElement } from "./svg-builders.js";
import { extractDocumentSummary } from "./svg-audit.js";
import { computePathBounds, computePointsBounds } from "./svg-path-bounds.js";
const PATH_OPS = ["union", "difference", "intersection", "division", "exclusion", "object_to_path", "combine", "break_apart", "simplify", "inset", "outset", "stroke_to_path", "text_to_path", "fit_page_to_content", "trace_bitmap"];
const LPE_KINDS = ["fillet_chamfer", "mirror_symmetry", "bend", "envelope", "roughen", "power_stroke", "offset", "simplify", "spiro", "sketch", "tiling", "attach_path", "fill_between_strokes", "clone_original", "rotate_copies", "pattern_along_path", "ruler", "measure_segments"];
const ALIGN_MODES = ["left", "center_x", "right", "top", "center_y", "bottom", "horizontal", "vertical"];
function argString(args, key) { return typeof args[key] === "string" ? args[key] : undefined; }
function reqString(args, key) {
    const value = argString(args, key);
    if (!value || !value.trim())
        throw new Error(`Missing required string argument "${key}".`);
    return value;
}
function argNumber(args, key) {
    const value = args[key];
    if (typeof value === "number" && Number.isFinite(value))
        return value;
    return typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value)) ? Number(value) : undefined;
}
function argBool(args, key) { return typeof args[key] === "boolean" ? args[key] : undefined; }
function stringArray(args, key) { return Array.isArray(args[key]) ? args[key].filter((item) => typeof item === "string") : undefined; }
function isRecord(value) { return typeof value === "object" && value !== null && !Array.isArray(value); }
function jsonResult(payload) { return textResult(JSON.stringify(payload, null, 2)); }
function localName(name) { return name.includes(":") ? name.split(":").pop() ?? name : name; }
function isLpeDefinition(node) {
    return !!node && node.type === "element" && localName(node.name).toLowerCase() === "path-effect";
}
function isEffectReferencedElsewhere(root, effectId) {
    const needle = `#${effectId}`;
    let referenced = false;
    walkNodes(root, (node) => {
        if (referenced || node.type !== "element")
            return;
        for (const value of Object.values(node.attrs)) {
            let index = value.indexOf(needle);
            while (index >= 0) {
                const after = value[index + needle.length];
                if (after === undefined || !/[A-Za-z0-9_.:-]/.test(after)) {
                    referenced = true;
                    return;
                }
                index = value.indexOf(needle, index + 1);
            }
        }
    });
    return referenced;
}
function inferPreset(width, height) {
    const entries = [["ig_post_4x5", 1080, 1350], ["ig_square_1x1", 1080, 1080], ["ig_story_9x16", 1080, 1920], ["facebook_feed_ad", 1200, 628], ["youtube_thumb", 1280, 720], ["a4_portrait", 794, 1123], ["a4_landscape", 1123, 794], ["hd_16x9", 1920, 1080]];
    return entries.find(([, w, h]) => w === width && h === height)?.[0];
}
const IDENTITY = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
function multiply(a, b) { return { a: a.a * b.a + a.c * b.b, b: a.b * b.a + a.d * b.b, c: a.a * b.c + a.c * b.d, d: a.b * b.c + a.d * b.d, e: a.a * b.e + a.c * b.f + a.e, f: a.b * b.e + a.d * b.f + a.f }; }
function parseMatrix(attr) {
    let matrix = { ...IDENTITY };
    if (!attr)
        return matrix;
    const re = /(translate|scale|rotate|matrix|skewX|skewY)\s*\(([^)]*)\)/g;
    let hit;
    while ((hit = re.exec(attr)) !== null) {
        const args = hit[2].split(/[\s,]+/).filter(Boolean).map(Number), op = { ...IDENTITY };
        if (hit[1] === "translate") {
            op.e = args[0] || 0;
            op.f = args[1] || 0;
        }
        else if (hit[1] === "scale") {
            op.a = args[0] ?? 1;
            op.d = args[1] ?? args[0] ?? 1;
        }
        else if (hit[1] === "matrix" && args.length >= 6)
            Object.assign(op, { a: args[0], b: args[1], c: args[2], d: args[3], e: args[4], f: args[5] });
        else if (hit[1] === "rotate") {
            const r = ((args[0] || 0) * Math.PI) / 180, cos = Math.cos(r), sin = Math.sin(r), cx = args[1] || 0, cy = args[2] || 0;
            Object.assign(op, { a: cos, b: sin, c: -sin, d: cos, e: cx - cos * cx + sin * cy, f: cy - sin * cx - cos * cy });
        }
        else
            continue;
        matrix = multiply(matrix, op);
    }
    return matrix;
}
function transformBox(box, matrix) {
    const pts = [[box.x, box.y], [box.x + box.width, box.y], [box.x, box.y + box.height], [box.x + box.width, box.y + box.height]];
    const xs = pts.map(([x, y]) => matrix.a * x + matrix.c * y + matrix.e), ys = pts.map(([x, y]) => matrix.b * x + matrix.d * y + matrix.f);
    const minX = Math.min(...xs), minY = Math.min(...ys);
    return { x: minX, y: minY, width: Math.max(...xs) - minX, height: Math.max(...ys) - minY };
}
function textContentOf(node) { return node.type === "text" ? node.text : node.children.map(textContentOf).join(""); }
function analyticalBoxes(svgXml) {
    const root = parseSvg(svgXml), result = {};
    const num = (node, key, fallback = 0) => { const parsed = Number.parseFloat(node.attrs[key] ?? ""); return Number.isFinite(parsed) ? parsed : fallback; };
    const localBox = (node) => {
        const tag = localName(node.name).toLowerCase();
        if (tag === "rect")
            return { x: num(node, "x"), y: num(node, "y"), width: num(node, "width"), height: num(node, "height") };
        if (tag === "circle") {
            const r = num(node, "r");
            return { x: num(node, "cx") - r, y: num(node, "cy") - r, width: r * 2, height: r * 2 };
        }
        if (tag === "ellipse") {
            const rx = num(node, "rx") || num(node, "r"), ry = num(node, "ry") || num(node, "r");
            return { x: num(node, "cx") - rx, y: num(node, "cy") - ry, width: rx * 2, height: ry * 2 };
        }
        if (tag === "line") {
            const x1 = num(node, "x1"), y1 = num(node, "y1"), x2 = num(node, "x2"), y2 = num(node, "y2");
            return { x: Math.min(x1, x2), y: Math.min(y1, y2), width: Math.abs(x2 - x1), height: Math.abs(y2 - y1) };
        }
        if (tag === "polyline" || tag === "polygon")
            return computePointsBounds(node.attrs.points ?? "");
        if (tag === "path")
            return computePathBounds(node.attrs.d ?? "");
        if (tag === "text") {
            const lines = textContentOf(node).split("\n"), size = Number.parseFloat(getEffectiveStyle(node, "font-size") ?? "") || 16;
            const width = Math.max(1, ...lines.map((line) => line.length)) * size * 0.55, height = size * (1 + Math.max(0, lines.length - 1) * 1.2);
            const anchor = (getEffectiveStyle(node, "text-anchor") ?? "start").toLowerCase(), x = num(node, "x"), y = num(node, "y");
            return { x: anchor === "middle" ? x - width / 2 : anchor === "end" ? x - width : x, y: y - size * 0.8, width, height };
        }
        return null;
    };
    const visit = (node, parent, inDefs) => {
        if (node.type !== "element")
            return;
        const nextDefs = inDefs || localName(node.name).toLowerCase() === "defs", matrix = multiply(parent, parseMatrix(node.attrs.transform)), box = localBox(node);
        if (box && node.attrs.id && !inDefs) {
            const user = transformBox(box, matrix);
            result[node.attrs.id] = { px: { ...user }, user };
        }
        for (const child of node.children)
            visit(child, matrix, nextDefs);
    };
    visit(root, IDENTITY, false);
    return result;
}
async function loadBoxes(runtime, svgPath, svgXml, viewBox, signal) {
    const analytical = analyticalBoxes(svgXml), binary = await runtime.resolveBinary();
    if (binary) {
        try {
            const live = await queryAllGeometry(binary, svgPath, viewBox, runtime.runOptions(signal));
            if (Object.keys(live).length > 0) {
                const merged = { ...live };
                for (const [id, box] of Object.entries(analytical))
                    if (!merged[id])
                        merged[id] = box;
                return { boxes: merged, source: "inkscape" };
            }
        }
        catch { /* fall back cleanly to analytical boxes */ }
    }
    return { boxes: analytical, source: "analytical" };
}
/** Build the five editing, alignment, path-op and LPE tools bound to one runtime. */
export function createEditTools(runtime) {
    const editBatch = {
        name: "doc_edit_batch",
        description: "Apply up to 64 atomic typed DOM edits with $0/$1 intra-batch ids; snapshots only when changed. create_tile_clones {sourceId, id?, parentId?} links <use> tiles (max 400; a visible source is tile 0): layout \"grid\" {rows, cols, stepX, stepY, rowShift?, rotationStep?, scaleStep?} or \"radial\" {count, centerX, centerY, startAngle?, sweep?}.",
        inputSchema: { type: "object", properties: { docId: { type: "string" }, ops: { type: "array", items: { type: "object" } }, dryRun: { type: "boolean" }, pruneDefs: { type: "boolean" }, label: { type: "string" } }, required: ["docId", "ops"] },
        async handler(args) {
            const docId = reqString(args, "docId");
            if (!Array.isArray(args.ops))
                throw new Error("`ops` must be an array of edit operations.");
            const dryRun = argBool(args, "dryRun") === true, svg = runtime.store.readWorkingCopy(docId);
            const result = applyEditBatch(svg, args.ops, { pruneDefs: argBool(args, "pruneDefs") === true });
            let snapshotId = null;
            if (result.changed && !dryRun) {
                const session = runtime.store.writeWorkingCopy(docId, result.svg, { label: argString(args, "label") ?? "doc_edit_batch" });
                snapshotId = session.snapshots[session.snapshots.length - 1]?.id ?? null;
            }
            return jsonResult({ docId, changed: result.changed, snapshotId, created: result.created, modified: result.modified, deleted: result.deleted, opResults: result.opResults, dryRun, beforeHash: result.beforeHash, afterHash: result.afterHash });
        },
    };
    const writeSvg = {
        name: "doc_write_svg",
        description: "Replace a document with complete sanitized SVG markup after taking a pre-mutation snapshot.",
        inputSchema: { type: "object", properties: { docId: { type: "string" }, svg: { type: "string" }, label: { type: "string" } }, required: ["docId", "svg"] },
        async handler(args) {
            const docId = reqString(args, "docId"), svg = reqString(args, "svg"), root = parseSvg(svg);
            if (localName(root.name).toLowerCase() !== "svg")
                throw new Error("doc_write_svg requires an <svg> root element.");
            const canonical = serializeSvg(root), previous = runtime.store.readWorkingCopy(docId);
            const session = runtime.store.writeWorkingCopy(docId, canonical, { label: argString(args, "label") ?? "doc_write_svg" });
            return jsonResult({ docId, changed: previous !== canonical, snapshotId: session.snapshots[session.snapshots.length - 1]?.id ?? null, workingPath: session.workingPath, sizeBytes: Buffer.byteLength(canonical, "utf8"), summary: extractDocumentSummary(canonical) });
        },
    };
    const alignDistribute = {
        name: "doc_align_distribute",
        description: "Align or distribute elements against canvas, safe zone, selection or another target using live Inkscape geometry when available.",
        inputSchema: { type: "object", properties: { docId: { type: "string" }, mode: { type: "string", enum: ALIGN_MODES }, targetIds: { type: "array", items: { type: "string" }, minItems: 1 }, relativeTo: { type: "string" }, referenceId: { type: "string" }, preset: { type: "string" }, safeMargin: { type: "number" }, gap: { type: "number" }, label: { type: "string" } }, required: ["docId", "mode", "targetIds"] },
        async handler(args, context) {
            const docId = reqString(args, "docId"), mode = argString(args, "mode");
            if (!mode)
                throw new Error("Missing required alignment/distribution `mode`.");
            if (!ALIGN_MODES.includes(mode))
                throw new Error(`Unsupported alignment/distribution mode: ${mode}`);
            const explicit = stringArray(args, "targetIds");
            if (!explicit || explicit.length === 0)
                throw new Error("doc_align_distribute requires non-empty `targetIds`.");
            const session = runtime.store.getSession(docId), svg = runtime.store.readWorkingCopy(docId), summary = extractDocumentSummary(svg);
            const preset = argString(args, "preset") ?? inferPreset(summary.width, summary.height), relativeTo = argString(args, "relativeTo") ?? "canvas";
            const referenceId = argString(args, "referenceId") ?? argString(args, "referenceTargetId");
            const { boxes, source } = await loadBoxes(runtime, session.workingPath, svg, summary.viewBox, context?.signal);
            const targets = explicit;
            const safeMargin = argNumber(args, "safeMargin"), gap = argNumber(args, "gap");
            const result = applyAlignDistribute(svg, boxes, {
                mode: mode, targetIds: targets, relativeTo, ...(referenceId ? { referenceId } : {}),
                ...(preset ? { preset } : {}), ...(safeMargin !== undefined ? { safeMargin } : {}), ...(gap !== undefined ? { gap } : {}),
            });
            let snapshotId = null, workingPath = session.workingPath;
            if (result.changed) {
                const updated = runtime.store.writeWorkingCopy(docId, result.svg, { label: argString(args, "label") ?? `doc_align_distribute:${mode}` });
                snapshotId = updated.snapshots[updated.snapshots.length - 1]?.id ?? null;
                workingPath = updated.workingPath;
            }
            return jsonResult({ docId, changed: result.changed, snapshotId, mode, relativeTo, targetIds: targets, moves: result.moves, geometrySource: source, workingPath });
        },
    };
    const pathOps = {
        name: "doc_path_ops",
        description: "Run verified Inkscape boolean, stroke, path conversion, simplify, inset/outset, page-fit and trace actions.",
        inputSchema: { type: "object", properties: { docId: { type: "string" }, op: { type: "string", enum: PATH_OPS }, targetIds: { type: "array", items: { type: "string" } }, targetId: { type: "string" }, label: { type: "string" } }, required: ["docId", "op"] },
        async handler(args, context) {
            const docId = reqString(args, "docId"), op = reqString(args, "op");
            if (!PATH_OPS.includes(op))
                throw new Error(`Unsupported path operation: ${op}`);
            const binary = await runtime.resolveBinary();
            if (!binary)
                throw new Error("Inkscape binary not found. Run inkscape_status for platform install guidance and ask the user for approval before installing Inkscape.");
            const targets = stringArray(args, "targetIds") ?? (argString(args, "targetId") ? [argString(args, "targetId")] : []);
            const session = runtime.store.writeWorkingCopy(docId, runtime.store.readWorkingCopy(docId), { label: argString(args, "label") ?? `doc_path_ops:${op}` });
            const snapshotId = session.snapshots[session.snapshots.length - 1]?.id ?? null;
            const result = await runPathOps(binary, session.workingPath, op, targets, runtime.runOptions(context?.signal))
                .catch((error) => { if (snapshotId)
                runtime.store.deleteSnapshot(docId, snapshotId); throw error; });
            return jsonResult({ docId, ...result, changed: result.changed, snapshotId, verified: result.verified !== false, sizeBytes: statSync(result.outputPath).size, workingPath: session.workingPath });
        },
    };
    const lpe = {
        name: "doc_lpe",
        description: "Attach, update or remove genuine DOM Inkscape Live Path Effects on a target element.",
        inputSchema: { type: "object", properties: { docId: { type: "string" }, targetId: { type: "string" }, lpe: { type: "string", enum: LPE_KINDS }, kind: { type: "string" }, params: { type: "object" }, action: { type: "string", enum: ["apply", "update", "remove"] }, effectId: { type: "string" }, replace: { type: "boolean" }, label: { type: "string" } }, required: ["docId", "targetId"] },
        async handler(args) {
            const docId = reqString(args, "docId"), targetId = reqString(args, "targetId"), action = argString(args, "action") ?? "apply";
            const lpeKind = argString(args, "lpe") ?? argString(args, "kind") ?? argString(args, "effect") ?? argString(args, "lpeKind");
            if (!["apply", "update", "remove"].includes(action))
                throw new Error(`Unsupported LPE action: ${action}`);
            if (action !== "remove" && (!lpeKind || !LPE_KINDS.includes(lpeKind)))
                throw new Error(`Unsupported Live Path Effect: ${lpeKind ?? "(missing)"}`);
            const svg = runtime.store.readWorkingCopy(docId), root = parseSvg(svg), target = findById(root, targetId);
            if (!target)
                throw new Error(`LPE target "${targetId}" not found.`);
            const removedIds = [];
            const effectRefs = () => (target.attrs["inkscape:path-effect"] ?? "").split(/[;,\s]+/).map((ref) => ref.replace(/^#/, "")).filter(Boolean);
            const removeEffects = (onlyId) => {
                const kept = [], removedNow = [];
                for (const id of effectRefs()) {
                    if (onlyId && id !== onlyId) {
                        kept.push(`#${id}`);
                        continue;
                    }
                    removedNow.push(id);
                    removedIds.push(id);
                }
                if (kept.length > 0)
                    target.attrs["inkscape:path-effect"] = kept.join(";");
                else
                    delete target.attrs["inkscape:path-effect"];
                for (const id of removedNow) {
                    const def = findById(root, id);
                    if (def && isLpeDefinition(def) && !isEffectReferencedElsewhere(root, id))
                        removeNode(def);
                }
            };
            let effect;
            let mergedParams;
            if (action === "remove") {
                removeEffects((argString(args, "effectId") ?? argString(args, "pathEffectId"))?.replace(/^#/, ""));
                if (removedIds.length === 0)
                    throw new Error(`No matching Live Path Effect found on "${targetId}".`);
            }
            else {
                const paramsArg = isRecord(args.params) ? args.params : {};
                if (action === "update") {
                    const explicitId = (argString(args, "effectId") ?? argString(args, "pathEffectId"))?.replace(/^#/, ""), refs = effectRefs();
                    let onlyId = explicitId;
                    if (onlyId && !refs.includes(onlyId))
                        throw new Error(`LPE effect "${onlyId}" not found on "${targetId}".`);
                    if (!onlyId && refs.length > 0) {
                        const matching = refs.filter((id) => findById(root, id)?.attrs.effect === lpeKind);
                        onlyId = matching.length > 0 ? matching[matching.length - 1] : refs[refs.length - 1];
                    }
                    if (onlyId) {
                        const existingDef = findById(root, onlyId);
                        if (isLpeDefinition(existingDef)) {
                            const inherited = {};
                            for (const [key, value] of Object.entries(existingDef.attrs)) {
                                if (key === "id" || key === "effect")
                                    continue;
                                inherited[key] = value;
                            }
                            mergedParams = { ...inherited, ...paramsArg };
                        }
                        removeEffects(onlyId);
                    }
                }
                else if (argBool(args, "replace") === true)
                    removeEffects();
                effect = applyLpeToElement(root, targetId, lpeKind, mergedParams ?? paramsArg);
            }
            const updated = serializeSvg(root), changed = updated !== svg;
            let snapshotId = null, workingPath = runtime.store.getSession(docId).workingPath;
            if (changed) {
                const session = runtime.store.writeWorkingCopy(docId, updated, { label: argString(args, "label") ?? `doc_lpe:${action}${lpeKind ? `:${lpeKind}` : ""}` });
                snapshotId = session.snapshots[session.snapshots.length - 1]?.id ?? null;
                workingPath = session.workingPath;
            }
            const effectId = effect?.attrs.id;
            return jsonResult({ docId, action, changed, snapshotId, targetId, workingPath, ...(lpeKind ? { lpe: lpeKind } : {}), ...(effectId ? { effectId, pathEffectId: effectId } : {}), ...(removedIds.length > 0 ? { removedEffectIds: removedIds } : {}) });
        },
    };
    return [editBatch, writeSvg, alignDistribute, pathOps, lpe];
}
//# sourceMappingURL=tools-edit.js.map