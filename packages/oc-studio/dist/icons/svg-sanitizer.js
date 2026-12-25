/** Strict Lucide SVG sanitizer. Import-free so the infographic worker can load it on its own. */
export const LUCIDE_STATIC_VERSION = "1.96.0";
export const LUCIDE_LICENSE_COMMENT = `<!-- @license lucide-static v${LUCIDE_STATIC_VERSION} - ISC -->`;
export const MAX_ICON_SVG_BYTES = 64 * 1024;
const ALLOWED_SVG_ELEMENTS = new Set([
    "svg", "g", "path", "circle", "ellipse", "rect", "line", "polyline", "polygon",
]);
const ALLOWED_SVG_ATTRIBUTES = new Set([
    "class", "xmlns", "width", "height", "viewBox", "fill", "fill-rule", "fill-opacity", "clip-rule", "opacity",
    "stroke", "stroke-width", "stroke-linecap", "stroke-linejoin", "stroke-dasharray", "stroke-miterlimit",
    "stroke-opacity", "transform", "d", "points", "x", "y", "x1", "y1", "x2", "y2", "cx", "cy", "r", "rx", "ry",
]);
const SVG_NAMESPACE = "http://www.w3.org/2000/svg";
const FORBIDDEN_VALUE = /[&:\\]|url\s*\(/i;
function refuse(reason) {
    throw new Error(`Refusing unsafe SVG: ${reason}.`);
}
/**
 * Validates one Lucide SVG against an element/attribute allowlist and returns it
 * with the pinned license comment. Anything outside the allowlist is rejected.
 */
export function sanitizeLucideSvg(input) {
    const bytes = typeof input === "string" ? Buffer.byteLength(input) : input.length;
    if (bytes > MAX_ICON_SVG_BYTES)
        refuse(`exceeds ${MAX_ICON_SVG_BYTES} byte limit`);
    const svg = input.toString()
        .replace(/^\uFEFF/, "")
        .trim()
        .replace(/^(?:<!--\s*@license lucide-static v[0-9.]+ - ISC\s*-->\s*)+/, "");
    if (svg.includes("<!") || svg.includes("<?"))
        refuse("XML declarations, DOCTYPE, CDATA, and comments are not allowed");
    if (!/^<svg[\s>]/.test(svg) || !svg.endsWith("</svg>"))
        refuse("root element must be <svg>...</svg>");
    const tag = /<(\/?)([A-Za-z][A-Za-z0-9-]*)((?:\s+[A-Za-z_][A-Za-z0-9_:.-]*\s*=\s*(?:"[^"<>]*"|'[^'<>]*'))*)\s*(\/?)>/y;
    const space = /\s*/y;
    const attribute = /([A-Za-z_][A-Za-z0-9_:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
    const stack = [];
    let position = 0;
    while (position < svg.length) {
        tag.lastIndex = position;
        const match = tag.exec(svg);
        if (!match)
            refuse("unexpected text or malformed markup");
        const [, closing, name = "", attributes = "", selfClosing] = match;
        if (!ALLOWED_SVG_ELEMENTS.has(name))
            refuse(`disallowed element <${name}>`);
        if (closing) {
            if (attributes || selfClosing || stack.pop() !== name)
                refuse("mismatched closing tag");
        }
        else {
            if (name === "svg" ? position !== 0 : stack.length === 0)
                refuse("exactly one root <svg> is allowed");
            const seen = new Set();
            for (const [, key = "", double, single] of attributes.matchAll(attribute)) {
                const value = double ?? single ?? "";
                if (!ALLOWED_SVG_ATTRIBUTES.has(key) || seen.has(key))
                    refuse(`disallowed attribute "${key}"`);
                seen.add(key);
                if (key === "xmlns" ? value !== SVG_NAMESPACE : FORBIDDEN_VALUE.test(value)) {
                    refuse(`disallowed value for attribute "${key}"`);
                }
            }
            if (!selfClosing)
                stack.push(name);
        }
        space.lastIndex = tag.lastIndex;
        space.exec(svg);
        position = space.lastIndex;
        if (stack.length === 0 && position < svg.length)
            refuse("content after the root element");
    }
    if (stack.length !== 0)
        refuse("unclosed element");
    return `${LUCIDE_LICENSE_COMMENT}\n${svg}\n`;
}
//# sourceMappingURL=svg-sanitizer.js.map