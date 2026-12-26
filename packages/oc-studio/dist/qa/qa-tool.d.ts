/** Native OpenCode V2 `oc_qa_check` tool: technical media QA with SHA-256 proofs. */
import type { OcStudioConfig } from "../config.js";
import type { QaRunnerDeps } from "./qa-runner.js";
export declare const OC_QA_CHECK_TOOL_NAME = "oc_qa_check";
export declare const OC_QA_CHECK_INPUT_SCHEMA: Record<string, unknown>;
export declare const OC_QA_CHECK_OUTPUT_SCHEMA: Record<string, unknown>;
export interface QaToolDeps {
    workspaceDir: string;
    ctx: unknown;
    config: OcStudioConfig;
    /** Current config, for settings read on every call. */
    getConfig?: () => OcStudioConfig;
    runner?: Pick<QaRunnerDeps, "exec" | "find">;
}
export declare function registerQaTool(editor: unknown, deps: QaToolDeps): void;
//# sourceMappingURL=qa-tool.d.ts.map