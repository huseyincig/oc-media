/** Zero-dependency TTF/OTF name + Unicode cmap inspector for universal glyph verification. */

export interface ParsedFontInfo {
  valid: boolean;
  format: "ttf" | "otf" | "unknown";
  family?: string;
  subfamily?: string;
  fullName?: string;
  weight: number;
  weightRange?: { min: number; max: number };
  italic: boolean;
  codePoints: CodePointSet;
  glyphCount: number;
}

/** Read-only subset of `Set<number>` used for cmap coverage. */
export interface CodePointSet {
  has(codePoint: number): boolean;
  readonly size: number;
  [Symbol.iterator](): Iterator<number>;
}

type CodePointRange = [start: number, end: number];

/** Sorted, merged intervals: memory scales with cmap records, not with mapped codepoints. */
class CodePointRanges implements CodePointSet {
  private readonly ranges: CodePointRange[] = [];
  readonly size: number;

  constructor(input: CodePointRange[] = []) {
    let size = 0;
    for (const [start, end] of input.sort((a, b) => a[0] - b[0])) {
      const last = this.ranges[this.ranges.length - 1];
      if (last && start <= last[1] + 1) {
        if (end > last[1]) {
          size += end - last[1];
          last[1] = end;
        }
      } else {
        this.ranges.push([start, end]);
        size += end - start + 1;
      }
    }
    this.size = size;
  }

  has(codePoint: number): boolean {
    let low = 0;
    let high = this.ranges.length - 1;
    while (low <= high) {
      const mid = (low + high) >>> 1;
      const [start, end] = this.ranges[mid]!;
      if (codePoint < start) high = mid - 1;
      else if (codePoint > end) low = mid + 1;
      else return true;
    }
    return false;
  }

  *[Symbol.iterator](): Iterator<number> {
    for (const [start, end] of this.ranges) {
      for (let cp = start; cp <= end; cp += 1) yield cp;
    }
  }
}

export interface TextGlyphCoverage {
  complete: boolean;
  checkedCount: number;
  missing: string[];
  missingCodePoints: string[];
}

const VALID_SFNT_TAGS = new Set([0x00010000, 0x4f54544f, 0x74727565]); // \0\1\0\0, OTTO, true
const MAX_UNICODE_CODE_POINT = 0x10ffff;

function decodeUtf16Be(buf: Buffer): string {
  const chars: number[] = [];
  for (let i = 0; i + 1 < buf.length; i += 2) {
    chars.push(buf.readUInt16BE(i));
  }
  return String.fromCharCode(...chars);
}

function parseNameTable(
  buf: Buffer,
  offset: number,
  length: number,
): { family?: string; subfamily?: string; fullName?: string } {
  if (offset + 6 > buf.length || length < 6) return {};
  const count = buf.readUInt16BE(offset + 2);
  const stringOffset = offset + buf.readUInt16BE(offset + 4);
  let family: string | undefined;
  let subfamily: string | undefined;
  let fullName: string | undefined;
  let preferredFamily: string | undefined;
  let preferredSubfamily: string | undefined;

  for (let i = 0; i < count; i += 1) {
    const rec = offset + 6 + i * 12;
    if (rec + 12 > buf.length) break;
    const platformId = buf.readUInt16BE(rec);
    const nameId = buf.readUInt16BE(rec + 6);
    const strLen = buf.readUInt16BE(rec + 8);
    const strOff = stringOffset + buf.readUInt16BE(rec + 10);
    if (nameId !== 1 && nameId !== 2 && nameId !== 4 && nameId !== 16 && nameId !== 17) continue;
    if (strOff < 0 || strOff + strLen > buf.length) continue;
    const slice = buf.subarray(strOff, strOff + strLen);
    const text = (platformId === 0 || platformId === 3 ? decodeUtf16Be(slice) : slice.toString("latin1")).replace(/\0/g, "").trim();
    if (!text) continue;
    if (nameId === 16 && (!preferredFamily || platformId === 3)) preferredFamily = text;
    else if (nameId === 17 && (!preferredSubfamily || platformId === 3)) preferredSubfamily = text;
    else if (nameId === 4 && (!fullName || platformId === 3)) fullName = text;
    else if (nameId === 1 && (!family || platformId === 3)) family = text;
    else if (nameId === 2 && (!subfamily || platformId === 3)) subfamily = text;
  }
  const finalFamily = preferredFamily ?? family;
  const finalSubfamily = preferredSubfamily ?? subfamily;
  return {
    ...(finalFamily ? { family: finalFamily } : {}),
    ...(finalSubfamily ? { subfamily: finalSubfamily } : {}),
    ...(fullName ? { fullName } : {}),
  };
}

