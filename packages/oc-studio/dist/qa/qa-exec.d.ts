export interface QaExecOptions {
    signal?: AbortSignal;
    timeoutMs: number;
    /** Combined stdout and stderr budget. */
    maxBytes: number;
}
export interface QaExecResult {
    ok: boolean;
    code: number | null;
    stdout: string;
    stderr: string;
    truncated: boolean;
    timedOut: boolean;
    aborted: boolean;
    missingBinary: boolean;
}
/** Runs a tool without a shell, keeping output from the start up to `maxBytes`. */
export declare function runBounded(file: string, args: string[], opts: QaExecOptions): Promise<QaExecResult>;
//# sourceMappingURL=qa-exec.d.ts.map