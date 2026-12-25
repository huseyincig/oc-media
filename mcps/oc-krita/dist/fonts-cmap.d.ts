import type { FontFaceRecord, FontFormat, GlyphCheckResult, NamedGlyphSet } from "./types.js";
export { parseFontBuffer, parseFontFileFaces } from "./fonts-cmap-parse.js";
/** German mandatory set incl. uppercase Eszett `ẞ` (U+1E9E), en dash and NBSP. */
export declare const GERMAN_REQUIRED_CHARS = "\u00E4\u00F6\u00FC\u00C4\u00D6\u00DC\u00DF\u1E9E\u201E\u201C\u20AC\u2013\u00A0";
/** Turkish distinct dotted/dotless I set with full uppercase/lowercase coverage. */
export declare const TURKISH_REQUIRED_CHARS = "\u011F\u00FC\u015F\u00F6\u00E7\u0131\u0130\u011E\u00DC\u015E\u00D6\u00C7";
/** Combined German + Turkish + common pan-European diacritics, guillemets and typography. */
export declare const LATIN_EXT_REQUIRED_CHARS = "\u00E4\u00F6\u00FC\u00C4\u00D6\u00DC\u00DF\u1E9E\u201E\u201C\u20AC\u2013\u00A0\u011F\u00FC\u015F\u00F6\u00E7\u0131\u0130\u011E\u00DC\u015E\u00D6\u00C7\u00E9\u00E8\u00EA\u00EB\u00E0\u00E2\u00E7\u00F1\u00F4\u00EE\u00EF\u00E5\u00F8\u00E6\u0153\u017E\u0161\u010D\u0142\u00C5\u00D8\u00C6\u0152\u017D\u0160\u010C\u0141\u00AB\u00BB";
export declare const NAMED_GLYPH_SETS: Record<NamedGlyphSet, string>;
export declare const FONT_DISCOVERY_CACHE_TTL_MS = 10000;
/** Discover installed fonts, scanning `extraDirs` first (tests/custom collections). */
export declare function discoverSystemFonts(extraDirs?: string[] | string, forceRefresh?: boolean | {
    forceRefresh?: boolean;
}): FontFaceRecord[];
/** Check whether a parsed font face covers a named glyph set or literal text. */
export declare function checkGlyphCoverage(font: FontFaceRecord, textOrSet: string): GlyphCheckResult;
/** Split a CSS/SVG font-family list into trimmed, unquoted candidate names in fallback order. */
export declare function parseFontFamilyList(familyName: string): string[];
/** Find the first installed font face matching any comma-separated fallback family (case-insensitive). */
export declare function findFontFamily(fonts: FontFaceRecord[], familyName: string): FontFaceRecord | undefined;
export type { FontFormat };
//# sourceMappingURL=fonts-cmap.d.ts.map