/** Pure-TS sfnt/ttcf parser plus sparse file reader for fast font discovery. */
import { closeSync, fstatSync, openSync, readSync } from "node:fs";
import path from "node:path";
import { TextDecoder } from "node:util";
export const MAX_FONT_BYTES = 32 * 1024 * 1024;
export const MAX_CMAP_RANGES = 65536;
const MAX_TTC_FACES = 64, MAX_TABLE_RECORDS = 4096;
const MAX_NAME_TABLE_BYTES = 4 * 1024 * 1024, MAX_CMAP_TABLE_BYTES = 16 * 1024 * 1024;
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
    if (offset < 0 || length < 0 || offset + length > view.byteLength)
        throw new Error(`Malformed font (${context}): truncated at offset ${offset}`);
}
function readTag(view, offset) {
    requireBytes(view, offset, 4, "tag");
    return String.fromCharCode(view.getUint8(offset), view.getUint8(offset + 1), view.getUint8(offset + 2), view.getUint8(offset + 3));
}
const SFNT_MAGICS = new Set([0x00010000, 0x4f54544f, 0x74727565, 0x74797031]);
function parseSfntDirectory(source, base, header) {
    const head = header ?? source.read(base, 12, "sfnt header");
    const scalarType = u32(head, 0);
    if (!SFNT_MAGICS.has(scalarType))
        throw new Error(`Unsupported sfnt scalar type: 0x${scalarType.toString(16)}`);
    const numTables = u16(head, 4);
    if (numTables === 0 || numTables > MAX_TABLE_RECORDS)
        throw new Error(`Malformed font: invalid table count ${numTables}`);
    const directory = source.read(base + 12, numTables * 16, "table directory"), tables = new Map();
    for (let index = 0; index < numTables; index += 1) {
        const recordOffset = index * 16, tag = readTag(directory, recordOffset);
        const offset = u32(directory, recordOffset + 8), length = u32(directory, recordOffset + 12);
        if (offset > source.byteLength || length > source.byteLength - offset) {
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
const NAME_KEYS = { 1: "family", 2: "subfamily", 4: "fullName", 6: "postScriptName", 16: "family", 17: "subfamily" };
function parseNameTable(view) {
    const result = new Map(), tableEnd = view.byteLength;
    if (tableEnd < 6)
        return result;
    const count = u16(view, 2), stringOffset = u16(view, 4);
    if (count > 4096)
        throw new Error("Malformed font name table: too many records");
    const bestScores = new Map();
    for (let index = 0; index < count; index += 1) {
        const rec = 6 + index * 12;
        if (rec + 12 > tableEnd)
            break;
        const platformId = u16(view, rec), languageId = u16(view, rec + 4), nameId = u16(view, rec + 6), key = NAME_KEYS[nameId];
        if (!key)
            continue;
        const length = u16(view, rec + 8), start = stringOffset + u16(view, rec + 10);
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
    const endCodes = sub + 14, startCodes = endCodes + segCount * 2 + 2, idDeltas = startCodes + segCount * 2, idRangeOffsets = idDeltas + segCount * 2;
    if (idRangeOffsets + segCount * 2 > end)
        return;
    for (let index = 0; index < segCount && ranges.length < MAX_CMAP_RANGES; index += 1) {
        const start = u16(view, startCodes + index * 2), finish = u16(view, endCodes + index * 2);
        if ((start === 0xffff && finish === 0xffff) || start > finish)
            continue;
        const delta = i16(view, idDeltas + index * 2), rangeOffsetPos = idRangeOffsets + index * 2, rangeOffset = u16(view, rangeOffsetPos);
        if (rangeOffset === 0) {
            // Glyph id is (cp + delta) mod 65536; split only around the single zero-glyph cp.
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
            const raw = u16(view, glyphArray + offsetIndex * 2), glyph = raw === 0 ? 0 : (raw + delta) & 0xffff, cp = start + offsetIndex;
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
    const end = Math.min(tableEnd, sub + u32(view, sub + 4)), maxGroups = Math.max(0, Math.floor((end - (sub + 16)) / 12));
    const groupCount = Math.min(u32(view, sub + 12), maxGroups, glyphCount > 0 ? glyphCount : 1000000);
    for (let index = 0; index < groupCount && ranges.length < MAX_CMAP_RANGES; index += 1) {
        const group = sub + 16 + index * 12, start = u32(view, group), finishRaw = u32(view, group + 4), startGlyph = u32(view, group + 8);
        if (start > finishRaw || finishRaw > 0x10ffff)
            continue;
        // A zero start glyph means the first code point maps to .notdef (unmapped), not covered.
        const begin = startGlyph === 0 ? start + 1 : start;
        let finish = finishRaw;
        if (glyphCount > 0) {
            if (startGlyph >= glyphCount)
                continue;
            finish = Math.min(finish, start + (glyphCount - startGlyph) - 1);
        }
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
function parseCmapTable(view, glyphCount) {
    const tableEnd = view.byteLength;
    if (tableEnd < 4)
        return [];
    const numTables = u16(view, 2), ranges = [];
    for (let index = 0; index < Math.min(numTables, 1024); index += 1) {
        const rec = 4 + index * 8;
        if (rec + 8 > tableEnd)
            break;
        const sub = u32(view, rec + 4);
        if (sub + 4 > tableEnd)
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
function readTableSlice(source, record, maxBytes, context) {
    if (record.length > maxBytes) {
        throw new Error(`Malformed font (${context}): table length ${record.length} exceeds ${maxBytes} byte limit`);
    }
    return source.read(record.offset, record.length, context);
}
function readTableHead(source, record, maxBytes, context) {
    return source.read(record.offset, Math.min(record.length, maxBytes), context);
}
function parseFace(source, directory, index, cmapCache) {
    const nameRecord = directory.tables.get("name");
    const names = nameRecord && nameRecord.length >= 6
        ? parseNameTable(readTableSlice(source, nameRecord, MAX_NAME_TABLE_BYTES, "name table"))
        : new Map();
    const maxpRecord = directory.tables.get("maxp");
    const glyphCount = maxpRecord && maxpRecord.length >= 6 ? u16(readTableHead(source, maxpRecord, 6, "maxp table"), 4) : 0;
    const cmapRecord = directory.tables.get("cmap");
    let ranges = [];
    if (cmapRecord && cmapRecord.length >= 4) {
        const key = `${cmapRecord.offset}:${cmapRecord.length}:${glyphCount}`, cached = cmapCache.get(key);
        if (cached)
            ranges = cached.map((range) => ({ start: range.start, end: range.end }));
        else {
            ranges = parseCmapTable(readTableSlice(source, cmapRecord, MAX_CMAP_TABLE_BYTES, "cmap table"), glyphCount);
            cmapCache.set(key, ranges);
        }
    }
    return {
        index, family: names.get("family") ?? null, subfamily: names.get("subfamily") ?? null,
        fullName: names.get("fullName") ?? null, postScriptName: names.get("postScriptName") ?? null,
        glyphCount, ranges,
    };
}
function formatFromExtension(filePath) {
    const ext = path.extname(filePath).toLowerCase();
    if (ext === ".otf")
        return "opentype";
    if (ext === ".ttc")
        return "collection";
    return "truetype";
}
function bufferSource(view) {
    return {
        byteLength: view.byteLength,
        read(offset, length, context) {
            requireBytes(view, offset, length, context);
            return new DataView(view.buffer, view.byteOffset + offset, length);
        },
    };
}
function readFileRange(fd, size, offset, length, context) {
    if (offset < 0 || length < 0 || offset > size || length > size - offset) {
        throw new Error(`Malformed font (${context}): truncated at offset ${offset}`);
    }
    const bytes = Buffer.alloc(length);
    let total = 0;
    while (total < length) {
        const count = readSync(fd, bytes, total, length - total, offset + total);
        if (count <= 0)
            throw new Error(`Malformed font (${context}): truncated at offset ${offset + total}`);
        total += count;
    }
    return new DataView(bytes.buffer, bytes.byteOffset, length);
}
function parseFontFromSource(source, filePath) {
    const header = source.read(0, 12, "file header");
    const magic = u32(header, 0), faces = [], cmapCache = new Map();
    let format;
    if (magic === 0x74746366) {
        format = "collection";
        const numFonts = u32(header, 8);
        if (numFonts === 0 || numFonts > MAX_TTC_FACES)
            throw new Error(`Malformed font collection: invalid face count ${numFonts}`);
        const offsets = source.read(12, numFonts * 4, "ttcf offsets");
        for (let index = 0; index < numFonts; index += 1) {
            faces.push(parseFace(source, parseSfntDirectory(source, u32(offsets, index * 4)), index, cmapCache));
        }
    }
    else {
        const directory = parseSfntDirectory(source, 0, header);
        format = directory.scalarType === 0x4f54544f ? "opentype" : "truetype";
        faces.push(parseFace(source, directory, 0, cmapCache));
    }
    const first = faces[0];
    return {
        path: filePath, filePath, fileName: path.basename(filePath), format, family: first.family, subfamily: first.subfamily,
        fullName: first.fullName, postScriptName: first.postScriptName, glyphCount: first.glyphCount,
        ranges: first.ranges, faces, sizeBytes: source.byteLength,
    };
}
/** Parse a TrueType/OpenType/TTC buffer into family metadata and `cmap` ranges. */
export function parseFontBuffer(buffer, filePath) {
    const view = asDataView(buffer);
    if (view.byteLength > MAX_FONT_BYTES)
        throw new Error(`Font file exceeds ${MAX_FONT_BYTES} byte limit: ${filePath}`);
    return parseFontFromSource(bufferSource(view), filePath);
}
/** Parse a font file reading only SFNT/TTC headers, directories, full name/cmap tables and maxp headers. */
export function parseFontFile(filePath) {
    const fd = openSync(filePath, "r");
    try {
        const stats = fstatSync(fd);
        if (!stats.isFile())
            throw new Error("Font path is not a regular file");
        if (stats.size > MAX_FONT_BYTES)
            throw new Error(`Font file exceeds ${MAX_FONT_BYTES} byte limit`);
        const source = {
            byteLength: stats.size,
            read: (offset, length, context) => readFileRange(fd, stats.size, offset, length, context),
        };
        return parseFontFromSource(source, filePath);
    }
    finally {
        closeSync(fd);
    }
}
//# sourceMappingURL=font-sfnt.js.map