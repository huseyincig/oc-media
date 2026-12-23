/** Atomic batch SVG editor (`applyEditBatch`) and geometry-aware alignment/distribution (`applyAlignDistribute`). */
import { createHash } from "node:crypto";
import { assertSafeAttribute, cloneSvgNode, collectAllIds, createElement, createTextNode, ensureDefs, findById, formatStyle, generateUniqueId, getCanvasMetrics, getEffectiveStyle, insertChild, parseStyle, parseSvg, pruneUnusedDefs, removeNode, serializeSvg, setNodeAttrs, setStyleProp, walkNodes, } from "./svg-xml.js";
import { applyFilterToNode, applyMarkerToNode, createCircle, createClipPath, createEllipse, createFilter, createGradient, createLine, createMarker, createMask, createPath, createPattern, createPolygon, createPolyline, createRect, createSpiral, createStar, createText, createTextOnPath, createUseNode, formatNumber as fmt, formatTransform, resolveCanvasPreset, } from "./svg-builders.js";
export { applyAlignDistribute, } from "./svg-align.js";
const MAX_BATCH_OPS = 64;
const NO_REF_KEYS = new Set(["text", "label", "svg", "svgFragment", "content", "pathData", "d", "from", "to", "id"]);
const COLOR_PROPS = new Set(["fill", "stroke", "stop-color", "flood-color", "color", "solid-color", "background-color"]);
const SHAPE_BUILDERS = { rect: createRect, circle: createCircle, ellipse: createEllipse, line: createLine, polyline: createPolyline, polygon: createPolygon, path: createPath, star: createStar, spiral: createSpiral };
function fail(message) { throw new Error(message); }
function sha256(text) { return createHash("sha256").update(text).digest("hex"); }
function pushUnique(list, id) { list.includes(id) || list.push(id); }
function localName(name) { return name.includes(":") ? name.split(":").pop() ?? name : name; }
function mustFind(root, id, context) { return id ? findById(root, id) ?? fail(`${context}: element "${id}" not found`) : fail(`${context}: missing element ID`); }
function ensureUniqueId(root, explicit, prefix) { return explicit ? (findById(root, explicit) ? fail(`ID already exists: ${explicit}`) : explicit) : generateUniqueId(root, prefix); }
function layerFor(root, label) {
    let found;
    walkNodes(root, (node) => { found ??= node.type === "element" && node.name === "g" && (node.attrs["inkscape:groupmode"] === "layer" || node.attrs.groupmode === "layer") && (node.attrs["inkscape:label"] === label || node.attrs.id === `layer-${label}` || node.attrs.id === label) ? node : found; });
    return found ?? root;
}
function parentFor(root, parentId, fallback, context) { return parentId ? mustFind(root, parentId, context) : layerFor(root, fallback); }
function resolveTokens(value, resolveRef) {
    return value.replace(/\$(\d+)/g, (_m, digits) => { const id = resolveRef(Number(digits)); return id ?? fail(`Unresolved intra-batch reference $${digits}`); });
}
function resolveRefsDeep(value, key, resolveRef) {
    if (typeof value === "string")
        return key && NO_REF_KEYS.has(key) ? value : value.includes("$") ? resolveTokens(value, resolveRef) : value;
    if (Array.isArray(value))
        return value.map((item) => resolveRefsDeep(item, key, resolveRef));
    if (!value || typeof value !== "object")
        return value;
    const out = {};
    for (const [childKey, childValue] of Object.entries(value))
        out[childKey] = resolveRefsDeep(childValue, childKey, resolveRef);
    return out;
}
function stripNodeIds(source) { const clone = cloneSvgNode(source); walkNodes(clone, (node) => { node.type === "element" && delete node.attrs.id; }); return clone; }
function cloneSources(root, ids, context) { return (ids ?? []).map((id) => stripNodeIds(mustFind(root, id, context))); }
function styleEntriesChanged(node, style, remove = [], merge = true) {
    const old = node.attrs.style ?? "", map = merge ? parseStyle(old) : {};
    for (const [rawKey, rawValue] of Object.entries(style)) {
        const key = rawKey.trim().toLowerCase(), value = rawValue;
        if (value === null || value === undefined || String(value).trim() === "")
            delete map[key];
        else {
            assertSafeAttribute("style", `${key}:${value}`);
            map[key] = String(value);
        }
    }
    for (const key of remove)
        delete map[key.trim().toLowerCase()];
    const next = formatStyle(map);
    if (next)
        node.attrs.style = next;
    else
        delete node.attrs.style;
    return (node.attrs.style ?? "") !== old;
}
function textContentOf(node) { return node.type === "text" ? node.text : node.children.map(textContentOf).join(""); }
function replaceTextContent(node, text) {
    node.children.forEach((child) => { child.parent = null; });
    node.children = [];
    if (node.type === "element" && node.name === "text" && text.includes("\n")) {
        const x = node.attrs.x ?? "0", step = fmt((Number.parseFloat(getEffectiveStyle(node, "font-size") ?? "") || 16) * 1.2);
        text.split("\n").forEach((line, index) => { const tspan = createElement("tspan", { x, dy: index === 0 ? "0" : step }), leaf = createTextNode(line); leaf.parent = tspan; tspan.children.push(leaf); tspan.parent = node; node.children.push(tspan); });
    }
    else {
        const leaf = createTextNode(text);
        leaf.parent = node;
        node.children.push(leaf);
    }
}
const NAMED_COLORS = { black: "#000000", white: "#ffffff", red: "#ff0000", green: "#008000", blue: "#0000ff", yellow: "#ffff00", cyan: "#00ffff", magenta: "#ff00ff", gray: "#808080", grey: "#808080", orange: "#ffa500", purple: "#800080" };
function parseColor(value) {
    const raw = value.trim().toLowerCase();
    if (!raw || ["none", "transparent", "currentcolor"].includes(raw) || raw.startsWith("url("))
        return null;
    let hex = NAMED_COLORS[raw] ?? raw;
    if (/^#[0-9a-f]{3}$/.test(hex))
        hex = `#${hex.slice(1).split("").map((c) => c + c).join("")}`;
    if (/^#[0-9a-f]{6}$/.test(hex))
        return { r: Number.parseInt(hex.slice(1, 3), 16), g: Number.parseInt(hex.slice(3, 5), 16), b: Number.parseInt(hex.slice(5, 7), 16) };
    const rgb = raw.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
    return rgb ? { r: Number(rgb[1]), g: Number(rgb[2]), b: Number(rgb[3]) } : null;
}
function colorMatches(value, target, tolerance) {
    const color = parseColor(value);
    return color !== null && (tolerance > 0 ? Math.hypot(color.r - target.r, color.g - target.g, color.b - target.b) <= tolerance : color.r === target.r && color.g === target.g && color.b === target.b);
}
function numericAttr(node, key) { const parsed = Number.parseFloat(node.attrs[key] ?? ""); return Number.isFinite(parsed) ? parsed : 0; }
function estimateContentBounds(root) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    const add = (x, y, w, h) => { [x, y, w, h].every(Number.isFinite) && (minX = Math.min(minX, x), minY = Math.min(minY, y), maxX = Math.max(maxX, x + w), maxY = Math.max(maxY, y + h)); };
    const boxOf = {
        rect: (n) => [numericAttr(n, "x"), numericAttr(n, "y"), numericAttr(n, "width"), numericAttr(n, "height")],
        circle: (n) => { const cx = numericAttr(n, "cx"), cy = numericAttr(n, "cy"), r = numericAttr(n, "r"); return [cx - r, cy - r, r * 2, r * 2]; },
        ellipse: (n) => { const cx = numericAttr(n, "cx"), cy = numericAttr(n, "cy"), rx = numericAttr(n, "rx"), ry = numericAttr(n, "ry"); return [cx - rx, cy - ry, rx * 2, ry * 2]; },
        line: (n) => { const x1 = numericAttr(n, "x1"), y1 = numericAttr(n, "y1"), x2 = numericAttr(n, "x2"), y2 = numericAttr(n, "y2"); return [Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1)]; },
        text: (n) => { const x = numericAttr(n, "x"), y = numericAttr(n, "y"), size = Number.parseFloat(getEffectiveStyle(n, "font-size") ?? "") || 16; return [x, y - size * 0.8, Math.max(1, textContentOf(n).length) * size * 0.55, size * 1.2]; },
    };
    const visit = (node) => {
        if (node.type !== "element")
            return;
        const tag = localName(node.name);
        if (!["defs", "title", "desc", "metadata", "namedview"].includes(tag) && node.attrs.id !== "background-rect" && node.attrs["inkscape:label"] !== "01-background") {
            const box = boxOf[tag]?.(node);
            box && add(...box);
            node.children.forEach(visit);
        }
    };
    visit(root);
    return Number.isFinite(minX) && maxX >= minX && maxY >= minY ? { x: minX, y: minY, width: maxX - minX, height: maxY - minY } : null;
}
function prependTransform(node, value) { value && (node.attrs.transform = node.attrs.transform?.trim() ? `${value} ${node.attrs.transform.trim()}` : value); }
function placeNode(root, parent, node, position, referenceId) {
    if (position === "above" || position === "below") {
        const ref = mustFind(root, referenceId ?? fail(`Position "${position}" requires referenceId`), "placement"), targetParent = ref.parent ?? parent, index = targetParent.children.indexOf(ref);
        node.parent && removeNode(node);
        node.parent = targetParent;
        targetParent.children.splice(position === "below" ? index : index + 1, 0, node);
    }
    else if (position === "bottom") {
        node.parent && removeNode(node);
        node.parent = parent;
        parent.children.unshift(node);
    }
    else
        insertChild(parent, node);
}
function allocateId(prefix, used) {
    let base = prefix.trim().replace(/[^A-Za-z0-9_.:-]+/g, "-").replace(/^-+|-+$/g, "");
    if (!base)
        base = "el";
    if (!/^[A-Za-z_]/.test(base))
        base = `id-${base}`;
    let n = 1, id = `${base}-${n}`;
    while (used.has(id)) {
        n += 1;
        id = `${base}-${n}`;
    }
    used.add(id);
    return id;
}
function replaceUrlIds(value, map) {
    return value.replace(/url\(\s*(["']?)#([^)'"\s]+)\1\s*\)/gi, (match, quote, id) => { const mapped = map.get(id); return mapped ? `url(${quote}#${mapped}${quote})` : match; });
}
function rewriteFragmentRefs(imported, idMap) {
    const visit = (node) => {
        if (node.type === "element") {
            for (const [key, value] of Object.entries(node.attrs)) {
                const lower = key.toLowerCase();
                let next = replaceUrlIds(value, idMap);
                if ((lower === "href" || lower === "xlink:href") && next.trim().startsWith("#")) {
                    const mapped = idMap.get(next.trim().slice(1));
                    if (mapped)
                        next = `#${mapped}`;
                }
                else if (lower === "inkscape:path-effect" || lower === "path-effect")
                    next = next.replace(/#([A-Za-z_][\w:.-]*)/g, (match, id) => { const mapped = idMap.get(id); return mapped ? `#${mapped}` : match; });
                if (next !== value)
                    node.attrs[key] = next;
            }
            if (localName(node.name).toLowerCase() === "style")
                for (const child of node.children)
                    if (child.type === "text")
                        child.text = replaceUrlIds(child.text, idMap);
        }
        for (const child of node.children)
            visit(child);
    };
    imported.forEach(visit);
}
const HANDLERS = {
    create_layer: (root, op, stage) => {
        const id = ensureUniqueId(root, op.id, "layer"), node = createElement("g", { id, "inkscape:groupmode": "layer", "inkscape:label": op.label });
        op.locked && (node.attrs["sodipodi:insensitive"] = "true");
        op.hidden && setStyleProp(node, "display", "none");
        op.style && styleEntriesChanged(node, op.style, [], false);
        placeNode(root, op.parentId ? mustFind(root, op.parentId, op.op) : root, node, op.position ?? (op.referenceId ? "above" : "top"), op.referenceId);
        stage.created.push(id);
    },
    create_shape: (root, op, stage) => {
        const builder = SHAPE_BUILDERS[op.shape] ?? fail(`Unsupported shape kind: ${op.shape}`), id = ensureUniqueId(root, op.id, op.shape), { op: _k, shape: _s, ...rest } = op;
        insertChild(parentFor(root, op.parentId, "02-artwork", op.op), builder({ ...rest, id }));
        stage.created.push(id);
    },
    create_text: (root, op, stage) => {
        const id = ensureUniqueId(root, op.id, "text"), { op: _k, parentId: _p, ...rest } = op;
        insertChild(parentFor(root, op.parentId, "03-typography", op.op), createText({ ...rest, id }));
        stage.created.push(id);
    },
    create_text_on_path: (root, op, stage) => {
        mustFind(root, op.pathId, op.op);
        const id = ensureUniqueId(root, op.id, "text-on-path"), { op: _k, parentId: _p, ...rest } = op;
        insertChild(parentFor(root, op.parentId, "03-typography", op.op), createTextOnPath({ ...rest, id }));
        stage.created.push(id);
    },
    create_gradient: (root, op, stage) => {
        const id = ensureUniqueId(root, op.id, op.type === "radial" ? "radial-gradient" : "linear-gradient"), { op: _k, targetId, applyTo, ...rest } = op;
        insertChild(ensureDefs(root), createGradient({ ...rest, id }));
        stage.created.push(id);
        targetId && (setStyleProp(mustFind(root, targetId, op.op), applyTo === "stroke" ? "stroke" : "fill", `url(#${id})`), stage.modified.push(targetId));
    },
    create_filter: (root, op, stage) => {
        const id = ensureUniqueId(root, op.id, "filter"), { op: _k, targetId, applyTo, ...rest } = op;
        insertChild(ensureDefs(root), createFilter({ ...rest, id }));
        stage.created.push(id);
        targetId && (applyFilterToNode(mustFind(root, targetId, op.op), id, applyTo ?? "both"), stage.modified.push(targetId));
    },
    create_clip_path: (root, op, stage) => {
        const target = mustFind(root, op.targetId, op.op), id = ensureUniqueId(root, op.clipPathId ?? op.id, "clip");
        const children = [...cloneSources(root, op.clipSourceIds, op.op), ...(op.pathData ? [createElement("path", { d: op.pathData })] : [])];
        insertChild(ensureDefs(root), createClipPath({ id, children, style: op.style, attrs: op.attrs }));
        setStyleProp(target, "clip-path", `url(#${id})`);
        stage.created.push(id);
        stage.modified.push(op.targetId);
    },
    create_mask: (root, op, stage) => {
        const target = mustFind(root, op.targetId, op.op), id = ensureUniqueId(root, op.maskId ?? op.id, "mask");
        const mask = createMask({ id, content: op.maskContent, luminance: op.luminance, children: cloneSources(root, op.maskSourceIds, op.op) });
        insertChild(ensureDefs(root), mask);
        setStyleProp(target, "mask", `url(#${id})`);
        stage.created.push(id);
        stage.modified.push(op.targetId);
    },
    create_pattern: (root, op, stage) => {
        const id = ensureUniqueId(root, op.patternId ?? op.id, "pattern"), children = cloneSources(root, op.sourceIds, op.op);
        insertChild(ensureDefs(root), createPattern({ id, width: op.width, height: op.height, x: op.x, y: op.y, patternUnits: op.patternUnits, href: op.href, content: op.content, children, attrs: op.attrs }));
        stage.created.push(id);
        op.targetId && (setStyleProp(mustFind(root, op.targetId, op.op), "fill", `url(#${id})`), stage.modified.push(op.targetId));
    },
    create_marker: (root, op, stage) => {
        const id = ensureUniqueId(root, op.markerId ?? op.id, "marker");
        insertChild(ensureDefs(root), createMarker({ id, kind: op.kind, color: op.color, size: op.size, orient: op.orient, svgFragment: op.svgFragment }));
        stage.created.push(id);
        op.targetId && (applyMarkerToNode(mustFind(root, op.targetId, op.op), id, op.position ?? "end"), stage.modified.push(op.targetId));
    },
    create_clone: (root, op, stage) => {
        const source = mustFind(root, op.sourceId, op.op), id = ensureUniqueId(root, op.id, "clone");
        const node = createUseNode({ id, sourceId: op.sourceId, x: op.x, y: op.y, transform: op.transform, style: op.style, attrs: op.attrs });
        insertChild(op.parentId ? mustFind(root, op.parentId, op.op) : (source.parent ?? root), node);
        stage.created.push(id);
    },
    update_style: (root, op, stage) => {
        const target = mustFind(root, op.targetId, op.op);
        styleEntriesChanged(target, op.style, op.remove ?? [], op.merge !== false) && stage.modified.push(op.targetId);
    },
    update_attrs: (root, op, stage) => {
        const target = mustFind(root, op.targetId, op.op);
        setNodeAttrs(target, op.attrs, op.remove ?? []) && stage.modified.push(op.targetId);
    },
    update_text: (root, op, stage) => {
        const target = mustFind(root, op.targetId, op.op);
        if (textContentOf(target) !== op.text) {
            replaceTextContent(target, op.text);
            stage.modified.push(op.targetId);
        }
    },
    transform: (root, op, stage) => {
        const target = mustFind(root, op.targetId, op.op), next = formatTransform(op.transform);
        if (next) {
            const old = target.attrs.transform?.trim() ?? "", combined = op.mode === "set" || !old ? next : `${old} ${next}`;
            if (combined !== old) {
                target.attrs.transform = combined;
                stage.modified.push(op.targetId);
            }
        }
    },
    reorder: (root, op, stage) => {
        const target = mustFind(root, op.targetId, op.op), oldParent = target.parent ?? fail(`reorder: element "${op.targetId}" has no parent`), oldIndex = oldParent.children.indexOf(target);
        removeNode(target);
        let newParent = oldParent, newIndex = oldParent.children.length;
        if (op.position === "above" || op.position === "below") {
            const ref = mustFind(root, op.referenceId, op.op);
            newParent = ref.parent ?? oldParent;
            const refIndex = newParent.children.indexOf(ref);
            newIndex = op.position === "below" ? refIndex : refIndex + 1;
        }
        else if (op.position === "bottom")
            newIndex = 0;
        else if (op.position === "up")
            newIndex = Math.max(0, oldIndex - 1);
        else if (op.position === "down")
            newIndex = Math.min(newParent.children.length, oldIndex + 1);
        else if (op.position === "index")
            newIndex = Math.max(0, Math.min(op.index ?? 0, newParent.children.length));
        newIndex = Math.max(0, Math.min(newIndex, newParent.children.length));
        if (newParent !== oldParent || newIndex !== oldIndex) {
            target.parent = newParent;
            newParent.children.splice(newIndex, 0, target);
            stage.modified.push(op.targetId);
        }
        else {
            target.parent = oldParent;
            oldParent.children.splice(oldIndex, 0, target);
        }
    },
    group: (root, op, stage) => {
        if (!op.targetIds.length)
            throw new Error("group requires at least one targetId");
        const targets = op.targetIds.map((id) => mustFind(root, id, op.op)), parent = op.parentId ? mustFind(root, op.parentId, op.op) : (targets[0].parent ?? root);
        const indices = targets.map((node) => (node.parent === parent ? parent.children.indexOf(node) : -1)).filter((i) => i >= 0);
        const anchor = indices.length ? Math.min(...indices) : parent.children.length, id = ensureUniqueId(root, op.id, "group"), group = createElement("g", { id, "inkscape:label": op.label });
        targets.forEach((node) => { node.parent && removeNode(node); node.parent = group; group.children.push(node); });
        const at = Math.max(0, Math.min(anchor, parent.children.length));
        group.parent = parent;
        parent.children.splice(at, 0, group);
        stage.created.push(id);
        stage.modified.push(...op.targetIds);
    },
    ungroup: (root, op, stage) => {
        const target = mustFind(root, op.targetId, op.op);
        target.name === "g" || fail(`ungroup: "${op.targetId}" is not a group`);
        const parent = target.parent ?? fail(`ungroup: group "${op.targetId}" has no parent`), at = parent.children.indexOf(target), children = [...target.children];
        removeNode(target);
        children.forEach((child, offset) => {
            child.parent && removeNode(child);
            op.preserveTransforms !== false && target.attrs.transform && prependTransform(child, target.attrs.transform);
            child.parent = parent;
            parent.children.splice(at + offset, 0, child);
            child.attrs.id && stage.modified.push(child.attrs.id);
        });
        stage.deleted.push(op.targetId);
    },
    duplicate: (root, op, stage) => {
        const target = mustFind(root, op.targetId, op.op), id = ensureUniqueId(root, op.id, `${localName(target.name)}-copy`), clone = cloneSvgNode(target);
        clone.attrs.id = id;
        (op.offsetX || op.offsetY) && prependTransform(clone, `translate(${fmt(op.offsetX ?? 0)}, ${fmt(op.offsetY ?? 0)})`);
        const parent = op.parentId ? mustFind(root, op.parentId, op.op) : (target.parent ?? root);
        if (!op.parentId && target.parent === parent) {
            clone.parent = parent;
            parent.children.splice(parent.children.indexOf(target) + 1, 0, clone);
        }
        else
            insertChild(parent, clone);
        stage.created.push(id);
    },
    delete: (root, op, stage) => {
        const target = mustFind(root, op.targetId, op.op);
        target !== root || fail("delete: cannot delete root SVG element");
        removeNode(target);
        stage.deleted.push(op.targetId);
    },
    replace_color: (root, op, stage) => {
        const fromRgb = parseColor(op.from) ?? fail(`replace_color: invalid source color "${op.from}"`), scope = op.scope ?? "all", tolerance = op.tolerance ?? 0;
        assertSafeAttribute("fill", op.to);
        assertSafeAttribute("style", `fill:${op.to}`);
        const props = scope === "fill" ? new Set(["fill"]) : scope === "stroke" ? new Set(["stroke"]) : COLOR_PROPS;
        const touchStyle = scope !== "attrs", touchAttrs = scope !== "style", allowed = op.targetIds?.length ? new Set() : null;
        allowed && op.targetIds?.forEach((id) => walkNodes(mustFind(root, id, op.op), (node) => { allowed.add(node); }));
        walkNodes(root, (node) => {
            if (node.type !== "element" || (allowed && !allowed.has(node)))
                return;
            let changed = false;
            if (touchStyle && node.attrs.style)
                for (const [key, value] of Object.entries(parseStyle(node.attrs.style))) {
                    if (props.has(key) && colorMatches(value, fromRgb, tolerance)) {
                        setStyleProp(node, key, op.to);
                        changed = true;
                    }
                }
            if (touchAttrs)
                for (const [key, value] of Object.entries(node.attrs))
                    if (props.has(key.toLowerCase()) && colorMatches(value, fromRgb, tolerance)) {
                        setNodeAttrs(node, { [key]: op.to });
                        changed = true;
                    }
            changed && node.attrs.id && stage.modified.push(node.attrs.id);
        });
    },
    resize_canvas: (root, op, stage) => {
        const old = getCanvasMetrics(root), preset = op.preset && op.preset !== "custom" ? resolveCanvasPreset(op.preset) ?? fail(`resize_canvas: unknown preset "${op.preset}"`) : undefined;
        const unitScale = op.unit === "mm" ? 96 / 25.4 : op.unit === "in" ? 96 : 1, margin = op.margin ?? 0;
        let newWidth = op.width !== undefined ? op.width * unitScale : preset?.width ?? old.width, newHeight = op.height !== undefined ? op.height * unitScale : preset?.height ?? old.height;
        let viewX = old.viewBoxX, viewY = old.viewBoxY;
        if (op.fitToContent) {
            const bounds = estimateContentBounds(root);
            if (bounds) {
                newWidth = bounds.width + margin * 2;
                newHeight = bounds.height + margin * 2;
                viewX = bounds.x - margin;
                viewY = bounds.y - margin;
            }
        }
        const sx = op.scaleContent && !op.fitToContent ? newWidth / old.width : 1, sy = op.scaleContent && !op.fitToContent ? newHeight / old.height : 1, anchor = op.anchor ?? "top-left";
        const dx = !op.fitToContent && anchor !== "top-left" ? (anchor === "center" || anchor === "top-center" ? (newWidth - old.width * sx) / 2 : newWidth - old.width * sx) : 0;
        const dy = !op.fitToContent ? (anchor === "center" ? (newHeight - old.height * sy) / 2 : anchor === "bottom-right" ? newHeight - old.height * sy : 0) : 0;
        if ((op.scaleContent && (sx !== 1 || sy !== 1)) || dx !== 0 || dy !== 0) {
            const parts = [];
            (dx !== 0 || dy !== 0) && parts.push(`translate(${fmt(dx)}, ${fmt(dy)})`);
            op.scaleContent && (sx !== 1 || sy !== 1) && parts.push(`scale(${fmt(sx)}, ${fmt(sy)})`);
            const transform = parts.join(" ");
            [...root.children].forEach((child) => {
                const tag = localName(child.name);
                child.type === "element" && !["defs", "title", "desc", "metadata"].includes(tag) && tag !== "namedview" && child.attrs.id !== "layer-01-background" && child.attrs["inkscape:label"] !== "01-background" && prependTransform(child, transform);
            });
        }
        setNodeAttrs(root, { width: fmt(newWidth), height: fmt(newHeight), viewBox: `${fmt(viewX)} ${fmt(viewY)} ${fmt(newWidth)} ${fmt(newHeight)}` });
        let bg = findById(root, "background-rect");
        if (!bg && op.background) {
            bg = createElement("rect", { id: "background-rect" });
            insertChild(layerFor(root, "01-background"), bg);
        }
        if (bg) {
            const attrs = { x: fmt(viewX), y: fmt(viewY), width: fmt(newWidth), height: fmt(newHeight) };
            if (op.background !== undefined)
                attrs.fill = op.background;
            setNodeAttrs(bg, attrs);
        }
    },
    insert_svg_fragment: (root, op, stage) => {
        const full = /^\s*(?:<\?xml[\s\S]*?\?>\s*)?<svg\b/i.test(op.svg);
        const doc = parseSvg(full ? op.svg : `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape">${op.svg}</svg>`);
        const imported = doc.children.filter((child) => child.type === "element").map((child) => cloneSvgNode(child));
        imported.length || fail("insert_svg_fragment: no SVG elements found");
        const parent = parentFor(root, op.parentId, "02-artwork", op.op), parts = [];
        (op.x !== undefined || op.y !== undefined) && parts.push(`translate(${fmt(op.x ?? 0)}, ${fmt(op.y ?? 0)})`);
        (op.scale !== undefined && op.scale !== 1) && parts.push(`scale(${fmt(op.scale)})`);
        const transform = parts.join(" "), wrapper = op.wrapperGroup || imported.length > 1;
        const taken = new Set(collectAllIds(root)), idMap = new Map(), single = wrapper ? undefined : imported[0];
        const wrapperId = wrapper ? ensureUniqueId(root, op.id, "fragment") : undefined;
        if (wrapperId)
            taken.add(wrapperId);
        let pinned = false;
        if (single && op.id) {
            taken.has(op.id) && fail(`ID already exists: ${op.id}`);
            if (single.attrs.id)
                idMap.set(single.attrs.id, op.id);
            single.attrs.id = op.id;
            taken.add(op.id);
            pinned = true;
        }
        const entries = [];
        imported.forEach((node) => walkNodes(node, (child) => {
            if (child.type !== "element" || !child.attrs.id)
                return;
            if (!(pinned && child === single))
                entries.push({ node: child, oldId: child.attrs.id });
        }));
        const counts = new Map();
        entries.forEach(({ oldId }) => counts.set(oldId, (counts.get(oldId) ?? 0) + 1));
        if (entries.some(({ oldId }) => taken.has(oldId) || (counts.get(oldId) ?? 0) > 1)) {
            entries.forEach(({ node, oldId }) => { const nextId = allocateId(localName(node.name), taken); idMap.set(oldId, nextId); node.attrs.id = nextId; });
        }
        if (single && !single.attrs.id)
            single.attrs.id = allocateId(localName(single.name), taken);
        if (idMap.size > 0)
            rewriteFragmentRefs(imported, idMap);
        if (wrapper) {
            const group = createElement("g", { id: wrapperId });
            transform && setNodeAttrs(group, { transform });
            imported.forEach((child) => { child.parent = group; group.children.push(child); });
            insertChild(parent, group);
            stage.created.push(wrapperId);
        }
        else if (single) {
            transform && prependTransform(single, transform);
            insertChild(parent, single);
            stage.created.push(single.attrs.id);
        }
    },
};
/** Apply a batch of up to 64 edit ops atomically; errors never touch the input SVG. */
export function applyEditBatch(svgXml, ops, options = {}) {
    Array.isArray(ops) || fail("Edit batch ops must be an array");
    const limit = Math.min(options.maxOps ?? MAX_BATCH_OPS, MAX_BATCH_OPS);
    ops.length <= limit || fail(`Edit batch exceeds maximum of ${limit} ops`);
    const root = parseSvg(svgXml), beforeHash = sha256(serializeSvg(root));
    const created = [], modified = [], deleted = [], opResults = [];
    const createdOrder = [], createdByIndex = [];
    for (let index = 0; index < ops.length; index++) {
        const rawOp = ops[index];
        try {
            rawOp && typeof rawOp === "object" || fail(`Edit op ${index} is not an object`);
            const resolveRef = (refIndex) => {
                const ordered = createdOrder[refIndex];
                if (ordered !== undefined)
                    return ordered;
                const byOp = createdByIndex[refIndex];
                return byOp !== undefined && createdOrder.filter((id) => id === byOp).length === 1 ? byOp : undefined;
            };
            const op = resolveRefsDeep(rawOp, undefined, resolveRef), beforeOp = serializeSvg(root), stage = { created: [], modified: [], deleted: [] };
            HANDLERS[op.op](root, op, stage);
            const changed = beforeOp !== serializeSvg(root);
            const result = { index, op: op.op, ok: true, id: stage.created[0], changed, created: changed ? stage.created : [], modified: changed ? stage.modified : [], deleted: changed ? stage.deleted : [] };
            stage.created.forEach((id) => { pushUnique(created, id); createdOrder.includes(id) || createdOrder.push(id); });
            result.modified.forEach((id) => pushUnique(modified, id));
            result.deleted.forEach((id) => pushUnique(deleted, id));
            opResults.push(result);
            createdByIndex[index] = result.created[0] ?? result.id;
        }
        catch (error) {
            const opName = rawOp && typeof rawOp === "object" ? rawOp.op : undefined;
            throw new Error(`Edit op ${index} (${String(opName)}) failed: ${error instanceof Error ? error.message : String(error)}`);
        }
    }
    options.pruneDefs && pruneUnusedDefs(root);
    const canonicalAfter = serializeSvg(root), afterHash = sha256(canonicalAfter), changed = beforeHash !== afterHash;
    return { svg: changed ? canonicalAfter : svgXml, changed, created, modified, deleted, opResults, beforeHash, afterHash };
}
//# sourceMappingURL=svg-edit.js.map