import type { PixabayImageHit, PixabayVideoHit } from "./client.js";
export declare const IMAGE_SIZE_FIELDS: {
    readonly preview: "previewURL";
    readonly web: "webformatURL";
    readonly large: "largeImageURL";
    readonly fullhd: "fullHDURL";
    readonly original: "imageURL";
    readonly vector: "vectorURL";
};
export type ImageSize = keyof typeof IMAGE_SIZE_FIELDS;
export declare const VIDEO_SIZES: readonly ["large", "medium", "small", "tiny"];
export type VideoSize = (typeof VIDEO_SIZES)[number];
export interface SlimImage {
    id: number;
    tags: string[];
    width: number;
    height: number;
    preview_url: string;
    web_url: string;
    by: string;
    page_url: string;
    available_sizes: ImageSize[];
    attribution: string;
}
export interface VideoRenditionSummary {
    width: number;
    height: number;
    size_bytes: number;
}
export interface SlimVideo {
    id: number;
    tags: string[];
    duration_seconds: number;
    thumbnail_url: string | null;
    renditions: Partial<Record<VideoSize, VideoRenditionSummary>>;
    by: string;
    page_url: string;
    attribution: string;
}
/** Credit line suitable for compact listings and manifests. */
export declare function attribution(hit: {
    user: string;
}): string;
/** Full attribution notice including the source page URL. */
export declare function attributionNotice(hit: {
    user: string;
    pageURL: string;
}): string;
/** Split comma-separated tags into a trimmed array, optionally capped at the default limit. */
export declare function parseTags(raw: unknown, fullTags?: boolean): string[];
export declare function availableImageSizes(hit: PixabayImageHit): ImageSize[];
export declare function slimImage(hit: PixabayImageHit, fullTags?: boolean): SlimImage;
export declare function slimVideo(hit: PixabayVideoHit, fullTags?: boolean): SlimVideo;
//# sourceMappingURL=projections.d.ts.map