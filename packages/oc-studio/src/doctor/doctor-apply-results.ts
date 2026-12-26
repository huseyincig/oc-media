/** Shared helpers that turn exec results and errors into doctor apply actions. */
import type { DoctorApplyAction, DoctorErrorCode, DoctorExecResult, DoctorTargetId } from "./doctor-types.js";

function isPermissionFailure(result: DoctorExecResult): boolean {
  const text = `${result.stderr}\n${result.stdout}\n${result.error ?? ""}`;
  return (
    result.errorCode === "EACCES" ||
    result.errorCode === "EPERM" ||
    /permission denied|access is denied|requires elevation|must be run as root|operation not permitted|password is required|terminal is required|no tty present|not allowed to execute|in the sudoers|\bEACCES\b|\bEPERM\b/i.test(text)
  );
}

export function classifyExecFailure(result: DoctorExecResult): DoctorErrorCode {
  if (result.aborted) return "aborted";
  if (result.timedOut) return "timeout";
  if (isPermissionFailure(result)) return "permission-denied";
  if (result.errorCode === "ENOENT" || result.status === 126 || result.status === 127) return "not-found";
  return "command-failed";
}

export function failureDetail(result: DoctorExecResult): string {
  const output = `${result.stderr}\n${result.stdout}`.trim();
  const line = output.split(/\r?\n/).find((entry) => entry.trim().length > 0) ?? result.error ?? "command failed";
  return line.trim().slice(0, 220);
}

export function failedAction(target: DoctorTargetId, message: string, errorCode: DoctorErrorCode, command?: string[], exitCode?: number | null): DoctorApplyAction {
  return {
    target, status: "failed", message, errorCode,
    ...(command ? { command } : {}), ...(typeof exitCode === "number" ? { exitCode } : {}),
  };
}
