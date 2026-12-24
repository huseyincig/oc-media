import type { FontFaceRecord, FontFormat } from "./types.js";
export declare const MAX_FONT_BYTES: number;
declare function formatFromExtension(filePath: string): FontFormat;
/** Parse a TrueType/OpenType/TTC face into family metadata and `cmap` ranges. */
export declare function parseFontBuffer(buffer: Buffer | Uint8Array, filePath: string, faceIndex?: number): FontFaceRecord;
export declare function parseFontFaces(buffer: Buffer | Uint8Array, filePath: string): FontFaceRecord[];
/** Parse all faces of a font file via targeted header/table slice reads (no full-file load). */
export declare function parseFontFileFaces(filePath: string): FontFaceRecord[];
export { formatFromExtension };
//# sourceMappingURL=fonts-cmap-parse.d.ts.map