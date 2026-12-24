import { posix, win32 } from "node:path";
import { applyOpenCodeConfigPatch } from "./doctor-config-patch.js";
import { installKritaBridge } from "./doctor-krita-bridge.js";
import { planInstallTarget } from "./doctor-install-catalog.js";
import type { DoctorInstallPlan, DoctorInstallStep } from "./doctor-install-catalog.js";
import { selectOpenCodeConfigPath } from "./doctor-opencode-config.js";
import { runDoctor } from "./doctor-probes-env.js";
import { DOCTOR_SCOPES, DOCTOR_TARGET_IDS, doctorTargetTitle } from "./doctor-types.js";
import type {
  DoctorApplyAction,
  DoctorApplyResult,
  DoctorDeps,
  DoctorErrorCode,
  DoctorExecResult,
  DoctorItem,
  DoctorReport,
  DoctorScope,
  DoctorTargetId,
} from "./doctor-types.js";

export { planInstallTarget } from "./doctor-install-catalog.js";
export type { DoctorInstallPlan, DoctorInstallStep } from "./doctor-install-catalog.js";

export interface DoctorApplyOptions {
  confirm?: boolean;
  targets: readonly string[];
  scope?: DoctorScope;
  signal?: AbortSignal;
}

function isPermissionFailure(result: DoctorExecResult): boolean {
  const text = `${result.stderr}\n${result.stdout}\n${result.error ?? ""}`;
  return (
    result.errorCode === "EACCES" ||
    result.errorCode === "EPERM" ||
    /permission denied|access is denied|requires elevation|must be run as root|operation not permitted/i.test(text)
  );
}
function classifyExecFailure(result: DoctorExecResult): DoctorErrorCode {
  if (result.aborted) return "aborted";
  if (result.timedOut) return "timeout";
  if (isPermissionFailure(result)) return "permission-denied";
  if (result.errorCode === "ENOENT" || result.status === 126 || result.status === 127) return "not-found";
  return "command-failed";
}
function failureDetail(result: DoctorExecResult): string {
  const output = `${result.stderr}\n${result.stdout}`.trim();
  const line = output.split(/\r?\n/).find((entry) => entry.trim().length > 0) ?? result.error ?? "command failed";
  return line.trim().slice(0, 220);
}

async function runCommandStep(
  deps: DoctorDeps,
  step: DoctorInstallStep,
  signal?: AbortSignal,
): Promise<DoctorExecResult> {
  return deps.exec(step.file, step.args, {
    timeoutMs: step.timeoutMs,
    env: deps.env,
    ...(step.cwd ? { cwd: step.cwd } : {}),
    ...(signal ? { signal } : {}),
  });
}

function failedAction(
  target: DoctorTargetId,
  message: string,
  errorCode: DoctorErrorCode,
  command?: string[],
  exitCode?: number | null,
): DoctorApplyAction {
  return {
    target,
    status: "failed",
    message,
    errorCode,
    ...(command ? { command } : {}),
    ...(typeof exitCode === "number" ? { exitCode } : {}),
  };
}

function step(file: string, args: string[], timeoutMs: number, cwd?: string): DoctorInstallStep {
  return { file, args, timeoutMs, ...(cwd ? { cwd } : {}) };
}

async function applyRepoUpdate(deps: DoctorDeps, signal?: AbortSignal): Promise<DoctorApplyAction> {
  const target: DoctorTargetId = "repo-update";
  const api = deps.platform === "win32" ? win32 : posix;
  const repoRoot = api.resolve(deps.packageRoot, "..", "..");
  const plan = await planInstallTarget(target, deps);
  let checkout = false;
  try { checkout = deps.existsSync(api.join(repoRoot, ".git")); } catch { checkout = false; }
  if (!checkout) {
    const probe = await runCommandStep(deps, step("git", ["rev-parse", "--is-inside-work-tree"], 5_000, repoRoot), signal);
    if (!probe.ok || probe.stdout.trim() !== "true") {
      return failedAction(target, "Not a git checkout; repository update is unavailable.", "not-a-checkout", ["git", "rev-parse", "--is-inside-work-tree"]);
    }
  }
  const status = await runCommandStep(deps, step("git", ["status", "--porcelain"], 10_000, repoRoot), signal);
  if (!status.ok) {
    return failedAction(target, `Unable to inspect git status: ${failureDetail(status)}`, classifyExecFailure(status), ["git", "status", "--porcelain"], status.status);
  }
  if (status.stdout.trim().length > 0) {
    return failedAction(target, "Repository has uncommitted changes; repo-update requires a clean working tree.", "git-dirty");
  }
  for (const command of plan.steps) {
    if (signal?.aborted) return failedAction(target, "Repository update aborted.", "aborted");
    const result = await runCommandStep(deps, command, signal);
    if (!result.ok) {
      return failedAction(
        target,
        `Command failed: ${command.file} ${command.args.join(" ")}: ${failureDetail(result)}`,
        classifyExecFailure(result),
        [command.file, ...command.args],
        result.status,
      );
    }
  }
  return { target, status: "fixed", message: "Repository updated, dependencies installed, and dist rebuilt." };
}

