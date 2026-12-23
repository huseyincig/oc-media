/**
 * Pure Node.js PNG inspection (`node:zlib`). Scans 8-bit gray/gray-alpha/RGB/RGBA
 * PNGs, unfilters all five scanline filters and reports blankness, transparency,
 * highlight/shadow clipping and mean luma with decompression bomb protection.
 */
import { readFileSync, statSync } from "node:fs";
import { inflateSync } from "node:zlib";
export const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
export const MAX_WIDTH = 16384;
export const MAX_HEIGHT = 16384;
export const MAX_PIXELS = 64_000_000;
export const NEAR_WHITE_THRESHOLD = 242;
export const NEAR_WHITE_RATIO_THRESHOLD = 0.95;
const MAX_PNG_BYTES = 32 * 1024 * 1024;
const BLANK_TOLERANCE = 2;
const ALPHA_VISIBLE_THRESHOLD = 16;
const HIGHLIGHT_LUMA_THRESHOLD = 253;
const SHADOW_LUMA_THRESHOLD = 2;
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
function luminance(r, g, b) {
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
/** Inspect an in-memory PNG buffer for dimensions, blankness, clipping and luma. */
export function inspectPngBuffer(buffer) {
    const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
    if (bytes.length < 8)
        throw new Error("Invalid PNG: buffer is too short.");
    if (bytes.length > MAX_PNG_BYTES) {
        throw new Error(`Invalid PNG: size ${bytes.length} exceeds ${MAX_PNG_BYTES} byte limit.`);
    }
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
    if (width > MAX_WIDTH || height > MAX_HEIGHT) {
        throw new Error(`Invalid PNG: dimensions ${width}x${height} exceed ${MAX_WIDTH}x${MAX_HEIGHT}px limit.`);
    }
    if (width * height > MAX_PIXELS) {
        throw new Error(`Invalid PNG: pixel count ${width * height} exceeds ${MAX_PIXELS} limit.`);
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
    const totalPixels = width * height;
    let visiblePixels = 0;
    let transparentPixels = 0;
    let nearWhitePixels = 0;
    let clippedHighlights = 0;
    let clippedShadows = 0;
    let lumaSum = 0;
    let minR = 255, minG = 255, minB = 255, minA = 255;
    let maxR = 0, maxG = 0, maxB = 0, maxA = 0;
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
            if (a <= ALPHA_VISIBLE_THRESHOLD) {
                transparentPixels += 1;
                continue;
            }
            visiblePixels += 1;
            const luma = luminance(r, g, b);
            lumaSum += luma;
            if (luma >= HIGHLIGHT_LUMA_THRESHOLD)
                clippedHighlights += 1;
            if (luma <= SHADOW_LUMA_THRESHOLD)
                clippedShadows += 1;
            if (r >= NEAR_WHITE_THRESHOLD && g >= NEAR_WHITE_THRESHOLD && b >= NEAR_WHITE_THRESHOLD) {
                nearWhitePixels += 1;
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
        sizeBytes: bytes.length,
        allBlank,
        nearWhiteRatio: visiblePixels === 0 ? 0 : nearWhitePixels / visiblePixels,
        transparentRatio: transparentPixels / totalPixels,
        clippedHighlightsRatio: visiblePixels === 0 ? 0 : clippedHighlights / visiblePixels,
        clippedShadowsRatio: visiblePixels === 0 ? 0 : clippedShadows / visiblePixels,
        meanLuma: visiblePixels === 0 ? 0 : lumaSum / visiblePixels,
        hasAlpha: colorType === 4 || colorType === 6,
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
//# sourceMappingURL=png-inspect.js.map