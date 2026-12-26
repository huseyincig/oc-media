import type { DoctorApplyResult, DoctorDeps, DoctorReport } from "./doctor-types.js";
export declare const OC_DOCTOR_TOOL_NAME = "oc_doctor";
export declare const OC_DOCTOR_APPLY_TOOL_NAME = "oc_doctor_apply";
export declare const OC_DOCTOR_INPUT_SCHEMA: {
    readonly type: "object";
    readonly properties: {
        readonly scope: {
            readonly type: "string";
            readonly enum: readonly ["all", "project", "global"];
            readonly description: "Which OpenCode config scope to inspect: all, project, or global.";
        };
        readonly section: {
            readonly type: "string";
            readonly enum: readonly ["all", "hardware"];
            readonly description: "all (default) runs every check; hardware returns only the local hardware profile.";
        };
    };
    readonly additionalProperties: false;
};
export declare const OC_DOCTOR_OUTPUT_SCHEMA: {
    readonly type: "object";
    readonly properties: {
        readonly ok: {
            readonly type: "boolean";
        };
        readonly platform: {
            readonly type: "string";
        };
        readonly scope: {
            readonly type: "string";
            readonly enum: readonly ["all", "project", "global"];
        };
        readonly workspaceDir: {
            readonly type: "string";
        };
        readonly items: {
            readonly type: "array";
            readonly items: {
                readonly type: "object";
                readonly properties: {
                    readonly id: {
                        readonly type: "string";
                    };
                    readonly target: {
                        readonly type: "string";
                    };
                    readonly title: {
                        readonly type: "string";
                    };
                    readonly status: {
                        readonly type: "string";
                        readonly enum: readonly ["ok", "missing", "outdated", "unsupported", "warning", "error", "skipped"];
                    };
                    readonly summary: {
                        readonly type: "string";
                    };
                    readonly fixable: {
                        readonly type: "boolean";
                    };
                    readonly version: {
                        readonly type: "string";
                    };
                    readonly path: {
                        readonly type: "string";
                    };
                    readonly detail: {
                        readonly type: "string";
                    };
                    readonly hint: {
                        readonly type: "string";
                    };
                    readonly errorCode: {
                        readonly type: "string";
                    };
                    readonly installCommand: {
                        readonly type: "string";
                    };
                };
                readonly required: readonly ["id", "title", "status", "summary", "fixable"];
            };
        };
        readonly missing: {
            readonly type: "array";
            readonly items: {
                readonly type: "string";
            };
        };
        readonly outdated: {
            readonly type: "array";
            readonly items: {
                readonly type: "string";
            };
        };
        readonly warnings: {
            readonly type: "array";
            readonly items: {
                readonly type: "string";
            };
        };
        readonly section: {
            readonly type: "string";
            readonly enum: readonly ["hardware"];
        };
        readonly hardware: {
            readonly type: "object";
            readonly properties: {
                readonly platform: {
                    readonly type: "string";
                };
                readonly tier: {
                    readonly type: "string";
                    readonly enum: readonly ["compact", "standard", "workstation"];
                };
                readonly tierSource: {
                    readonly type: "string";
                    readonly enum: readonly ["auto", "config"];
                };
                readonly unifiedMemory: {
                    readonly type: "boolean";
                };
                readonly cpuModel: {
                    readonly type: "string";
                };
                readonly threads: {
                    readonly type: "number";
                };
                readonly totalMemMiB: {
                    readonly type: "number";
                };
                readonly gpus: {
                    readonly type: "array";
                    readonly items: {
                        readonly type: "object";
                    };
                };
                readonly encoders: {
                    readonly type: "array";
                    readonly items: {
                        readonly type: "object";
                    };
                };
                readonly recommendations: {
                    readonly type: "object";
                    readonly properties: {
                        readonly videoEncoder: {
                            readonly type: "object";
                            readonly properties: {
                                readonly name: {
                                    readonly type: "string";
                                };
                                readonly hardware: {
                                    readonly type: "boolean";
                                };
                                readonly verified: {
                                    readonly type: "boolean";
                                };
                                readonly ffmpegInputArgs: {
                                    readonly type: "array";
                                    readonly items: {
                                        readonly type: "string";
                                    };
                                };
                                readonly ffmpegVideoArgs: {
                                    readonly type: "array";
                                    readonly items: {
                                        readonly type: "string";
                                    };
                                };
                            };
                            readonly required: readonly ["name", "hardware", "verified", "ffmpegInputArgs", "ffmpegVideoArgs"];
                        };
                        readonly realesrganTileSize: {
                            readonly type: "number";
                        };
                        readonly maxHeavyConcurrentJobs: {
                            readonly type: "number";
                        };
                        readonly whisperThreads: {
                            readonly type: "number";
                        };
                        readonly hyperframesConcurrency: {
                            readonly type: "number";
                        };
                    };
                    readonly required: readonly ["videoEncoder", "realesrganTileSize", "maxHeavyConcurrentJobs", "whisperThreads", "hyperframesConcurrency"];
                };
                readonly notes: {
                    readonly type: "array";
                    readonly items: {
                        readonly type: "string";
                    };
                };
                readonly warnings: {
                    readonly type: "array";
                    readonly items: {
                        readonly type: "string";
                    };
                };
            };
            readonly required: readonly ["tier", "tierSource", "recommendations"];
        };
        readonly languagePlan: {
            readonly type: "object";
            readonly properties: {
                readonly configured: {
                    readonly type: "boolean";
                };
                readonly languages: {
                    readonly type: "array";
                    readonly items: {
                        readonly type: "string";
                    };
                };
                readonly recommendedTargets: {
                    readonly type: "array";
                    readonly items: {
                        readonly type: "string";
                    };
                };
                readonly deferredTargets: {
                    readonly type: "array";
                    readonly items: {
                        readonly type: "string";
                    };
                };
                readonly alreadyInstalled: {
                    readonly type: "array";
                    readonly items: {
                        readonly type: "string";
                    };
                };
                readonly ocrLanguages: {
                    readonly type: "array";
                    readonly items: {
                        readonly type: "string";
                    };
                };
                readonly notes: {
                    readonly type: "array";
                    readonly items: {
                        readonly type: "string";
                    };
                };
                readonly upfrontDownloads: {
                    readonly type: "array";
                    readonly items: {
                        readonly type: "object";
                    };
                };
                readonly firstUseDownloads: {
                    readonly type: "array";
                    readonly items: {
                        readonly type: "object";
                    };
                };
            };
            readonly required: readonly ["configured", "languages", "recommendedTargets"];
        };
    };
    readonly required: readonly ["ok", "platform", "scope", "workspaceDir", "items", "missing", "outdated", "warnings"];
};
export declare const OC_DOCTOR_APPLY_INPUT_SCHEMA: {
    readonly type: "object";
    readonly properties: {
        readonly confirm: {
            readonly type: "boolean";
            readonly description: "Must be true after the user explicitly approved installing or fixing the selected targets.";
        };
        readonly targets: {
            readonly type: "array";
            readonly minItems: 1;
            readonly items: {
                readonly type: "string";
                readonly enum: readonly ["all", "inkscape", "gimp", "krita", "krita-bridge", "ffmpeg", "hyperframes", "hyperframes-skills", "yt-dlp", "realesrgan", "rembg", "edge-tts", "tesseract", "ema-lightning", "seslen-tts", "cmudict", "antv-infographic", "scenedetect", "makemyclip", "makemyclip-skills", "whisper-cpp", "whisper-model", "opencode-config", "oc-studio-models", "repo-update"];
            };
            readonly description: `One or more target ids, or "all" for every missing/outdated target except explicit-only ${string}.`;
        };
        readonly productionLanguages: {
            readonly type: "array";
            readonly minItems: 1;
            readonly maxItems: 12;
            readonly items: {
                readonly type: "string";
            };
            readonly description: "Full list of production languages to save (ISO 639 codes such as tr, en, de; or other, undecided). Replaces the saved list.";
        };
        readonly scope: {
            readonly type: "string";
            readonly enum: readonly ["all", "project", "global"];
            readonly description: "Which OpenCode config scope opencode-config may patch: all, project, or global.";
        };
    };
    readonly required: readonly ["confirm"];
    readonly additionalProperties: false;
};
export declare const OC_DOCTOR_APPLY_OUTPUT_SCHEMA: {
    readonly type: "object";
    readonly properties: {
        readonly ok: {
            readonly type: "boolean";
        };
        readonly scope: {
            readonly type: "string";
            readonly enum: readonly ["all", "project", "global"];
        };
        readonly requested: {
            readonly type: "array";
            readonly items: {
                readonly type: "string";
            };
        };
        readonly actions: {
            readonly type: "array";
            readonly items: {
                readonly type: "object";
                readonly properties: {
                    readonly target: {
                        readonly type: "string";
                    };
                    readonly status: {
                        readonly type: "string";
                        readonly enum: readonly ["installed", "fixed", "already_ok", "failed", "skipped"];
                    };
                    readonly message: {
                        readonly type: "string";
                    };
                    readonly command: {
                        readonly type: "array";
                        readonly items: {
                            readonly type: "string";
                        };
                    };
                    readonly errorCode: {
                        readonly type: "string";
                    };
                    readonly exitCode: {
                        readonly type: "number";
                    };
                    readonly restartRequired: {
                        readonly type: "boolean";
                    };
                };
                readonly required: readonly ["target", "status", "message"];
            };
        };
        readonly before: {
            readonly type: "object";
            readonly properties: {
                readonly ok: {
                    readonly type: "boolean";
                };
                readonly platform: {
                    readonly type: "string";
                };
                readonly scope: {
                    readonly type: "string";
                    readonly enum: readonly ["all", "project", "global"];
                };
                readonly workspaceDir: {
                    readonly type: "string";
                };
                readonly items: {
                    readonly type: "array";
                    readonly items: {
                        readonly type: "object";
                        readonly properties: {
                            readonly id: {
                                readonly type: "string";
                            };
                            readonly target: {
                                readonly type: "string";
                            };
                            readonly title: {
                                readonly type: "string";
                            };
                            readonly status: {
                                readonly type: "string";
                                readonly enum: readonly ["ok", "missing", "outdated", "unsupported", "warning", "error", "skipped"];
                            };
                            readonly summary: {
                                readonly type: "string";
                            };
                            readonly fixable: {
                                readonly type: "boolean";
                            };
                            readonly version: {
                                readonly type: "string";
                            };
                            readonly path: {
                                readonly type: "string";
                            };
                            readonly detail: {
                                readonly type: "string";
                            };
                            readonly hint: {
                                readonly type: "string";
                            };
                            readonly errorCode: {
                                readonly type: "string";
                            };
                            readonly installCommand: {
                                readonly type: "string";
                            };
                        };
                        readonly required: readonly ["id", "title", "status", "summary", "fixable"];
                    };
                };
                readonly missing: {
                    readonly type: "array";
                    readonly items: {
                        readonly type: "string";
                    };
                };
                readonly outdated: {
                    readonly type: "array";
                    readonly items: {
                        readonly type: "string";
                    };
                };
                readonly warnings: {
                    readonly type: "array";
                    readonly items: {
                        readonly type: "string";
                    };
                };
                readonly section: {
                    readonly type: "string";
                    readonly enum: readonly ["hardware"];
                };
                readonly hardware: {
                    readonly type: "object";
                    readonly properties: {
                        readonly platform: {
                            readonly type: "string";
                        };
                        readonly tier: {
                            readonly type: "string";
                            readonly enum: readonly ["compact", "standard", "workstation"];
                        };
                        readonly tierSource: {
                            readonly type: "string";
                            readonly enum: readonly ["auto", "config"];
                        };
                        readonly unifiedMemory: {
                            readonly type: "boolean";
                        };
                        readonly cpuModel: {
                            readonly type: "string";
                        };
                        readonly threads: {
                            readonly type: "number";
                        };
                        readonly totalMemMiB: {
                            readonly type: "number";
                        };
                        readonly gpus: {
                            readonly type: "array";
                            readonly items: {
                                readonly type: "object";
                            };
                        };
                        readonly encoders: {
                            readonly type: "array";
                            readonly items: {
                                readonly type: "object";
                            };
                        };
                        readonly recommendations: {
                            readonly type: "object";
                            readonly properties: {
                                readonly videoEncoder: {
                                    readonly type: "object";
                                    readonly properties: {
                                        readonly name: {
                                            readonly type: "string";
                                        };
                                        readonly hardware: {
                                            readonly type: "boolean";
                                        };
                                        readonly verified: {
                                            readonly type: "boolean";
                                        };
                                        readonly ffmpegInputArgs: {
                                            readonly type: "array";
                                            readonly items: {
                                                readonly type: "string";
                                            };
                                        };
                                        readonly ffmpegVideoArgs: {
                                            readonly type: "array";
                                            readonly items: {
                                                readonly type: "string";
                                            };
                                        };
                                    };
                                    readonly required: readonly ["name", "hardware", "verified", "ffmpegInputArgs", "ffmpegVideoArgs"];
                                };
                                readonly realesrganTileSize: {
                                    readonly type: "number";
                                };
                                readonly maxHeavyConcurrentJobs: {
                                    readonly type: "number";
                                };
                                readonly whisperThreads: {
                                    readonly type: "number";
                                };
                                readonly hyperframesConcurrency: {
                                    readonly type: "number";
                                };
                            };
                            readonly required: readonly ["videoEncoder", "realesrganTileSize", "maxHeavyConcurrentJobs", "whisperThreads", "hyperframesConcurrency"];
                        };
                        readonly notes: {
                            readonly type: "array";
                            readonly items: {
                                readonly type: "string";
                            };
                        };
                        readonly warnings: {
                            readonly type: "array";
                            readonly items: {
                                readonly type: "string";
                            };
                        };
                    };
                    readonly required: readonly ["tier", "tierSource", "recommendations"];
                };
                readonly languagePlan: {
                    readonly type: "object";
                    readonly properties: {
                        readonly configured: {
                            readonly type: "boolean";
                        };
                        readonly languages: {
                            readonly type: "array";
                            readonly items: {
                                readonly type: "string";
                            };
                        };
                        readonly recommendedTargets: {
                            readonly type: "array";
                            readonly items: {
                                readonly type: "string";
                            };
                        };
                        readonly deferredTargets: {
                            readonly type: "array";
                            readonly items: {
                                readonly type: "string";
                            };
                        };
                        readonly alreadyInstalled: {
                            readonly type: "array";
                            readonly items: {
                                readonly type: "string";
                            };
                        };
                        readonly ocrLanguages: {
                            readonly type: "array";
                            readonly items: {
                                readonly type: "string";
                            };
                        };
                        readonly notes: {
                            readonly type: "array";
                            readonly items: {
                                readonly type: "string";
                            };
                        };
                        readonly upfrontDownloads: {
                            readonly type: "array";
                            readonly items: {
                                readonly type: "object";
                            };
                        };
                        readonly firstUseDownloads: {
                            readonly type: "array";
                            readonly items: {
                                readonly type: "object";
                            };
                        };
                    };
                    readonly required: readonly ["configured", "languages", "recommendedTargets"];
                };
            };
            readonly required: readonly ["ok", "platform", "scope", "workspaceDir", "items", "missing", "outdated", "warnings"];
        };
        readonly after: {
            readonly type: "object";
            readonly properties: {
                readonly ok: {
                    readonly type: "boolean";
                };
                readonly platform: {
                    readonly type: "string";
                };
                readonly scope: {
                    readonly type: "string";
                    readonly enum: readonly ["all", "project", "global"];
                };
                readonly workspaceDir: {
                    readonly type: "string";
                };
                readonly items: {
                    readonly type: "array";
                    readonly items: {
                        readonly type: "object";
                        readonly properties: {
                            readonly id: {
                                readonly type: "string";
                            };
                            readonly target: {
                                readonly type: "string";
                            };
                            readonly title: {
                                readonly type: "string";
                            };
                            readonly status: {
                                readonly type: "string";
                                readonly enum: readonly ["ok", "missing", "outdated", "unsupported", "warning", "error", "skipped"];
                            };
                            readonly summary: {
                                readonly type: "string";
                            };
                            readonly fixable: {
                                readonly type: "boolean";
                            };
                            readonly version: {
                                readonly type: "string";
                            };
                            readonly path: {
                                readonly type: "string";
                            };
                            readonly detail: {
                                readonly type: "string";
                            };
                            readonly hint: {
                                readonly type: "string";
                            };
                            readonly errorCode: {
                                readonly type: "string";
                            };
                            readonly installCommand: {
                                readonly type: "string";
                            };
                        };
                        readonly required: readonly ["id", "title", "status", "summary", "fixable"];
                    };
                };
                readonly missing: {
                    readonly type: "array";
                    readonly items: {
                        readonly type: "string";
                    };
                };
                readonly outdated: {
                    readonly type: "array";
                    readonly items: {
                        readonly type: "string";
                    };
                };
                readonly warnings: {
                    readonly type: "array";
                    readonly items: {
                        readonly type: "string";
                    };
                };
                readonly section: {
                    readonly type: "string";
                    readonly enum: readonly ["hardware"];
                };
                readonly hardware: {
                    readonly type: "object";
                    readonly properties: {
                        readonly platform: {
                            readonly type: "string";
                        };
                        readonly tier: {
                            readonly type: "string";
                            readonly enum: readonly ["compact", "standard", "workstation"];
                        };
                        readonly tierSource: {
                            readonly type: "string";
                            readonly enum: readonly ["auto", "config"];
                        };
                        readonly unifiedMemory: {
                            readonly type: "boolean";
                        };
                        readonly cpuModel: {
                            readonly type: "string";
                        };
                        readonly threads: {
                            readonly type: "number";
                        };
                        readonly totalMemMiB: {
                            readonly type: "number";
                        };
                        readonly gpus: {
                            readonly type: "array";
                            readonly items: {
                                readonly type: "object";
                            };
                        };
                        readonly encoders: {
                            readonly type: "array";
                            readonly items: {
                                readonly type: "object";
                            };
                        };
                        readonly recommendations: {
                            readonly type: "object";
                            readonly properties: {
                                readonly videoEncoder: {
                                    readonly type: "object";
                                    readonly properties: {
                                        readonly name: {
                                            readonly type: "string";
                                        };
                                        readonly hardware: {
                                            readonly type: "boolean";
                                        };
                                        readonly verified: {
                                            readonly type: "boolean";
                                        };
                                        readonly ffmpegInputArgs: {
                                            readonly type: "array";
                                            readonly items: {
                                                readonly type: "string";
                                            };
                                        };
                                        readonly ffmpegVideoArgs: {
                                            readonly type: "array";
                                            readonly items: {
                                                readonly type: "string";
                                            };
                                        };
                                    };
                                    readonly required: readonly ["name", "hardware", "verified", "ffmpegInputArgs", "ffmpegVideoArgs"];
                                };
                                readonly realesrganTileSize: {
                                    readonly type: "number";
                                };
                                readonly maxHeavyConcurrentJobs: {
                                    readonly type: "number";
                                };
                                readonly whisperThreads: {
                                    readonly type: "number";
                                };
                                readonly hyperframesConcurrency: {
                                    readonly type: "number";
                                };
                            };
                            readonly required: readonly ["videoEncoder", "realesrganTileSize", "maxHeavyConcurrentJobs", "whisperThreads", "hyperframesConcurrency"];
                        };
                        readonly notes: {
                            readonly type: "array";
                            readonly items: {
                                readonly type: "string";
                            };
                        };
                        readonly warnings: {
                            readonly type: "array";
                            readonly items: {
                                readonly type: "string";
                            };
                        };
                    };
                    readonly required: readonly ["tier", "tierSource", "recommendations"];
                };
                readonly languagePlan: {
                    readonly type: "object";
                    readonly properties: {
                        readonly configured: {
                            readonly type: "boolean";
                        };
                        readonly languages: {
                            readonly type: "array";
                            readonly items: {
                                readonly type: "string";
                            };
                        };
                        readonly recommendedTargets: {
                            readonly type: "array";
                            readonly items: {
                                readonly type: "string";
                            };
                        };
                        readonly deferredTargets: {
                            readonly type: "array";
                            readonly items: {
                                readonly type: "string";
                            };
                        };
                        readonly alreadyInstalled: {
                            readonly type: "array";
                            readonly items: {
                                readonly type: "string";
                            };
                        };
                        readonly ocrLanguages: {
                            readonly type: "array";
                            readonly items: {
                                readonly type: "string";
                            };
                        };
                        readonly notes: {
                            readonly type: "array";
                            readonly items: {
                                readonly type: "string";
                            };
                        };
                        readonly upfrontDownloads: {
                            readonly type: "array";
                            readonly items: {
                                readonly type: "object";
                            };
                        };
                        readonly firstUseDownloads: {
                            readonly type: "array";
                            readonly items: {
                                readonly type: "object";
                            };
                        };
                    };
                    readonly required: readonly ["configured", "languages", "recommendedTargets"];
                };
            };
            readonly required: readonly ["ok", "platform", "scope", "workspaceDir", "items", "missing", "outdated", "warnings"];
        };
        readonly diff: {
            readonly type: "object";
            readonly properties: {
                readonly fixed: {
                    readonly type: "array";
                    readonly items: {
                        readonly type: "string";
                    };
                };
                readonly remaining: {
                    readonly type: "array";
                    readonly items: {
                        readonly type: "string";
                    };
                };
                readonly regressed: {
                    readonly type: "array";
                    readonly items: {
                        readonly type: "string";
                    };
                };
            };
            readonly required: readonly ["fixed", "remaining", "regressed"];
        };
        readonly productionLanguages: {
            readonly type: "object";
            readonly properties: {
                readonly status: {
                    readonly type: "string";
                    readonly enum: readonly ["saved", "unchanged"];
                };
                readonly path: {
                    readonly type: "string";
                };
                readonly languages: {
                    readonly type: "array";
                    readonly items: {
                        readonly type: "string";
                    };
                };
                readonly effective: {
                    readonly type: "array";
                    readonly items: {
                        readonly type: "string";
                    };
                };
            };
            readonly required: readonly ["status", "path", "languages", "effective"];
        };
    };
    readonly required: readonly ["ok", "scope", "requested", "actions", "before", "after", "diff"];
};
export interface DoctorToolContextLike {
    signal?: AbortSignal;
    sessionID?: string;
    codemode?: boolean;
    progress?: (update: Record<string, unknown>) => unknown;
}
export interface DoctorToolResultLike {
    content: string;
    output?: unknown;
    metadata?: Record<string, unknown>;
}
export interface DoctorToolDefinitionLike {
    name: string;
    description: string;
    input: unknown;
    output?: unknown;
    options?: {
        codemode?: boolean | {
            idempotent?: boolean;
            pinned?: boolean;
        };
    };
    execute: (input: unknown, context?: DoctorToolContextLike) => Promise<DoctorToolResultLike>;
}
export interface DoctorToolEditorLike {
    add(tool: DoctorToolDefinitionLike): void;
    get?(id: string): unknown;
}
export interface DoctorToolHostContextLike {
    options?: unknown;
    mcp?: {
        list?: () => Promise<unknown> | unknown;
        reload?: () => Promise<void> | void;
    };
    model?: {
        list?: () => Promise<unknown> | unknown;
    };
    skill?: {
        reload?: () => Promise<void> | void;
    };
    agent?: {
        reload?: () => Promise<void>;
    };
}
export interface RegisterDoctorToolsOptions {
    workspaceDir: string;
    packageRoot: string;
    ctx?: DoctorToolHostContextLike;
    deps?: Partial<DoctorDeps>;
}
/** Formats a doctor report for tool content and synthetic command turns. */
export declare function formatDoctorReport(report: DoctorReport): string;
/** Formats an apply result for tool content. */
export declare function formatDoctorApplyResult(result: DoctorApplyResult): string;
/** Registers `oc_doctor` (read-only) and `oc_doctor_apply` (explicit confirmed batch apply). */
export declare function registerDoctorTools(editor: DoctorToolEditorLike, options: RegisterDoctorToolsOptions): string[];
//# sourceMappingURL=doctor-tools.d.ts.map