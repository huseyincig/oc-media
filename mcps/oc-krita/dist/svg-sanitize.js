/** SVG sanitization and strict href/src URI allowlisting for Krita `addShapesFromSvg`. */
export const MAX_SVG_DATA_URI_CHARS = 2 * 1024 * 1024;
const DANGEROUS_ELEMENTS = new Set(["script", "foreignobject", "iframe", "object", "embed"]);
const DANGEROUS_SCHEME_COMPACT = /(?:javascript|vbscript|file):/;
const DANGEROUS_SCHEME_TEXT = /(?:j\s*a\s*v\s*a\s*s\s*c\s*r\s*i\s*p\s*t|v\s*b\s*s\s*c\s*r\s*i\s*p\s*t|f\s*i\s*l\s*e)\s*:/gi;
const URL_ATTRS = new Set(["href", "src", "data", "action"]);
const CSS_PRESENTATION_ATTRS = new Set(["fill", "stroke", "filter", "clip-path", "mask", "marker", "marker-start", "marker-mid", "marker-end", "cursor"]);
/** CSS image functions that accept bare string URLs, bypassing the `url(...)` checks (vendor prefixes included). */
const CSS_IMAGE_FUNCTION = /(?:image-set|image|cross-fade|element)\(/i;
const CSS_VALUE_ATTRS = new Set([...CSS_PRESENTATION_ATTRS, "mask-image", "from", "to", "by", "values"]);
const START_TAG = /<([A-Za-z_][\w.:-]*)((?:\s+[^\s=/>"'<]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*)(\s*\/?)>/y;
const END_TAG = /<\/\s*([A-Za-z_][\w.:-]*)\s*>/y;
const TAG_ATTR = /(\s+)([^\s=/>"'<]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
const attrs = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'" };
function decodeXmlEntities(value) {
    return value.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, entity) => {
        const lower = entity.toLowerCase();
        if (lower.startsWith("#")) {
            const hex = lower.startsWith("#x"), code = Number.parseInt(entity.slice(hex ? 2 : 1), hex ? 16 : 10);
            return Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
        }
        return attrs[lower] ?? (lower === "colon" ? ":" : whole);
    });
}
function decodeSchemeValue(value) {
    return decodeXmlEntities(value)
        .replace(/[\u0000-\u0020\u007f]+/g, "")
        .toLowerCase();
}
/** Only `#fragment` references or capped raster `data:image/*` URIs are allowed. */
export function isAllowedSvgReference(value) {
    const decoded = decodeXmlEntities(value).trim();
    if (decoded.startsWith("#"))
        return decoded.length > 1;
    if (decoded.length > MAX_SVG_DATA_URI_CHARS)
        return false;
    if (!/^data:image\//i.test(decoded))
        return false;
    return !/^data:image\/svg\+xml(?:[;,]|$)/i.test(decoded);
}
/** Sanitize already entity-decoded CSS; anything that cannot be neutralized empties it. */
function sanitizeStyleCss(css) {
    const stripped = css.replace(DANGEROUS_SCHEME_TEXT, "");
    if (stripped.includes("\\"))
        return "";
    const clean = stripped
        .replace(/@import\b[^;}]*(?:;|$)/gi, "")
        .replace(/url\(\s*(?:"[^"]*"|'[^']*'|[^)]*)\s*\)/gi, "none");
    return /url\s*\(|@import/i.test(clean) || CSS_IMAGE_FUNCTION.test(clean) ? "" : clean;
}
function escapeXml(value) {
    return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
function localName(name) {
    return name.slice(name.lastIndexOf(":") + 1).toLowerCase();
}
function hasUnsafeCssUrl(value) {
    const rest = value.replace(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*))\s*\)/gi, (_m, dq, sq, uq) => isAllowedSvgReference(dq ?? sq ?? uq ?? "") ? "" : "url(");
    return /url\s*\(/i.test(rest);
}
function sanitizeAttributes(source) {
    return source.replace(TAG_ATTR, (match, space, name, dq, sq, uq) => {
        const original = dq ?? sq ?? uq;
        if (original === undefined)
            return "";
        const lower = name.toLowerCase(), local = localName(name), decoded = decodeXmlEntities(original);
        if (lower === "xmlns" || lower.startsWith("xmlns:"))
            return DANGEROUS_SCHEME_COMPACT.test(decodeSchemeValue(original)) ? "" : match;
        if (local.startsWith("on") || lower === "xml:base")
            return "";
        if (DANGEROUS_SCHEME_COMPACT.test(decodeSchemeValue(original)))
            return "";
        if (URL_ATTRS.has(local))
            return isAllowedSvgReference(original) ? match : "";
        if (local === "style")
            return `${space}${name}="${escapeXml(sanitizeStyleCss(decoded)).replace(/"/g, "&quot;")}"`;
        if (CSS_PRESENTATION_ATTRS.has(local) && decoded.includes("\\"))
            return "";
        if (CSS_VALUE_ATTRS.has(local) && CSS_IMAGE_FUNCTION.test(decoded))
            return "";
        return hasUnsafeCssUrl(decoded) ? "" : match;
    });
}
function malformed() {
    throw new Error("Unsafe SVG markup rejected: malformed XML markup.");
}
/**
 * Sanitize SVG markup for Krita `addShapesFromSvg` by stripping active content and unsafe URIs.
 * Scans tag by tag, so quotes in text content can never hide a following tag.
 */
export function sanitizeKritaSvg(svg) {
    if (typeof svg !== "string")
        throw new Error("SVG markup must be a string.");
    if (/<!DOCTYPE|<!ENTITY/i.test(svg)) {
        throw new Error("Unsafe SVG markup rejected: DOCTYPE and ENTITY declarations are not allowed.");
    }
    let output = "", pos = 0, skipDepth = 0;
    let css = null;
    const addText = (text, cdata) => {
        if (skipDepth > 0 || !text)
            return;
        if (css !== null) {
            css += cdata ? text : decodeXmlEntities(text);
            return;
        }
        const clean = text.replace(DANGEROUS_SCHEME_TEXT, "");
        output += cdata ? escapeXml(clean) : clean;
    };
    const skipPast = (terminator, from) => {
        const end = svg.indexOf(terminator, from);
        return end < 0 ? malformed() : end + terminator.length;
    };
    while (pos < svg.length) {
        const lt = svg.indexOf("<", pos);
        if (lt !== pos) {
            const end = lt < 0 ? svg.length : lt;
            addText(svg.slice(pos, end), false);
            pos = end;
            continue;
        }
        if (svg.startsWith("<!--", pos)) {
            pos = skipPast("-->", pos + 4);
            continue;
        }
        if (svg.startsWith("<![CDATA[", pos)) {
            const next = skipPast("]]>", pos + 9);
            addText(svg.slice(pos + 9, next - 3), true);
            pos = next;
            continue;
        }
        if (svg.startsWith("<?", pos)) {
            const next = skipPast("?>", pos + 2), instruction = svg.slice(pos, next);
            if (skipDepth === 0 && css === null && /^<\?xml\s/.test(instruction))
                output += instruction;
            pos = next;
            continue;
        }
        END_TAG.lastIndex = pos;
        const end = END_TAG.exec(svg);
        if (end) {
            pos = END_TAG.lastIndex;
            if (skipDepth > 0) {
                skipDepth -= 1;
                continue;
            }
            if (DANGEROUS_ELEMENTS.has(localName(end[1])))
                continue;
            if (css !== null) {
                output += escapeXml(sanitizeStyleCss(css));
                css = null;
            }
            output += end[0];
            continue;
        }
        START_TAG.lastIndex = pos;
        const start = START_TAG.exec(svg);
        if (!start)
            malformed();
        pos = START_TAG.lastIndex;
        const [, name, attributes, close] = start, selfClosing = close.endsWith("/");
        if (skipDepth > 0 || css !== null || DANGEROUS_ELEMENTS.has(localName(name))) {
            if (!selfClosing)
                skipDepth += 1;
            continue;
        }
        output += `<${name}${sanitizeAttributes(attributes)}${close}>`;
        if (!selfClosing && localName(name) === "style")
            css = "";
    }
    if (css !== null)
        malformed();
    return output;
}
//# sourceMappingURL=svg-sanitize.js.map