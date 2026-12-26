import { KNOWN_VIDEO_ENCODERS } from "../hardware-config.js";
import type { HardwareConfig, HardwareTier, KnownVideoEncoder } from "../hardware-config.js";

export type GpuVendor = "nvidia" | "amd" | "intel" | "apple" | "other";

export interface GpuInfo {
  name: string;
  vendor: GpuVendor;
  /** Dedicated memory; null when unknown or unified. */
  vramMiB: number | null;
}

/** Outcome of encoding one real frame, with the exact arguments that were used. */
export interface EncoderCheck {
  name: KnownVideoEncoder;
  codec: "h264" | "hevc" | "av1";
  hardware: boolean;
  verified: boolean;
  status: "verified" | "failed" | "timeout";
  ffmpegInputArgs: string[];
  ffmpegVideoArgs: string[];
}

export interface HardwareFacts {
  platform: NodeJS.Platform;
  cpuModel: string;
  threads: number;
  totalMemMiB: number;
  gpus: GpuInfo[];
  encoders: EncoderCheck[];
  warnings: string[];
}

export interface HardwareReport extends HardwareFacts {
  tier: HardwareTier;
  tierSource: "auto" | "config";
  unifiedMemory: boolean;
  recommendations: {
    videoEncoder: Omit<EncoderCheck, "codec" | "status">;
    realesrganTileSize: number;
    maxHeavyConcurrentJobs: number;
    whisperThreads: number;
    hyperframesConcurrency: number;
  };
  notes: string[];
}

interface EncoderSpec {
  codec: EncoderCheck["codec"];
  hardware: boolean;
  inputArgs: readonly string[];
  videoArgs: readonly string[];
}

const spec = (
  codec: EncoderSpec["codec"],
  videoArgs: string,
  hardware = true,
): EncoderSpec => ({ codec, hardware, inputArgs: [], videoArgs: videoArgs.split(" ") });

/** VAAPI input arguments are added by the prober, which knows the render node. */
export const ENCODER_TABLE: Readonly<Record<KnownVideoEncoder, EncoderSpec>> = {
  h264_nvenc: spec("h264", "-c:v h264_nvenc -preset p5 -cq 21 -b:v 0 -pix_fmt yuv420p"),
  hevc_nvenc: spec("hevc", "-c:v hevc_nvenc -preset p5 -cq 24 -b:v 0 -pix_fmt yuv420p"),
  av1_nvenc: spec("av1", "-c:v av1_nvenc -preset p5 -cq 30 -b:v 0 -pix_fmt yuv420p"),
  h264_videotoolbox: spec("h264", "-c:v h264_videotoolbox -b:v 8M -pix_fmt yuv420p"),
  hevc_videotoolbox: spec("hevc", "-c:v hevc_videotoolbox -b:v 6M -pix_fmt yuv420p"),
  h264_qsv: spec("h264", "-c:v h264_qsv -preset medium -global_quality 23 -pix_fmt nv12"),
  h264_vaapi: spec("h264", "-vf format=nv12,hwupload -c:v h264_vaapi -qp 23"),
  h264_amf: spec("h264", "-c:v h264_amf -quality quality -rc cqp -qp_i 21 -qp_p 23 -pix_fmt yuv420p"),
  libx264: spec("h264", "-c:v libx264 -preset medium -crf 18 -pix_fmt yuv420p", false),
};

/** Auto-selection order. HEVC/AV1 are reported but never picked: delivery is H.264. */
const H264_HARDWARE: readonly KnownVideoEncoder[] = [
  "h264_nvenc",
  "h264_videotoolbox",
  "h264_qsv",
  "h264_vaapi",
  "h264_amf",
];

const MAX_NAME_CHARS = 80;

function cleanName(value: string): string {
  // `;` separates summary fields; format and bidi characters can disguise them.
  // eslint-disable-next-line no-control-regex
  const unsafe = /[;\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]+/g;
  return value.replace(unsafe, " ").trim().slice(0, MAX_NAME_CHARS);
}

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

const dedicatedVramMiB = (gpus: readonly GpuInfo[]): number =>
  Math.max(0, ...gpus.map((gpu) => (gpu.vendor === "apple" ? 0 : (gpu.vramMiB ?? 0))));

function autoTier(facts: HardwareFacts, unified: boolean): HardwareTier {
  const ram = facts.totalMemMiB;
  if (unified) {
    if (ram < 16_384) return "compact";
    return ram >= 32_768 && facts.threads >= 8 ? "workstation" : "standard";
  }
  const vram = dedicatedVramMiB(facts.gpus);
  if (vram >= 11_776 && ram >= 23_040 && facts.threads >= 8) return "workstation";
  if (vram >= 5_632 && ram >= 15_360) return "standard";
  return "compact";
}

