import type { DoctorDeps, DoctorItem, DoctorReport, DoctorScope } from "./doctor-types.js";
export { detectMakeMyClipConfig, inspectOpenCodeConfig, isProjectConfigPath, opencodeConfigCandidates, probeOpenCodeConfig, selectOpenCodeConfigPath, } from "./doctor-opencode-config.js";
export type { OpenCodeConfigFindings } from "./doctor-opencode-config.js";
export { probeHyperframes } from "./doctor-probes-apps.js";
export { probeEdgeTts } from "./doctor-local-tools.js";
export { distNeedsRebuild, probeRepoUpdate, staleWorkspacePackages } from "./doctor-repo-probe.js";
export { probeMakeMyClip, probeMakeMyClipSkills, probeScenedetect, probeWhisperCpp, probeWhisperModel } from "./doctor-video-tools.js";
export interface DoctorMcpEntry {
    name: string;
    status: string;
    error?: string;
}
/** Normalizes `ctx.mcp.list()` output from verified `{data:[]}` and defensive map/array shapes. */
export declare function normalizeMcpEntries(raw: unknown): DoctorMcpEntry[];
/** Probes live `ctx.mcp.list()` status for the four oc-studio MCP servers. */
export declare function probeOpenCodeMcp(deps: DoctorDeps): Promise<DoctorItem>;
/** Validates `oc-studio.json` files and surfaces loader-compatible warnings. */
export declare function probeOcStudioConfig(deps: DoctorDeps): DoctorItem;
export interface ProbeEnvironmentContext {
    makeMyClip?: DoctorItem;
    makeMyClipSkills?: DoctorItem;
}
/** Runs environment/configuration probes in deterministic order. */
export declare function probeEnvironment(deps: DoctorDeps, scope?: DoctorScope, context?: ProbeEnvironmentContext): Promise<DoctorItem[]>;
/** Runs all doctor probes and builds the normalized report consumed by tools and `/oc-doctor`. */
export declare function runDoctor(deps: DoctorDeps, options?: {
    scope?: DoctorScope;
    section?: "all" | "hardware";
}): Promise<DoctorReport>;
//# sourceMappingURL=doctor-probes-env.d.ts.map