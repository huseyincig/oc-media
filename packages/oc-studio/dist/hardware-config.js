import { mergeClampedNumbers } from "./runtime-config.js";
/** The only FFmpeg encoder names that may ever be configured or probed. */
export const KNOWN_VIDEO_ENCODERS = [
    "h264_nvenc",
    "hevc_nvenc",
    "av1_nvenc",
    "h264_videotoolbox",
    "hevc_videotoolbox",
    "h264_qsv",
    "h264_vaapi",
    "h264_amf",
    "libx264",
];
const CONCURRENCY_LIMITS = {
    maxHeavyConcurrentJobs: [1, 8],
    whisperThreads: [1, 32],
    hyperframesConcurrency: [1, 8],
};
const PROFILES = ["auto", "compact", "standard", "workstation"];
const isTileSize = (value) => typeof value === "number" && Number.isInteger(value) && (value === 0 || (value >= 32 && value <= 1024));
/** Merges one raw layer onto `base` per field; an invalid field warns and keeps the previous value. */
export function normalizeHardwareConfig(raw, base = {}, warnings, label = "global.hardware") {
    const next = { ...base };
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
        if (raw !== undefined)
            warnings?.push(`Ignoring invalid ${label} because it is not an object.`);
        return next;
    }
    const record = raw;
    const reject = (field) => {
        warnings?.push(`Ignoring invalid ${label}.${field}; preserving previous setting.`);
    };
    if (record.profile !== undefined) {
        if (typeof record.profile === "string" && PROFILES.includes(record.profile)) {
            next.profile = record.profile;
        }
        else
            reject("profile");
    }
    if (record.preferredVideoEncoder !== undefined) {
        const encoder = record.preferredVideoEncoder;
        if (typeof encoder === "string" && KNOWN_VIDEO_ENCODERS.includes(encoder)) {
            next.preferredVideoEncoder = encoder;
        }
        else
            reject("preferredVideoEncoder");
    }
    if (record.realesrganTileSize !== undefined) {
        if (isTileSize(record.realesrganTileSize))
            next.realesrganTileSize = record.realesrganTileSize;
        else
            reject("realesrganTileSize");
    }
    mergeClampedNumbers(record, next, CONCURRENCY_LIMITS, "hardware", warnings);
    return next;
}
//# sourceMappingURL=hardware-config.js.map