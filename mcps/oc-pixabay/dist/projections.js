/** Compact, model-friendly projections of Pixabay API hits and attribution helpers. */
import { DEFAULT_TAG_LIMIT } from "./config.js";
export const IMAGE_SIZE_FIELDS = {
    preview: "previewURL",
    web: "webformatURL",
    large: "largeImageURL",
    fullhd: "fullHDURL",
    original: "imageURL",
    vector: "vectorURL",
};
export const VIDEO_SIZES = ["large", "medium", "small", "tiny"];
/** Credit line suitable for compact listings and manifests. */
export function attribution(hit) {
    return `${hit.user} on Pixabay`;
}
/** Full attribution notice including the source page URL. */
export function attributionNotice(hit) {
    return `Media by ${hit.user} from Pixabay — ${hit.pageURL}`;
}
/** Split comma-separated tags into a trimmed array, optionally capped at the default limit. */
export function parseTags(raw, fullTags = false) {
    let values;
    if (Array.isArray(raw)) {
        values = raw.filter((entry) => typeof entry === "string");
    }
    else if (typeof raw === "string") {
        values = raw.split(",");
    }
    else {
        values = [];
    }
    const cleaned = values.map((entry) => entry.trim()).filter((entry) => entry.length > 0);
    return fullTags ? cleaned : cleaned.slice(0, DEFAULT_TAG_LIMIT);
}
export function availableImageSizes(hit) {
    const sizes = [];
    for (const [size, field] of Object.entries(IMAGE_SIZE_FIELDS)) {
        const value = hit[field];
        if (typeof value === "string" && value.trim() !== "")
            sizes.push(size);
    }
    return sizes;
}
export function slimImage(hit, fullTags = false) {
    return {
        id: hit.id,
        tags: parseTags(hit.tags, fullTags),
        width: hit.imageWidth ?? hit.webformatWidth ?? 0,
        height: hit.imageHeight ?? hit.webformatHeight ?? 0,
        preview_url: hit.previewURL ?? "",
        web_url: hit.webformatURL ?? "",
        by: hit.user,
        page_url: hit.pageURL,
        available_sizes: availableImageSizes(hit),
        attribution: attribution(hit),
    };
}
function pickThumbnail(hit) {
    for (const size of ["medium", "small", "large", "tiny"]) {
        const thumbnail = hit.videos?.[size]?.thumbnail;
        if (typeof thumbnail === "string" && thumbnail.trim() !== "")
            return thumbnail;
    }
    return null;
}
export function slimVideo(hit, fullTags = false) {
    const renditions = {};
    for (const size of VIDEO_SIZES) {
        const rendition = hit.videos?.[size];
        if (!rendition)
            continue;
        renditions[size] = {
            width: rendition.width ?? 0,
            height: rendition.height ?? 0,
            size_bytes: rendition.size ?? 0,
        };
    }
    return {
        id: hit.id,
        tags: parseTags(hit.tags, fullTags),
        duration_seconds: hit.duration ?? 0,
        thumbnail_url: pickThumbnail(hit),
        renditions,
        by: hit.user,
        page_url: hit.pageURL,
        attribution: attribution(hit),
    };
}
//# sourceMappingURL=projections.js.map