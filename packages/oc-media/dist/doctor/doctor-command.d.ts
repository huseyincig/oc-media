import type { CommandEditorLike } from "../commands.js";
import type { DoctorDeps, DoctorReport } from "./doctor-types.js";
export declare const OC_DOCTOR_COMMAND_NAME = "oc-doctor";
export declare const OC_DOCTOR_COMMAND_DESCRIPTION = "Run a read-only environment check for creative apps, MCPs, and OpenCode configuration, then offer to install or fix missing items.";
export interface DoctorCommandSessionLike {
    synthetic?: (input: {
        sessionID: string;
        text: string;
        description?: string;
        resume?: boolean;
    }) => Promise<unknown> | unknown;
    prompt?: (input: {
        sessionID: string;
        text: string;
    }) => Promise<unknown> | unknown;
}
export interface DoctorCommandContextLike {
    session: DoctorCommandSessionLike;
    mcp?: {
        list?: () => Promise<unknown> | unknown;
    };
    model?: {
        list?: () => Promise<unknown> | unknown;
    };
}
export interface RegisterDoctorCommandOptions {
    ctx: DoctorCommandContextLike;
    workspaceDir: string;
    packageRoot: string;
    deps?: Partial<DoctorDeps>;
}
/** Builds the synthetic user-turn instruction injected by `/oc-doctor`. */
export declare function buildDoctorCommandText(report: DoctorReport): string;
/** Registers `/oc-doctor`; execution runs the doctor and injects a synthetic agent turn. */
export declare function registerDoctorCommand(editor: CommandEditorLike, options: RegisterDoctorCommandOptions): string[];
//# sourceMappingURL=doctor-command.d.ts.map