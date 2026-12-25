/** Zero-dependency TTF/OTF name + Unicode cmap inspector for universal glyph verification. */
export interface ParsedFontInfo {
    valid: boolean;
    format: "ttf" | "otf" | "unknown";
    family?: string;
    subfamily?: string;
    fullName?: string;
    weight: number;
    weightRange?: {
        min: number;
        max: number;
    };
    italic: boolean;
    codePoints: Set<number>;
    glyphCount: number;
}
export interface TextGlyphCoverage {
    complete: boolean;
    checkedCount: number;
    missing: string[];
    missingCodePoints: string[];
}
/** Validates SFNT magic bytes and extracts font family metadata + Unicode cmap coverage. */
export declare function inspectFontBuffer(buf: Buffer): ParsedFontInfo;
/** Checks whether every non-whitespace Unicode character in `text` exists in `codePoints`. */
export declare function checkTextGlyphs(codePoints: Set<number>, text: string): TextGlyphCoverage;
/** Infers required Fontsource/Google Fonts subsets from any arbitrary sample text. */
export declare function detectRequiredSubsets(text: string): string[];
//# sourceMappingURL=fonts-cmap.d.ts.map