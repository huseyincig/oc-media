import type { CommandEditorLike } from "./commands.js";
/** Summary of one campaign project folder under `projects/<id>/`. */
export interface WorkspaceProjectSummary {
    id: string;
    /** Workspace-relative path using forward slashes, e.g. `projects/2026-01-01-launch`. */
    path: string;
    hasBrief: boolean;
    assetCount: number;
    modifiedAt?: string;
}
export interface InitClientWorkspaceOptions {
    clientName?: string;
    language?: string;
}
export interface InitClientWorkspaceResult {
    workspaceRoot: string;
    created: string[];
    skipped: string[];
}
/**
 * Lists immediate regular subdirectories of `projects/` inside the workspace,
 * counting recognized assets and detecting `brief.md`. Symlinks, dot entries,
 * and {@link SKIP_DIRS} are ignored; results are sorted newest-first.
 */
export declare function listWorkspaceProjects(workspaceDir: string): WorkspaceProjectSummary[];
/** Expands `~`, trims, and resolves a configured shared library directory. */
export declare function resolveSharedLibraryDir(rawDir?: string, homeDir?: string): string | undefined;
/**
 * Non-destructively initializes brand folders, asset subfolders, a projects
 * folder, and starter brand memory files inside the workspace. Existing files
 * and folders are reported in `skipped` and never overwritten.
 */
export declare function initClientWorkspace(workspaceDir: string, options?: InitClientWorkspaceOptions): InitClientWorkspaceResult;
export declare const OC_INIT_CLIENT_COMMAND_NAME = "oc-init-client";
export declare const OC_INIT_CLIENT_COMMAND_DESCRIPTION = "Initialize the workspace with brand folders, starter brand memory files, and a projects folder without overwriting existing files.";
export interface InitClientCommandSessionLike {
    get?(input: {
        sessionID: string;
    }): Promise<unknown> | unknown;
    synthetic?(input: {
        sessionID: string;
        text: string;
        description?: string;
        resume?: boolean;
    }): Promise<unknown> | unknown;
    prompt?(input: {
        sessionID: string;
        text: string;
    }): Promise<unknown> | unknown;
}
export interface InitClientCommandContextLike {
    session?: InitClientCommandSessionLike;
    location?: {
        directory?: string;
    };
}
export interface RegisterInitClientCommandOptions {
    ctx: InitClientCommandContextLike;
    workspaceDir: string;
    clientName?: string;
    language?: string;
}
/** Builds the visible confirmation turn injected after `/oc-init-client`. */
export declare function buildInitClientCommandText(result: InitClientWorkspaceResult): string;
/** Registers `/oc-init-client`; execution initializes the session workspace. */
export declare function registerInitClientCommand(editor: CommandEditorLike, options: RegisterInitClientCommandOptions): string[];
//# sourceMappingURL=client-workspace.d.ts.map