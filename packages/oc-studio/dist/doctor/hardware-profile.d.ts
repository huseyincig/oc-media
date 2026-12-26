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
/** VAAPI input arguments are added by the prober, which knows the render node. */
export declare const ENCODER_TABLE: Readonly<Record<KnownVideoEncoder, EncoderSpec>>;
/** Turns probed facts plus user overrides into tier and recommendations. Pure. */
export declare function buildHardwareReport(facts: HardwareFacts, config?: HardwareConfig): HardwareReport;
/** One deterministic line that carries everything an agent needs to encode and upscale. */
export declare function formatHardwareSummary(report: HardwareReport): string;
export {};
//# sourceMappingURL=hardware-profile.d.ts.map