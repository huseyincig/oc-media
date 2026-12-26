/** Shared helpers that turn exec results and errors into doctor apply actions. */
import type { DoctorApplyAction, DoctorErrorCode, DoctorExecResult, DoctorTargetId } from "./doctor-types.js";
export declare function classifyExecFailure(result: DoctorExecResult): DoctorErrorCode;
export declare function failureDetail(result: DoctorExecResult): string;
export declare function failedAction(target: DoctorTargetId, message: string, errorCode: DoctorErrorCode, command?: string[], exitCode?: number | null): DoctorApplyAction;
//# sourceMappingURL=doctor-apply-results.d.ts.map