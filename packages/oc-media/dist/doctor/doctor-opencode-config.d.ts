import type { OpenCodeMcpServerName } from "./doctor-config-patch.js";
import type { DoctorDeps, DoctorItem, DoctorScope } from "./doctor-types.js";
export interface OpenCodeConfigFindings {
    files: string[];
    configExists: boolean;
    pluginFound: boolean;
    missingServers: OpenCodeMcpServerName[];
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
    errors: string[];
    patchPath: string;
    ok: boolean;
}
/** Lists project/global opencode.json(c) candidates in stable order for the chosen scope. */
export declare function opencodeConfigCandidates(deps: DoctorDeps, scope: DoctorScope): {
    project: string[];
    global: string[];
};
/** Selects the file `opencode-config` patches: existing project, else existing global, else project default. */
export declare function selectOpenCodeConfigPath(deps: DoctorDeps, scope: DoctorScope): string;
/** Inspects OpenCode V2 config files for plugin, MCP servers, skills, and legacy V1 keys. */
export declare function inspectOpenCodeConfig(deps: DoctorDeps, scope?: DoctorScope): OpenCodeConfigFindings;
/** Builds the `opencode-config` doctor item from config findings. */
export declare function probeOpenCodeConfig(deps: DoctorDeps, scope?: DoctorScope): DoctorItem;
//# sourceMappingURL=doctor-opencode-config.d.ts.map