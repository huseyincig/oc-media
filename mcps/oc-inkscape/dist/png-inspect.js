/**
 * Pure Node.js PNG inspection (`node:zlib`) and non-destructive preview guide
 * overlay builder. Scans 8-bit gray/gray-alpha/RGB/RGBA PNGs, unfilters all
 * five scanline filters and reports blankness plus near-white pixel ratio.
 */
import { readFileSync, statSync } from "node:fs";
import { inflateSync } from "node:zlib";
export const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
export const NEAR_WHITE_THRESHOLD = 242;
export const NEAR_WHITE_RATIO_THRESHOLD = 0.95;
export const PREVIEW_GUIDES_GROUP_ID = "__oc_preview_guides";
const BLANK_TOLERANCE = 2;
const MAX_PNG_BYTES = 32 * 1024 * 1024;
const MAX_PNG_DIMENSION = 16384;
const MAX_PNG_PIXELS = 64_000_000;
function readU32(bytes, offset) {
    return (((bytes[offset] << 24) >>> 0) |
        (bytes[offset + 1] << 16) |
        (bytes[offset + 2] << 8) |
        bytes[offset + 3]) >>> 0;
}
function readTag(bytes, offset) {
    return String.fromCharCode(bytes[offset], bytes[offset + 1], bytes[offset + 2], bytes[offset + 3]);
}
function paethPredictor(left, up, upLeft) {
    const p = left + up - upLeft;
    const pa = Math.abs(p - left);
    const pb = Math.abs(p - up);
    const pc = Math.abs(p - upLeft);
    if (pa <= pb && pa <= pc)
        return left;
    return pb <= pc ? up : upLeft;
}
function colorTypeBytesPerPixel(colorType) {
    if (colorType === 0)
        return 1;
    if (colorType === 2)
        return 3;
    if (colorType === 4)
        return 2;
    if (colorType === 6)
        return 4;
    throw new Error(`Unsupported PNG color type: ${colorType}`);
}
function pixelChannels(row, x, colorType) {
    if (colorType === 0) {
        const gray = row[x];
        return [gray, gray, gray, 255];
    }
    if (colorType === 2) {
        const p = x * 3;
        return [row[p], row[p + 1], row[p + 2], 255];
    }
    if (colorType === 4) {
        const p = x * 2;
        const gray = row[p];
        return [gray, gray, gray, row[p + 1]];
    }
    const p = x * 4;
    return [row[p], row[p + 1], row[p + 2], row[p + 3]];
}
/** Inspect an in-memory PNG buffer for dimensions, blankness and near-white ratio. */
export function inspectPngBuffer(buffer) {
    const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
    if (bytes.length < 8)
        throw new Error("Invalid PNG: buffer is too short.");
    for (let index = 0; index < PNG_SIGNATURE.length; index += 1) {
        if (bytes[index] !== PNG_SIGNATURE[index])
            throw new Error("Invalid PNG signature.");
    }
    let width = 0;
    let height = 0;
    let bitDepth = 0;
    let colorType = 0;
    let interlace = 0;
    let sawIhdr = false;
    const idatChunks = [];
    let offset = 8;
    while (offset + 8 <= bytes.length) {
        const length = readU32(bytes, offset);
        const type = readTag(bytes, offset + 4);
        const dataStart = offset + 8;
        const next = dataStart + length + 4;
        if (dataStart + length > bytes.length || next > bytes.length) {
            throw new Error(`Invalid PNG: truncated ${type} chunk.`);
        }
        if (type === "IHDR") {
            if (sawIhdr)
                throw new Error("Invalid PNG: duplicate IHDR chunk.");
            if (offset !== 8)
                throw new Error("Invalid PNG: IHDR chunk must be the first chunk.");
            if (length < 13)
                throw new Error("Invalid PNG: IHDR chunk is too short.");
            width = readU32(bytes, dataStart);
            height = readU32(bytes, dataStart + 4);
            bitDepth = bytes[dataStart + 8];
            colorType = bytes[dataStart + 9];
            const compression = bytes[dataStart + 10];
            const filterMethod = bytes[dataStart + 11];
            interlace = bytes[dataStart + 12];
            if (compression !== 0 || filterMethod !== 0)
                throw new Error("Unsupported PNG compression/filter method.");
            sawIhdr = true;
        }
        else if (type === "IDAT") {
            idatChunks.push(bytes.subarray(dataStart, dataStart + length));
        }
        else if (type === "IEND") {
            break;
        }
        offset = next;
    }
    if (!sawIhdr)
        throw new Error("Invalid PNG: missing IHDR chunk.");
    if (width <= 0 || height <= 0)
        throw new Error("Invalid PNG: non-positive dimensions.");
    if (width > MAX_PNG_DIMENSION || height > MAX_PNG_DIMENSION) {
        throw new Error(`Invalid PNG: dimensions ${width}x${height} exceed ${MAX_PNG_DIMENSION}px limit.`);
    }
    if (width * height > MAX_PNG_PIXELS) {
        throw new Error(`Invalid PNG: pixel count ${width * height} exceeds ${MAX_PNG_PIXELS} limit.`);
    }
    if (bitDepth !== 8)
        throw new Error(`Unsupported PNG bit depth: ${bitDepth} (only 8-bit supported).`);
    if (interlace !== 0)
        throw new Error("Unsupported PNG interlace method (only non-interlaced supported).");
    const bytesPerPixel = colorTypeBytesPerPixel(colorType);
    if (idatChunks.length === 0)
        throw new Error("Invalid PNG: missing IDAT chunks.");
    let totalIdat = 0;
    for (const chunk of idatChunks)
        totalIdat += chunk.length;
    const compressed = new Uint8Array(totalIdat);
    let compressedOffset = 0;
    for (const chunk of idatChunks) {
        compressed.set(chunk, compressedOffset);
        compressedOffset += chunk.length;
    }
    const rowBytes = width * bytesPerPixel;
    const stride = rowBytes + 1;
    const expected = height * stride;
    if (!Number.isSafeInteger(expected) || expected <= 0) {
        throw new Error("Invalid PNG: decompressed pixel buffer size overflows safe integer range.");
    }
    let inflated;
    try {
        inflated = inflateSync(Buffer.from(compressed), { maxOutputLength: expected });
    }
    catch (error) {
        throw new Error(`Invalid PNG: failed to inflate pixel data (expected ${expected} bytes): ${error instanceof Error ? error.message : String(error)}`);
    }
    if (inflated.length !== expected) {
        throw new Error(`Invalid PNG: decompressed pixel data is truncated or has trailing data (expected ${expected}, got ${inflated.length}).`);
    }
    let previous = new Uint8Array(rowBytes);
    let visiblePixels = 0;
    let nearWhitePixels = 0;
    let minR = 255;
    let minG = 255;
    let minB = 255;
    let minA = 255;
    let maxR = 0;
    let maxG = 0;
    let maxB = 0;
    let maxA = 0;
    for (let y = 0; y < height; y += 1) {
        const rowStart = y * stride;
        const filter = inflated[rowStart];
        if (filter > 4)
            throw new Error(`Unsupported PNG filter type: ${filter}`);
        const row = new Uint8Array(rowBytes);
        for (let x = 0; x < rowBytes; x += 1) {
            const raw = inflated[rowStart + 1 + x];
            const left = x >= bytesPerPixel ? row[x - bytesPerPixel] : 0;
            const up = previous[x];
            const upLeft = x >= bytesPerPixel ? previous[x - bytesPerPixel] : 0;
            let value;
            if (filter === 0)
                value = raw;
            else if (filter === 1)
                value = (raw + left) & 0xff;
            else if (filter === 2)
                value = (raw + up) & 0xff;
            else if (filter === 3)
                value = (raw + ((left + up) >> 1)) & 0xff;
            else
                value = (raw + paethPredictor(left, up, upLeft)) & 0xff;
            row[x] = value;
        }
        for (let x = 0; x < width; x += 1) {
            const [r, g, b, a] = pixelChannels(row, x, colorType);
            if (r < minR)
                minR = r;
            if (r > maxR)
                maxR = r;
            if (g < minG)
                minG = g;
            if (g > maxG)
                maxG = g;
            if (b < minB)
                minB = b;
            if (b > maxB)
                maxB = b;
            if (a < minA)
                minA = a;
            if (a > maxA)
                maxA = a;
            if (a > 0) {
                visiblePixels += 1;
                if (r >= NEAR_WHITE_THRESHOLD && g >= NEAR_WHITE_THRESHOLD && b >= NEAR_WHITE_THRESHOLD) {
                    nearWhitePixels += 1;
                }
            }
        }
        previous = row;
    }
    const uniform = maxR - minR <= BLANK_TOLERANCE && maxG - minG <= BLANK_TOLERANCE &&
        maxB - minB <= BLANK_TOLERANCE && maxA - minA <= BLANK_TOLERANCE;
    const allBlank = visiblePixels === 0 || uniform;
    return {
        width,
        height,
        bitDepth,
        colorType,
        allBlank,
        nearWhiteRatio: visiblePixels === 0 ? 0 : nearWhitePixels / visiblePixels,
        sizeBytes: bytes.length,
    };
}
/** Inspect a PNG file on disk. */
export function inspectPngFile(filePath) {
    try {
        const info = statSync(filePath);
        if (!info.isFile())
            throw new Error("Invalid PNG file: not a regular file");
        if (info.size > MAX_PNG_BYTES) {
            throw new Error(`Invalid PNG file: size ${info.size} exceeds ${MAX_PNG_BYTES} byte limit`);
        }
        const buffer = readFileSync(filePath);
        if (buffer.length > MAX_PNG_BYTES) {
            throw new Error(`Invalid PNG file: size ${buffer.length} exceeds ${MAX_PNG_BYTES} byte limit`);
        }
        return inspectPngBuffer(buffer);
    }
    catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (message.includes(filePath))
            throw error;
        throw new Error(`${message} (file: ${filePath})`);
    }
}
function normalizeViewBox(viewBox, width, height) {
    if (typeof viewBox === "string") {
        const parts = viewBox.trim().split(/[\s,]+/).map(Number);
        if (parts.length === 4 && parts.every((value) => Number.isFinite(value))) {
            return { x: parts[0], y: parts[1], width: parts[2], height: parts[3] };
        }
    }
    else if (viewBox && Number.isFinite(viewBox.width) && Number.isFinite(viewBox.height)) {
        return {
            x: Number.isFinite(viewBox.x) ? viewBox.x : 0,
            y: Number.isFinite(viewBox.y) ? viewBox.y : 0,
            width: viewBox.width > 0 ? viewBox.width : width,
            height: viewBox.height > 0 ? viewBox.height : height,
        };
    }
    const x = Number.isFinite(Number(viewBox?.x)) ? Number(viewBox.x) : 0;
    const y = Number.isFinite(Number(viewBox?.y)) ? Number(viewBox.y) : 0;
    return { x, y, width, height };
}
function escapeXml(value) {
    return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;").replace(/'/g, "&apos;");
}
function fmt(value) {
    const rounded = Math.round(value * 1000) / 1000;
    return String(Object.is(rounded, -0) ? 0 : rounded);
}
function chooseNiceStep(maxDimension) {
    const target = Math.max(maxDimension / 12, 1);
    const power = Math.pow(10, Math.floor(Math.log10(target)));
    const normalized = target / power;
    const factor = normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 5 ? 5 : 10;
    return factor * power;
}
function inferPreset(width, height) {
    if (width <= 0 || height <= 0)
        return undefined;
    const ratio = width / height;
    if (Math.abs(ratio - 9 / 16) < 0.03)
        return "ig_story_9x16";
    if (Math.abs(ratio - 4 / 5) < 0.03)
        return "ig_post_4x5";
    if (Math.abs(ratio - 1) < 0.03)
        return "ig_square_1x1";
    if (Math.abs(ratio - 16 / 9) < 0.03)
        return "youtube_thumb";
    return undefined;
}
const MAX_MAJOR_GRID_LINES = 200;
function validGridStep(value) {
    return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined;
}
function gridOverlay(width, height, vb, options) {
    const scaleX = vb.width / width;
    const scaleY = vb.height / height;
    const majorStep = validGridStep(options.majorStep) ?? validGridStep(options.gridStep) ?? validGridStep(options.gridSpacing) ?? chooseNiceStep(Math.max(width, height));
    const minorStep = validGridStep(options.minorStep) ?? majorStep / 5;
    const gridColor = escapeXml(options.gridColor ?? "#2563eb");
    const minorColor = escapeXml(options.minorColor ?? "#60a5fa");
    const labelColor = escapeXml(options.labelColor ?? gridColor);
    const fontSize = options.fontSize ?? Math.max(10, Math.min(width, height) * 0.014);
    const lines = [];
    const drawMinor = options.minorGrid !== false && minorStep > 0 && width / minorStep <= 200 && height / minorStep <= 200;
    if (drawMinor) {
        for (let px = minorStep; px < width - 1e-6; px += minorStep) {
            const x = vb.x + px * scaleX;
            lines.push(`<line x1="${fmt(x)}" y1="${fmt(vb.y)}" x2="${fmt(x)}" y2="${fmt(vb.y + vb.height)}" stroke="${minorColor}" stroke-width="0.5" stroke-opacity="0.45" data-grid="minor"/>`);
        }
        for (let py = minorStep; py < height - 1e-6; py += minorStep) {
            const y = vb.y + py * scaleY;
            lines.push(`<line x1="${fmt(vb.x)}" y1="${fmt(y)}" x2="${fmt(vb.x + vb.width)}" y2="${fmt(y)}" stroke="${minorColor}" stroke-width="0.5" stroke-opacity="0.45" data-grid="minor"/>`);
        }
    }
    let majorLines = 0;
    for (let px = majorStep; px < width - 1e-6 && majorLines < MAX_MAJOR_GRID_LINES; px += majorStep, majorLines += 1) {
        const x = vb.x + px * scaleX;
        lines.push(`<line x1="${fmt(x)}" y1="${fmt(vb.y)}" x2="${fmt(x)}" y2="${fmt(vb.y + vb.height)}" stroke="${gridColor}" stroke-width="1" stroke-opacity="0.75" data-grid="major"/>`);
        lines.push(`<text x="${fmt(x + 2)}" y="${fmt(vb.y + fontSize * 1.15)}" fill="${labelColor}" font-size="${fmt(fontSize)}" data-grid-label="x">${escapeXml(fmt(x))}</text>`);
    }
    majorLines = 0;
    for (let py = majorStep; py < height - 1e-6 && majorLines < MAX_MAJOR_GRID_LINES; py += majorStep, majorLines += 1) {
        const y = vb.y + py * scaleY;
        lines.push(`<line x1="${fmt(vb.x)}" y1="${fmt(y)}" x2="${fmt(vb.x + vb.width)}" y2="${fmt(y)}" stroke="${gridColor}" stroke-width="1" stroke-opacity="0.75" data-grid="major"/>`);
        lines.push(`<text x="${fmt(vb.x + 2)}" y="${fmt(y - 2)}" fill="${labelColor}" font-size="${fmt(fontSize)}" data-grid-label="y">${escapeXml(fmt(y))}</text>`);
    }
    return lines;
}
function zoneRect(vb, x, y, w, h, color, label, zone) {
    const stroke = escapeXml(color);
    const rect = `<rect data-oc-zone="${escapeXml(zone)}" x="${fmt(x)}" y="${fmt(y)}" width="${fmt(w)}" height="${fmt(h)}" fill="${stroke}" fill-opacity="0.12" stroke="${stroke}" stroke-width="2" stroke-dasharray="10 6"/>`;
    const text = `<text data-oc-zone-label="${escapeXml(zone)}" x="${fmt(x + 8)}" y="${fmt(y + 20)}" fill="${stroke}" font-size="18" font-weight="600">${escapeXml(label)}</text>`;
    return [rect, text];
}
function safeZoneOverlay(width, height, vb, options) {
    const requested = options.preset ?? (typeof options.safeZone === "string" ? options.safeZone : undefined);
    const preset = requested ?? (options.safeZone === true ? inferPreset(width, height) : undefined);
    if (options.safeZone !== true && typeof options.safeZone !== "string" && !requested)
        return [];
    const color = options.safeZoneColor ?? "#dc2626";
    if (preset === "ig_story_9x16") {
        const scaleX = vb.width / width;
        const scaleY = vb.height / height;
        const top = 250 * scaleY;
        const bottom = 380 * scaleY;
        const right = 140 * scaleX;
        return [
            ...zoneRect(vb, vb.x, vb.y, vb.width, top, color, "Top UI zone: 250px", "story-top-250"),
            ...zoneRect(vb, vb.x, vb.y + vb.height - bottom, vb.width, bottom, color, "Bottom UI zone: 380px", "story-bottom-380"),
            ...zoneRect(vb, vb.x + vb.width - right, vb.y, right, vb.height, color, "Right action rail: 140px", "story-right-140"),
        ];
    }
    const requestedRatio = options.safeMarginRatio;
    const ratio = typeof requestedRatio === "number" && Number.isFinite(requestedRatio) && requestedRatio >= 0 && requestedRatio <= 0.5 ? requestedRatio : 0.05;
    const mx = vb.width * ratio;
    const my = vb.height * ratio;
    const label = `${fmt(ratio * 100)}% safe margin${preset ? ` (${preset})` : ""}`;
    return zoneRect(vb, vb.x + mx, vb.y + my, vb.width - mx * 2, vb.height - my * 2, color, label, "safe-margin-5pct");
}
/**
 * Build a non-destructive `<g id="__oc_preview_guides">` overlay for a
 * temporary preview SVG copy. Supports labeled major/minor grid lines and
 * social safe zones (`ig_story_9x16` UI zones; 5% margin presets).
 */
export function buildPreviewOverlaySvg(width, height, viewBox, options = {}) {
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
        throw new Error("Preview overlay requires positive width and height.");
    }
    const vb = normalizeViewBox(viewBox, width, height);
    const children = [];
    if (options.grid === true) {
        children.push(...gridOverlay(width, height, vb, options));
    }
    children.push(...safeZoneOverlay(width, height, vb, options));
    const fontSize = fmt(options.fontSize ?? Math.max(10, Math.min(width, height) * 0.014));
    return `<g id="${PREVIEW_GUIDES_GROUP_ID}" pointer-events="none" font-family="sans-serif" font-size="${fontSize}">${children.join("")}</g>`;
}
//# sourceMappingURL=png-inspect.js.map