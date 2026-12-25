import type { DoctorDeps, DoctorItem } from "./doctor-types.js";
export { isSupportedNodeVersion, parseFfmpegVersion, parseGimpVersion, parseHyperframesVersion, parseInkscapeVersion, parseKritaVersion, parseNodeVersion, parseVersionParts, type VersionParts, } from "./doctor-probe-helper.js";
export { probeEdgeTts, probeRealesrgan, probeRembg, probeYtDlp } from "./doctor-local-tools.js";
export declare const HYPERFRAMES_ALLOWED_SKILLS: readonly ["hyperframes", "hyperframes-cli", "hyperframes-registry", "style-sampling"];
export declare const HYPERFRAMES_CONFLICTING_SKILLS: readonly ["media-use", "reverse-any-video"];
/** Probes Inkscape (requires 1.4+). */
export declare function probeInkscape(deps: DoctorDeps): Promise<DoctorItem>;
/** Probes GIMP 3.x and flags GIMP 2.x as unsupported. */
export declare function probeGimp(deps: DoctorDeps): Promise<DoctorItem>;
/** Probes Krita and accepts 5.x and newer. */
export declare function probeKrita(deps: DoctorDeps): Promise<DoctorItem>;
/** Probes FFmpeg and ffprobe together; both are required. */
export declare function probeFfmpeg(deps: DoctorDeps): Promise<DoctorItem>;
/** Probes Node.js and requires >= 22.19 for HyperFrames. */
export declare function probeNode(deps: DoctorDeps): Promise<DoctorItem>;
/** Probes the upstream HyperFrames CLI. */
export declare function probeHyperframes(deps: DoctorDeps): Promise<DoctorItem>;
/** Returns deduplicated OpenCode/agents skill root directories inspected for HyperFrames skills. */
export declare function hyperframesSkillRoots(deps: DoctorDeps): string[];
/** Recursively removes only exact conflicting HyperFrames skill subdirectories inside known skill roots. */
export declare function pruneHyperframesConflictingSkills(deps: DoctorDeps): string[];
/** Scans OpenCode and agents skill roots for exact allowed HyperFrames skills and conflicting upstream skills. */
export declare function probeHyperframesSkills(deps: DoctorDeps): Promise<DoctorItem>;
/** Runs every application/CLI probe. */
export declare function probeApps(deps: DoctorDeps): Promise<DoctorItem[]>;
//# sourceMappingURL=doctor-probes-apps.d.ts.map