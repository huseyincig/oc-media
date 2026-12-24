/** Targeted partial SFNT/TTC file reader for fast font discovery without loading whole font files. */
import { closeSync, fstatSync, openSync, readSync } from "node:fs";
import path from "node:path";
import { MAX_FONT_BYTES, MAX_TABLE_SLICE_BYTES, parseFaceTables } from "./fonts-sfnt.js";
const TTC_MAGIC = 0x74746366;
const MAX_TTC_FACES = 64;
const MAX_TABLE_RECORDS = 4096;
const SFNT_MAGICS = new Set([0x00010000, 0x4f54544f, 0x74727565, 0x74797031]);
const TABLE_TAGS = ["name", "maxp", "cmap"];
function readExact(fd, fileSize, offset, length, context) {
    if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(length) || offset < 0 || length < 0
        || offset > fileSize || length > fileSize - offset) {
        throw new Error(`Malformed font (${context}): truncated at offset ${offset}`);
    }
    const buffer = Buffer.alloc(length);
    let filled = 0;
    while (filled < length) {
        const bytesRead = readSync(fd, buffer, filled, length - filled, offset + filled);
        if (bytesRead <= 0)
            throw new Error(`Malformed font (${context}): truncated at offset ${offset + filled}`);
        filled += bytesRead;
    }
    return buffer;
}
function readTableDirectory(fd, fileSize, base) {
    const header = readExact(fd, fileSize, base, 12, "sfnt header");
    const scalarType = header.readUInt32BE(0);
    if (!SFNT_MAGICS.has(scalarType))
        throw new Error(`Unsupported sfnt scalar type: 0x${scalarType.toString(16)}`);
    const numTables = header.readUInt16BE(4);
    if (numTables === 0 || numTables > MAX_TABLE_RECORDS)
        throw new Error(`Malformed font: invalid table count ${numTables}`);
    const directory = readExact(fd, fileSize, base + 12, numTables * 16, "table record");
    const tables = new Map();
    for (let index = 0; index < numTables; index += 1) {
        const position = index * 16;
        const tag = directory.toString("latin1", position, position + 4);
        const offset = directory.readUInt32BE(position + 8);
        const length = directory.readUInt32BE(position + 12);
        if (offset > fileSize || length > fileSize - offset) {
            throw new Error(`Malformed font table "${tag}": out-of-bounds offset/length`);
        }
        tables.set(tag, { offset, length });
    }
    return tables;
}
/**
 * Parse a font file by reading only TTC/SFNT headers, table directories and name/maxp/cmap slices.
 * Single-face SFNT files are capped at MAX_FONT_BYTES to match the buffer parser. TTC collections
 * may legitimately exceed that (e.g. macOS PingFang/Apple Color Emoji), so they are bounded by
 * face count, table-record count and per-table name/cmap/maxp scan limits instead.
 */
export function parseFontFileFaces(filePath) {
    let fd;
    try {
        fd = openSync(filePath, "r");
        const fileSize = fstatSync(fd).size;
        const headerMagic = readExact(fd, fileSize, 0, 4, "file header").readUInt32BE(0);
        let format;
        let faceOffsets;
        if (headerMagic === TTC_MAGIC) {
            format = "ttc";
            const header = readExact(fd, fileSize, 0, 12, "ttcf header");
            const numFonts = header.readUInt32BE(8);
            if (numFonts === 0 || numFonts > MAX_TTC_FACES) {
                throw new Error(`Malformed font collection: invalid face count ${numFonts}`);
            }
            const offsets = readExact(fd, fileSize, 12, numFonts * 4, "ttcf offsets");
            faceOffsets = Array.from({ length: numFonts }, (_value, index) => offsets.readUInt32BE(index * 4));
        }
        else {
            if (fileSize > MAX_FONT_BYTES) {
                throw new Error(`Font file exceeds ${MAX_FONT_BYTES} byte limit: ${filePath}`);
            }
            if (!SFNT_MAGICS.has(headerMagic))
                throw new Error(`Unsupported sfnt scalar type: 0x${headerMagic.toString(16)}`);
            format = headerMagic === 0x4f54544f ? "opentype" : "truetype";
            faceOffsets = [0];
        }
        const records = [];
        for (let faceIndex = 0; faceIndex < faceOffsets.length; faceIndex += 1) {
            const directory = readTableDirectory(fd, fileSize, faceOffsets[faceIndex]);
            const tables = new Map();
            for (const tag of TABLE_TAGS) {
                const record = directory.get(tag);
                if (!record)
                    continue;
                const limit = MAX_TABLE_SLICE_BYTES[tag];
                if (record.length > limit)
                    throw new Error(`Malformed font table "${tag}": exceeds ${limit} byte scan limit`);
                tables.set(tag, readExact(fd, fileSize, record.offset, record.length, `table "${tag}"`));
            }
            const face = parseFaceTables(tables);
            records.push({
                path: filePath, filePath, fileName: path.basename(filePath), format,
                family: face.family, subfamily: face.subfamily, fullName: face.fullName,
                postScriptName: face.postScriptName, glyphCount: face.glyphCount,
                sizeBytes: fileSize, faceIndex, ranges: face.ranges,
            });
        }
        return records;
    }
    finally {
        if (fd !== undefined) {
            try {
                closeSync(fd);
            }
            catch { /* descriptor may already be closed */ }
        }
    }
}
//# sourceMappingURL=fonts-sfnt-file.js.map