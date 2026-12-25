import type { OcStudioConfig } from "../config.js";
import type { SessionWorkspaceContextLike } from "../session-workspace.js";
export declare const OC_ICONS_TOOL_NAME = "oc_icons";
export interface IconsToolEditorLike {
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
export interface RegisterIconsToolOptions {
    workspaceDir: string;
    config: OcStudioConfig;
    ctx?: SessionWorkspaceContextLike;
    fetchImpl?: typeof fetch;
}
export declare const OC_ICONS_INPUT_SCHEMA: Record<string, unknown>;
export declare const OC_ICONS_OUTPUT_SCHEMA: Record<string, unknown>;
/** Registers the `oc_icons` tool with the OpenCode V2 tool editor. */
export declare function registerIconsTool(editor: IconsToolEditorLike, options: RegisterIconsToolOptions): string;
//# sourceMappingURL=icons-tool.d.ts.map