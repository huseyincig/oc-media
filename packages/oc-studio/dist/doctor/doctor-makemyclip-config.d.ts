export interface MakeMyClipPatchOptions {
    command?: string[];
    workspaceDir?: string;
    ffmpegPath?: string;
    whisperPath?: string;
    whisperModelPath?: string;
    skillDir?: string;
    existsSync?: (candidatePath: string) => boolean;
}
/** Builds non-empty MAKEMYCLIP_* env variables from resolved system paths. */
export declare function resolvedMakeMyClipEnv(options: MakeMyClipPatchOptions): Record<string, string>;
/** Additively upserts mcp.servers["makemyclip-editor"], preserving user-customized fields. */
export declare function patchMakeMyClipConfigText(input: string, options: MakeMyClipPatchOptions, warnings: string[]): string;
//# sourceMappingURL=doctor-makemyclip-config.d.ts.map