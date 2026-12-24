/** Cross-platform font discovery plus a pure-TS sfnt/ttcf `name`/`cmap` parser. */
import { readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import process from "node:process";
import { TextDecoder } from "node:util";
/** German mandatory set incl. uppercase Eszett `ẞ` (U+1E9E), en dash and NBSP. */
export const GERMAN_REQUIRED_CHARS = "äöüÄÖÜßẞ„“€–\u00A0";
/** Turkish distinct dotted/dotless I set with full uppercase/lowercase coverage. */
export const TURKISH_REQUIRED_CHARS = "ğüşöçıİĞÜŞÖÇ";
/** Combined German + Turkish + common pan-European diacritics, guillemets and typography. */
export const LATIN_EXT_REQUIRED_CHARS = "äöüÄÖÜßẞ„“€–\u00A0ğüşöçıİĞÜŞÖÇéèêëàâçñôîïåøæœžščłÅØÆŒŽŠČŁ«»";
export const NAMED_GLYPH_SETS = {
    german: GERMAN_REQUIRED_CHARS, turkish: TURKISH_REQUIRED_CHARS, latin_ext: LATIN_EXT_REQUIRED_CHARS,
};
const MAX_FONT_BYTES = 32 * 1024 * 1024, MAX_TTC_FACES = 64, MAX_CMAP_RANGES = 65536;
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
function parseSfntDirectory(view, base) {
    requireBytes(view, base, 12, "sfnt header");
    const scalarType = u32(view, base);
    if (!SFNT_MAGICS.has(scalarType))
        throw new Error(`Unsupported sfnt scalar type: 0x${scalarType.toString(16)}`);
    const numTables = u16(view, base + 4);
    if (numTables === 0 || numTables > 4096)
        throw new Error(`Malformed font: invalid table count ${numTables}`);
    const tables = new Map();
    for (let index = 0; index < numTables; index += 1) {
        const recordOffset = base + 12 + index * 16;
        requireBytes(view, recordOffset, 16, "table record");
        const tag = readTag(view, recordOffset), offset = u32(view, recordOffset + 8), length = u32(view, recordOffset + 12);
        if (offset > view.byteLength || length > view.byteLength - offset)
            throw new Error(`Malformed font table "${tag}": out-of-bounds offset/length`);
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
        const platformId = u16(view, rec), languageId = u16(view, rec + 4), nameId = u16(view, rec + 6), key = NAME_KEYS[nameId];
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
function parseFace(view, directory, index, cmapCache) {
    const nameRecord = directory.tables.get("name");
    const names = nameRecord ? parseNameTable(view, nameRecord) : new Map();
    const cmapRecord = directory.tables.get("cmap"), glyphCount = parseMaxpGlyphCount(view, directory.tables.get("maxp"));
    let ranges = [];
    if (cmapRecord) {
        const key = `${cmapRecord.offset}:${cmapRecord.length}:${glyphCount}`, cached = cmapCache.get(key);
        if (cached)
            ranges = cached.map((range) => ({ start: range.start, end: range.end }));
        else {
            ranges = parseCmapTable(view, cmapRecord, glyphCount);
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
/** Parse a TrueType/OpenType/TTC buffer into family metadata and `cmap` ranges. */
export function parseFontBuffer(buffer, filePath) {
    const view = asDataView(buffer);
    if (view.byteLength > MAX_FONT_BYTES)
        throw new Error(`Font file exceeds ${MAX_FONT_BYTES} byte limit: ${filePath}`);
    requireBytes(view, 0, 4, "file header");
    const magic = u32(view, 0), faces = [], cmapCache = new Map();
    let format;
    if (magic === 0x74746366) {
        format = "collection";
        requireBytes(view, 0, 12, "ttcf header");
        const numFonts = u32(view, 8);
        if (numFonts === 0 || numFonts > MAX_TTC_FACES)
            throw new Error(`Malformed font collection: invalid face count ${numFonts}`);
        requireBytes(view, 12, numFonts * 4, "ttcf offsets");
        for (let index = 0; index < numFonts; index += 1) {
            faces.push(parseFace(view, parseSfntDirectory(view, u32(view, 12 + index * 4)), index, cmapCache));
        }
    }
    else {
        const directory = parseSfntDirectory(view, 0);
        format = directory.scalarType === 0x4f54544f ? "opentype" : "truetype";
        faces.push(parseFace(view, directory, 0, cmapCache));
    }
    const first = faces[0];
    return {
        path: filePath, filePath, fileName: path.basename(filePath), format, family: first.family, subfamily: first.subfamily,
        fullName: first.fullName, postScriptName: first.postScriptName, glyphCount: first.glyphCount,
        ranges: first.ranges, faces, sizeBytes: view.byteLength,
    };
}
function collectFontFiles(dir, out, visited, depth) {
    let realDir;
    try {
        realDir = realpathSync(dir);
    }
    catch {
        return;
    }
    if (visited.has(realDir))
        return;
    visited.add(realDir);
    let entries;
    try {
        entries = readdirSync(dir, { withFileTypes: true });
    }
    catch {
        return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
        const full = path.join(dir, entry.name);
        let isDir = entry.isDirectory(), isFile = entry.isFile();
        if (entry.isSymbolicLink()) {
            try {
                const info = statSync(full);
                isDir = info.isDirectory();
                isFile = info.isFile();
            }
            catch {
                continue;
            }
        }
        if (isDir) {
            if (depth < 8)
                collectFontFiles(full, out, visited, depth + 1);
        }
        else if (isFile && /\.(?:ttf|otf|ttc)$/i.test(entry.name))
            out.push(full);
    }
}
function systemFontDirs() {
    const home = homedir();
    if (process.platform === "win32") {
        const windir = process.env.WINDIR ?? process.env.SystemRoot ?? "C:\\Windows";
        const local = process.env.LOCALAPPDATA ?? path.join(home, "AppData", "Local");
        return [path.join(windir, "Fonts"), path.join(local, "Microsoft", "Windows", "Fonts")];
    }
    if (process.platform === "darwin")
        return ["/Library/Fonts", "/System/Library/Fonts", path.join(home, "Library", "Fonts")];
    return ["/usr/share/fonts", "/usr/local/share/fonts", path.join(home, ".fonts"), path.join(home, ".local", "share", "fonts")];
}
function errorRecord(filePath, error) {
    return {
        path: filePath, filePath, fileName: path.basename(filePath), format: formatFromExtension(filePath),
        family: null, subfamily: null, fullName: null, postScriptName: null, glyphCount: 0, ranges: [], faces: [],
        sizeBytes: 0, error: error instanceof Error ? error.message : String(error),
    };
}
const fontDiscoveryCache = new Map();
/** Discover installed fonts, scanning `extraDirs` first (tests/custom collections). */
export function discoverSystemFonts(extraDirs = [], forceRefresh = false) {
    const refresh = typeof forceRefresh === "boolean" ? forceRefresh : forceRefresh?.forceRefresh === true;
    const extras = typeof extraDirs === "string" ? [extraDirs] : extraDirs;
    const dirs = [...extras, ...systemFontDirs()].filter((dir) => typeof dir === "string" && dir.trim().length > 0);
    const cacheKey = [...new Set(dirs.map((dir) => path.resolve(dir)))].sort().join("\0");
    const cached = refresh ? undefined : fontDiscoveryCache.get(cacheKey);
    if (cached)
        return cached.slice();
    const files = [], visitedDirs = new Set();
    for (const dir of dirs)
        collectFontFiles(dir, files, visitedDirs, 0);
    const seenFiles = new Set(), records = [];
    for (const filePath of files) {
        let key = path.resolve(filePath);
        try {
            key = realpathSync(filePath);
        }
        catch { /* use resolved path */ }
        if (seenFiles.has(key))
            continue;
        seenFiles.add(key);
        try {
            const info = statSync(filePath);
            if (!info.isFile())
                throw new Error("Font path is not a regular file");
            if (info.size > MAX_FONT_BYTES)
                throw new Error(`Font file exceeds ${MAX_FONT_BYTES} byte limit`);
            records.push(parseFontBuffer(readFileSync(filePath), filePath));
        }
        catch (error) {
            records.push(errorRecord(filePath, error));
        }
    }
    fontDiscoveryCache.set(cacheKey, records.slice());
    return records;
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
function fontRanges(font) {
    if (font.faces && font.faces.length > 0)
        return mergeRanges(font.faces.flatMap((face) => face.ranges));
    return mergeRanges(font.ranges ?? []);
}
function rangesContain(ranges, codePoint) {
    let low = 0, high = ranges.length - 1;
    while (low <= high) {
        const mid = (low + high) >> 1, range = ranges[mid];
        if (codePoint < range.start)
            high = mid - 1;
        else if (codePoint > range.end)
            low = mid + 1;
        else
            return true;
    }
    return false;
}
/** Check whether a parsed font covers a named glyph set or literal text. */
export function checkGlyphCoverage(font, textOrSet) {
    const text = Object.prototype.hasOwnProperty.call(NAMED_GLYPH_SETS, textOrSet) ? NAMED_GLYPH_SETS[textOrSet] : textOrSet;
    const uniqueChars = Array.from(new Set(Array.from(text))), ranges = fontRanges(font);
    const missing = [], missingCodePoints = [];
    for (const char of uniqueChars) {
        const codePoint = char.codePointAt(0) ?? 0;
        if (!rangesContain(ranges, codePoint)) {
            missing.push(char);
            missingCodePoints.push(codePoint);
        }
    }
    const total = uniqueChars.length, covered = total - missing.length, coverage = total === 0 ? 1 : covered / total;
    return {
        text, total, covered, missing, missingCodePoints, coverage,
        complete: missing.length === 0, ok: missing.length === 0, fontPath: font.path, fontFamily: font.family,
    };
}
/** Find the first font file matching a family list entry, full name or PostScript name. */
export function findFontFamily(fonts, familyName) {
    const needles = familyName.split(",").map((part) => part.trim().replace(/^["']+|["']+$/g, "").trim().toLowerCase()).filter((part) => part.length > 0);
    for (const needle of needles) {
        for (const font of fonts) {
            const names = [font.family, font.fullName, font.postScriptName, ...(font.faces ?? []).flatMap((face) => [face.family, face.fullName, face.postScriptName])];
            for (const name of names)
                if (typeof name === "string" && name.trim().toLowerCase() === needle)
                    return font;
        }
    }
    return undefined;
}
//# sourceMappingURL=fonts-cmap.js.map