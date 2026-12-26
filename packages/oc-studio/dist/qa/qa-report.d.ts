import type { QaFileHash, QaReportStatus, QaResult } from "./qa-types.js";
export declare const QA_REPORT_NAME = "qa-report.json";
export declare const MAX_QA_REPORT_BYTES: number;
export declare const isRecord: (value: unknown) => value is Record<string, unknown>;
export declare const checkedOf: (report: Record<string, unknown>) => string[];
export declare const proofsOf: (report: Record<string, unknown>) => QaFileHash[];
/** Merges a technical check into a report without ever writing a reviewer verdict. */
export declare function mergeQaReport(existing: unknown, result: QaResult, now: string): {
    merged: Record<string, unknown>;
    demotedVerdict: boolean;
};
/** Returns the workspace-relative report path for the checked (workspace-relative) files. */
export declare function resolveQaReportPath(workspaceRoot: string, files: string[], reportPath?: string): string;
/** Read, merge and atomically replace a report, one writer per path in this process. */
export declare function writeQaReport(workspaceRoot: string, reportPath: string, result: QaResult, now: string): Promise<{
    demotedVerdict: boolean;
    reportStatus: QaReportStatus;
}>;
//# sourceMappingURL=qa-report.d.ts.map