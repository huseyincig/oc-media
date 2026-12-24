/** Pure-TS sfnt/ttcf `name`/`cmap` parser for TrueType, OpenType and TTC font faces. */
import { closeSync, fstatSync, openSync, readSync } from "node:fs";
import path from "node:path";
import { TextDecoder } from "node:util";
export const MAX_FONT_BYTES = 32 * 1024 * 1024;
const MAX_TTC_FACES = 64;
const MAX_CMAP_RANGES = 65536;
const MAX_DIRECTORY_TABLES = 4096;
const MAX_NAME_TABLE_BYTES = 4 * 1024 * 1024;
const MAX_CMAP_TABLE_BYTES = 16 * 1024 * 1024;
const TTC_MAGIC = 0x74746366;
const UTF16_BE = new TextDecoder("utf-16be");
let macDecoder;
function getMacDecoder() {
    if (macDecoder !== undefined)
        return macDecoder;
    try {
        macDecoder = new TextDecoder("macintosh");
    }
    catch {
        macDecoder = null;
    }
    return macDecoder;
}
function asDataView(buffer) {
    const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
    return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}
function u16(view, offset) { return view.getUint16(offset, false); }
function i16(view, offset) { return view.getInt16(offset, false); }
function u32(view, offset) { return view.getUint32(offset, false); }
function requireBytes(view, offset, length, context) {
    if (offset < 0 || length < 0 || offset + length > view.byteLength) {
        throw new Error(`Malformed font (${context}): truncated at offset ${offset}`);
    }
}
function readTag(view, offset) {
    requireBytes(view, offset, 4, "tag");
    return String.fromCharCode(view.getUint8(offset), view.getUint8(offset + 1), view.getUint8(offset + 2), view.getUint8(offset + 3));
}
const SFNT_MAGICS = new Set([0x00010000, 0x4f54544f, 0x74727565, 0x74797031]);
function parseSfntDirectory(view, base) {
    requireBytes(view, base, 12, "sfnt header");
    const scalarType = u32(view, base);
    if (!SFNT_MAGICS.has(scalarType))
        throw new Error(`Unsupported sfnt scalar type: 0x${scalarType.toString(16)}`);
    const numTables = u16(view, base + 4);
    if (numTables === 0 || numTables > MAX_DIRECTORY_TABLES)
        throw new Error(`Malformed font: invalid table count ${numTables}`);
    const tables = new Map();
    for (let index = 0; index < numTables; index += 1) {
        const recordOffset = base + 12 + index * 16;
        requireBytes(view, recordOffset, 16, "table record");
        const tag = readTag(view, recordOffset), offset = u32(view, recordOffset + 8), length = u32(view, recordOffset + 12);
        if (offset > view.byteLength || length > view.byteLength - offset) {
            throw new Error(`Malformed font table "${tag}": out-of-bounds offset/length`);
        }
        tables.set(tag, { tag, offset, length });
    }
    return { scalarType, tables };
}
function decodeNameBytes(bytes, platformId) {
    if (platformId === 1) {
        const decoder = getMacDecoder();
        return decoder ? decoder.decode(bytes) : Array.from(bytes, (byte) => String.fromCharCode(byte)).join("");
    }
    if (platformId === 2) {
        try {
            return new TextDecoder("latin1").decode(bytes);
        }
        catch { /* fallback */ }
    }
    return UTF16_BE.decode(bytes);
}
function nameScore(platformId, languageId) {
    if (platformId === 3)
        return languageId === 0x0409 ? 100 : 80;
    if (platformId === 0)
        return 90;
    if (platformId === 1)
        return languageId === 0 ? 70 : 60;
    return 40;
}
const NAME_KEYS = {
    1: "family", 2: "subfamily", 4: "fullName", 6: "postScriptName", 16: "family", 17: "subfamily",
};
function parseNameTable(view, record) {
    const result = new Map(), base = record.offset, tableEnd = base + record.length;
    if (record.length < 6)
        return result;
    const count = u16(view, base + 2), stringOffset = u16(view, base + 4);
    if (count > 4096)
        throw new Error("Malformed font name table: too many records");
    const bestScores = new Map();
    for (let index = 0; index < count; index += 1) {
        const rec = base + 6 + index * 12;
        if (rec + 12 > tableEnd)
            break;
        const platformId = u16(view, rec), languageId = u16(view, rec + 4), nameId = u16(view, rec + 6);
        const key = NAME_KEYS[nameId];
        if (!key)
            continue;
        const length = u16(view, rec + 8), start = base + stringOffset + u16(view, rec + 10);
        if (start + length > tableEnd)
            continue;
        const bytes = new Uint8Array(view.buffer, view.byteOffset + start, length);
        const value = decodeNameBytes(bytes, platformId).replace(/\0+$/g, "").trim();
        if (!value)
            continue;
        const score = nameScore(platformId, languageId) + (nameId >= 16 ? -1 : 0), previous = bestScores.get(key);
        if (previous === undefined || score > previous) {
            bestScores.set(key, score);
            result.set(key, value);
        }
    }
    return result;
}
function parseMaxpGlyphCount(view, record) {
    if (!record || record.length < 6)
        return 0;
    try {
        return u16(view, record.offset + 4);
    }
    catch {
        return 0;
    }
}
function addRange(ranges, start, end) {
    if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || end < 0 || start > 0x10ffff)
        return;
    const rangeStart = Math.max(0, start), rangeEnd = Math.min(0x10ffff, end);
    if (rangeStart > rangeEnd)
        return;
    const last = ranges[ranges.length - 1];
    if (last && rangeStart <= last.end + 1 && rangeEnd >= last.start - 1) {
        if (rangeStart < last.start)
            last.start = rangeStart;
        if (rangeEnd > last.end)
            last.end = rangeEnd;
        return;
    }
    if (ranges.length >= MAX_CMAP_RANGES)
        return;
    ranges.push({ start: rangeStart, end: rangeEnd });
}
function parseFormat4(view, sub, tableEnd, ranges) {
    if (sub + 14 > tableEnd)
        return;
    const end = Math.min(tableEnd, sub + u16(view, sub + 2)), segCount = u16(view, sub + 6) >> 1;
    if (segCount <= 0 || segCount > 16384)
        return;
    const endCodes = sub + 14, startCodes = endCodes + segCount * 2 + 2;
    const idDeltas = startCodes + segCount * 2, idRangeOffsets = idDeltas + segCount * 2;
    if (idRangeOffsets + segCount * 2 > end)
        return;
    for (let index = 0; index < segCount && ranges.length < MAX_CMAP_RANGES; index += 1) {
        const start = u16(view, startCodes + index * 2), finish = u16(view, endCodes + index * 2);
        if ((start === 0xffff && finish === 0xffff) || start > finish)
            continue;
        const delta = i16(view, idDeltas + index * 2), rangeOffsetPos = idRangeOffsets + index * 2;
        const rangeOffset = u16(view, rangeOffsetPos);
        if (rangeOffset === 0) {
            const zeroCodePoint = (-delta) & 0xffff;
            if (zeroCodePoint < start || zeroCodePoint > finish)
                addRange(ranges, start, finish);
            else {
                if (zeroCodePoint > start)
                    addRange(ranges, start, zeroCodePoint - 1);
                if (zeroCodePoint < finish)
                    addRange(ranges, zeroCodePoint + 1, finish);
            }
            continue;
        }
        const glyphArray = rangeOffsetPos + rangeOffset;
        if (glyphArray < sub || glyphArray + 2 > end)
            continue;
        const count = Math.min(finish - start + 1, Math.floor((end - glyphArray) / 2));
        let runStart = -1;
        for (let offsetIndex = 0; offsetIndex < count; offsetIndex += 1) {
            const raw = u16(view, glyphArray + offsetIndex * 2);
            const glyph = raw === 0 ? 0 : (raw + delta) & 0xffff, cp = start + offsetIndex;
            if (glyph !== 0) {
                if (runStart < 0)
                    runStart = cp;
            }
            else if (runStart >= 0) {
                addRange(ranges, runStart, cp - 1);
                runStart = -1;
            }
        }
        if (runStart >= 0)
            addRange(ranges, runStart, start + count - 1);
    }
}
function parseFormat12(view, sub, tableEnd, ranges, glyphCount) {
    if (sub + 16 > tableEnd)
        return;
    const end = Math.min(tableEnd, sub + u32(view, sub + 4));
    const maxGroups = Math.max(0, Math.floor((end - (sub + 16)) / 12));
    const glyphBound = glyphCount > 0 ? Math.min(65536, glyphCount) : MAX_CMAP_RANGES;
    const groupCount = Math.min(u32(view, sub + 12), maxGroups, glyphBound, MAX_CMAP_RANGES);
    for (let index = 0; index < groupCount && ranges.length < MAX_CMAP_RANGES; index += 1) {
        const group = sub + 16 + index * 12;
        const start = u32(view, group), startGlyph = u32(view, group + 8);
        let finish = u32(view, group + 4);
        if (start > finish || finish > 0x10ffff)
            continue;
        if (glyphCount > 0) {
            if (startGlyph >= glyphCount)
                continue;
            const glyphSpan = glyphCount - startGlyph;
            if (finish - start + 1 > glyphSpan)
                finish = start + glyphSpan - 1;
        }
        const begin = startGlyph === 0 ? start + 1 : start;
        if (begin <= finish)
            addRange(ranges, begin, finish);
    }
}
function mergeRanges(input) {
    if (input.length === 0)
        return [];
    const sorted = input.map((range) => ({ start: range.start, end: range.end })).sort((a, b) => a.start - b.start || a.end - b.end);
    const merged = [];
    for (const range of sorted) {
        const last = merged[merged.length - 1];
        if (last && range.start <= last.end + 1) {
            if (range.end > last.end)
                last.end = range.end;
        }
        else {
            if (merged.length >= MAX_CMAP_RANGES)
                break;
            merged.push(range);
        }
    }
    return merged;
}
function parseCmapTable(view, record, glyphCount) {
    const base = record.offset, tableEnd = base + record.length;
    if (record.length < 4)
        return [];
    const numTables = u16(view, base + 2), ranges = [];
    for (let index = 0; index < Math.min(numTables, 1024); index += 1) {
        const rec = base + 4 + index * 8;
        if (rec + 8 > tableEnd)
            break;
        const sub = base + u32(view, rec + 4);
        if (sub < base || sub + 4 > tableEnd)
            continue;
        let format;
        try {
            format = u16(view, sub);
        }
        catch {
            continue;
        }
        if (format === 4)
            parseFormat4(view, sub, tableEnd, ranges);
        else if (format === 12)
            parseFormat12(view, sub, tableEnd, ranges, glyphCount);
    }
    return mergeRanges(ranges);
}
function assertTableWithinCap(record, maxBytes) {
    if (record && record.length > maxBytes) {
        throw new Error(`Font table "${record.tag}" length ${record.length} exceeds the ${maxBytes}-byte limit`);
    }
}
function readFace(view, directory) {
    const nameRecord = directory.tables.get("name");
    assertTableWithinCap(nameRecord, MAX_NAME_TABLE_BYTES);
    const names = nameRecord ? parseNameTable(view, nameRecord) : new Map();
    const glyphCount = parseMaxpGlyphCount(view, directory.tables.get("maxp"));
    const cmapRecord = directory.tables.get("cmap");
    assertTableWithinCap(cmapRecord, MAX_CMAP_TABLE_BYTES);
    const ranges = cmapRecord ? parseCmapTable(view, cmapRecord, glyphCount) : [];
    return {
        family: names.get("family") ?? "", subfamily: names.get("subfamily") ?? "",
        fullName: names.get("fullName") ?? "", postScriptName: names.get("postScriptName") ?? "",
        glyphCount, ranges,
    };
}
function formatFromExtension(filePath) {
    const ext = path.extname(filePath).toLowerCase();
    if (ext === ".otf")
        return "opentype";
    if (ext === ".ttc")
        return "ttc";
    if (ext === ".ttf")
        return "truetype";
    return "unknown";
}
function makeFontFaceRecord(filePath, format, faceIndex, sizeBytes, face) {
    return {
        path: filePath, filePath, fileName: path.basename(filePath), format,
        family: face.family, subfamily: face.subfamily, fullName: face.fullName,
        postScriptName: face.postScriptName, glyphCount: face.glyphCount,
        sizeBytes, faceIndex, ranges: face.ranges,
    };
}
/** Parse a TrueType/OpenType/TTC face into family metadata and `cmap` ranges. */
export function parseFontBuffer(buffer, filePath, faceIndex = 0) {
    const view = asDataView(buffer);
    if (view.byteLength > MAX_FONT_BYTES)
        throw new Error(`Font file exceeds ${MAX_FONT_BYTES} byte limit: ${filePath}`);
    if (!Number.isInteger(faceIndex) || faceIndex < 0)
        throw new Error(`Invalid font face index: ${faceIndex}`);
    requireBytes(view, 0, 4, "file header");
    const magic = u32(view, 0);
    let format, directory;
    if (magic === TTC_MAGIC) {
        format = "ttc";
        requireBytes(view, 0, 12, "ttcf header");
        const numFonts = u32(view, 8);
        if (numFonts === 0 || numFonts > MAX_TTC_FACES)
            throw new Error(`Malformed font collection: invalid face count ${numFonts}`);
        requireBytes(view, 12, numFonts * 4, "ttcf offsets");
        if (faceIndex >= numFonts)
            throw new Error(`Font face index ${faceIndex} out of range (collection has ${numFonts} faces)`);
        directory = parseSfntDirectory(view, u32(view, 12 + faceIndex * 4));
    }
    else {
        if (faceIndex !== 0)
            throw new Error(`Font face index ${faceIndex} out of range (single-face font)`);
        directory = parseSfntDirectory(view, 0);
        format = directory.scalarType === 0x4f54544f ? "opentype" : "truetype";
    }
    const face = readFace(view, directory);
    return makeFontFaceRecord(filePath, format, faceIndex, view.byteLength, face);
}
export function parseFontFaces(buffer, filePath) {
    const view = asDataView(buffer);
    if (view.byteLength > MAX_FONT_BYTES)
        throw new Error(`Font file exceeds ${MAX_FONT_BYTES} byte limit: ${filePath}`);
    requireBytes(view, 0, 4, "file header");
    if (u32(view, 0) !== TTC_MAGIC)
        return [parseFontBuffer(buffer, filePath, 0)];
    requireBytes(view, 0, 12, "ttcf header");
    const numFonts = u32(view, 8);
    if (numFonts === 0 || numFonts > MAX_TTC_FACES)
        throw new Error(`Malformed font collection: invalid face count ${numFonts}`);
    const faces = [];
    for (let index = 0; index < numFonts; index += 1)
        faces.push(parseFontBuffer(buffer, filePath, index));
    return faces;
}
function readFileRange(fd, fileSize, offset, length, context) {
    const invalid = !Number.isSafeInteger(offset) || !Number.isSafeInteger(length) || offset < 0 || length < 0
        || offset > fileSize || length > fileSize - offset;
    if (invalid)
        throw new Error(`Malformed font (${context}): truncated at offset ${offset}`);
    if (length === 0)
        return Buffer.alloc(0);
    const buffer = Buffer.allocUnsafe(length);
    let filled = 0;
    while (filled < length) {
        const read = readSync(fd, buffer, filled, length - filled, offset + filled);
        if (read <= 0)
            throw new Error(`Malformed font (${context}): truncated at offset ${offset + filled}`);
        filled += read;
    }
    return buffer;
}
function readSfntDirectoryFromFile(fd, fileSize, base) {
    const header = asDataView(readFileRange(fd, fileSize, base, 12, "sfnt header"));
    const scalarType = u32(header, 0);
    if (!SFNT_MAGICS.has(scalarType))
        throw new Error(`Unsupported sfnt scalar type: 0x${scalarType.toString(16)}`);
    const numTables = u16(header, 4);
    if (numTables === 0 || numTables > MAX_DIRECTORY_TABLES)
        throw new Error(`Malformed font: invalid table count ${numTables}`);
    const directory = asDataView(readFileRange(fd, fileSize, base + 12, numTables * 16, "table record"));
    const tables = new Map();
    for (let index = 0; index < numTables; index += 1) {
        const recordOffset = index * 16, tag = readTag(directory, recordOffset);
        const offset = u32(directory, recordOffset + 8), length = u32(directory, recordOffset + 12);
        if (offset > fileSize || length > fileSize - offset)
            throw new Error(`Malformed font table "${tag}": out-of-bounds offset/length`);
        tables.set(tag, { tag, offset, length });
    }
    return { scalarType, tables };
}
function readTableSlice(fd, fileSize, record, maxBytes) {
    if (!record)
        return null;
    return readFileRange(fd, fileSize, record.offset, Math.min(record.length, maxBytes), `table "${record.tag}"`);
}
function readFaceFromFile(fd, fileSize, directory) {
    const nameRecord = directory.tables.get("name");
    assertTableWithinCap(nameRecord, MAX_NAME_TABLE_BYTES);
    const nameBytes = readTableSlice(fd, fileSize, nameRecord, MAX_NAME_TABLE_BYTES);
    const names = nameBytes ? parseNameTable(asDataView(nameBytes), { tag: "name", offset: 0, length: nameBytes.byteLength }) : new Map();
    const maxpBytes = readTableSlice(fd, fileSize, directory.tables.get("maxp"), 6);
    const glyphCount = maxpBytes ? parseMaxpGlyphCount(asDataView(maxpBytes), { tag: "maxp", offset: 0, length: maxpBytes.byteLength }) : 0;
    const cmapRecord = directory.tables.get("cmap");
    assertTableWithinCap(cmapRecord, MAX_CMAP_TABLE_BYTES);
    const cmapBytes = readTableSlice(fd, fileSize, cmapRecord, MAX_CMAP_TABLE_BYTES);
    const ranges = cmapBytes ? parseCmapTable(asDataView(cmapBytes), { tag: "cmap", offset: 0, length: cmapBytes.byteLength }, glyphCount) : [];
    return {
        family: names.get("family") ?? "", subfamily: names.get("subfamily") ?? "",
        fullName: names.get("fullName") ?? "", postScriptName: names.get("postScriptName") ?? "",
        glyphCount, ranges,
    };
}
/** Parse all faces of a font file via targeted header/table slice reads (no full-file load). */
export function parseFontFileFaces(filePath) {
    const fd = openSync(filePath, "r");
    try {
        const fileSize = fstatSync(fd).size;
        if (fileSize > MAX_FONT_BYTES)
            throw new Error(`Font file exceeds ${MAX_FONT_BYTES} byte limit: ${filePath}`);
        const magic = u32(asDataView(readFileRange(fd, fileSize, 0, 4, "file header")), 0);
        if (magic !== TTC_MAGIC) {
            const directory = readSfntDirectoryFromFile(fd, fileSize, 0);
            const format = directory.scalarType === 0x4f54544f ? "opentype" : "truetype";
            return [makeFontFaceRecord(filePath, format, 0, fileSize, readFaceFromFile(fd, fileSize, directory))];
        }
        const numFonts = u32(asDataView(readFileRange(fd, fileSize, 0, 12, "ttcf header")), 8);
        if (numFonts === 0 || numFonts > MAX_TTC_FACES)
            throw new Error(`Malformed font collection: invalid face count ${numFonts}`);
        const offsets = asDataView(readFileRange(fd, fileSize, 12, numFonts * 4, "ttcf offsets"));
        const faces = [];
        for (let index = 0; index < numFonts; index += 1) {
            const directory = readSfntDirectoryFromFile(fd, fileSize, u32(offsets, index * 4));
            faces.push(makeFontFaceRecord(filePath, "ttc", index, fileSize, readFaceFromFile(fd, fileSize, directory)));
        }
        return faces;
    }
    finally {
        closeSync(fd);
    }
}
export { formatFromExtension };
//# sourceMappingURL=fonts-cmap-parse.js.map