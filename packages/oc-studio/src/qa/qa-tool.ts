/** Native OpenCode V2 `oc_qa_check` tool: technical media QA with SHA-256 proofs. */
import type { OcStudioConfig } from "../config.js";
import { resolveSessionWorkspaceRoot } from "../session-workspace.js";
import type { SessionWorkspaceContextLike } from "../session-workspace.js";
import { isRecord, resolveQaReportPath, writeQaReport } from "./qa-report.js";
import { runQaCheck, workspaceTarget } from "./qa-runner.js";
import type { QaRunnerDeps } from "./qa-runner.js";
import { seedHashCache } from "./qa-status.js";
import type { QaCheckInput, QaExpect } from "./qa-types.js";

export const OC_QA_CHECK_TOOL_NAME = "oc_qa_check";
const MAX_FILES = 16;
const MAX_CONTENT_FINDINGS = 20;

const string = { type: "string" };
const number = { type: "number" };
const boolean = { type: "boolean" };
const object = (properties: Record<string, unknown>, required: string[] = []): Record<string, unknown> =>
  ({ type: "object", additionalProperties: false, required, properties });

export const OC_QA_CHECK_INPUT_SCHEMA = object({
  files: {
    type: "array", items: { type: "string", minLength: 1 }, minItems: 1, maxItems: MAX_FILES,
    description: "Workspace files to check.",
  },
  reportPath: { ...string, description: "qa-report.json to update. Default: projects/<id>/qa/qa-report.json." },
  expect: {
    ...object({
      width: { type: "integer", minimum: 1 }, height: { type: "integer", minimum: 1 },
      minDurationSec: { type: "number", minimum: 0 }, maxDurationSec: { type: "number", minimum: 0 },
      audio: boolean,
    }),
    description: "Delivery requirements; a mismatch is a blocker.",
  },
}, ["files"]);

export const OC_QA_CHECK_OUTPUT_SCHEMA = object({
  status: { type: "string", enum: ["pass", "fail", "incomplete"] },
  reportPath: string,
  files: {
    type: "array",
    items: object({
      path: string, kind: { type: "string", enum: ["video", "audio", "image", "other"] }, missing: boolean,
      status: { type: "string", enum: ["pass", "fail", "incomplete"] },
      sha256: string, sizeBytes: number, width: number, height: number, durationSec: number,
      hasVideo: boolean, hasAudio: boolean,
    }, ["path", "kind"]),
  },
  findings: {
    type: "array",
    items: object({
      source: string, severity: { type: "string", enum: ["blocker", "warning"] }, code: string,
      message: string, asset: string, location: string,
    }, ["source", "severity", "code", "message", "asset"]),
  },
  demotedVerdict: boolean,
}, ["status", "reportPath", "files", "findings", "demotedVerdict"]);

export interface QaToolDeps {
  workspaceDir: string;
  ctx: unknown;
  config: OcStudioConfig;
  /** Current config, for settings read on every call. */
  getConfig?: () => OcStudioConfig;
  runner?: Pick<QaRunnerDeps, "exec" | "find">;
}

interface QaToolContext { signal?: AbortSignal; sessionID?: string; agent?: string; }

const invalid = (message: string): never => {
  throw new Error(`oc_qa_check ${message}`);
};

function parseExpect(value: unknown): QaExpect {
  if (!isRecord(value)) return invalid("expect must be an object.");
  for (const [key, entry] of Object.entries(value)) {
    const size = key === "width" || key === "height";
    const duration = key === "minDurationSec" || key === "maxDurationSec";
    const valid = size ? Number.isInteger(entry) && (entry as number) > 0
      : duration ? typeof entry === "number" && Number.isFinite(entry) && entry >= 0
        : key === "audio" && typeof entry === "boolean";
    if (!valid) invalid(`expect.${key} is not a supported value.`);
  }
  return value as QaExpect;
}

