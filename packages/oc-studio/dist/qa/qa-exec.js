import { runStream } from "../doctor/doctor-proc.js";
/** Runs a tool without a shell, keeping output from the start up to `maxBytes`. */
export async function runBounded(file, args, opts) {
    const output = { stdout: "", stderr: "" };
    let used = 0;
    let truncated = false;
    const result = await runStream(file, args, { timeoutMs: opts.timeoutMs, ...(opts.signal ? { signal: opts.signal } : {}) }, (stream, text) => {
        if (truncated)
            return;
        used += Buffer.byteLength(text);
        if (used > opts.maxBytes)
            truncated = true;
        else
            output[stream] += text;
    });
    return {
        ok: result.ok,
        code: result.status,
        ...output,
        truncated,
        timedOut: result.timedOut,
        aborted: result.aborted,
        missingBinary: result.errorCode === "ENOENT",
    };
}
//# sourceMappingURL=qa-exec.js.map