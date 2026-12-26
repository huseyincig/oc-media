import type { OcStudioConfig } from "./config.js";
export interface StudioToolDeps {
    workspaceDir: string;
    packageRoot: string;
    ctx: unknown;
    config: OcStudioConfig;
    /** Current config, for settings that are applied per call rather than at registration. */
    getConfig?: () => OcStudioConfig;
    listModels: () => Promise<unknown> | unknown;
    seatSummary: string;
}
/** Adds every studio tool to the host editor. Synchronous: it runs inside `tool.transform`. */
export declare function registerStudioTools(editor: unknown, deps: StudioToolDeps): void;
//# sourceMappingURL=tool-registration.d.ts.map