function parseInput(input: unknown): QaCheckInput {
  if (!isRecord(input)) return invalid("input must be an object.");
  const unknown = Object.keys(input).find((key) => !["files", "reportPath", "expect"].includes(key));
  if (unknown) invalid(`does not accept "${unknown}".`);
  const { files, reportPath, expect } = input;
  if (!Array.isArray(files) || files.length < 1 || files.length > MAX_FILES
    || !files.every((file) => typeof file === "string" && file.trim())) {
    return invalid(`requires files: 1 to ${MAX_FILES} paths.`);
  }
  if (reportPath !== undefined && (typeof reportPath !== "string" || !reportPath.trim())) invalid("reportPath must be a path.");
  return {
    files: files as string[],
    ...(reportPath !== undefined ? { reportPath: reportPath as string } : {}),
    ...(expect !== undefined ? { expect: parseExpect(expect) } : {}),
  };
}

/** Matches the context hook's visibility: the director, Brand Guardian, or a direct host call. */
function assertCaller(config: OcStudioConfig, agent: string): void {
  const directorId = config.global.directorId?.trim() || "creative-director";
  if (!agent || agent === directorId || agent === "brand-guardian") return;
  throw new Error(`oc_qa_check is restricted to "${directorId}" and "brand-guardian" (got "${agent}").`);
}

export function registerQaTool(editor: unknown, deps: QaToolDeps): void {
  (editor as { add(tool: Record<string, unknown>): void }).add({
    name: OC_QA_CHECK_TOOL_NAME,
    description:
      "Run technical QA on finished workspace files (streams, black/frozen/silent ranges, expected size and duration) and record SHA-256 proofs in qa-report.json. It does not judge content or set pass/status.",
    input: OC_QA_CHECK_INPUT_SCHEMA,
    output: OC_QA_CHECK_OUTPUT_SCHEMA,
    // Direct-only: Code Mode would bypass the context hook's role restriction.
    options: { codemode: false },
    execute: async (input: unknown, context?: QaToolContext) => {
      assertCaller(deps.config, String(context?.agent ?? "").trim());
      const request = parseInput(input);
      const signal = context?.signal;
      signal?.throwIfAborted();
      const ctx = deps.ctx as SessionWorkspaceContextLike | undefined;
      const workspaceRoot = ctx && context?.sessionID
        ? await resolveSessionWorkspaceRoot(ctx, context.sessionID, deps.workspaceDir)
        : deps.workspaceDir;
      // Settle the report path before the media work so a bad one fails fast.
      const reportPath = resolveQaReportPath(
        workspaceRoot, request.files.map((file) => workspaceTarget(workspaceRoot, file).path), request.reportPath,
      );
      const totalTimeoutMs = (deps.getConfig?.() ?? deps.config).global.qa?.totalTimeoutMs;
      const result = await runQaCheck(request, {
        ...deps.runner, workspaceRoot, onProof: seedHashCache, ...(signal ? { signal } : {}),
        ...(totalTimeoutMs !== undefined ? { totalTimeoutMs } : {}),
      });
      signal?.throwIfAborted();
      const { demotedVerdict, reportStatus } = await writeQaReport(workspaceRoot, reportPath, result, new Date().toISOString());
      const content = [
        `Technical QA: ${result.status}. ${result.files.length} file(s), report ${reportPath}.`,
        ...(reportStatus !== result.status ? [`Report overall, including earlier checks: ${reportStatus}.`] : []),
        ...result.findings.slice(0, MAX_CONTENT_FINDINGS).map((entry) =>
          `- [${entry.severity}] ${entry.asset}: ${entry.message}${entry.location ? ` (${entry.location})` : ""}`),
        ...(result.findings.length > MAX_CONTENT_FINDINGS ? [`- +${result.findings.length - MAX_CONTENT_FINDINGS} more in the report.`] : []),
        ...(demotedVerdict ? ["The recorded verdict no longer applies; it moved to previousVerdict. Review again."] : []),
      ].join("\n");
      return { content, output: { ...result, reportPath, demotedVerdict } };
    },
  });
}