function inferWeightFromStyleNames(...names: Array<string | undefined>): number | undefined {
  const text = names.filter(Boolean).join(" ").toLowerCase();
  const rules: Array<[RegExp, number]> = [
    [/\b(?:thin|hairline)\b/, 100],
    [/\b(?:extra[-\s]?light|ultra[-\s]?light)\b/, 200],
    [/\b(?:semi[-\s]?bold|demi[-\s]?bold)\b/, 600],
    [/\b(?:extra[-\s]?bold|ultra[-\s]?bold)\b/, 800],
    [/\blight\b/, 300],
    [/\b(?:regular|normal|book|roman)\b/, 400],
    [/\bmedium\b/, 500],
    [/\bbold\b/, 700],
    [/\b(?:black|heavy)\b/, 900],
  ];
  for (const [pattern, weight] of rules) {
    if (pattern.test(text)) return weight;
  }
  return undefined;
}

function parseCmapFormat4(buf: Buffer, subOffset: number, ranges: CodePointRange[]): void {
  if (subOffset + 14 > buf.length) return;
  const segCount = buf.readUInt16BE(subOffset + 6) >>> 1;
  const endCodesStart = subOffset + 14;
  const startCodesStart = endCodesStart + segCount * 2 + 2;
  const idDeltaStart = startCodesStart + segCount * 2;
  const idRangeOffsetStart = idDeltaStart + segCount * 2;
  if (idRangeOffsetStart + segCount * 2 > buf.length) return;

  for (let i = 0; i < segCount; i += 1) {
    const endCode = buf.readUInt16BE(endCodesStart + i * 2);
    const startCode = buf.readUInt16BE(startCodesStart + i * 2);
    const idDelta = buf.readInt16BE(idDeltaStart + i * 2);
    const idRangeOffset = buf.readUInt16BE(idRangeOffsetStart + i * 2);
    if (startCode === 0xffff && endCode === 0xffff) break;
    if (startCode > endCode) continue;
    for (let cp = startCode; cp <= endCode; cp += 1) {
      let glyphId = 0;
      if (idRangeOffset === 0) {
        glyphId = (cp + idDelta) & 0xffff;
      } else {
        const glyphOff = idRangeOffsetStart + i * 2 + idRangeOffset + (cp - startCode) * 2;
        if (glyphOff + 2 <= buf.length) {
          const raw = buf.readUInt16BE(glyphOff);
          glyphId = raw === 0 ? 0 : (raw + idDelta) & 0xffff;
        }
      }
      if (glyphId === 0) continue;
      const last = ranges[ranges.length - 1];
      if (last && cp === last[1] + 1) last[1] = cp;
      else ranges.push([cp, cp]);
    }
  }
}

function parseCmapFormat12(buf: Buffer, subOffset: number, ranges: CodePointRange[]): void {
  if (subOffset + 16 > buf.length) return;
  const numGroups = buf.readUInt32BE(subOffset + 12);
  for (let i = 0; i < numGroups; i += 1) {
    const rec = subOffset + 16 + i * 12;
    if (rec + 12 > buf.length) break;
    const startCode = buf.readUInt32BE(rec);
    const endCode = buf.readUInt32BE(rec + 4);
    const startGlyph = buf.readUInt32BE(rec + 8);
    // Glyph 0 is .notdef, so a group starting there does not cover its first codepoint.
    const first = startGlyph === 0 ? startCode + 1 : startCode;
    const last = Math.min(endCode, MAX_UNICODE_CODE_POINT);
    if (first <= last) ranges.push([first, last]);
  }
}

