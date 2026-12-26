import { runStream } from "../doctor/doctor-proc.js";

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
export async function runBounded(file: string, args: string[], opts: QaExecOptions): Promise<QaExecResult> {
  const output = { stdout: "", stderr: "" };
  let used = 0;
  let truncated = false;
  const result = await runStream(
    file,
    args,
    { timeoutMs: opts.timeoutMs, ...(opts.signal ? { signal: opts.signal } : {}) },
    (stream, text) => {
      if (truncated) return;
      used += Buffer.byteLength(text);
      if (used > opts.maxBytes) truncated = true;
      else output[stream] += text;
    },
  );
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
