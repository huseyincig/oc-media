import { mergeClampedNumbers } from "./runtime-config.js";
import type { NumericLimits } from "./runtime-config.js";

/** Hardware capability class that drives local render and upscale defaults. */
export type HardwareTier = "compact" | "standard" | "workstation";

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
] as const;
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

const CONCURRENCY_LIMITS: NumericLimits<
  Pick<HardwareConfig, "maxHeavyConcurrentJobs" | "whisperThreads" | "hyperframesConcurrency">
> = {
  maxHeavyConcurrentJobs: [1, 8],
  whisperThreads: [1, 32],
  hyperframesConcurrency: [1, 8],
};

const PROFILES: readonly string[] = ["auto", "compact", "standard", "workstation"];

const isTileSize = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value) && (value === 0 || (value >= 32 && value <= 1024));

/** Merges one raw layer onto `base` per field; an invalid field warns and keeps the previous value. */
export function normalizeHardwareConfig(
  raw: unknown,
  base: HardwareConfig = {},
  warnings?: string[],
  label = "global.hardware",
): HardwareConfig {
  const next: HardwareConfig = { ...base };
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    if (raw !== undefined) warnings?.push(`Ignoring invalid ${label} because it is not an object.`);
    return next;
  }
  const record = raw as Record<string, unknown>;
  const reject = (field: string): void => {
    warnings?.push(`Ignoring invalid ${label}.${field}; preserving previous setting.`);
  };
  if (record.profile !== undefined) {
    if (typeof record.profile === "string" && PROFILES.includes(record.profile)) {
      next.profile = record.profile as NonNullable<HardwareConfig["profile"]>;
    } else reject("profile");
  }
  if (record.preferredVideoEncoder !== undefined) {
    const encoder = record.preferredVideoEncoder;
    if (typeof encoder === "string" && (KNOWN_VIDEO_ENCODERS as readonly string[]).includes(encoder)) {
      next.preferredVideoEncoder = encoder;
    } else reject("preferredVideoEncoder");
  }
  if (record.realesrganTileSize !== undefined) {
    if (isTileSize(record.realesrganTileSize)) next.realesrganTileSize = record.realesrganTileSize;
    else reject("realesrganTileSize");
  }
  mergeClampedNumbers(record, next, CONCURRENCY_LIMITS, "hardware", warnings);
  return next;
}
