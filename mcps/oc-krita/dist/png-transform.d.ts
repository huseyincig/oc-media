export interface PreviewRegion {
    x: number;
    y: number;
    width: number;
    height: number;
}
/** Crop and/or downscale an 8-bit PNG preview in place when offline extraction is used. */
export declare function transformPngPreview(filePath: string, region: PreviewRegion | undefined, maxDimension: number | undefined): void;
//# sourceMappingURL=png-transform.d.ts.map