function parseCmapTable(buf: Buffer, offset: number): CodePointSet {
  const ranges: CodePointRange[] = [];
  if (offset + 4 > buf.length) return new CodePointRanges();
  const numTables = buf.readUInt16BE(offset + 2);
  let bestFormat12: number | undefined;
  let bestFormat4: number | undefined;

  for (let i = 0; i < numTables; i += 1) {
    const rec = offset + 4 + i * 8;
    if (rec + 8 > buf.length) break;
    const platformId = buf.readUInt16BE(rec);
    const encodingId = buf.readUInt16BE(rec + 2);
    const subOffset = offset + buf.readUInt32BE(rec + 4);
    if (subOffset + 2 > buf.length) continue;
    const format = buf.readUInt16BE(subOffset);
    const isUnicode = platformId === 0 || (platformId === 3 && (encodingId === 1 || encodingId === 10));
    if (!isUnicode) continue;
    if (format === 12 && (bestFormat12 === undefined || platformId === 3)) bestFormat12 = subOffset;
    if (format === 4 && (bestFormat4 === undefined || platformId === 3)) bestFormat4 = subOffset;
  }
  if (bestFormat12 !== undefined) parseCmapFormat12(buf, bestFormat12, ranges);
  if (bestFormat4 !== undefined) parseCmapFormat4(buf, bestFormat4, ranges);
  return new CodePointRanges(ranges);
}

function parseFvarWeightRange(
  buf: Buffer,
  offset: number,
  length: number,
): { min: number; max: number } | undefined {
  if (length < 16 || offset + 16 > buf.length) return undefined;
  const axesArrayOffset = buf.readUInt16BE(offset + 4);
  const axisCount = buf.readUInt16BE(offset + 8);
  const axisSize = buf.readUInt16BE(offset + 10);
  if (axisCount <= 0 || axisSize < 20) return undefined;
  const axesStart = offset + axesArrayOffset;
  for (let i = 0; i < axisCount; i += 1) {
    const rec = axesStart + i * axisSize;
    if (rec + 20 > offset + length || rec + 20 > buf.length) break;
    if (buf.toString("ascii", rec, rec + 4) !== "wght") continue;
    const minValue = buf.readInt32BE(rec + 4) / 65536;
    const maxValue = buf.readInt32BE(rec + 12) / 65536;
    if (!Number.isFinite(minValue) || !Number.isFinite(maxValue)) return undefined;
    const min = Math.round(minValue);
    const max = Math.round(maxValue);
    return min >= 1 && max <= 1000 && max > min ? { min, max } : undefined;
  }
  return undefined;
}

