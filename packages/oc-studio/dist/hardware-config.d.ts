/** Hardware capability class that drives local render and upscale defaults. */
export type HardwareTier = "compact" | "standard" | "workstation";
/** The only FFmpeg encoder names that may ever be configured or probed. */
export declare const KNOWN_VIDEO_ENCODERS: readonly ["h264_nvenc", "hevc_nvenc", "av1_nvenc", "h264_videotoolbox", "hevc_videotoolbox", "h264_qsv", "h264_vaapi", "h264_amf", "libx264"];
export type KnownVideoEncoder = (typeof KNOWN_VIDEO_ENCODERS)[number];
/** Optional `global.hardware` overrides. */
export interface HardwareConfig {
    profile?: "auto" | HardwareTier;
    preferredVideoEncoder?: string;
    /** 0 lets Real-ESRGAN pick; otherwise 32..1024. */
    realesrganTileSize?: number;
    maxHeavyConcurrentJobs?: number;
    whisperThreads?: number;
    hyperframesConcurrency?: number;
}
/** Merges one raw layer onto `base` per field; an invalid field warns and keeps the previous value. */
export declare function normalizeHardwareConfig(raw: unknown, base?: HardwareConfig, warnings?: string[], label?: string): HardwareConfig;
//# sourceMappingURL=hardware-config.d.ts.map