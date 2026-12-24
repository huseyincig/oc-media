/** Pure-Node PNG crop and downscale helper for offline oc-krita previews. */
import { readFileSync, writeFileSync } from "node:fs";
import { deflateSync, inflateSync } from "node:zlib";
import { PNG_SIGNATURE } from "./png-inspect.js";
function pngHeaderDimensions(buffer) {
    if (buffer.length < 24 || !PNG_SIGNATURE.every((value, index) => buffer[index] === value))
        return null;
    if (buffer.toString("ascii", 12, 16) !== "IHDR")
        return null;
    const width = buffer.readUInt32BE(16), height = buffer.readUInt32BE(20);
    return width > 0 && height > 0 ? { width, height } : null;
}
let crcTable;
function pngCrc32(buf) {
    if (!crcTable) {
        crcTable = new Uint32Array(256);
        for (let n = 0; n < 256; n += 1) {
            let c = n;
            for (let k = 0; k < 8; k += 1) {
                c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
            }
            crcTable[n] = c >>> 0;
        }
    }
    let crc = 0xffffffff;
    for (let i = 0; i < buf.length; i += 1) {
        crc = crcTable[(crc ^ buf[i]) & 255] ^ (crc >>> 8);
    }
    return (crc ^ 0xffffffff) >>> 0;
}
function pngChunk(type, data) {
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0);
    out.write(type, 4, 4, "ascii");
    data.copy(out, 8);
    out.writeUInt32BE(pngCrc32(out.subarray(4, 8 + data.length)), 8 + data.length);
    return out;
}
function decodePreviewPng(input) {
    let offset = 8;
    let width = 0;
    let height = 0;
    let bitDepth = 0;
    let colorType = 0;
    let interlace = 0;
    const idat = [];
    while (offset + 8 <= input.length) {
        const length = input.readUInt32BE(offset);
        const type = input.toString("ascii", offset + 4, offset + 8);
        const start = offset + 8;
        if (start + length + 4 > input.length)
            throw new Error(`Invalid PNG chunk ${type}.`);
        if (type === "IHDR") {
            width = input.readUInt32BE(start);
            height = input.readUInt32BE(start + 4);
            bitDepth = input[start + 8];
            colorType = input[start + 9];
            interlace = input[start + 12];
        }
        else if (type === "IDAT") {
            idat.push(input.subarray(start, start + length));
        }
        else if (type === "IEND") {
            break;
        }
        offset = start + length + 4;
    }
    if (!width || !height || bitDepth !== 8 || interlace !== 0) {
        throw new Error("Unsupported PNG for preview transform (requires 8-bit non-interlaced PNG).");
    }
    const bpp = colorType === 0 ? 1 : colorType === 2 ? 3 : colorType === 4 ? 2 : colorType === 6 ? 4 : 0;
    if (!bpp)
        throw new Error(`Unsupported PNG color type ${colorType}.`);
    const stride = width * bpp;
    const raw = inflateSync(Buffer.concat(idat), { maxOutputLength: height * (stride + 1) });
    const rgba = new Uint8Array(width * height * 4);
    let previous = new Uint8Array(stride);
    for (let y = 0; y < height; y += 1) {
        const rowStart = y * (stride + 1);
        const filter = raw[rowStart];
        const row = new Uint8Array(stride);
        for (let x = 0; x < stride; x += 1) {
            const value = raw[rowStart + 1 + x];
            const left = x >= bpp ? row[x - bpp] : 0;
            const up = previous[x];
            const upLeft = x >= bpp ? previous[x - bpp] : 0;
            let recon;
            if (filter === 0)
                recon = value;
            else if (filter === 1)
                recon = (value + left) & 255;
            else if (filter === 2)
                recon = (value + up) & 255;
            else if (filter === 3)
                recon = (value + ((left + up) >> 1)) & 255;
            else if (filter === 4) {
                const p = left + up - upLeft;
                const pa = Math.abs(p - left);
                const pb = Math.abs(p - up);
                const pc = Math.abs(p - upLeft);
                recon = (value + (pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft)) & 255;
            }
            else {
                throw new Error(`Unsupported PNG filter ${filter}.`);
            }
            row[x] = recon;
        }
        for (let x = 0; x < width; x += 1) {
            const di = (y * width + x) * 4;
            if (colorType === 6) {
                const si = x * 4;
                rgba[di] = row[si];
                rgba[di + 1] = row[si + 1];
                rgba[di + 2] = row[si + 2];
                rgba[di + 3] = row[si + 3];
            }
            else if (colorType === 2) {
                const si = x * 3;
                rgba[di] = row[si];
                rgba[di + 1] = row[si + 1];
                rgba[di + 2] = row[si + 2];
                rgba[di + 3] = 255;
            }
            else if (colorType === 4) {
                const si = x * 2;
                rgba[di] = rgba[di + 1] = rgba[di + 2] = row[si];
                rgba[di + 3] = row[si + 1];
            }
            else {
                rgba[di] = rgba[di + 1] = rgba[di + 2] = row[x];
                rgba[di + 3] = 255;
            }
        }
        previous = row;
    }
    return { width, height, rgba };
}
function encodePreviewPng(width, height, rgba) {
    const stride = width * 4;
    const raw = Buffer.alloc(height * (stride + 1));
    for (let y = 0; y < height; y += 1) {
        raw[y * (stride + 1)] = 0;
        Buffer.from(rgba.buffer, rgba.byteOffset + y * stride, stride).copy(raw, y * (stride + 1) + 1);
    }
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(width, 0);
    ihdr.writeUInt32BE(height, 4);
    ihdr[8] = 8;
    ihdr[9] = 6;
    return Buffer.concat([
        Buffer.from(PNG_SIGNATURE),
        pngChunk("IHDR", ihdr),
        pngChunk("IDAT", deflateSync(raw)),
        pngChunk("IEND", Buffer.alloc(0)),
    ]);
}
/** Crop and/or downscale an 8-bit PNG preview in place; report transformed state and actual dimensions. */
export function transformPngPreview(filePath, region, maxDimension) {
    const buffer = readFileSync(filePath), header = pngHeaderDimensions(buffer);
    if (!header)
        return { transformed: false, width: 0, height: 0, reason: "Input is not a PNG with valid IHDR dimensions." };
    let decoded;
    try {
        decoded = decodePreviewPng(buffer);
    }
    catch (error) {
        return { transformed: false, width: header.width, height: header.height, reason: error instanceof Error ? error.message : String(error) };
    }
    let cropX = 0;
    let cropY = 0;
    let cropW = decoded.width;
    let cropH = decoded.height;
    if (region) {
        cropX = Math.max(0, Math.min(decoded.width - 1, Math.round(region.x)));
        cropY = Math.max(0, Math.min(decoded.height - 1, Math.round(region.y)));
        cropW = Math.max(1, Math.min(decoded.width - cropX, Math.round(region.width)));
        cropH = Math.max(1, Math.min(decoded.height - cropY, Math.round(region.height)));
    }
    let targetW = cropW;
    let targetH = cropH;
    if (maxDimension !== undefined && Math.max(cropW, cropH) > maxDimension) {
        const scale = maxDimension / Math.max(cropW, cropH);
        targetW = Math.max(1, Math.round(cropW * scale));
        targetH = Math.max(1, Math.round(cropH * scale));
    }
    if (cropX === 0 && cropY === 0 && targetW === decoded.width && targetH === decoded.height) {
        return { transformed: false, width: decoded.width, height: decoded.height, reason: "Requested region/maxDimension does not change image dimensions." };
    }
    const pixels = new Uint8Array(targetW * targetH * 4);
    for (let dy = 0; dy < targetH; dy += 1) {
        const sy = cropY + Math.min(cropH - 1, Math.floor((dy + 0.5) * cropH / targetH));
        for (let dx = 0; dx < targetW; dx += 1) {
            const sx = cropX + Math.min(cropW - 1, Math.floor((dx + 0.5) * cropW / targetW));
            const si = (sy * decoded.width + sx) * 4;
            const di = (dy * targetW + dx) * 4;
            pixels[di] = decoded.rgba[si];
            pixels[di + 1] = decoded.rgba[si + 1];
            pixels[di + 2] = decoded.rgba[si + 2];
            pixels[di + 3] = decoded.rgba[si + 3];
        }
    }
    writeFileSync(filePath, encodePreviewPng(targetW, targetH, pixels), { mode: 0o600 });
    return { transformed: true, width: targetW, height: targetH };
}
//# sourceMappingURL=png-transform.js.map