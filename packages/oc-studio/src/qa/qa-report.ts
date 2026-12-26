import { lstatSync, readFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { writeFileAtomicSync } from "../doctor/doctor-config-patch.js";
import { workspaceTarget } from "./qa-runner.js";
import type { QaFileHash, QaReportStatus, QaResult } from "./qa-types.js";

export const QA_REPORT_NAME = "qa-report.json";
export const MAX_QA_REPORT_BYTES = 64 * 1024;

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export const checkedOf = (report: Record<string, unknown>): string[] =>
  Array.isArray(report.checked) ? report.checked.filter((entry): entry is string => typeof entry === "string") : [];

export const proofsOf = (report: Record<string, unknown>): QaFileHash[] =>
  Array.isArray(report.fileHashes)
    ? report.fileHashes.filter((entry): entry is QaFileHash =>
      isRecord(entry) && typeof entry.path === "string" && typeof entry.sha256 === "string")
    : [];

const STATUSES: readonly unknown[] = ["pass", "fail", "incomplete"];

/** Latest status of every file the report has ever recorded, and the worst of them. */
function mergeTechnical(previous: unknown, result: QaResult, now: string) {
  const stored = isRecord(previous) && isRecord(previous.files) ? Object.entries(previous.files) : [];
  const files = new Map(stored.filter((entry): entry is [string, QaReportStatus] => STATUSES.includes(entry[1])));
  for (const file of result.files) files.set(file.path, file.status ?? result.status);
  const all = [...files.values()];
  const status: QaReportStatus = all.includes("fail") ? "fail" : all.includes("incomplete") ? "incomplete" : "pass";
  return { status, checkedAt: now, files: Object.fromEntries(files) };
}

/** Merges a technical check into a report without ever writing a reviewer verdict. */
export function mergeQaReport(
  existing: unknown,
  result: QaResult,
  now: string,
): { merged: Record<string, unknown>; demotedVerdict: boolean } {
  const merged: Record<string, unknown> = isRecord(existing) ? { ...existing } : {};
  const proofs = new Map(proofsOf(merged).map((proof) => [proof.path, proof]));
  let proofChanged = false;
  for (const file of result.files) {
    if (!file.sha256) continue;
    if (proofs.get(file.path)?.sha256 !== file.sha256) proofChanged = true;
    proofs.set(file.path, { path: file.path, sha256: file.sha256, sizeBytes: file.sizeBytes ?? 0, checkedAt: now });
  }

  const rechecked = new Set(result.files.map((file) => file.path));
  const prior = Array.isArray(merged.findings) ? merged.findings : merged.findings === undefined ? [] : [merged.findings];
  merged.checked = [...new Set([...checkedOf(merged), ...result.files.filter((file) => !file.missing).map((file) => file.path)])];
  merged.fileHashes = [...proofs.values()];
  merged.technical = mergeTechnical(merged.technical, result, now);
  merged.findings = [
    ...prior.filter((entry) => !(isRecord(entry) && entry.source === "oc_qa_check" && rechecked.has(String(entry.asset)))),
    ...result.findings,
  ];

  // A verdict given for other, unprovable or technically failing bytes must not look current.
  const invalidated = result.files.some((file) => !file.sha256 || (file.status ?? result.status) !== "pass");
  const demotedVerdict = (proofChanged || invalidated) && ("pass" in merged || "status" in merged);
  if (demotedVerdict) {
    merged.previousVerdict = {
      ...("pass" in merged ? { pass: merged.pass } : {}),
      ...("status" in merged ? { status: merged.status } : {}),
      demotedAt: now,
    };
    delete merged.pass;
    delete merged.status;
  }
  return { merged, demotedVerdict };
}

/** Returns the workspace-relative report path for the checked (workspace-relative) files. */
export function resolveQaReportPath(workspaceRoot: string, files: string[], reportPath?: string): string {
  let path = reportPath;
  if (path === undefined) {
    const projects = new Set(files.map((file) => /^projects\/([^/]+)\/./.exec(file)?.[1]));
    const [project] = projects;
    if (projects.size !== 1 || !project) {
      throw new Error("Files span several projects or lie outside projects/<id>/; pass an explicit reportPath.");
    }
    path = `projects/${project}/qa/${QA_REPORT_NAME}`;
  }
  const target = workspaceTarget(workspaceRoot, path);
  if (basename(target.path) !== QA_REPORT_NAME) throw new Error(`reportPath must be named ${QA_REPORT_NAME}.`);
  if (files.includes(target.path)) throw new Error("A QA report cannot check itself.");
  return target.path;
}

function readReport(workspaceRoot: string, reportPath: string): unknown {
  let current = resolve(workspaceRoot);
  let stat;
  for (const segment of reportPath.split("/")) {
    current = join(current, segment);
    stat = lstatSync(current, { throwIfNoEntry: false });
    if (!stat) return undefined;
    if (stat.isSymbolicLink()) throw new Error(`Refusing to write through a symlink: ${reportPath}`);
  }
  let parsed: unknown;
  try {
    if (stat?.isFile() && stat.size <= MAX_QA_REPORT_BYTES) parsed = JSON.parse(readFileSync(current, "utf8"));
  } catch {
    parsed = undefined;
  }
  if (!isRecord(parsed)) {
    throw new Error(`Existing ${reportPath} is not a JSON object within 64 KB; it was not overwritten. Fix or move it first.`);
  }
  return parsed;
}

const queues = new Map<string, Promise<unknown>>();

/** Read, merge and atomically replace a report, one writer per path in this process. */
export function writeQaReport(
  workspaceRoot: string,
  reportPath: string,
  result: QaResult,
  now: string,
): Promise<{ demotedVerdict: boolean; reportStatus: QaReportStatus }> {
  const absPath = join(resolve(workspaceRoot), reportPath);
  const write = (): { demotedVerdict: boolean; reportStatus: QaReportStatus } => {
    const { merged, demotedVerdict } = mergeQaReport(readReport(workspaceRoot, reportPath), result, now);
    const content = `${JSON.stringify(merged, null, 2)}\n`;
    if (Buffer.byteLength(content) > MAX_QA_REPORT_BYTES) {
      throw new Error(`${reportPath} would exceed 64 KB; it was not changed. Use another reportPath folder or trim it.`);
    }
    writeFileAtomicSync(absPath, content);
    return { demotedVerdict, reportStatus: (merged.technical as { status: QaReportStatus }).status };
  };
  const next = (queues.get(absPath) ?? Promise.resolve()).then(write, write);
  queues.set(absPath, next);
  const release = (): void => {
    if (queues.get(absPath) === next) queues.delete(absPath);
  };
  next.then(release, release);
  return next;
}