async function applyOpencodeConfig(deps: DoctorDeps, scope: DoctorScope): Promise<DoctorApplyAction> {
  const target: DoctorTargetId = "opencode-config";
  const path = selectOpenCodeConfigPath(deps, scope);
  try {
    const result = applyOpenCodeConfigPatch({
      path,
      packageRoot: deps.packageRoot,
      platform: deps.platform,
      existsSync: deps.existsSync,
      readText: deps.readText,
    });
    try { await deps.reloadMcp?.(); } catch { /* best effort */ }
    try { await deps.reloadSkill?.(); } catch { /* best effort */ }
    if (!result.changed) {
      return { target, status: "already_ok", message: `OpenCode configuration already satisfied requirements at ${path}.` };
    }
    const warningText = result.warnings.length > 0 ? ` Warnings: ${result.warnings.join(" ")}` : "";
    return { target, status: "fixed", message: `Updated OpenCode configuration at ${path}.${warningText}` };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const code =
      (error as { code?: unknown } | undefined)?.code === "config-io-error" ||
      message.startsWith("config-io-error")
        ? "config-io-error"
        : "config-invalid";
    return failedAction(target, `Unable to update OpenCode configuration: ${message}`, code);
  }
}

async function applyKritaBridge(deps: DoctorDeps): Promise<DoctorApplyAction> {
  const target: DoctorTargetId = "krita-bridge";
  try {
    const result = installKritaBridge(deps);
    return {
      target,
      status: "fixed",
      restartRequired: true,
      message: `Installed Krita bridge files (${result.files.length}) and enabled them in ${result.kritaRcPath}. Restart Krita to load the plugin.`,
    };
  } catch (error) {
    return failedAction(
      target,
      `Unable to install Krita bridge: ${error instanceof Error ? error.message : String(error)}`,
      "source-missing",
    );
  }
}

function nodeGateFailure(before: DoctorReport, target: DoctorTargetId): DoctorApplyAction | undefined {
  const node = before.items.find((item) => item.id === "node");
  if (node?.status === "ok") return undefined;
  const version = node?.version ? `Node.js ${node.version}` : "Node.js";
  return failedAction(
    target,
    `${version} does not meet the HyperFrames requirement (Node.js >= 22.19).`,
    "node-too-old",
  );
}

async function applyInstallTarget(
  deps: DoctorDeps,
  target: DoctorTargetId,
  before: DoctorReport,
  scope: DoctorScope,
  signal?: AbortSignal,
): Promise<DoctorApplyAction> {
  if (target === "repo-update") return applyRepoUpdate(deps, signal);
  if (target === "opencode-config") return applyOpencodeConfig(deps, scope);
  if (target === "krita-bridge") return applyKritaBridge(deps);
  if (target === "hyperframes" || target === "hyperframes-skills") {
    const gate = nodeGateFailure(before, target);
    if (gate) return gate;
  }
  const plan: DoctorInstallPlan = await planInstallTarget(target, deps);
  if (plan.steps.length === 0) {
    return failedAction(
      target,
      `No installer is available for ${doctorTargetTitle(target)}. Manual action: ${plan.manualCommand}`,
      "not-found",
    );
  }
  for (const command of plan.steps) {
    if (signal?.aborted) {
      return { target, status: "skipped", message: "Aborted before running installer.", errorCode: "aborted" };
    }
    const result = await runCommandStep(deps, command, signal);
    if (!result.ok) {
      const errorCode = classifyExecFailure(result);
      const manual =
        errorCode === "permission-denied"
          ? ` Permission was denied; run manually with elevation: ${plan.manualCommand}`
          : ` Manual command: ${plan.manualCommand}`;
      return failedAction(
        target,
        `Installer failed: ${failureDetail(result)}.${manual}`,
        errorCode,
        [command.file, ...command.args],
        result.status,
      );
    }
  }
  return {
    target,
    status: "installed",
    message: `Installed ${doctorTargetTitle(target)}. Open a new session or restart OpenCode if the CLI is not yet on PATH.`,
  };
}

