export interface PreviewRegion {
    x: number;
    y: number;
    width: number;
    height: number;
}
export interface PreviewTransformResult {
    transformed: boolean;
    width: number;
    height: number;
    reason?: string;
}
/** Crop and/or downscale an 8-bit PNG preview in place; report transformed state and actual dimensions. */
export declare function transformPngPreview(filePath: string, region: PreviewRegion | undefined, maxDimension: number | undefined): PreviewTransformResult;
//# sourceMappingURL=png-transform.d.ts.map