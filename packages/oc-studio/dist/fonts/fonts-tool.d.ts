import type { OcStudioConfig } from "../config.js";
import type { SessionWorkspaceContextLike } from "../session-workspace.js";
import type { FontEnvOptions } from "./fonts-install.js";
export declare const OC_FONTS_TOOL_NAME = "oc_fonts";
export interface FontsToolEditorLike {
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
export interface RegisterFontsToolOptions {
    workspaceDir: string;
    config: OcStudioConfig;
    ctx?: SessionWorkspaceContextLike;
    envOptions?: FontEnvOptions;
}
export declare const OC_FONTS_INPUT_SCHEMA: Record<string, unknown>;
export declare const OC_FONTS_OUTPUT_SCHEMA: Record<string, unknown>;
/** Registers the `oc_fonts` tool with the OpenCode V2 tool editor. */
export declare function registerFontsTool(editor: FontsToolEditorLike, options: RegisterFontsToolOptions): string;
//# sourceMappingURL=fonts-tool.d.ts.map