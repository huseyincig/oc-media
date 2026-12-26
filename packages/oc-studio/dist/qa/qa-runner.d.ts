import type { Stats } from "node:fs";
import type { QaExecOptions, QaExecResult } from "./qa-exec.js";
import type { QaCheckInput, QaResult } from "./qa-types.js";
export interface QaRunnerDeps {
    workspaceRoot: string;
    signal?: AbortSignal;
    exec?: (file: string, args: string[], opts: QaExecOptions) => Promise<QaExecResult>;
    find?: (name: string) => Promise<string | undefined>;
    now?: () => string;
    /** Budget for all probe and decode calls of one run. */
    totalTimeoutMs?: number;
    maxHashBytes?: number;
    /** Called for each file whose bytes stayed the same throughout the check. */
    onProof?: (absPath: string, stat: Stats, sha256: string) => void;
}
interface Target {
    absPath: string;
    path: string;
}
/** Workspace-relative POSIX form of a contained path; throws on escapes. */
export declare function workspaceTarget(workspaceRoot: string, input: string): Target;
export declare function runQaCheck(input: QaCheckInput, deps: QaRunnerDeps): Promise<QaResult>;
export {};
//# sourceMappingURL=qa-runner.d.ts.map