import type { CmapRange, FontFaceRecord, FontFormat } from "./types.js";
export declare const MAX_FONT_BYTES: number;
export declare function mergeRanges(input: CmapRange[]): CmapRange[];
export declare function formatFromExtension(filePath: string): FontFormat;
/** Parse a TrueType/OpenType/TTC face into family metadata and `cmap` ranges. */
export declare function parseFontBuffer(buffer: Buffer | Uint8Array, filePath: string, faceIndex?: number): FontFaceRecord;
export declare function parseFontFaces(buffer: Buffer | Uint8Array, filePath: string): FontFaceRecord[];
//# sourceMappingURL=fonts-sfnt.d.ts.map