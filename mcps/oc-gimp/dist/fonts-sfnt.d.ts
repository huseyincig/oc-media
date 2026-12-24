import type { CmapRange, FontFaceRecord, FontFormat } from "./types.js";
export declare const MAX_FONT_BYTES: number;
export declare const MAX_TABLE_SLICE_BYTES: Record<string, number>;
export declare function mergeRanges(input: CmapRange[]): CmapRange[];
export interface FaceData {
    family: string;
    subfamily: string;
    fullName: string;
    postScriptName: string;
    glyphCount: number;
    ranges: CmapRange[];
}
/** Parse `name`, `maxp` and `cmap` table slices that are already located in memory. */
export declare function parseFaceTables(tables: ReadonlyMap<string, Uint8Array>): FaceData;
export declare function formatFromExtension(filePath: string): FontFormat;
/** Parse a TrueType/OpenType/TTC face into family metadata and `cmap` ranges. */
export declare function parseFontBuffer(buffer: Buffer | Uint8Array, filePath: string, faceIndex?: number): FontFaceRecord;
export declare function parseFontFaces(buffer: Buffer | Uint8Array, filePath: string): FontFaceRecord[];
//# sourceMappingURL=fonts-sfnt.d.ts.map