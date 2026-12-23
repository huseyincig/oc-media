/**
 * Pure Node.js PNG inspection (`node:zlib`). Scans 8-bit gray/gray-alpha/RGB/RGBA
 * PNGs, unfilters all five scanline filters and reports blankness, transparency,
 * highlight/shadow clipping and mean luma with decompression bomb protection.
 */
import type { PngInspectionResult } from "./types.js";
export declare const PNG_SIGNATURE: readonly [137, 80, 78, 71, 13, 10, 26, 10];
export declare const MAX_WIDTH = 16384;
export declare const MAX_HEIGHT = 16384;
export declare const MAX_PIXELS = 64000000;
export declare const NEAR_WHITE_THRESHOLD = 242;
export declare const NEAR_WHITE_RATIO_THRESHOLD = 0.95;
/** Inspect an in-memory PNG buffer for dimensions, blankness, clipping and luma. */
export declare function inspectPngBuffer(buffer: Buffer | Uint8Array): PngInspectionResult;
/** Inspect a PNG file on disk. */
export declare function inspectPngFile(filePath: string): PngInspectionResult;
//# sourceMappingURL=png-inspect.d.ts.map