function selectEncoder(
  encoders: readonly EncoderCheck[],
  preferred: string | undefined,
  notes: string[],
): HardwareReport["recommendations"]["videoEncoder"] {
  const verified = (name: string): EncoderCheck | undefined =>
    encoders.find((entry) => entry.name === name && entry.verified);
  let chosen = preferred ? verified(preferred) : undefined;
  if (preferred && !(KNOWN_VIDEO_ENCODERS as readonly string[]).includes(preferred)) {
    notes.push("The preferred encoder is not a supported encoder name; it was ignored.");
  } else if (preferred && !chosen) {
    const seen = encoders.find((entry) => entry.name === preferred);
    const reason = !seen ? "was not probed" : seen.status === "timeout" ? "probe timed out" : "test encode failed";
    notes.push(`Preferred encoder ${preferred} is not usable: ${reason}.`);
  }
  chosen ??= H264_HARDWARE.map(verified).find((entry) => entry !== undefined);
  chosen ??= encoders.find((entry) => entry.name === "libx264");
  if (chosen?.name === "h264_vaapi") {
    notes.push("h264_vaapi: append format=nv12,hwupload to the end of your existing -vf chain; do not pass -vf twice.");
  }
  const fallback = ENCODER_TABLE.libx264;
  return {
    name: chosen?.name ?? "libx264",
    hardware: chosen?.hardware ?? false,
    verified: chosen?.verified ?? false,
    ffmpegInputArgs: [...(chosen?.ffmpegInputArgs ?? fallback.inputArgs)],
    ffmpegVideoArgs: [...(chosen?.ffmpegVideoArgs ?? fallback.videoArgs)],
  };
}

/** Turns probed facts plus user overrides into tier and recommendations. Pure. */
export function buildHardwareReport(facts: HardwareFacts, config: HardwareConfig = {}): HardwareReport {
  const cpuModel = cleanName(facts.cpuModel);
  const gpus = facts.gpus.map((gpu) => ({ ...gpu, name: cleanName(gpu.name) }));
  const unified = gpus.some((gpu) => gpu.vendor === "apple") || cpuModel.startsWith("Apple");
  const forced = config.profile && config.profile !== "auto" ? config.profile : undefined;
  const tier = forced ?? autoTier(facts, unified);
  const byTier = <T>(compact: T, standard: T, workstation: T): T =>
    tier === "compact" ? compact : tier === "standard" ? standard : workstation;
  const compactTile = dedicatedVramMiB(gpus) >= 3_584 ? 200 : 128;
  const notes: string[] = [];
  return {
    ...facts,
    cpuModel,
    gpus,
    tier,
    tierSource: forced ? "config" : "auto",
    unifiedMemory: unified,
    recommendations: {
      videoEncoder: selectEncoder(facts.encoders, config.preferredVideoEncoder, notes),
      realesrganTileSize: config.realesrganTileSize ?? byTier(compactTile, 400, 0),
      maxHeavyConcurrentJobs: config.maxHeavyConcurrentJobs ?? byTier(1, 2, 3),
      whisperThreads: config.whisperThreads ?? clamp(Math.floor(facts.threads / 2), 1, byTier(4, 8, 8)),
      hyperframesConcurrency:
        config.hyperframesConcurrency ?? clamp(Math.floor(facts.threads / 4), 1, byTier(1, 2, 4)),
    },
    notes,
  };
}

const gib = (mib: number): string => `${(mib / 1024).toFixed(1)} GiB`;

/** One deterministic line that carries everything an agent needs to encode and upscale. */
export function formatHardwareSummary(report: HardwareReport): string {
  const { recommendations: use } = report;
  const encoder = use.videoEncoder;
  const gpus = report.gpus
    .map((gpu) => `${gpu.name} ${gpu.vramMiB === null ? (report.unifiedMemory ? "unified" : "VRAM unknown") : gib(gpu.vramMiB)}`)
    .join(" + ");
  const input = encoder.ffmpegInputArgs.length > 0 ? `before -i: ${encoder.ffmpegInputArgs.join(" ")}; ` : "";
  return [
    `tier=${report.tier} (${report.tierSource})`,
    `CPU ${report.cpuModel} x${report.threads}`,
    `RAM ${gib(report.totalMemMiB)}`,
    `GPU ${gpus || "none detected"}`,
    `encoder ${encoder.name} (${encoder.verified ? "verified" : "unverified"}) ${input}video args: ${encoder.ffmpegVideoArgs.join(" ")}`,
    `realesrgan -t ${use.realesrganTileSize}`,
    `heavy jobs ${use.maxHeavyConcurrentJobs}`,
    `whisper threads ${use.whisperThreads}`,
    `hyperframes concurrency ${use.hyperframesConcurrency}`,
  ].join("; ");
}
