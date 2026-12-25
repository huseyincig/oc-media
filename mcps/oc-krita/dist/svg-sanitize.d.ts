/** SVG sanitization and strict href/src URI allowlisting for Krita `addShapesFromSvg`. */
export declare const MAX_SVG_DATA_URI_CHARS: number;
/** Only `#fragment` references or capped raster `data:image/*` URIs are allowed. */
export declare function isAllowedSvgReference(value: string): boolean;
/**
 * Sanitize SVG markup for Krita `addShapesFromSvg` by stripping active content and unsafe URIs.
 * Scans tag by tag, so quotes in text content can never hide a following tag.
 */
export declare function sanitizeKritaSvg(svg: string): string;
//# sourceMappingURL=svg-sanitize.d.ts.map