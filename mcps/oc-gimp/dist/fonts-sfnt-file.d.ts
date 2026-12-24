import type { FontFaceRecord } from "./types.js";
/**
 * Parse a font file by reading only TTC/SFNT headers, table directories and name/maxp/cmap slices.
 * Single-face SFNT files are capped at MAX_FONT_BYTES to match the buffer parser. TTC collections
 * may legitimately exceed that (e.g. macOS PingFang/Apple Color Emoji), so they are bounded by
 * face count, table-record count and per-table name/cmap/maxp scan limits instead.
 */
export declare function parseFontFileFaces(filePath: string): FontFaceRecord[];
//# sourceMappingURL=fonts-sfnt-file.d.ts.map