function validateScope(scope: string | undefined): DoctorScope {
  const resolved = scope ?? "all";
  if (!(DOCTOR_SCOPES as readonly string[]).includes(resolved)) {
    throw new TypeError(`invalid-scope: ${String(scope)}`);
  }
  return resolved as DoctorScope;
}
function validateTargets(raw: readonly string[]): Array<DoctorTargetId | "all"> {
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new TypeError("invalid-targets: targets must be a non-empty array.");
  }
  const allowed = new Set<string>(["all", ...DOCTOR_TARGET_IDS]);
  for (const target of raw) {
    if (typeof target !== "string" || !allowed.has(target)) {
      throw new TypeError(`invalid-targets: unknown target ${String(target)}`);
    }
  }
  return [...new Set(raw)] as Array<DoctorTargetId | "all">;
}

/** Applies install/fix targets sequentially, re-probing before and after. */
export async function applyDoctor(
  deps: DoctorDeps,
  options: DoctorApplyOptions,
): Promise<DoctorApplyResult> {
  if (options.confirm !== true) {
    throw new TypeError("confirmation-required: oc_doctor_apply requires confirm: true.");
  }
  const scope = validateScope(options.scope);
  const validated = validateTargets(options.targets);
  const signal = options.signal ?? deps.signal;
  const activeDeps = signal && deps.signal !== signal ? { ...deps, signal } : deps;
  const before = await runDoctor(activeDeps, { scope });
  const selected = new Set<DoctorTargetId>();
  if (validated.includes("all")) {
    for (const item of before.items) {
      if (!item.target || item.target === "repo-update") continue;
      if (item.status === "missing" || item.status === "outdated" || item.status === "unsupported") {
        selected.add(item.target);
      }
    }
  }
  for (const target of validated) if (target !== "all") selected.add(target);
  const requested = DOCTOR_TARGET_IDS.filter((target) => selected.has(target));
  const actions: DoctorApplyAction[] = [];
  for (const target of requested) {
    if (signal?.aborted) {
      actions.push({ target, status: "skipped", message: "Aborted before action.", errorCode: "aborted" });
      continue;
    }
    const current = before.items.find((item) => item.target === target);
    if (target !== "repo-update" && (current?.status === "ok" || (current?.status === "warning" && !current.fixable))) {
      actions.push({ target, status: "already_ok", message: current?.status === "ok" ? `${doctorTargetTitle(target)} is already up to date.` : `${doctorTargetTitle(target)} needs no automatic change: ${current?.summary}` });
      continue;
    }
    try {
      actions.push(await applyInstallTarget(activeDeps, target, before, scope, signal));
    } catch (error) {
      actions.push(
        failedAction(
          target,
          `Unexpected error: ${error instanceof Error ? error.message : String(error)}`,
          "unknown",
        ),
      );
    }
  }
  const after = await runDoctor(activeDeps, { scope });
  const statusFor = (report: DoctorReport, target: DoctorTargetId): DoctorItem["status"] | undefined =>
    report.items.find((item) => item.target === target)?.status;
  const actionable = new Set<DoctorItem["status"]>(["missing", "outdated", "unsupported", "error"]);
  const fixed = requested.filter((target) => {
    const prior = statusFor(before, target);
    return prior !== undefined && prior !== "ok" && statusFor(after, target) === "ok";
  });
  const restartPending = new Set(
    actions
      .filter((action) => action.restartRequired === true && action.status !== "failed")
      .map((action) => action.target),
  );
  const remaining = requested.filter((target) => {
    const now = statusFor(after, target);
    if (now === undefined) return false;
    if (actionable.has(now)) return true;
    return now === "warning" && restartPending.has(target);
  });
  const regressed = DOCTOR_TARGET_IDS.filter((target) => {
    const prior = statusFor(before, target);
    const now = statusFor(after, target);
    return prior === "ok" && now !== undefined && actionable.has(now);
  });
  const ok =
    actions.every((action) => action.status !== "failed" && action.status !== "skipped") &&
    remaining.length === 0;
  return {
    ok,
    scope,
    requested,
    actions,
    before,
    after,
    diff: { fixed, remaining, regressed },
  };
}