/** Validates SFNT magic bytes and extracts font family metadata + Unicode cmap coverage. */
export function inspectFontBuffer(buf: Buffer): ParsedFontInfo {
  const invalid = (format: ParsedFontInfo["format"] = "unknown"): ParsedFontInfo => ({
    valid: false, format, weight: 400, italic: false, codePoints: new CodePointRanges(), glyphCount: 0,
  });
  if (!Buffer.isBuffer(buf) || buf.length < 12) return invalid();
  const tag = buf.readUInt32BE(0);
  if (!VALID_SFNT_TAGS.has(tag)) return invalid();
  const format = tag === 0x4f54544f ? "otf" : "ttf";
  const numTables = buf.readUInt16BE(4);
  if (12 + numTables * 16 > buf.length) return invalid(format);
  let nameLoc: { offset: number; length: number } | undefined;
  let cmapOffset: number | undefined;
  let os2Loc: { offset: number; length: number } | undefined;
  let headLoc: { offset: number; length: number } | undefined;
  let fvarLoc: { offset: number; length: number } | undefined;
  let glyphCount = 0;

  for (let i = 0; i < numTables; i += 1) {
    const rec = 12 + i * 16;
    const tableTag = buf.toString("ascii", rec, rec + 4);
    const offset = buf.readUInt32BE(rec + 8);
    const length = buf.readUInt32BE(rec + 12);
    if (offset + length > buf.length) continue;
    if (tableTag === "name") nameLoc = { offset, length };
    else if (tableTag === "cmap") cmapOffset = offset;
    else if (tableTag === "OS/2") os2Loc = { offset, length };
    else if (tableTag === "head") headLoc = { offset, length };
    else if (tableTag === "fvar") fvarLoc = { offset, length };
    else if (tableTag === "maxp" && length >= 6) glyphCount = buf.readUInt16BE(offset + 4);
  }
  const meta = nameLoc ? parseNameTable(buf, nameLoc.offset, nameLoc.length) : {};
  let os2Weight: number | undefined;
  let os2Italic: boolean | undefined;
  if (os2Loc) {
    if (os2Loc.length >= 6) {
      const value = buf.readUInt16BE(os2Loc.offset + 4);
      if (value >= 1 && value <= 1000) os2Weight = value;
    }
    if (os2Loc.length >= 64) {
      os2Italic = (buf.readUInt16BE(os2Loc.offset + 62) & 0x0001) !== 0;
    }
  }
  let headItalic: boolean | undefined;
  if (headLoc && headLoc.length >= 46) {
    headItalic = (buf.readUInt16BE(headLoc.offset + 44) & 0x0002) !== 0;
  }
  const styleNames = `${meta.subfamily ?? ""} ${meta.fullName ?? ""}`;
  const inferredWeight = inferWeightFromStyleNames(meta.subfamily, meta.fullName);
  const weight = os2Weight ?? inferredWeight ?? 400;
  const italic = os2Italic ?? headItalic ?? /\b(?:italic|oblique)\b/i.test(styleNames);
  const weightRange = fvarLoc ? parseFvarWeightRange(buf, fvarLoc.offset, fvarLoc.length) : undefined;
  const codePoints = cmapOffset !== undefined ? parseCmapTable(buf, cmapOffset) : new CodePointRanges();
  return {
    valid: true,
    format,
    ...meta,
    weight,
    ...(weightRange ? { weightRange } : {}),
    italic,
    codePoints,
    glyphCount: glyphCount || codePoints.size,
  };
}

/** Checks whether every non-whitespace Unicode character in `text` exists in `codePoints`. */
export function checkTextGlyphs(codePoints: Pick<CodePointSet, "has">, text: string): TextGlyphCoverage {
  const checked = new Set<number>();
  const missing: string[] = [];
  const missingCodePoints: string[] = [];
  for (const ch of Array.from(text)) {
    if (/\s/.test(ch)) continue;
    const cp = ch.codePointAt(0);
    if (cp === undefined || checked.has(cp)) continue;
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
export function detectRequiredSubsets(text: string): string[] {
  const subsets = new Set<string>();
  for (const ch of Array.from(text)) {
    const cp = ch.codePointAt(0);
    if (cp === undefined || /\s/.test(ch)) continue;
    if (cp <= 0x007f) {
      if ((cp >= 0x41 && cp <= 0x5a) || (cp >= 0x61 && cp <= 0x7a)) subsets.add("latin");
    } else if ((cp >= 0x00c0 && cp <= 0x024f) || (cp >= 0x1e00 && cp <= 0x1eff)) {
      subsets.add("latin-ext");
      if (cp >= 0x1ea0 && cp <= 0x1ef9) subsets.add("vietnamese");
    } else if (cp >= 0x0370 && cp <= 0x03ff) {
      subsets.add("greek");
    } else if (cp >= 0x0400 && cp <= 0x04ff) {
      subsets.add("cyrillic");
    } else if (cp >= 0x0590 && cp <= 0x05ff) {
      subsets.add("hebrew");
    } else if (cp >= 0x0600 && cp <= 0x06ff) {
      subsets.add("arabic");
    } else if (cp >= 0x0900 && cp <= 0x097f) {
      subsets.add("devanagari");
    } else if (cp >= 0x0e00 && cp <= 0x0e7f) {
      subsets.add("thai");
    } else if ((cp >= 0x3040 && cp <= 0x30ff) || (cp >= 0x31f0 && cp <= 0x31ff)) {
      subsets.add("japanese");
    } else if ((cp >= 0xac00 && cp <= 0xd7af) || (cp >= 0x1100 && cp <= 0x11ff)) {
      subsets.add("korean");
    } else if (cp >= 0x4e00 && cp <= 0x9fff) {
      subsets.add("chinese-simplified");
    }
  }
  return [...subsets].sort();
}
