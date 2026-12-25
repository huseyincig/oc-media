import type { MakeMyClipPatchOptions, OpenCodeMcpServerName } from "./doctor-config-patch.js";
import type { DoctorDeps, DoctorItem, DoctorScope } from "./doctor-types.js";
export declare function isProjectConfigPathConfined(deps: DoctorDeps, candidatePath: string): boolean;
export interface OpenCodeInspectionOptions {
    makeMyClipInstalled?: boolean;
    makeMyClipSkillDir?: string;
    makeMyClip?: MakeMyClipPatchOptions;
    ffmpegPath?: string;
    whisperPath?: string;
    whisperModelPath?: string;
    workspaceDir?: string;
}
export interface OpenCodeConfigFindings {
    files: string[];
    configExists: boolean;
    pluginFound: boolean;
    missingServers: Array<OpenCodeMcpServerName | "makemyclip-editor">;
    disabledServers: string[];
    legacyEnabled: Array<{
        server: string;
        file: string;
    }>;
    legacyTopLevel: Array<{
        server: string;
        file: string;
    }>;
    missingSkills: string[];
    staleManaged: string[];
    errors: string[];
    patchPath: string;
    makeMyClipInstalled: boolean;
    missingMakeMyClip: string[];
    missingMakeMyClipServers: string[];
    missingMakeMyClipSkills: string[];
    makeMyClipEnvIssues: string[];
    ok: boolean;
}
/** Lists project/global opencode.json(c) candidates in stable order for the chosen scope. */
export declare function opencodeConfigCandidates(deps: DoctorDeps, scope: DoctorScope): {
    project: string[];
    global: string[];
};
/** True when the selected config path is one of the project-local config candidates. */
export declare function isProjectConfigPath(deps: DoctorDeps, candidatePath: string): boolean;
/** Selects the file `opencode-config` patches: existing project, else existing global, else project default. */
export declare function selectOpenCodeConfigPath(deps: DoctorDeps, scope: DoctorScope): string;
/** Inspects OpenCode V2 config files for plugin, MCP servers, skills, and legacy V1 keys. */
export declare function inspectOpenCodeConfig(deps: DoctorDeps, scope?: DoctorScope, options?: OpenCodeInspectionOptions): OpenCodeConfigFindings;
/** Resolves the parent skills root directory for a discovered `<skill>/SKILL.md` file. */
export declare function makeMyClipSkillRootDir(platform: NodeJS.Platform, skillPath: string): string;
/** Detects installed MakeMyClip plus system FFmpeg/central Whisper paths for opencode-config patching. */
export declare function detectMakeMyClipConfig(deps: DoctorDeps, isProjectConfigOrOptions?: boolean | {
    isProjectConfig?: boolean;
}): Promise<MakeMyClipPatchOptions | undefined>;
/** Builds the `opencode-config` doctor item from config findings. */
export declare function probeOpenCodeConfig(deps: DoctorDeps, scope?: DoctorScope, options?: OpenCodeInspectionOptions): DoctorItem;
//# sourceMappingURL=doctor-opencode-config.d.ts.map