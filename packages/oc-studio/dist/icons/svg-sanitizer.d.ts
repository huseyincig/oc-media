/** Strict Lucide SVG sanitizer. Import-free so the infographic worker can load it on its own. */
export declare const LUCIDE_STATIC_VERSION = "1.96.0";
export declare const LUCIDE_LICENSE_COMMENT = "<!-- @license lucide-static v1.96.0 - ISC -->";
export declare const MAX_ICON_SVG_BYTES: number;
/**
 * Validates one Lucide SVG against an element/attribute allowlist and returns it
 * with the pinned license comment. Anything outside the allowlist is rejected.
 */
export declare function sanitizeLucideSvg(input: string | Buffer): string;
//# sourceMappingURL=svg-sanitizer.d.ts.map