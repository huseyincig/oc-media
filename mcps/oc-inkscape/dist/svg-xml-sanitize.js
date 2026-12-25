/** XML/SVG sanitization, URL allowlisting, and XML 1.0 character validation helpers. */
const NAMED_ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const MAX_DATA_IMAGE_BYTES = 4 * 1024 * 1024;
export const FORBIDDEN_ELEMENTS = new Set([
    "foreignobject",
    "iframe",
    "object",
    "embed",
    "handler",
    "listener",
    "script",
    "link",
    "base",
]);
const URL_ATTRS = new Set(["href", "src", "data", "action", "absref"]);
const CSS_PRESENTATION_ATTRS = new Set(["fill", "stroke", "filter", "clip-path", "mask", "marker", "marker-start", "marker-mid", "marker-end", "cursor"]);
const XMLNS_PREFIXES = [
    "http://www.w3.org/",
    "http://www.inkscape.org/",
    "http://inkscape.sourceforge.net/",
    "http://sodipodi.sourceforge.net/",
];
const CSS_URL_RE = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*))\s*\)/gi;
/** CSS image functions that accept bare string URLs, bypassing the `url(...)` checks (vendor prefixes included). */
const CSS_IMAGE_FUNCTION_RE = /(?:image-set|image|cross-fade|element)\(/i;
/** Attributes whose values are CSS, including SMIL animation values that can be assigned to them. */
const CSS_VALUE_ATTRS = new Set([...CSS_PRESENTATION_ATTRS, "mask-image", "from", "to", "by", "values"]);
const DATA_IMAGE_RE = /^data:image\/(png|jpeg|gif|webp);base64,/i;
const XML_CHAR_REF = /^#(?:[xX][0-9A-Fa-f]+|[0-9]+)$/;
function fail(message) {
    throw new Error(message);
}
export function localName(name) {
    return name.includes(":") ? (name.split(":").pop() ?? name) : name;
}
export function isStyleTag(name) {
    return localName(name).toLowerCase() === "style";
}
function compactUrl(value) {
    return value.replace(/[\u0000-\u0020\u007f\s]+/g, "");
}
function isAllowedUrl(value) {
    const compact = compactUrl(value);
    if (compact.startsWith("#"))
        return /^#[^\s"'<>]*$/.test(compact);
    if (!DATA_IMAGE_RE.test(compact) || compact.length > MAX_DATA_IMAGE_BYTES + 64)
        return false;
    const payload = compact.replace(DATA_IMAGE_RE, "");
    if (payload.length > MAX_DATA_IMAGE_BYTES || !/^[A-Za-z0-9+/]+={0,2}$/.test(payload) || payload.length % 4 !== 0) {
        return false;
    }
    const padding = payload.endsWith("==") ? 2 : payload.endsWith("=") ? 1 : 0;
    return (payload.length * 3) / 4 - padding <= MAX_DATA_IMAGE_BYTES;
}
function assertNoDangerousScheme(value, label) {
    const compact = compactUrl(value).toLowerCase();
    if (compact.includes("javascript:"))
        fail(`Unsafe javascript: URL rejected in ${label}`);
    if (compact.includes("vbscript:"))
        fail(`Unsafe vbscript: URL rejected in ${label}`);
}
function assertSafeCssUrls(value, label) {
    CSS_URL_RE.lastIndex = 0;
    let match;
    while ((match = CSS_URL_RE.exec(value)) !== null) {
        const url = match[1] ?? match[2] ?? match[3] ?? "";
        if (!isAllowedUrl(url)) {
            fail(`Unsafe url(...) rejected in ${label}: only #fragment or capped base64 image data URLs are allowed`);
        }
    }
}
/** Validate one CSS style declaration value (including every `url(...)`). */
export function assertSafeStyleValue(prop, value) {
    if (value === undefined) {
        value = prop;
        prop = "style";
    }
    if (value.includes("\\"))
        fail(`Unsafe CSS escape rejected in style property "${prop}"`);
    if (/@import\b/i.test(value))
        fail(`Unsafe @import rejected in style property "${prop}"`);
    assertNoDangerousScheme(value, `style property "${prop}"`);
    if (CSS_IMAGE_FUNCTION_RE.test(value))
        fail(`Unsafe CSS image function rejected in style property "${prop}"`);
    assertSafeCssUrls(value, `style property "${prop}"`);
}
const LOCAL_CSS_URL_RE = /url\(\s*(["']?)#[A-Za-z_][A-Za-z0-9_.-]*\1\s*\)/gi;
/** Validate the combined text of a `<style>` element: no escapes, `@import` or any `url(` except local `#id` references. */
export function assertSafeStyleSheet(css) {
    if (css.includes("\\"))
        fail("Unsafe CSS escape rejected in <style>");
    if (/url\s*\(/i.test(css.replace(LOCAL_CSS_URL_RE, " ")))
        fail("Unsafe url(...) rejected in <style>: only local #id references are allowed");
    if (/@import/i.test(css))
        fail("Unsafe @import rejected in <style>");
    if (CSS_IMAGE_FUNCTION_RE.test(css))
        fail("Unsafe CSS image function rejected in <style>");
    assertNoDangerousScheme(css, "<style>");
}
export function assertSafeComment(text) {
    if (text.includes("--") || text.endsWith("-")) {
        fail("Invalid XML comment: '--' and trailing '-' are not allowed");
    }
}
/** Reject event handlers, dangerous schemes, unsafe URLs and xmlns escapes. */
export function assertSafeAttribute(name, value) {
    if (!name || /[\s<>"'=/]/.test(name))
        fail(`Invalid XML attribute name: ${name}`);
    if (/^on[a-z]+$/i.test(name))
        fail(`Unsafe event handler attribute rejected: ${name}`);
    const lower = name.toLowerCase();
    assertNoDangerousScheme(value, `attribute "${name}"`);
    if (lower === "xmlns" || lower.startsWith("xmlns:")) {
        const compact = compactUrl(value);
        if (!XMLNS_PREFIXES.some((prefix) => compact.startsWith(prefix))) {
            fail(`Unsafe xmlns namespace URI rejected in attribute "${name}"`);
        }
        return;
    }
    if (CSS_PRESENTATION_ATTRS.has(lower) && value.includes("\\"))
        fail(`Unsafe CSS escape rejected in attribute "${name}"`);
    if (URL_ATTRS.has(localName(lower)) && !isAllowedUrl(value)) {
        fail(`Unsafe URL rejected in attribute "${name}": only #fragment or capped base64 image data URLs are allowed`);
    }
    if (lower === "style") {
        assertSafeStyleValue(lower, value);
        return;
    }
    if (CSS_VALUE_ATTRS.has(lower) && CSS_IMAGE_FUNCTION_RE.test(value))
        fail(`Unsafe CSS image function rejected in attribute "${name}"`);
    assertSafeCssUrls(value, `attribute "${name}"`);
}
const SAFE_DOCTYPE = /^<!DOCTYPE\s+svg(?:\s+PUBLIC\s+(?:"[^"]*"|'[^']*')\s+(?:"[^"]*"|'[^']*'))?\s*>$/i;
const UNSAFE_DECL = "Unsafe XML declaration rejected: DOCTYPE and ENTITY (including SYSTEM) declarations are not allowed";
/** Validate and remove benign `<!DOCTYPE svg ...>` declarations without internal subsets, ENTITY or SYSTEM. */
export function stripSafeDoctype(xml) {
    let output = xml;
    while (true) {
        const match = /<!DOCTYPE/i.exec(output);
        if (!match)
            return output;
        const start = match.index, end = output.indexOf(">", start);
        if (end < 0)
            fail(UNSAFE_DECL);
        const declaration = output.slice(start, end + 1);
        if (/[\[\]]/.test(declaration) || /\b(?:ENTITY|SYSTEM)\b/i.test(declaration) || !SAFE_DOCTYPE.test(declaration)) {
            fail(UNSAFE_DECL);
        }
        output = output.slice(0, start) + output.slice(end + 1);
    }
}
/** Reject XXE declarations, active/external elements and javascript URLs in raw markup. */
export function assertSafeSvgMarkup(xml) {
    if (/<!ENTITY/i.test(xml))
        fail(UNSAFE_DECL);
    stripSafeDoctype(xml);
    const active = xml.match(/<\s*((?:[A-Za-z_][\w.-]*:)?(?:foreignObject|iframe|object|embed|handler|listener|script|link|base))\b/i);
    if (active)
        fail(`Unsafe <${active[1]}> element rejected`);
    if (/javascript\s*:/i.test(xml))
        fail("Unsafe javascript: URL rejected");
}
function isValidXmlCodePoint(cp) {
    return (cp === 0x9 ||
        cp === 0xa ||
        cp === 0xd ||
        (cp >= 0x20 && cp <= 0xd7ff) ||
        (cp >= 0xe000 && cp <= 0xfffd) ||
        (cp >= 0x10000 && cp <= 0x10ffff));
}
export function assertValidXmlChars(text) {
    for (let i = 0; i < text.length; i += 1) {
        const code = text.charCodeAt(i);
        if (code >= 0xd800 && code <= 0xdbff) {
            const next = text.charCodeAt(i + 1);
            if (!(next >= 0xdc00 && next <= 0xdfff))
                fail("Invalid XML character: unpaired surrogate");
            const cp = ((code - 0xd800) << 10) + (next - 0xdc00) + 0x10000;
            if (!isValidXmlCodePoint(cp))
                fail("Invalid XML character in document");
            i += 1;
            continue;
        }
        if ((code >= 0xdc00 && code <= 0xdfff) || !isValidXmlCodePoint(code)) {
            fail(`Invalid XML character U+${code.toString(16).toUpperCase().padStart(4, "0")}`);
        }
    }
}
export function decodeEntities(raw) {
    return raw.replace(/&([^;\s&]+);/g, (_match, body) => {
        if (body.startsWith("#")) {
            if (!XML_CHAR_REF.test(body))
                fail(`Invalid XML character reference: &${body};`);
            const isHex = body[1] === "x" || body[1] === "X";
            const code = Number.parseInt(body.slice(isHex ? 2 : 1), isHex ? 16 : 10);
            return Number.isFinite(code) && isValidXmlCodePoint(code)
                ? String.fromCodePoint(code)
                : fail(`Invalid XML character reference: &${body};`);
        }
        return NAMED_ENTITIES[body.toLowerCase()] ?? fail(`Unsupported XML entity: &${body};`);
    });
}
export function escapeText(value) {
    return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
export function escapeAttr(value) {
    return escapeText(value).replace(/"/g, "&quot;");
}
//# sourceMappingURL=svg-xml-sanitize.js.map