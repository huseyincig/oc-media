import type { OcStudioConfig } from "../config.js";
import type { DoctorDeps } from "../doctor/doctor-types.js";
import type { SessionWorkspaceContextLike } from "../session-workspace.js";
export declare const OC_INFOGRAPHIC_TOOL_NAME = "oc_infographic";
export interface InfographicToolEditorLike {
    add(tool: {
        name: string;
        description: string;
        input: Record<string, unknown>;
        output?: Record<string, unknown>;
        options?: Record<string, unknown>;
        execute: (input: unknown, context?: {
            signal?: AbortSignal;
            sessionID?: string;
        }) => Promise<unknown>;
    }): void;
}
export interface RegisterInfographicToolOptions {
    workspaceDir: string;
    config: OcStudioConfig;
    ctx?: SessionWorkspaceContextLike;
    /** Host overrides for module detection (tests). */
    deps?: Partial<DoctorDeps>;
    /** Worker script override (tests). */
    workerPath?: string;
}
export declare const OC_INFOGRAPHIC_INPUT_SCHEMA: Record<string, unknown>;
export declare const OC_INFOGRAPHIC_OUTPUT_SCHEMA: Record<string, unknown>;
/** Registers the `oc_infographic` tool with the OpenCode V2 tool editor. */
export declare function registerInfographicTool(editor: InfographicToolEditorLike, options: RegisterInfographicToolOptions): string;
//# sourceMappingURL=infographic-tool.d.ts.map