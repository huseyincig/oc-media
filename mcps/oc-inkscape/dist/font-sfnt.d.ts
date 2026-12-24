import type { FontFileRecord } from "./types.js";
export declare const MAX_FONT_BYTES: number;
export declare const MAX_CMAP_RANGES = 65536;
/** Parse a TrueType/OpenType/TTC buffer into family metadata and `cmap` ranges. */
export declare function parseFontBuffer(buffer: Buffer | Uint8Array, filePath: string): FontFileRecord;
/** Parse a font file reading only SFNT/TTC headers, directories, full name/cmap tables and maxp headers. */
export declare function parseFontFile(filePath: string): FontFileRecord;
//# sourceMappingURL=font-sfnt.d.ts.map