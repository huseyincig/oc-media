/** Core shared types and constants for the zero-dependency `oc-gimp` MCP server. */
export const MAX_DIM = 16384;
export const GIMP_CANVAS_PRESETS = {
    ig_post_4x5: { name: "ig_post_4x5", label: "Instagram Feed 4:5", width: 1080, height: 1350, dpi: 144, safeMarginPx: 54 },
    ig_square_1x1: { name: "ig_square_1x1", label: "Instagram Square 1:1", width: 1080, height: 1080, dpi: 144, safeMarginPx: 54 },
    ig_story_9x16: {
        name: "ig_story_9x16", label: "Instagram Story / Reels 9:16", width: 1080, height: 1920, dpi: 144, safeMarginPx: 54,
        storySafeZone: { top: 250, bottom: 380, right: 140, left: 54 },
    },
    facebook_feed_ad: { name: "facebook_feed_ad", label: "Facebook Feed Ad", width: 1200, height: 628, dpi: 144, safeMarginPx: 60 },
    youtube_thumb: { name: "youtube_thumb", label: "YouTube Thumbnail 16:9", width: 1280, height: 720, dpi: 144, safeMarginPx: 64 },
    a4_print_300dpi: { name: "a4_print_300dpi", label: "A4 Print 300 DPI", width: 2480, height: 3508, dpi: 300, safeMarginPx: 118 },
    hd_16x9: { name: "hd_16x9", label: "Full HD 16:9", width: 1920, height: 1080, dpi: 144, safeMarginPx: 96 },
};
export const PRESET_ALIASES = {
    fb_ad: "facebook_feed_ad",
    a4_portrait: "a4_print_300dpi",
    a4_print: "a4_print_300dpi",
    story: "ig_story_9x16",
    reels: "ig_story_9x16",
    square: "ig_square_1x1",
    ig_post_1x1: "ig_square_1x1",
};
//# sourceMappingURL=types.js.map