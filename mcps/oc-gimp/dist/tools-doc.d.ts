import type { GimpBinary, ToolDefinition } from "./types.js";
import { buildGimpInstallGuidance } from "./gimp-discovery.js";
import { type GimpRunOptions, type LaunchGimpGuiResult } from "./gimp-runner.js";
import { type SessionStore } from "./session-store.js";
export { buildGimpInstallGuidance };
export type LaunchGuiOutcome = LaunchGimpGuiResult | {
    ok?: boolean;
    pid?: number | null;
    command?: string;
    args?: string[];
    error?: string;
};
/** Shared runtime handed to all tool factories and exposed by createOcGimpServer. */
export interface OcGimpRuntime {
    readonly workspaceRoot: string;
    readonly store: SessionStore;
    readonly binary: GimpBinary | null;
    resolveBinary(refresh?: boolean): Promise<GimpBinary | null>;
    runOptions?(signal?: AbortSignal): GimpRunOptions;
    launchGui(binary: GimpBinary, filePath: string): LaunchGuiOutcome | Promise<LaunchGuiOutcome>;
    fontDirs?: string[];
    logger?: (message: string) => void;
}
/** Resolve a GIMP 3.x binary or fail with actionable gimp_status/install guidance. */
export declare function requireGimpBinary(runtime: OcGimpRuntime): Promise<GimpBinary>;
/** Build the seven document tools bound to one runtime. */
export declare function createDocTools(runtime: OcGimpRuntime): ToolDefinition[];
//# sourceMappingURL=tools-doc.d.ts.map