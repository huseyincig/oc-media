/** Pure-TS zero-dependency KRA ZIP inspector and SVG sanitizer (no npm runtime deps). */
import { readFileSync, statSync } from "node:fs";
import { inflateRawSync } from "node:zlib";
const MAX_ENTRY_BYTES = 32 * 1024 * 1024, MAX_AGGREGATE_BYTES = 64 * 1024 * 1024, MAX_FILE_BYTES = 256 * 1024 * 1024, MAX_ZIP_ENTRIES = 4096;
const EOCD_SIG = 0x06054b50, CENTRAL_SIG = 0x02014b50, LOCAL_SIG = 0x04034b50;
function errorText(error) {
    return error instanceof Error ? error.message : String(error);
}
function validateZipEntryName(name) {
    if (!name || name.includes("\0"))
        throw new Error("Unsafe ZIP entry name: empty or NUL byte.");
    const normalized = name.replace(/\\/g, "/");
    if (normalized.startsWith("/") || /^[A-Za-z]:/.test(normalized)) {
        throw new Error(`Unsafe ZIP entry path (absolute path rejected): ${name}`);
    }
    for (const part of normalized.split("/")) {
        if (part === "..")
            throw new Error(`Unsafe ZIP entry path (path traversal rejected): ${name}`);
    }
}
function parseZip(input) {
    const buffer = Buffer.isBuffer(input) ? input : Buffer.from(input);
    if (buffer.length < 22)
        throw new Error("Invalid KRA archive: buffer is too small for a ZIP archive.");
    let eocd = -1;
    const minPos = Math.max(0, buffer.length - 22 - 0xffff);
    for (let pos = buffer.length - 22; pos >= minPos; pos -= 1) {
        if (buffer.readUInt32LE(pos) === EOCD_SIG) {
            const commentLength = buffer.readUInt16LE(pos + 20);
            if (pos + 22 + commentLength === buffer.length) {
                eocd = pos;
                break;
            }
        }
    }
    if (eocd < 0)
        throw new Error("Invalid KRA archive: ZIP end-of-central-directory record not found.");
    if (buffer.readUInt16LE(eocd + 4) !== 0 || buffer.readUInt16LE(eocd + 6) !== 0) {
        throw new Error("Invalid KRA archive: multi-disk ZIP archives are not supported.");
    }
    const totalEntries = buffer.readUInt16LE(eocd + 10);
    const cdSize = buffer.readUInt32LE(eocd + 12);
    const cdOffset = buffer.readUInt32LE(eocd + 16);
    if (totalEntries === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
        throw new Error("Invalid KRA archive: ZIP64 archives are not supported.");
    }
    if (totalEntries > MAX_ZIP_ENTRIES) {
        throw new Error(`Invalid KRA archive: too many ZIP entries (${totalEntries} > ${MAX_ZIP_ENTRIES}).`);
    }
    if (cdOffset > buffer.length || cdSize > buffer.length - cdOffset) {
        throw new Error("Invalid KRA archive: central directory is out of bounds.");
    }
    const entries = new Map();
    let pos = cdOffset;
    for (let index = 0; index < totalEntries; index += 1) {
        if (pos + 46 > buffer.length || buffer.readUInt32LE(pos) !== CENTRAL_SIG) {
            throw new Error("Invalid KRA archive: malformed central directory entry.");
        }
        const method = buffer.readUInt16LE(pos + 10);
        const compressedSize = buffer.readUInt32LE(pos + 20);
        const uncompressedSize = buffer.readUInt32LE(pos + 24);
        const nameLength = buffer.readUInt16LE(pos + 28);
        const extraLength = buffer.readUInt16LE(pos + 30);
        const commentLength = buffer.readUInt16LE(pos + 32);
        const localHeaderOffset = buffer.readUInt32LE(pos + 42);
        const nameStart = pos + 46;
        const next = nameStart + nameLength + extraLength + commentLength;
        if (next > buffer.length)
            throw new Error("Invalid KRA archive: truncated central directory entry.");
        const name = buffer.subarray(nameStart, nameStart + nameLength).toString("utf8");
        validateZipEntryName(name);
        entries.set(name, { name, method, compressedSize, uncompressedSize, localHeaderOffset });
        pos = next;
    }
    return { buffer, entries, inflatedBytes: 0 };
}
function findEntry(archive, name) {
    const direct = archive.entries.get(name);
    if (direct)
        return direct;
    const lower = name.toLowerCase();
    for (const entry of archive.entries.values()) {
        if (entry.name.toLowerCase() === lower)
            return entry;
    }
    return undefined;
}
function readEntry(archive, entry) {
    const { buffer } = archive;
    if (entry.uncompressedSize > MAX_ENTRY_BYTES)
        throw new Error(`ZIP entry "${entry.name}" exceeds the 32 MiB limit.`);
    if (archive.inflatedBytes + entry.uncompressedSize > MAX_AGGREGATE_BYTES) {
        throw new Error(`ZIP archive exceeds the 64 MiB aggregate inflated limit at "${entry.name}".`);
    }
    const offset = entry.localHeaderOffset;
    if (offset + 30 > buffer.length || buffer.readUInt32LE(offset) !== LOCAL_SIG) {
        throw new Error(`Invalid KRA archive: malformed local file header for "${entry.name}".`);
    }
    const nameLength = buffer.readUInt16LE(offset + 26);
    const extraLength = buffer.readUInt16LE(offset + 28);
    const dataStart = offset + 30 + nameLength + extraLength;
    const dataEnd = dataStart + entry.compressedSize;
    if (dataStart < 0 || dataEnd > buffer.length || dataEnd < dataStart) {
        throw new Error(`Invalid KRA archive: out-of-bounds data for "${entry.name}".`);
    }
    const compressed = buffer.subarray(dataStart, dataEnd);
    if (entry.method === 0) {
        if (compressed.length !== entry.uncompressedSize) {
            throw new Error(`Invalid KRA archive: stored entry size mismatch for "${entry.name}".`);
        }
        archive.inflatedBytes += entry.uncompressedSize;
        return Buffer.from(compressed);
    }
    if (entry.method === 8) {
        const limit = entry.uncompressedSize < MAX_ENTRY_BYTES ? entry.uncompressedSize + 1 : MAX_ENTRY_BYTES;
        let inflated;
        try {
            inflated = inflateRawSync(compressed, { maxOutputLength: limit });
        }
        catch (error) {
            throw new Error(`ZIP entry "${entry.name}" failed to inflate within its size limit: ${errorText(error)}`);
        }
        if (inflated.length !== entry.uncompressedSize) {
            throw new Error(`Invalid KRA archive: inflated size mismatch for "${entry.name}".`);
        }
        archive.inflatedBytes += inflated.length;
        return inflated;
    }
    throw new Error(`Unsupported ZIP compression method ${entry.method} for "${entry.name}".`);
}
const XML_ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
function decodeXmlEntities(input) {
    return input.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (match, body) => {
        const lower = body.toLowerCase();
        if (lower.startsWith("#")) {
            const hex = lower.startsWith("#x");
            const code = Number.parseInt(body.slice(hex ? 2 : 1), hex ? 16 : 10);
            return Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
        }
        return XML_ENTITIES[lower] ?? match;
    });
}
function parseAttributes(source) {
    const attrs = {};
    const re = /([A-Za-z_:][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;
    let match;
    while ((match = re.exec(source)) !== null) {
        attrs[match[1].toLowerCase()] = decodeXmlEntities(match[2] ?? match[3] ?? match[4] ?? "");
    }
    return attrs;
}
function parseBool(value, fallback) {
    if (value === undefined)
        return fallback;
    const normalized = value.trim().toLowerCase();
    if (normalized === "1" || normalized === "true" || normalized === "yes" || normalized === "on")
        return true;
    if (normalized === "0" || normalized === "false" || normalized === "no" || normalized === "off")
        return false;
    return fallback;
}
function parseNumber(value, fallback) {
    if (value === undefined)
        return fallback;
    const parsed = Number.parseFloat(value);
    return Number.isFinite(parsed) ? parsed : fallback;
}
function flagsInheritAlpha(raw) {
    const s = (raw ?? "").trim().toLowerCase();
    if (!s)
        return false;
    if (/inherit\s*alpha|alpha\s*inherit|inheritance/.test(s))
        return true;
    if (/(^|[\s,])-(?:a|alpha)(?=$|[\s,])/.test(s))
        return false;
    if (/(^|[\s,])[+]?(?:a|alpha)(?=$|[\s,])/.test(s))
        return true;
    return s === "1" || s === "true" || s === "on";
}
function buildLayerInfo(attrs) {
    const info = {
        name: attrs.name || "Layer",
        type: attrs.nodetype || attrs.type || "paintlayer",
        visible: parseBool(attrs.visible, true),
        opacity: Math.max(0, Math.min(255, parseNumber(attrs.opacity, 255))) / 255,
        blendMode: attrs.compositeop || attrs.blendmode || "normal",
    };
    if (attrs.uuid)
        info.uuid = attrs.uuid;
    const inheritRaw = attrs.inheritalpha ?? attrs.inherit_alpha ?? attrs["inherit-alpha"]
        ?? attrs.alphainheritance ?? attrs.alpha_inheritance ?? attrs["alpha-inheritance"];
    const inherit = inheritRaw !== undefined ? parseBool(inheritRaw, false) : flagsInheritAlpha(attrs.channelflags);
    if (inherit)
        info.inheritAlpha = true;
    const alphaLockRaw = attrs.alphalocked ?? attrs.alpha_locked ?? attrs["alpha-locked"];
    const channelFlags = attrs.channelflags ?? "";
    const alphaLocked = alphaLockRaw !== undefined
        ? parseBool(alphaLockRaw, false)
        : /alpha\s*[-_]?\s*lock|lock\s*[-_]?\s*alpha/i.test(channelFlags);
    if (alphaLocked)
        info.alphaLocked = true;
    if (parseBool(attrs.locked, false))
        info.locked = true;
    if (parseBool(attrs.animated, false))
        info.animated = true;
    return info;
}
function parseLayers(xml) {
    const layers = [];
    const stack = [];
    const tagRe = /<\s*(\/?)\s*layer\b([^>]*)>/gi;
    let match;
    while ((match = tagRe.exec(xml)) !== null) {
        if (match[1] === "/") {
            stack.pop();
            continue;
        }
        const selfClosing = /\/\s*>$/.test(match[0]);
        const info = buildLayerInfo(parseAttributes(match[2].replace(/\/\s*$/, "")));
        const parent = stack[stack.length - 1];
        if (parent)
            (parent.children ??= []).push(info);
        else
            layers.push(info);
        if (!selfClosing)
            stack.push(info);
    }
    return layers;
}
function countLayers(layers) {
    let count = 0;
    for (const layer of layers)
        count += 1 + countLayers(layer.children ?? []);
    return count;
}
function parseAnimation(xml) {
    const match = /<\s*animation\b([^>]*)>/i.exec(xml);
    if (!match)
        return {};
    const attrs = parseAttributes(match[1]);
    const first = (keys) => { for (const key of keys)
        if (attrs[key] !== undefined)
            return attrs[key]; return undefined; };
    const result = {};
    const fps = parseNumber(first(["frame-rate", "framerate", "frame_rate"]), Number.NaN);
    if (Number.isFinite(fps))
        result.fps = fps;
    const firstRaw = first(["first-frame", "firstframe", "first_frame"]), lastRaw = first(["last-frame", "lastframe", "last_frame"]);
    const range = (first(["range", "frame-range"]) ?? "").trim(), span = /^(-?\d+)\s*[-:]\s*(-?\d+)$/.exec(range);
    const start = firstRaw !== undefined ? Number.parseInt(firstRaw, 10) : span ? Number.parseInt(span[1], 10) : /^-?\d+$/.test(range) ? Number.parseInt(range, 10) : Number.NaN;
    const end = lastRaw !== undefined ? Number.parseInt(lastRaw, 10) : span ? Number.parseInt(span[2], 10) : start;
    if (Number.isFinite(start))
        result.startFrame = start;
    if (Number.isFinite(end))
        result.endFrame = end;
    const currentRaw = first(["current-frame", "currenttime", "currentframe", "current_frame"]);
    if (currentRaw !== undefined) {
        const current = Number.parseInt(currentRaw, 10);
        if (Number.isFinite(current))
            result.currentFrame = current;
    }
    return result;
}
function normalizeDepth(raw) {
    const value = raw.trim().toLowerCase().replace(/[\s_-]/g, "");
    if (!value)
        return undefined;
    if (value === "8" || value === "u8" || value === "uint8" || value === "8bit")
        return "U8";
    if (value === "16" || value === "u16" || value === "uint16" || value === "16bit")
        return "U16";
    if (value === "f16" || value === "float16" || value === "half")
        return "F16";
    if (value === "f32" || value === "float32" || value === "float")
        return "F32";
    return raw.trim().toUpperCase();
}
function parseColorSpace(rawName, explicitDepth) {
    let name = rawName.trim() || "RGBA";
    let depth = explicitDepth ? normalizeDepth(explicitDepth) : undefined;
    const separated = /^([^/:]+)[/:]([^/:]+)$/.exec(name);
    if (separated) {
        name = separated[1].trim();
        if (!depth)
            depth = normalizeDepth(separated[2]);
    }
    if (!depth) {
        const suffixed = /^(.*?)(F32|F16|U16|U8|16|8)$/i.exec(name);
        if (suffixed && suffixed[1]) {
            name = suffixed[1];
            depth = normalizeDepth(suffixed[2]);
        }
    }
    return { model: name.trim(), depth: depth ?? "U8" };
}
function extractFontFamilies(svg) {
    const families = [];
    const push = (raw) => {
        for (const part of decodeXmlEntities(raw).split(",")) {
            const family = part.trim().replace(/^["']+|["']+$/g, "").trim();
            if (family)
                families.push(family);
        }
    };
    const attrRe = /\b([A-Za-z_:][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>"']+))/g;
    let match;
    while ((match = attrRe.exec(svg)) !== null) {
        const name = match[1].toLowerCase();
        const value = match[2] ?? match[3] ?? match[4] ?? "";
        if (name === "font-family")
            push(value);
        else if (name === "style") {
            const css = decodeXmlEntities(value);
            const cssRe = /font-family\s*:\s*([^;]+)/gi;
            let cssMatch;
            while ((cssMatch = cssRe.exec(css)) !== null)
                push(cssMatch[1]);
        }
    }
    const styleRe = /<\s*style\b[^>]*>([\s\S]*?)<\s*\/\s*style\s*>/gi;
    let styleMatch;
    while ((styleMatch = styleRe.exec(svg)) !== null) {
        const cssRe = /font-family\s*:\s*([^;}]+)/gi;
        let cssMatch;
        while ((cssMatch = cssRe.exec(styleMatch[1])) !== null)
            push(cssMatch[1]);
    }
    return families;
}
/** Inspect an in-memory `.kra` archive for document metadata, layers, animation and fonts. */
export function inspectKraBuffer(buffer) {
    const archive = parseZip(buffer);
    const maindoc = findEntry(archive, "maindoc.xml");
    if (!maindoc)
        throw new Error("Invalid KRA archive: missing maindoc.xml.");
    const xml = readEntry(archive, maindoc).toString("utf8").replace(/^\uFEFF/, "");
    const imageMatch = /<\s*image\b([^>]*)>/i.exec(xml);
    if (!imageMatch)
        throw new Error("Invalid KRA maindoc.xml: missing <image> element.");
    const attrs = parseAttributes(imageMatch[1]);
    const width = Math.round(parseNumber(attrs.width, 0));
    const height = Math.round(parseNumber(attrs.height, 0));
    const dpiX = parseNumber(attrs["x-res"] ?? attrs.xres, 72);
    const dpiY = parseNumber(attrs["y-res"] ?? attrs.yres, 72);
    const colorspace = parseColorSpace(attrs.colorspacename ?? attrs.colorspace ?? "RGBA", attrs.colorspacedepth ?? attrs.colordepth ?? attrs.depth);
    const layers = parseLayers(xml);
    const hasMergedPreview = Boolean(findEntry(archive, "mergedimage.png") ?? findEntry(archive, "preview.png"));
    const fontFamilies = [];
    for (const entry of archive.entries.values()) {
        if (entry.name.endsWith("/") || !/\.svg$/i.test(entry.name))
            continue;
        const svg = readEntry(archive, entry).toString("utf8");
        for (const family of extractFontFamilies(svg))
            if (!fontFamilies.includes(family))
                fontFamilies.push(family);
    }
    const info = {
        source: "offline-kra",
        width,
        height,
        dpiX,
        dpiY,
        colorModel: colorspace.model,
        colorDepth: colorspace.depth,
        colorProfile: attrs.profile || attrs.colorprofile || "",
        layerCount: countLayers(layers),
        layers,
        hasMergedPreview,
        ...parseAnimation(xml),
    };
    if (fontFamilies.length > 0)
        info.fontFamiliesReferenced = fontFamilies;
    return info;
}
/** Extract `mergedimage.png` or fallback `preview.png` from a `.kra` archive. */
export function extractKraMergedPreview(buffer) {
    const archive = parseZip(buffer);
    const entry = findEntry(archive, "mergedimage.png") ?? findEntry(archive, "preview.png");
    return entry ? readEntry(archive, entry) : null;
}
/** Inspect a `.kra` file on disk. */
export function inspectKraFile(filePath) {
    let stats;
    try {
        stats = statSync(filePath);
    }
    catch (error) {
        throw new Error(`Failed to read KRA file ${filePath}: ${errorText(error)}`);
    }
    if (!stats.isFile())
        throw new Error(`Invalid KRA file: not a regular file (${filePath})`);
    if (stats.size > MAX_FILE_BYTES)
        throw new Error(`Invalid KRA file: size ${stats.size} bytes exceeds the 256 MiB limit (${filePath})`);
    return inspectKraBuffer(readFileSync(filePath));
}
const DANGEROUS_ELEMENT = "(?:[A-Za-z_][\\w.-]*:)?(?:script|foreignObject|iframe|object|embed)";
const DANGEROUS_SCHEME_COMPACT = /(?:javascript|vbscript|file):/;
const DANGEROUS_SCHEME_TEXT = /(?:j\s*a\s*v\s*a\s*s\s*c\s*r\s*i\s*p\s*t|v\s*b\s*s\s*c\s*r\s*i\s*p\s*t|f\s*i\s*l\s*e)\s*:/gi;
function decodeSchemeValue(value) {
    return value
        .replace(/&#x([0-9a-f]+);?/gi, (_match, hex) => {
        const code = Number.parseInt(hex, 16);
        return Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
    })
        .replace(/&#(\d+);?/g, (_match, dec) => {
        const code = Number.parseInt(dec, 10);
        return Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
    })
        .replace(/&colon;/gi, ":")
        .replace(/&(?:tab|newline);/gi, "")
        .replace(/[\u0000-\u0020\u007f]+/g, "")
        .toLowerCase();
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
        const attrName = rawName.toLowerCase(), value = decodeSchemeValue(dq ?? sq ?? uq ?? "");
        if (/^on/i.test(rawName))
            return "";
        if (DANGEROUS_SCHEME_COMPACT.test(value))
            return "";
        if ((attrName === "href" || attrName.endsWith(":href") || attrName === "src") && /(?:https?|ftp):|^\/\//.test(value))
            return "";
        if (attrName === "style")
            return `${match.slice(0, match.indexOf("=") + 1)}"${sanitizeStyleCss(dq ?? sq ?? uq ?? "").replace(/"/g, "&quot;")}"`;
        return match;
    });
    output = output.replace(/(<\s*style\b[^>]*>)([\s\S]*?)(<\s*\/\s*style\s*>)/gi, (_m, open, css, close) => open + sanitizeStyleCss(css) + close);
    output = output.replace(DANGEROUS_SCHEME_TEXT, "");
    return output;
}
//# sourceMappingURL=kra-inspect.js.map