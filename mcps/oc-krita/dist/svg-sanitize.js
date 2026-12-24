/** SVG sanitization and strict href/src URI allowlisting for Krita `addShapesFromSvg`. */
export const MAX_SVG_DATA_URI_CHARS = 2 * 1024 * 1024;
const DANGEROUS_ELEMENT = "(?:[A-Za-z_][\\w.-]*:)?(?:script|foreignObject|iframe|object|embed)";
const DANGEROUS_SCHEME_COMPACT = /(?:javascript|vbscript|file):/;
const DANGEROUS_SCHEME_TEXT = /(?:j\s*a\s*v\s*a\s*s\s*c\s*r\s*i\s*p\s*t|v\s*b\s*s\s*c\s*r\s*i\s*p\s*t|f\s*i\s*l\s*e)\s*:/gi;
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
function sanitizeStyleCss(css) {
    return decodeXmlEntities(css)
        .replace(/@import\b[^;}]*(?:;|$)/gi, "")
        .replace(/url\(\s*(?:"[^"]*"|'[^']*'|[^)]*)\s*\)/gi, "none");
}
/** Sanitize SVG markup for Krita `addShapesFromSvg` by stripping active content and unsafe URIs. */
export function sanitizeKritaSvg(svg) {
    if (typeof svg !== "string")
        throw new Error("SVG markup must be a string.");
    if (/<!DOCTYPE|<!ENTITY/i.test(svg)) {
        throw new Error("Unsafe SVG markup rejected: DOCTYPE and ENTITY declarations are not allowed.");
    }
    let output = svg;
    const pairedRe = new RegExp(`<\\s*(${DANGEROUS_ELEMENT})\\b[^>]*>[\\s\\S]*?<\\s*\\/\\s*\\1\\s*>`, "gi");
    for (let pass = 0; pass < 8; pass += 1) {
        const next = output.replace(pairedRe, "");
        if (next === output)
            break;
        output = next;
    }
    output = output.replace(new RegExp(`<\\s*\\/?\\s*${DANGEROUS_ELEMENT}\\b[^>]*>`, "gi"), "");
    output = output.replace(/(\s+)([A-Za-z_:][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>"']+))/g, (match, _space, rawName, dq, sq, uq) => {
        const attrName = rawName.toLowerCase(), original = dq ?? sq ?? uq ?? "", value = decodeSchemeValue(original);
        if (/^on/i.test(rawName))
            return "";
        if (DANGEROUS_SCHEME_COMPACT.test(value))
            return "";
        if (attrName === "href" || attrName.endsWith(":href") || attrName === "src") {
            return isAllowedSvgReference(original) ? match : "";
        }
        if (attrName === "style")
            return `${match.slice(0, match.indexOf("=") + 1)}"${sanitizeStyleCss(original).replace(/"/g, "&quot;")}"`;
        return match;
    });
    output = output.replace(/(<\s*style\b[^>]*>)([\s\S]*?)(<\s*\/\s*style\s*>)/gi, (_m, open, css, close) => open + sanitizeStyleCss(css) + close);
    output = output.replace(DANGEROUS_SCHEME_TEXT, "");
    return output;
}
//# sourceMappingURL=svg-sanitize.js.map