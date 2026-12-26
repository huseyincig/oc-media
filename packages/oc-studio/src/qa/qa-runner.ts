import { lstatSync, realpathSync, statSync } from "node:fs";
import type { Stats } from "node:fs";
import { relative, resolve, sep } from "node:path";
import { findOnPath } from "../doctor/doctor-proc.js";
import { resolveWorkspacePath } from "../path-containment.js";
import { runBounded } from "./qa-exec.js";
import type { QaExecOptions, QaExecResult } from "./qa-exec.js";
import { QaOversizeError, hashFile } from "./qa-hash.js";
import {
  PLAYLIST_PATTERN, blocker, decodeArgs, detectionFindings, expectationFindings,
  mediaKindOf, parseProbe, probeArgs, warning,
} from "./qa-media.js";
import type { QaCheckInput, QaExpect, QaFileResult, QaFinding, QaResult } from "./qa-types.js";

const PROBE_LIMITS = { timeoutMs: 30_000, maxBytes: 1024 * 1024 };
const DECODE_LIMITS = { timeoutMs: 600_000, maxBytes: 2 * 1024 * 1024 };
const TOTAL_TIMEOUT_MS = 600_000;
const MAX_HASH_BYTES = 2 * 1024 * 1024 * 1024;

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

interface Target { absPath: string; path: string; }
interface Checked { file: QaFileResult; findings: QaFinding[]; incomplete: boolean; }

/** Workspace-relative POSIX form of a contained path; throws on escapes. */
export function workspaceTarget(workspaceRoot: string, input: string): Target {
  const absPath = resolveWorkspacePath(workspaceRoot, input);
  if (absPath === undefined) throw new Error(`Path is outside the workspace: ${input}`);
  return { absPath, path: relative(resolve(workspaceRoot), resolve(absPath)).split(sep).join("/") };
}

function resolveTarget(workspaceRoot: string, input: string): Target {
  if (input.includes("%")) throw new Error(`File names containing % are not accepted: ${input}`);
  const target = workspaceTarget(workspaceRoot, input);
  if (lstatSync(target.absPath, { throwIfNoEntry: false })?.isSymbolicLink()) {
    throw new Error(`Symlinked files are not accepted; pass the real path: ${input}`);
  }
  return target;
}

const budgetWarning = (path: string): QaFinding =>
  warning(path, "time-budget", "The total time budget ran out; this file was not fully analyzed.");

async function analyze(
  target: Target, file: QaFileResult, expected: QaExpect | undefined, deps: QaRunnerDeps, deadline: number,
): Promise<Checked> {
  const exec = deps.exec ?? runBounded;
  const find = deps.find ?? ((name: string) => findOnPath(name, deps.signal ? { signal: deps.signal } : {}));
  const realPath = realpathSync(target.absPath);
  // image2 expands % anywhere in the path, including directory names.
  if (realPath.includes("%")) throw new Error(`Paths containing % are not accepted: ${target.path}`);
  const done = (findings: QaFinding[], incomplete = false): Checked => ({ file, findings, incomplete });
  const unfinished = (code: string, message: string): Checked => done([warning(file.path, code, message)], true);

  /** Returns the exec result, or a finished verdict when the tool could not complete. */
  const run = async (tool: "ffprobe" | "ffmpeg", args: string[], limits: typeof PROBE_LIMITS): Promise<QaExecResult | Checked> => {
    const binary = await find(tool);
    deps.signal?.throwIfAborted();
    const missing = () => unfinished("missing-tool", `${tool} is not available; media was not analyzed.`);
    if (!binary) return missing();
    const remaining = deadline - Date.now();
    const outOfTime = () => done([budgetWarning(file.path)], true);
    if (remaining <= 0) return outOfTime();
    const timeoutMs = Math.min(limits.timeoutMs, remaining);
    const result = await exec(binary, args, { ...limits, timeoutMs, ...(deps.signal ? { signal: deps.signal } : {}) });
    deps.signal?.throwIfAborted();
    if (result.aborted) throw new DOMException("This operation was aborted", "AbortError");
    if (result.missingBinary) return missing();
    if (result.timedOut) {
      return timeoutMs < limits.timeoutMs ? outOfTime() : unfinished("timeout", `${tool} timed out; analysis is incomplete.`);
    }
    if (result.truncated) return unfinished("truncated", `${tool} output exceeded the limit; analysis is incomplete.`);
    return result;
  };

  const probe = await run("ffprobe", probeArgs(realPath), PROBE_LIMITS);
  if ("file" in probe) return probe;
  const info = probe.ok ? parseProbe(probe.stdout) : undefined;
  if (!info) return done([blocker(file.path, "unreadable", "ffprobe could not read this file as media.")]);
  Object.assign(file, info);
  const findings = expectationFindings(file, expected);
  if (file.kind === "image" || !(info.hasVideo || info.hasAudio)) return done(findings);

  const decode = await run("ffmpeg", decodeArgs(realPath, Boolean(info.hasVideo), Boolean(info.hasAudio)), DECODE_LIMITS);
  if ("file" in decode) return { ...decode, findings: [...findings, ...decode.findings] };
  if (!decode.ok) return done([...findings, blocker(file.path, "decode-failed", "ffmpeg could not decode this file.")]);
  return done([...findings, ...detectionFindings(file.path, decode.stderr)]);
}

