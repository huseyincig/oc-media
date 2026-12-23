/** Automated Art Director and multilingual design audit: structure, glyph coverage, German Komposita, safe zones, overlap, WCAG 2.1 contrast and summary. */
import type { AuditReport, BoundingBox, CanvasPresetName, GlyphCheckResult, NamedGlyphSet } from "./types.js";
export type AuditBoxesInput = Record<string, BoundingBox> | Map<string, BoundingBox> | Array<{
    id: string;
} & BoundingBox>;
export interface AuditSvgOptions {
    svgXml: string;
    boxes?: AuditBoxesInput;
    preset?: CanvasPresetName | string;
    glyphSet?: NamedGlyphSet;
    checkGlyphs?: (family: string, text: string) => GlyphCheckResult | undefined;
    filePath?: string;
    safeMarginPx?: number;
}
export interface SummaryLayer {
    id: string;
    label: string;
    locked: boolean;
    hidden: boolean;
    childCount: number;
}
export interface SummaryText {
    id?: string;
    text: string;
    fontFamily?: string;
    fontWeight?: string | number;
    fontSize?: number;
    fill?: string;
    x?: number;
    y?: number;
}
export interface DocumentSummary {
    width: number;
    height: number;
    viewBox: string;
    layers: SummaryLayer[];
    elementCount: number;
    counts: Record<string, number>;
    elementCounts: Record<string, number>;
    palette: string[];
    paletteColors: string[];
    fonts: string[];
    fontFamilies: string[];
    texts: SummaryText[];
    textEntries: SummaryText[];
}
/** WCAG 2.1 contrast ratio between two hex colors (returns 1 for invalid input). */
export declare function computeContrastRatio(fgHex: string, bgHex: string): number;
/** Audit an SVG document for structure, multilingual type, layout, contrast and missing fonts. */
export declare function auditSvgDocument(options: AuditSvgOptions): AuditReport;
/** Extract layers, counts, palette, declared fonts and text entries for `doc_inspect`. */
export declare function extractDocumentSummary(svgXml: string): DocumentSummary;
//# sourceMappingURL=svg-audit.d.ts.map