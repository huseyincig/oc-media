/**
 * Pure Node.js PNG inspection (`node:zlib`) and non-destructive preview guide
 * overlay builder. Scans 8-bit gray/gray-alpha/RGB/RGBA PNGs, unfilters all
 * five scanline filters and reports blankness plus near-white pixel ratio.
 */
import type { BoxRect, CanvasPresetName, PngInspection } from "./types.js";
export declare const PNG_SIGNATURE: readonly [137, 80, 78, 71, 13, 10, 26, 10];
export declare const NEAR_WHITE_THRESHOLD = 242;
export declare const NEAR_WHITE_RATIO_THRESHOLD = 0.95;
export declare const PREVIEW_GUIDES_GROUP_ID = "__oc_preview_guides";
/** Inspect an in-memory PNG buffer for dimensions, blankness and near-white ratio. */
export declare function inspectPngBuffer(buffer: Buffer | Uint8Array): PngInspection;
/** Inspect a PNG file on disk. */
export declare function inspectPngFile(filePath: string): PngInspection;
export interface PreviewOverlayOptions {
    grid?: boolean;
    minorGrid?: boolean;
    majorStep?: number;
    minorStep?: number;
    gridStep?: number;
    gridSpacing?: number;
    safeZone?: boolean | CanvasPresetName | null;
    preset?: CanvasPresetName;
    safeMarginRatio?: number;
    gridColor?: string;
    minorColor?: string;
    safeZoneColor?: string;
    labelColor?: string;
    fontSize?: number;
}
/**
 * Build a non-destructive `<g id="__oc_preview_guides">` overlay for a
 * temporary preview SVG copy. Supports labeled major/minor grid lines and
 * social safe zones (`ig_story_9x16` UI zones; 5% margin presets).
 */
export declare function buildPreviewOverlaySvg(width: number, height: number, viewBox: BoxRect | string, options?: PreviewOverlayOptions): string;
//# sourceMappingURL=png-inspect.d.ts.map