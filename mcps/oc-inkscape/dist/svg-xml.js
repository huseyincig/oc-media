/** Zero-dependency, namespace-aware, XXE-safe SVG XML engine with sanitized AST parsing, serialization, style helpers and defs pruning. */
import { FORBIDDEN_ELEMENTS, assertSafeAttribute, assertSafeComment, assertSafeStyleSheet, assertSafeStyleValue, assertSafeSvgMarkup, assertValidXmlChars, decodeEntities, escapeAttr, escapeText, isStyleTag, localName, stripSafeDoctype, } from "./svg-xml-sanitize.js";
export { assertSafeAttribute, assertSafeStyleValue, assertSafeSvgMarkup } from "./svg-xml-sanitize.js";
const TEXT_TAGS = new Set(["text", "tspan", "textpath", "style", "title", "desc", "metadata"]);
const MAX_SVG_BYTES = 10 * 1024 * 1024, MAX_NESTING_DEPTH = 512, MAX_NODES = 50_000;
function fail(message) { throw new Error(message); }
/** Create an element node with sanitized attribute values. */
export function createElement(name, attrs = {}, children = []) {
    FORBIDDEN_ELEMENTS.has(localName(name).toLowerCase()) && fail(`Unsafe <${name}> element rejected`);
    const node = { type: "element", name, attrs: {}, children: [], text: "", parent: null };
    for (const [key, value] of Object.entries(attrs)) {
        if (value === null || value === undefined)
            continue;
        const str = typeof value === "boolean" ? (value ? "true" : "false") : String(value);
        assertSafeAttribute(key, str);
        node.attrs[key] = str;
    }
    for (const child of children) {
        child.parent = node;
        node.children.push(child);
    }
    return node;
}
export function createTextNode(text) { return { type: "text", name: "#text", attrs: {}, children: [], text, parent: null }; }
export function createCommentNode(text) { assertSafeComment(text); return { type: "comment", name: "#comment", attrs: {}, children: [], text, parent: null }; }
/** Deep-clone a node subtree (cloned parents reset to null). */
export function cloneSvgNode(node) {
    const clone = { type: node.type, name: node.name, attrs: { ...node.attrs }, text: node.text, parent: null, children: [] };
    clone.children = node.children.map((child) => { const copy = cloneSvgNode(child); copy.parent = clone; return copy; });
    return clone;
}
/** Join a `<style>` element's text (comments ignored) and validate it as one stylesheet. */
function readSafeStyleSheet(node) {
    if (node.children.some((child) => child.type === "element"))
        fail(`Unsafe child element rejected in <${node.name}>`);
    const css = node.children.filter((child) => child.type === "text").map((child) => child.text).join("");
    assertSafeStyleSheet(css);
    return css;
}
/** Parse sanitized SVG XML into a mutable AST. Throws on malformed or unsafe markup. */
export function parseSvg(xml) {
    if (typeof xml !== "string" || !xml.trim())
        throw new Error("SVG XML input is empty");
    if (Buffer.byteLength(xml, "utf8") > MAX_SVG_BYTES)
        throw new Error(`SVG input exceeds maximum of 10 MiB (${MAX_SVG_BYTES} bytes)`);
    assertValidXmlChars(xml);
    assertSafeSvgMarkup(xml);
    const source = stripSafeDoctype(xml), length = source.length, stack = [];
    let root = null, pos = 0, nodeCount = 0;
    const append = (node) => {
        nodeCount += 1;
        if (nodeCount > MAX_NODES)
            throw new Error(`SVG node count exceeds maximum of ${MAX_NODES}`);
        const parent = stack[stack.length - 1];
        if (parent) {
            node.parent = parent;
            parent.children.push(node);
            return;
        }
        if (node.type !== "element")
            return;
        if (root)
            throw new Error("Multiple root elements in SVG document");
        root = node;
    };
    const appendText = (raw) => {
        if (!raw)
            return;
        const decoded = decodeEntities(raw), parent = stack[stack.length - 1];
        if (!parent) {
            if (decoded.trim() !== "")
                throw new Error("Text content outside root SVG element");
            return;
        }
        if (!isStyleTag(parent.name) && !TEXT_TAGS.has(parent.name.toLowerCase()) && decoded.trim() === "")
            return;
        append(createTextNode(decoded));
    };
    while (pos < length) {
        const lt = source.indexOf("<", pos);
        if (lt === -1) {
            appendText(source.slice(pos));
            break;
        }
        if (lt > pos)
            appendText(source.slice(pos, lt));
        pos = lt;
        if (source.startsWith("<!--", pos)) {
            const end = source.indexOf("-->", pos + 4);
            if (end < 0)
                throw new Error("Unterminated XML comment");
            const comment = source.slice(pos + 4, end);
            assertSafeComment(comment);
            if (stack.length > 0)
                append(createCommentNode(comment));
            pos = end + 3;
            continue;
        }
        if (source.startsWith("<![CDATA[", pos)) {
            const end = source.indexOf("]]>", pos + 9);
            if (end < 0)
                throw new Error("Unterminated CDATA section");
            if (stack.length > 0)
                append(createTextNode(source.slice(pos + 9, end)));
            pos = end + 3;
            continue;
        }
        if (source.startsWith("<?", pos)) {
            const end = source.indexOf("?>", pos + 2);
            if (end < 0)
                throw new Error("Unterminated XML processing instruction");
            pos = end + 2;
            continue;
        }
        if (source.startsWith("</", pos)) {
            const end = source.indexOf(">", pos + 2);
            if (end < 0)
                throw new Error("Unterminated closing tag");
            const name = source.slice(pos + 2, end).trim(), open = stack.pop();
            if (!open || open.name !== name)
                throw new Error(`Mismatched closing tag </${name}>`);
            if (isStyleTag(open.name)) {
                const css = readSafeStyleSheet(open), leaf = createTextNode(css);
                leaf.parent = open;
                open.children = css ? [leaf] : [];
            }
            pos = end + 1;
            continue;
        }
        let i = pos + 1;
        const nameStart = i;
        while (i < length && !/[\s/>]/.test(source[i]))
            i++;
        const tagName = source.slice(nameStart, i);
        if (!/^[A-Za-z_][\w:.-]*$/.test(tagName))
            throw new Error(`Invalid XML tag name: ${tagName || "(empty)"}`);
        if (stack.length >= MAX_NESTING_DEPTH)
            throw new Error(`SVG nesting depth exceeds maximum of ${MAX_NESTING_DEPTH}`);
        const element = createElement(tagName);
        let selfClose = false;
        while (i < length) {
            while (i < length && /\s/.test(source[i]))
                i++;
            if (source[i] === ">") {
                i++;
                break;
            }
            if (source[i] === "/" && source[i + 1] === ">") {
                selfClose = true;
                i += 2;
                break;
            }
            if (i >= length)
                throw new Error(`Unterminated opening tag <${tagName}>`);
            const attrStart = i;
            while (i < length && !/[\s=/>]/.test(source[i]))
                i++;
            const attrName = source.slice(attrStart, i);
            if (!attrName)
                throw new Error(`Invalid attribute in <${tagName}>`);
            while (i < length && /\s/.test(source[i]))
                i++;
            if (source[i] !== "=")
                throw new Error(`Attribute "${attrName}" is missing "="`);
            i++;
            while (i < length && /\s/.test(source[i]))
                i++;
            const quote = source[i];
            if (quote !== '"' && quote !== "'")
                throw new Error(`Attribute "${attrName}" must be quoted`);
            i++;
            const valueEnd = source.indexOf(quote, i);
            if (valueEnd < 0)
                throw new Error(`Unterminated attribute value for "${attrName}"`);
            if (attrName in element.attrs)
                throw new Error(`Duplicate attribute "${attrName}" on <${tagName}>`);
            const value = decodeEntities(source.slice(i, valueEnd));
            assertSafeAttribute(attrName, value);
            element.attrs[attrName] = value;
            i = valueEnd + 1;
        }
        append(element);
        if (!selfClose)
            stack.push(element);
        pos = i;
    }
    if (stack.length > 0)
        throw new Error(`Unclosed XML element <${stack[stack.length - 1].name}>`);
    if (!root)
        throw new Error("SVG document has no root element");
    return root;
}
/** Serialize an AST back to compact, well-formed SVG XML. */
export function serializeSvg(root) {
    const write = (node) => node.type === "comment" ? (assertSafeComment(node.text), `<!--${node.text}-->`) : node.type === "text" ? escapeText(node.text) : (() => {
        if (isStyleTag(node.name))
            readSafeStyleSheet(node);
        const attrs = Object.entries(node.attrs).map(([key, value]) => ` ${key}="${escapeAttr(value)}"`).join("");
        return node.children.length === 0 ? `<${node.name}${attrs}/>` : `<${node.name}${attrs}>${node.children.map(write).join("")}</${node.name}>`;
    })();
    return write(root);
}
/** Parse a CSS style attribute into a lowercase property map. */
export function parseStyle(styleStr) {
    const map = {};
    styleStr.split(";").forEach((declaration) => {
        const colon = declaration.indexOf(":");
        const prop = colon >= 0 ? declaration.slice(0, colon).trim().toLowerCase() : "", value = colon >= 0 ? declaration.slice(colon + 1).trim() : "";
        prop && value !== "" && (map[prop] = value);
    });
    return map;
}
/** Serialize a style map into a clean CSS style attribute string. */
export function formatStyle(map) {
    return Object.entries(map).filter(([, value]) => value !== undefined && value !== null && String(value).trim() !== "").map(([key, value]) => `${key.trim()}: ${value}`).join("; ");
}
/** Resolve a property from `style="..."` first, then presentation attributes. */
export function getEffectiveStyle(node, prop) {
    const key = prop.trim().toLowerCase(), styled = node.attrs.style ? parseStyle(node.attrs.style)[key] : undefined;
    if (styled !== undefined && styled !== "")
        return styled;
    return Object.entries(node.attrs).find(([name, value]) => name.toLowerCase() === key && value !== "")?.[1];
}
/** Set or remove one property inside the element `style` attribute. */
export function setStyleProp(node, prop, value) {
    const key = prop.trim().toLowerCase(), map = parseStyle(node.attrs.style ?? "");
    if (value === null || value === undefined || String(value).trim() === "")
        delete map[key];
    else {
        assertSafeStyleValue(key, String(value));
        assertSafeAttribute("style", `${key}:${value}`);
        map[key] = String(value);
    }
    const next = formatStyle(map);
    next ? (node.attrs.style = next) : delete node.attrs.style;
}
/** Apply an attribute map to a node (`null` removes). Returns whether anything changed. */
export function setNodeAttrs(node, attrs, remove = []) {
    let changed = false;
    Object.entries(attrs).forEach(([name, raw]) => {
        if (raw === undefined)
            return;
        if (raw === null) {
            if (name in node.attrs) {
                delete node.attrs[name];
                changed = true;
            }
            return;
        }
        const value = typeof raw === "boolean" ? (raw ? "true" : "false") : String(raw);
        assertSafeAttribute(name, value);
        if (node.attrs[name] !== value) {
            node.attrs[name] = value;
            changed = true;
        }
    });
    remove.forEach((name) => { if (name in node.attrs) {
        delete node.attrs[name];
        changed = true;
    } });
    return changed;
}
/** Visit every node in document order. */
export function walkNodes(root, visitor, depth = 0) {
    visitor(root, root.parent, depth);
    for (const child of root.children)
        walkNodes(child, visitor, depth + 1);
}
export function findById(root, id) {
    if (!id)
        return null;
    if (root.attrs.id === id)
        return root;
    for (const child of root.children) {
        const found = findById(child, id);
        if (found)
            return found;
    }
    return null;
}
export function isLayerNode(node) {
    if (node.type !== "element" || node.name !== "g")
        return false;
    return node.attrs["inkscape:groupmode"] === "layer" || node.attrs.groupmode === "layer";
}
/** Match comma-separated simple selectors (`#id`, `.class`, `tag`, `layer`, `*`). */
export function matchesSelector(node, selector) {
    if (node.type !== "element")
        return false;
    return selector.split(",").some((rawPart) => {
        const part = rawPart.trim();
        if (!part)
            return false;
        if (part === "*")
            return true;
        if (part.startsWith("#"))
            return node.attrs.id === part.slice(1);
        if (part.startsWith(".")) {
            const classes = (node.attrs.class ?? "").split(/\s+/);
            return part.slice(1).split(".").filter(Boolean).every((name) => classes.includes(name));
        }
        const local = part.toLowerCase();
        return local === "layer" ? isLayerNode(node) : node.name.toLowerCase() === local || localName(node.name).toLowerCase() === local;
    });
}
/** Query all matching element nodes in document order. */
export function queryNodes(root, selector) {
    const results = [];
    walkNodes(root, (node) => { if (node.type === "element" && matchesSelector(node, selector))
        results.push(node); });
    return results;
}
/** Collect unique element IDs in document order. */
export function collectAllIds(root) {
    const seen = new Set(), ids = [];
    walkNodes(root, (node) => {
        if (node.type === "element" && node.attrs.id && !seen.has(node.attrs.id)) {
            seen.add(node.attrs.id);
            ids.push(node.attrs.id);
        }
    });
    return ids;
}
export function generateUniqueId(root, prefix = "el") {
    const existing = new Set(collectAllIds(root));
    let base = prefix.trim().replace(/[^A-Za-z0-9_.:-]+/g, "-").replace(/^-+|-+$/g, "");
    if (!base)
        base = "el";
    if (!/^[A-Za-z_]/.test(base))
        base = `id-${base}`;
    let counter = 1, id = `${base}-${counter}`;
    while (existing.has(id)) {
        counter += 1;
        id = `${base}-${counter}`;
    }
    return id;
}
/** Ensure the root has a `<defs>` element and return it. */
export function ensureDefs(root) {
    const existing = root.children.find((child) => child.type === "element" && (child.name === "defs" || child.name.endsWith(":defs")));
    if (existing)
        return existing;
    const defs = createElement("defs");
    defs.parent = root;
    root.children.unshift(defs);
    return defs;
}
export function removeNode(node) {
    if (!node.parent)
        return;
    const index = node.parent.children.indexOf(node);
    if (index >= 0)
        node.parent.children.splice(index, 1);
    node.parent = null;
}
/** Insert a child into a parent, optionally before a sibling ID. */
export function insertChild(parent, node, beforeId) {
    if (node.parent)
        removeNode(node);
    if (beforeId) {
        const index = parent.children.findIndex((child) => child.attrs.id === beforeId);
        if (index < 0)
            throw new Error(`Reference child "${beforeId}" not found in parent`);
        node.parent = parent;
        parent.children.splice(index, 0, node);
    }
    else {
        node.parent = parent;
        parent.children.push(node);
    }
    return node;
}
const URL_REF_RE = /url\(\s*['"]?#([^)'"\s]+)['"]?\s*\)/g;
function collectStyleRefs(node, out) {
    const scan = (current) => {
        if (current.type === "text") {
            const re = /url\(\s*['"]?#([^)'"\s]+)['"]?\s*\)/g;
            let match;
            while ((match = re.exec(current.text)) !== null)
                out.add(match[1]);
            return;
        }
        for (const child of current.children)
            scan(child);
    };
    scan(node);
}
function collectRefs(node, out) {
    if (node.type !== "element")
        return;
    if (isStyleTag(node.name))
        collectStyleRefs(node, out);
    Object.entries(node.attrs).forEach(([key, value]) => {
        URL_REF_RE.lastIndex = 0;
        let match;
        while ((match = URL_REF_RE.exec(value)) !== null)
            out.add(match[1]);
        const lower = key.toLowerCase();
        if (lower === "href" || lower === "xlink:href") {
            const trimmed = value.trim();
            if (trimmed.startsWith("#") && trimmed.length > 1)
                out.add(trimmed.slice(1));
        }
        if (lower === "inkscape:path-effect" || lower === "path-effect") {
            const refRe = /#([A-Za-z_][\w:.-]*)/g;
            let ref;
            while ((ref = refRe.exec(value)) !== null)
                out.add(ref[1]);
        }
    });
}
/** Iteratively remove unreferenced ID-bearing entries from `<defs>` (including CSS `<style>` `url(#id)` references). */
export function pruneUnusedDefs(root) {
    const defs = root.children.find((child) => child.type === "element" && (child.name === "defs" || child.name.endsWith(":defs")));
    if (!defs)
        return 0;
    const liveRefs = new Set();
    const scanOutside = (node) => { if (node === defs) {
        walkNodes(defs, (child) => { child.type === "element" && isStyleTag(child.name) && collectStyleRefs(child, liveRefs); });
        return;
    } collectRefs(node, liveRefs); node.children.forEach(scanOutside); };
    scanOutside(root);
    const defIndex = new Map();
    const indexDefs = (node) => { if (node.attrs.id)
        defIndex.set(node.attrs.id, node); node.children.forEach(indexDefs); };
    defs.children.forEach(indexDefs);
    const reachable = new Set(), queue = [...liveRefs];
    while (queue.length > 0) {
        const id = queue.pop(), node = defIndex.get(id);
        if (reachable.has(id) || !node)
            continue;
        reachable.add(id);
        const nested = new Set();
        walkNodes(node, (child) => { child.type === "element" && collectRefs(child, nested); });
        nested.forEach((ref) => { if (!reachable.has(ref))
            queue.push(ref); });
    }
    let removed = 0;
    defs.children = defs.children.filter((child) => {
        const id = child.attrs.id;
        if (child.type === "element" && id && !reachable.has(id)) {
            child.parent = null;
            removed += 1;
            return false;
        }
        return true;
    });
    return removed;
}
function parseLengthAttr(value, fallback) {
    const match = value?.trim().match(/^(-?\d*\.?\d+(?:e[-+]?\d+)?)\s*(px|mm|cm|in|pt|pc|%)?$/i);
    const number = match ? Number(match[1]) : Number.NaN, unit = (match?.[2] ?? "px").toLowerCase();
    if (!match || !Number.isFinite(number))
        return fallback;
    const factors = { px: 1, mm: 96 / 25.4, cm: 96 / 2.54, in: 96, pt: 96 / 72, pc: 16 };
    return unit === "%" ? fallback : number * (factors[unit] ?? 1);
}
/** Read user-unit canvas metrics (`width`, `height`, `viewBox`). */
export function getCanvasMetrics(root) {
    const viewBoxAttr = (root.attrs.viewBox ?? root.attrs.viewbox ?? "").trim();
    const numbers = viewBoxAttr.split(/[\s,]+/).filter(Boolean).map(Number);
    const validViewBox = numbers.length === 4 && numbers.every(Number.isFinite) && numbers[2] > 0 && numbers[3] > 0;
    const widthAttr = parseLengthAttr(root.attrs.width, Number.NaN), heightAttr = parseLengthAttr(root.attrs.height, Number.NaN);
    const viewBoxWidth = validViewBox ? numbers[2] : (Number.isFinite(widthAttr) ? widthAttr : 300);
    const viewBoxHeight = validViewBox ? numbers[3] : (Number.isFinite(heightAttr) ? heightAttr : 150);
    const viewBoxX = validViewBox ? numbers[0] : 0, viewBoxY = validViewBox ? numbers[1] : 0;
    return {
        width: viewBoxWidth, height: viewBoxHeight, viewBox: validViewBox ? viewBoxAttr : `0 0 ${viewBoxWidth} ${viewBoxHeight}`,
        viewBoxX, viewBoxY, viewBoxWidth, viewBoxHeight,
    };
}
//# sourceMappingURL=svg-xml.js.map