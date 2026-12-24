/** Core shared types and constants for the zero-dependency `oc-krita` MCP server. */
export const KRITA_CANVAS_PRESETS = {
    ig_post_4x5: { name: "ig_post_4x5", label: "Instagram Feed 4:5", width: 1080, height: 1350, dpi: 144, colorModel: "RGBA", colorDepth: "U8", safeMarginPx: 54 },
    ig_square_1x1: { name: "ig_square_1x1", label: "Instagram Square 1:1", width: 1080, height: 1080, dpi: 144, colorModel: "RGBA", colorDepth: "U8", safeMarginPx: 54 },
    ig_story_9x16: {
        name: "ig_story_9x16", label: "Instagram Story / Reels 9:16", width: 1080, height: 1920, dpi: 144, colorModel: "RGBA", colorDepth: "U8", safeMarginPx: 54,
        storySafeZone: { top: 250, bottom: 380, right: 140, left: 54 },
    },
    hd_16x9: { name: "hd_16x9", label: "Full HD Illustration 16:9", width: 1920, height: 1080, dpi: 144, colorModel: "RGBA", colorDepth: "U8", safeMarginPx: 96 },
    concept_landscape_4k: { name: "concept_landscape_4k", label: "Concept Art 4K 16:9", width: 3840, height: 2160, dpi: 300, colorModel: "RGBA", colorDepth: "U16", safeMarginPx: 128 },
    print_a4_300dpi: { name: "print_a4_300dpi", label: "A4 Print Illustration 300 DPI", width: 2480, height: 3508, dpi: 300, colorModel: "RGBA", colorDepth: "U16", safeMarginPx: 118 },
    anim_1080p_12fps: { name: "anim_1080p_12fps", label: "2D Animation 1080p 12fps", width: 1920, height: 1080, dpi: 72, colorModel: "RGBA", colorDepth: "U8", fps: 12, safeMarginPx: 64 },
};
export const KRITA_PRESET_ALIASES = {
    story: "ig_story_9x16",
    reels: "ig_story_9x16",
    square: "ig_square_1x1",
    ig_post_1x1: "ig_square_1x1",
    a4_print: "print_a4_300dpi",
    animation_12fps: "anim_1080p_12fps",
    concept_4k: "concept_landscape_4k",
};
//# sourceMappingURL=types.js.map