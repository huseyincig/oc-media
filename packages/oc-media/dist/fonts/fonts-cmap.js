/** Zero-dependency TTF/OTF name + Unicode cmap inspector for universal glyph verification. */
const VALID_SFNT_TAGS = new Set([0x00010000, 0x4f54544f, 0x74727565]); // \0\1\0\0, OTTO, true
const MAX_CMAP_RANGE_CHARS = 131_072;
function decodeUtf16Be(buf) {
    const chars = [];
    for (let i = 0; i + 1 < buf.length; i += 2) {
        chars.push(buf.readUInt16BE(i));
    }
    return String.fromCharCode(...chars);
}
function parseNameTable(buf, offset, length) {
    if (offset + 6 > buf.length || length < 6)
        return {};
    const count = buf.readUInt16BE(offset + 2);
    const stringOffset = offset + buf.readUInt16BE(offset + 4);
    let family;
    let subfamily;
    let preferredFamily;
    let preferredSubfamily;
    for (let i = 0; i < count; i += 1) {
        const rec = offset + 6 + i * 12;
        if (rec + 12 > buf.length)
            break;
        const platformId = buf.readUInt16BE(rec);
        const nameId = buf.readUInt16BE(rec + 6);
        const strLen = buf.readUInt16BE(rec + 8);
        const strOff = stringOffset + buf.readUInt16BE(rec + 10);
        if (nameId !== 1 && nameId !== 2 && nameId !== 16 && nameId !== 17)
            continue;
        if (strOff < 0 || strOff + strLen > buf.length)
            continue;
        const slice = buf.subarray(strOff, strOff + strLen);
        const text = (platformId === 0 || platformId === 3 ? decodeUtf16Be(slice) : slice.toString("latin1")).replace(/\0/g, "").trim();
        if (!text)
            continue;
        if (nameId === 16 && (!preferredFamily || platformId === 3))
            preferredFamily = text;
        else if (nameId === 17 && (!preferredSubfamily || platformId === 3))
            preferredSubfamily = text;
        else if (nameId === 1 && (!family || platformId === 3))
            family = text;
        else if (nameId === 2 && (!subfamily || platformId === 3))
            subfamily = text;
    }
    const finalFamily = preferredFamily ?? family;
    const finalSubfamily = preferredSubfamily ?? subfamily;
    return {
        ...(finalFamily ? { family: finalFamily } : {}),
        ...(finalSubfamily ? { subfamily: finalSubfamily } : {}),
    };
}
function parseCmapFormat4(buf, subOffset, codePoints) {
    if (subOffset + 14 > buf.length)
        return;
    const segCount = buf.readUInt16BE(subOffset + 6) >>> 1;
    const endCodesStart = subOffset + 14;
    const startCodesStart = endCodesStart + segCount * 2 + 2;
    const idDeltaStart = startCodesStart + segCount * 2;
    const idRangeOffsetStart = idDeltaStart + segCount * 2;
    if (idRangeOffsetStart + segCount * 2 > buf.length)
        return;
    for (let i = 0; i < segCount; i += 1) {
        const endCode = buf.readUInt16BE(endCodesStart + i * 2);
        const startCode = buf.readUInt16BE(startCodesStart + i * 2);
        const idDelta = buf.readInt16BE(idDeltaStart + i * 2);
        const idRangeOffset = buf.readUInt16BE(idRangeOffsetStart + i * 2);
        if (startCode === 0xffff && endCode === 0xffff)
            break;
        if (startCode > endCode)
            continue;
        for (let cp = startCode; cp <= endCode; cp += 1) {
            let glyphId = 0;
            if (idRangeOffset === 0) {
                glyphId = (cp + idDelta) & 0xffff;
            }
            else {
                const glyphOff = idRangeOffsetStart + i * 2 + idRangeOffset + (cp - startCode) * 2;
                if (glyphOff + 2 <= buf.length) {
                    const raw = buf.readUInt16BE(glyphOff);
                    glyphId = raw === 0 ? 0 : (raw + idDelta) & 0xffff;
                }
            }
            if (glyphId !== 0)
                codePoints.add(cp);
        }
    }
}
function parseCmapFormat12(buf, subOffset, codePoints) {
    if (subOffset + 16 > buf.length)
        return;
    const numGroups = buf.readUInt32BE(subOffset + 12);
    let totalAdded = 0;
    for (let i = 0; i < numGroups; i += 1) {
        const rec = subOffset + 16 + i * 12;
        if (rec + 12 > buf.length)
            break;
        const startCode = buf.readUInt32BE(rec);
        const endCode = buf.readUInt32BE(rec + 4);
        const startGlyph = buf.readUInt32BE(rec + 8);
        if (startCode > endCode)
            continue;
        for (let cp = startCode; cp <= endCode; cp += 1) {
            if (startGlyph + (cp - startCode) !== 0) {
                codePoints.add(cp);
                totalAdded += 1;
                if (totalAdded >= MAX_CMAP_RANGE_CHARS)
                    return;
            }
        }
    }
}
function parseCmapTable(buf, offset) {
    const codePoints = new Set();
    if (offset + 4 > buf.length)
        return codePoints;
    const numTables = buf.readUInt16BE(offset + 2);
    let bestFormat12;
    let bestFormat4;
    for (let i = 0; i < numTables; i += 1) {
        const rec = offset + 4 + i * 8;
        if (rec + 8 > buf.length)
            break;
        const platformId = buf.readUInt16BE(rec);
        const encodingId = buf.readUInt16BE(rec + 2);
        const subOffset = offset + buf.readUInt32BE(rec + 4);
        if (subOffset + 2 > buf.length)
            continue;
        const format = buf.readUInt16BE(subOffset);
        const isUnicode = platformId === 0 || (platformId === 3 && (encodingId === 1 || encodingId === 10));
        if (!isUnicode)
            continue;
        if (format === 12 && (bestFormat12 === undefined || platformId === 3))
            bestFormat12 = subOffset;
        if (format === 4 && (bestFormat4 === undefined || platformId === 3))
            bestFormat4 = subOffset;
    }
    if (bestFormat12 !== undefined)
        parseCmapFormat12(buf, bestFormat12, codePoints);
    if (bestFormat4 !== undefined)
        parseCmapFormat4(buf, bestFormat4, codePoints);
    return codePoints;
}
/** Validates SFNT magic bytes and extracts font family metadata + Unicode cmap coverage. */
export function inspectFontBuffer(buf) {
    if (!Buffer.isBuffer(buf) || buf.length < 12) {
        return { valid: false, format: "unknown", codePoints: new Set(), glyphCount: 0 };
    }
    const tag = buf.readUInt32BE(0);
    if (!VALID_SFNT_TAGS.has(tag)) {
        return { valid: false, format: "unknown", codePoints: new Set(), glyphCount: 0 };
    }
    const format = tag === 0x4f54544f ? "otf" : "ttf";
    const numTables = buf.readUInt16BE(4);
    if (12 + numTables * 16 > buf.length) {
        return { valid: false, format, codePoints: new Set(), glyphCount: 0 };
    }
    let nameLoc;
    let cmapOffset;
    let glyphCount = 0;
    for (let i = 0; i < numTables; i += 1) {
        const rec = 12 + i * 16;
        const tableTag = buf.toString("ascii", rec, rec + 4);
        const offset = buf.readUInt32BE(rec + 8);
        const length = buf.readUInt32BE(rec + 12);
        if (offset + length > buf.length)
            continue;
        if (tableTag === "name")
            nameLoc = { offset, length };
        else if (tableTag === "cmap")
            cmapOffset = offset;
        else if (tableTag === "maxp" && length >= 6)
            glyphCount = buf.readUInt16BE(offset + 4);
    }
    const meta = nameLoc ? parseNameTable(buf, nameLoc.offset, nameLoc.length) : {};
    const codePoints = cmapOffset !== undefined ? parseCmapTable(buf, cmapOffset) : new Set();
    return {
        valid: true,
        format,
        ...meta,
        codePoints,
        glyphCount: glyphCount || codePoints.size,
    };
}
/** Checks whether every non-whitespace Unicode character in `text` exists in `codePoints`. */
export function checkTextGlyphs(codePoints, text) {
    const checked = new Set();
    const missing = [];
    const missingCodePoints = [];
    for (const ch of Array.from(text)) {
        if (/\s/.test(ch))
            continue;
        const cp = ch.codePointAt(0);
        if (cp === undefined || checked.has(cp))
            continue;
        checked.add(cp);
        if (!codePoints.has(cp)) {
            missing.push(ch);
            missingCodePoints.push(`U+${cp.toString(16).toUpperCase().padStart(4, "0")}`);
        }
    }
    return {
        complete: missing.length === 0,
        checkedCount: checked.size,
        missing,
        missingCodePoints,
    };
}
/** Infers required Fontsource/Google Fonts subsets from any arbitrary sample text. */
export function detectRequiredSubsets(text) {
    const subsets = new Set();
    for (const ch of Array.from(text)) {
        const cp = ch.codePointAt(0);
        if (cp === undefined || /\s/.test(ch))
            continue;
        if (cp <= 0x007f) {
            if ((cp >= 0x41 && cp <= 0x5a) || (cp >= 0x61 && cp <= 0x7a))
                subsets.add("latin");
        }
        else if ((cp >= 0x00c0 && cp <= 0x024f) || (cp >= 0x1e00 && cp <= 0x1eff)) {
            subsets.add("latin-ext");
            if (cp >= 0x1ea0 && cp <= 0x1ef9)
                subsets.add("vietnamese");
        }
        else if (cp >= 0x0370 && cp <= 0x03ff) {
            subsets.add("greek");
        }
        else if (cp >= 0x0400 && cp <= 0x04ff) {
            subsets.add("cyrillic");
        }
        else if (cp >= 0x0590 && cp <= 0x05ff) {
            subsets.add("hebrew");
        }
        else if (cp >= 0x0600 && cp <= 0x06ff) {
            subsets.add("arabic");
        }
        else if (cp >= 0x0900 && cp <= 0x097f) {
            subsets.add("devanagari");
        }
        else if (cp >= 0x0e00 && cp <= 0x0e7f) {
            subsets.add("thai");
        }
        else if ((cp >= 0x3040 && cp <= 0x30ff) || (cp >= 0x31f0 && cp <= 0x31ff)) {
            subsets.add("japanese");
        }
        else if ((cp >= 0xac00 && cp <= 0xd7af) || (cp >= 0x1100 && cp <= 0x11ff)) {
            subsets.add("korean");
        }
        else if (cp >= 0x4e00 && cp <= 0x9fff) {
            subsets.add("chinese-simplified");
        }
    }
    return [...subsets].sort();
}
//# sourceMappingURL=fonts-cmap.js.map