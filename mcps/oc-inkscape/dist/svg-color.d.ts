/** CSS/SVG color parsing and WCAG 2.1 contrast helpers for automated audits. */
export interface Rgba {
    r: number;
    g: number;
    b: number;
    a: number;
}
export declare function parseColor(value: string | undefined): Rgba | null;
/** WCAG 2.1 contrast ratio between two hex colors (returns 1 for invalid input). */
export declare function computeContrastRatio(fgHex: string, bgHex: string): number;
//# sourceMappingURL=svg-color.d.ts.map