const sameStat = (a: Stats, b: Stats): boolean =>
  a.size === b.size && a.mtimeMs === b.mtimeMs && a.ctimeMs === b.ctimeMs && a.ino === b.ino;

async function checkFile(
  target: Target, expected: QaExpect | undefined, deps: QaRunnerDeps, deadline: number,
): Promise<Checked> {
  const file: QaFileResult = { path: target.path, kind: mediaKindOf(target.path) };
  if (Date.now() >= deadline) return { file, findings: [budgetWarning(file.path)], incomplete: true };
  const failed = (code: string, message: string): Checked =>
    ({ file, findings: [blocker(file.path, code, message)], incomplete: false });
  const stat = statSync(target.absPath, { throwIfNoEntry: false });
  if (!stat) {
    file.missing = true;
    return failed("missing-file", "File does not exist.");
  }
  if (!stat.isFile()) return failed("unreadable", "Not a regular file.");

  const hash = async () => {
    try {
      return await hashFile(target.absPath, deps.signal, deps.maxHashBytes ?? MAX_HASH_BYTES);
    } catch (error) {
      deps.signal?.throwIfAborted();
      return error instanceof QaOversizeError ? error : undefined;
    }
  };
  const before = await hash();
  if (before instanceof QaOversizeError) {
    return { file, findings: [warning(file.path, "too-large", `${before.message} It was not analyzed.`)], incomplete: true };
  }
  if (!before) return failed("unreadable", "File could not be read.");

  let checked: Checked;
  if (before.sizeBytes === 0) checked = failed("empty-file", "File is empty.");
  else if (PLAYLIST_PATTERN.test(target.path)) checked = failed("playlist", "Playlist files are not accepted; check the media itself.");
  else if (file.kind === "other") {
    const note = warning(file.path, "hash-only", "Not a media file: only its hash was recorded, no technical analysis ran.");
    checked = { file, findings: [note], incomplete: true };
  } else checked = await analyze(target, file, expected, deps, deadline);

  const settled = statSync(target.absPath, { throwIfNoEntry: false });
  const after = await hash();
  if (after && !(after instanceof QaOversizeError) && after.sha256 === before.sha256 && after.sizeBytes === before.sizeBytes) {
    Object.assign(file, before);
    const current = statSync(target.absPath, { throwIfNoEntry: false });
    if (settled && current && sameStat(settled, current)) deps.onProof?.(target.absPath, current, before.sha256);
  } else {
    checked.findings.push(warning(file.path, "changed-during-check", "File changed during the check; no proof was stored."));
    checked.incomplete = true;
  }
  return checked;
}

export async function runQaCheck(input: QaCheckInput, deps: QaRunnerDeps): Promise<QaResult> {
  // Resolve everything first so an unsafe path fails the call before any work runs.
  const targets = new Map(input.files.map((name) => {
    const target = resolveTarget(deps.workspaceRoot, name);
    return [target.path, target];
  }));
  const deadline = Date.now() + (deps.totalTimeoutMs ?? TOTAL_TIMEOUT_MS);
  const checks: Checked[] = [];
  for (const target of targets.values()) {
    deps.signal?.throwIfAborted();
    const check = await checkFile(target, input.expect, deps, deadline);
    check.file.status = check.findings.some((entry) => entry.severity === "blocker") ? "fail"
      : check.incomplete ? "incomplete" : "pass";
    checks.push(check);
  }
  const files = checks.map((check) => check.file);
  const status = files.some((file) => file.status === "fail") ? "fail"
    : files.some((file) => file.status === "incomplete") ? "incomplete" : "pass";
  return { status, files, findings: checks.flatMap((check) => check.findings) };
}
