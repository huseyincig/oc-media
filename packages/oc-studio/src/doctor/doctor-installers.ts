import { mkdirSync } from "node:fs";
import { applyOpenCodeConfigPatch, repoRootOf } from "./doctor-config-patch.js";
import { isGitMonorepoCheckout } from "./doctor-repo-probe.js";
import { installKritaBridge } from "./doctor-krita-bridge.js";
import { FLATHUB_REPO_URL, planInstallTarget, planNativeLinuxFallback } from "./doctor-install-catalog.js";
import type { DoctorInstallPlan, DoctorInstallStep } from "./doctor-install-catalog.js";
import { applyRealesrganInstall, installEdgeTts, planUvPipxToolInstall } from "./doctor-local-tools.js";
import { pathApiFor } from "./doctor-path.js";
import { scrubInstallerEnv } from "./doctor-proc.js";
import { applyOcStudioModels } from "./doctor-models.js";
import { completeWindowsTesseract, inspectTesseract } from "./doctor-optional-tools.js";
import { detectMakeMyClipConfig, isProjectConfigPath, selectOpenCodeConfigPath } from "./doctor-opencode-config.js";
import { runDoctor } from "./doctor-probes-env.js";
import { linkSeslenTts } from "./doctor-seslen-tts.js";
import { applyWhisperCppInstall, applyWhisperModelInstall, linkManagedMakeMyClip } from "./doctor-video-install.js";
import { probeHyperframes } from "./doctor-probes-apps.js";
import { isMakeMyClipInstalled, probeMakeMyClip } from "./doctor-video-tools.js";
import { compareVersions, installSpec, shortVersion, upstream } from "./upstream-manifest.js";
import {
  DOCTOR_ALL_TARGETS, DOCTOR_OPTIONAL_TARGETS, DOCTOR_SCOPES, DOCTOR_TARGET_IDS, doctorTargetTitle,
} from "./doctor-types.js";
import type {
  DoctorApplyAction, DoctorApplyResult, DoctorDeps, DoctorErrorCode, DoctorExecResult,
  DoctorItem, DoctorReport, DoctorScope, DoctorTargetId,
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
    /permission denied|access is denied|requires elevation|must be run as root|operation not permitted|password is required|terminal is required|no tty present|not allowed to execute|in the sudoers|\bEACCES\b|\bEPERM\b/i.test(text)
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

function mergeCommandEnv(base: NodeJS.ProcessEnv, override: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const keys = new Set(Object.keys(override).map((key) => key.toLowerCase()));
  const merged = Object.fromEntries(Object.entries(base).filter(([key]) => !keys.has(key.toLowerCase())));
  return { ...merged, ...override };
}

async function runCommandStep(deps: DoctorDeps, step: DoctorInstallStep, signal?: AbortSignal): Promise<DoctorExecResult> {
  return deps.exec(step.file, step.args, {
    timeoutMs: step.timeoutMs,
    env: scrubInstallerEnv(step.env ? mergeCommandEnv(deps.env, step.env) : deps.env),
    ...(step.cwd ? { cwd: step.cwd } : {}),
    ...(signal ? { signal } : {}),
  });
}

function failedAction(target: DoctorTargetId, message: string, errorCode: DoctorErrorCode, command?: string[], exitCode?: number | null): DoctorApplyAction {
  return {
    target, status: "failed", message, errorCode,
    ...(command ? { command } : {}), ...(typeof exitCode === "number" ? { exitCode } : {}),
  };
}

const step = (file: string, args: string[], timeoutMs: number, cwd?: string): DoctorInstallStep =>
  ({ file, args, timeoutMs, ...(cwd ? { cwd } : {}) });

async function applyRepoUpdate(deps: DoctorDeps, signal?: AbortSignal): Promise<DoctorApplyAction> {
  const target: DoctorTargetId = "repo-update";
  const repoRoot = repoRootOf(deps.packageRoot, deps.platform);
  if (!isGitMonorepoCheckout(deps)) {
    return { target, status: "skipped", message: "Not a git checkout; repository update is unavailable.", errorCode: "not-a-checkout" };
  }
  const plan = await planInstallTarget(target, deps);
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
  const isProjectConfig = isProjectConfigPath(deps, path);
  try {
    const makeMyClip = await detectMakeMyClipConfig(deps, isProjectConfig);
    const result = applyOpenCodeConfigPatch({
      path,
      packageRoot: deps.packageRoot,
      platform: deps.platform,
      existsSync: deps.existsSync,
      readText: deps.readText,
      ...(makeMyClip ? { makeMyClip } : {}),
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

async function applyKritaBridge(deps: DoctorDeps, before?: DoctorReport): Promise<DoctorApplyAction> {
  const target: DoctorTargetId = "krita-bridge";
  try {
    const wasRunning = before?.items.some((item) => item.id === "krita-bridge" && item.summary.includes("responding on loopback")) ?? false;
    const result = installKritaBridge(deps);
    return {
      target,
      status: "fixed",
      restartRequired: wasRunning,
      message: wasRunning
        ? `Updated Krita bridge files (${result.files.length}) and enabled them in ${result.kritaRcPath}. Restart running Krita to reload the plugin.`
        : `Installed Krita bridge files (${result.files.length}) and enabled them in ${result.kritaRcPath}. Ready on demand when Krita tools run.`,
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
  return failedAction(target, `${version} does not meet the HyperFrames requirement (Node.js >= ${shortVersion(upstream.node.min)}).`, "node-too-old");
}

function makeMyClipNodeGate(before: DoctorReport): DoctorApplyAction | undefined {
  const node = before.items.find((item) => item.id === "node");
  const min = upstream["node-makemyclip"].min;
  const order = node?.version ? compareVersions(node.version, min) : undefined;
  if (order === 0 || order === 1) return undefined;
  const detected = node?.version ? `Node.js ${node.version}` : "Node.js";
  return failedAction("makemyclip", `${detected} does not meet the MakeMyClip Editor requirement (Node.js >= ${shortVersion(min)}). Upgrade Node.js from https://nodejs.org and retry.`, "node-too-old");
}

/** An install can succeed while an older copy earlier on PATH keeps winning. */
async function shadowedUpgradeFailure(deps: DoctorDeps, target: DoctorTargetId): Promise<DoctorApplyAction | undefined> {
  if (target !== "hyperframes" && target !== "makemyclip") return undefined;
  const item = target === "hyperframes" ? await probeHyperframes(deps) : await probeMakeMyClip(deps);
  if (item.status !== "outdated") return undefined;
  return failedAction(
    target,
    `Installed ${installSpec(target)}, but ${item.path} (version ${item.version}) is still the one that resolves. ` +
      "Remove or update that copy, or put the new install earlier on PATH.",
    "command-failed",
  );
}

function executableName(file: string): string {
  return file.replace(/\\/g, "/").split("/").pop()?.toLowerCase() ?? file.toLowerCase();
}

function isFlatpakPlan(plan: DoctorInstallPlan): boolean {
  return plan.steps.length > 0 && plan.steps.every((command) => executableName(command.file) === "flatpak");
}

type PlanRunOutcome =
  | { status: "ok" }
  | { status: "aborted" }
  | {
      status: "failed";
      result: DoctorExecResult;
      command: DoctorInstallStep;
      fallbackPrefix?: string;
    };

async function runInstallPlan(
  deps: DoctorDeps,
  target: DoctorTargetId,
  plan: DoctorInstallPlan,
  signal: AbortSignal | undefined,
  executedOnce: Set<string>,
): Promise<PlanRunOutcome> {
  const flatpakPlan = isFlatpakPlan(plan);
  let flatpakUser = false;
  for (const command of plan.steps) {
    if (signal?.aborted) return { status: "aborted" };
    if (command.onceKey && executedOnce.has(command.onceKey)) continue;
    if (command.onceKey) executedOnce.add(command.onceKey);
    let activeCommand = command;
    if (
      flatpakPlan &&
      executableName(command.file) === "flatpak" &&
      command.args[0] === "install" &&
      flatpakUser &&
      !command.args.includes("--user")
    ) {
      const args = [...command.args];
      const flathubIndex = args.indexOf("flathub");
      if (flathubIndex >= 0) args.splice(flathubIndex, 0, "--user");
      else args.push("--user");
      activeCommand = { ...command, args };
    }
    let result = await runCommandStep(deps, activeCommand, signal);
    let fallbackPrefix: string | undefined;
    if (
      !result.ok &&
      target === "hyperframes" &&
      deps.platform !== "win32" &&
      command.file === "npm" &&
      command.args[0] === "install" &&
      command.args.includes("-g") &&
      (classifyExecFailure(result) === "permission-denied" || result.errorCode === "EACCES")
    ) {
      const api = pathApiFor(deps.platform, deps.homeDir);
      const prefix = api.join(deps.homeDir, ".local");
      try {
        mkdirSync(prefix, { recursive: true });
      } catch {
        // Let npm report any remaining filesystem error.
      }
      fallbackPrefix = prefix;
      activeCommand = {
        ...command,
        args: ["install", "-g", "--prefix", prefix, command.args.at(-1) ?? installSpec("hyperframes")],
      };
      result = await runCommandStep(deps, activeCommand, signal);
    }
    if (
      !result.ok &&
      !result.aborted &&
      flatpakPlan &&
      executableName(command.file) === "flatpak" &&
      command.args[0] === "remote-add" &&
      !command.args.includes("--user")
    ) {
      const repoUrl = command.args[command.args.length - 1] ?? FLATHUB_REPO_URL;
      activeCommand = {
        ...command,
        args: ["remote-add", "--if-not-exists", "--user", "flathub", repoUrl],
      };
      result = await runCommandStep(deps, activeCommand, signal);
      if (result.ok) flatpakUser = true;
    }
    if (!result.ok) {
      return {
        status: "failed",
        result,
        command: activeCommand,
        ...(fallbackPrefix !== undefined ? { fallbackPrefix } : {}),
      };
    }
  }
  return { status: "ok" };
}

function planFailureAction(
  target: DoctorTargetId,
  outcome: Extract<PlanRunOutcome, { status: "failed" }>,
  planManualCommand: string,
): DoctorApplyAction {
  const { result, command, fallbackPrefix } = outcome;
  let errorCode = classifyExecFailure(result);
  if (
    errorCode !== "permission-denied" &&
    errorCode !== "aborted" &&
    errorCode !== "timeout" &&
    executableName(command.file) === "sudo" &&
    command.args[0] === "-n"
  ) {
    errorCode = "permission-denied";
  }
  const manualCommand =
    fallbackPrefix !== undefined
      ? `npm ${command.args.join(" ")}`
      : planManualCommand;
  const manual =
    errorCode === "permission-denied"
      ? ` Permission was denied; run manually with elevation: ${manualCommand}`
      : ` Manual command: ${manualCommand}`;
  return failedAction(
    target,
    `Installer failed: ${failureDetail(result)}.${manual}`,
    errorCode,
    [command.file, ...command.args],
    result.status,
  );
}

async function applyModelsWithReload(deps: DoctorDeps, scope: DoctorScope): Promise<DoctorApplyAction> {
  const action = await applyOcStudioModels(deps, scope);
  if (action.status !== "fixed") return action;
  if (typeof deps.reloadAgent !== "function") {
    return { ...action, restartRequired: true };
  }
  try {
    await deps.reloadAgent();
    return action;
  } catch {
    return { ...action, restartRequired: true };
  }
}

async function applyWindowsTesseract(
  deps: DoctorDeps,
  signal: AbortSignal | undefined,
  executedOnce: Set<string>,
): Promise<DoctorApplyAction> {
  const target = "tesseract" as const;
  // winget fails on an already installed package, so only run it when the binary is absent.
  if (!(await inspectTesseract(deps)).path) {
    const plan = await planInstallTarget(target, deps);
    const outcome = await runInstallPlan(deps, target, plan, signal, executedOnce);
    if (outcome.status === "failed") return planFailureAction(target, outcome, plan.manualCommand);
    if (outcome.status === "aborted") {
      return { target, status: "skipped", message: "Aborted before running installer.", errorCode: "aborted" };
    }
  }
  return completeWindowsTesseract(deps, signal);
}

async function applyInstallTarget(
  deps: DoctorDeps,
  target: DoctorTargetId,
  before: DoctorReport,
  scope: DoctorScope,
  signal: AbortSignal | undefined,
  executedOnce: Set<string>,
): Promise<DoctorApplyAction> {
  if (target === "repo-update") return applyRepoUpdate(deps, signal);
  if (target === "opencode-config") return applyOpencodeConfig(deps, scope);
  if (target === "oc-studio-models") return applyModelsWithReload(deps, scope);
  if (target === "krita-bridge") return applyKritaBridge(deps, before);
  if (target === "realesrgan") return applyRealesrganInstall(deps, signal);
  if (target === "edge-tts") return installEdgeTts(deps, signal);
  if (target === "tesseract" && deps.platform === "win32") return applyWindowsTesseract(deps, signal, executedOnce);
  if (target === "whisper-cpp") return applyWhisperCppInstall(deps, signal);
  if (target === "whisper-model") return applyWhisperModelInstall(deps, signal);
  if (target === "makemyclip") {
    const gate = makeMyClipNodeGate(before);
    if (gate) return gate;
  }
  if (target === "hyperframes" || target === "hyperframes-skills") {
    const gate = nodeGateFailure(before, target);
    if (gate) return gate;
  }
  const plan: DoctorInstallPlan = await planInstallTarget(target, deps);
  if (plan.steps.length === 0) {
    if (target === "makemyclip-skills" && plan.kind === "internal") {
      return { target, status: "already_ok", message: plan.manualCommand };
    }
    return failedAction(
      target,
      `No installer is available for ${doctorTargetTitle(target)}. Manual action: ${plan.manualCommand}`,
      "not-found",
    );
  }
  let outcome = await runInstallPlan(deps, target, plan, signal, executedOnce);
  if (
    outcome.status === "failed" &&
    deps.platform === "linux" &&
    isFlatpakPlan(plan) &&
    !signal?.aborted
  ) {
    const fallback = await planNativeLinuxFallback(target, deps);
    if (fallback && fallback.steps.length > 0) {
      const fallbackOutcome = await runInstallPlan(deps, target, fallback, signal, executedOnce);
      if (fallbackOutcome.status === "ok") {
        outcome = fallbackOutcome;
      } else if (fallbackOutcome.status === "failed") {
        return planFailureAction(target, fallbackOutcome, fallback.manualCommand);
      } else {
        outcome = fallbackOutcome;
      }
    }
  }
  if (outcome.status === "failed" && deps.platform === "linux" && target === "yt-dlp" && !signal?.aborted) {
    const fallback = await planUvPipxToolInstall(deps, "yt-dlp", "yt-dlp");
    if (fallback && fallback.steps.length > 0) {
      const altPlan: DoctorInstallPlan = { target, kind: "command", steps: fallback.steps, manualCommand: fallback.manualCommand };
      const fallbackOutcome = await runInstallPlan(deps, target, altPlan, signal, executedOnce);
      if (fallbackOutcome.status === "failed") return planFailureAction(target, fallbackOutcome, fallback.manualCommand);
      outcome = fallbackOutcome;
    }
  }
  if (outcome.status === "aborted") {
    return { target, status: "skipped", message: "Aborted before running installer.", errorCode: "aborted" };
  }
  if (outcome.status === "failed") return planFailureAction(target, outcome, plan.manualCommand);
  if (target === "makemyclip") linkManagedMakeMyClip(deps); else if (target === "seslen-tts") linkSeslenTts(deps);
  const shadowed = await shadowedUpgradeFailure(deps, target);
  if (shadowed) return shadowed;
  return {
    target,
    status: "installed",
    message: target === "antv-infographic"
      ? `Installed ${doctorTargetTitle(target)}; oc_infographic can render now.`
      : `Installed ${doctorTargetTitle(target)}. Open a new session or restart OpenCode if the CLI is not yet on PATH.`,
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
  const fromAll = validated.includes("all");
  const explicitTargets = new Set(validated.filter((target): target is DoctorTargetId => target !== "all"));
  const unsupportedSkip = (target: DoctorTargetId): DoctorItem | undefined => {
    if (!fromAll || explicitTargets.has(target)) return undefined;
    const item = before.items.find((entry) => entry.target === target);
    return item?.status === "unsupported" && !item.fixable ? item : undefined;
  };
  const selected = new Set<DoctorTargetId>();
  if (fromAll) {
    const allTargets = new Set<DoctorTargetId>(DOCTOR_ALL_TARGETS);
    for (const item of before.items) {
      if (!item.target || !allTargets.has(item.target)) continue;
      if (item.status === "missing" || item.status === "outdated" || item.status === "unsupported" ||
          ((item.status === "warning" || item.status === "error") && item.fixable)) {
        selected.add(item.target);
      }
    }
  }
  for (const target of validated) if (target !== "all") selected.add(target);
  const beforeMakeMyClip = before.items.find((item) => item.target === "makemyclip");
  const makeMyClipInBatch = selected.has("makemyclip") &&
    !(beforeMakeMyClip && isMakeMyClipInstalled(beforeMakeMyClip)) && !unsupportedSkip("makemyclip");
  if (makeMyClipInBatch) selected.add("opencode-config");
  const requested = DOCTOR_TARGET_IDS.filter((target) => selected.has(target));
  const actions: DoctorApplyAction[] = [];
  const executedOnce = new Set<string>();
  const skippedUnsupported = new Set<DoctorTargetId>();
  for (const target of requested) {
    if (signal?.aborted) {
      actions.push({ target, status: "skipped", message: "Aborted before action.", errorCode: "aborted" });
      continue;
    }
    const unsupported = unsupportedSkip(target);
    if (unsupported) {
      skippedUnsupported.add(target);
      actions.push({
        target, status: "skipped",
        message: unsupported.hint ?? unsupported.summary,
        ...(unsupported.errorCode ? { errorCode: unsupported.errorCode } : {}),
      });
      continue;
    }
    const current = before.items.find((item) => item.target === target);
    const selfChecksOk = target === "repo-update" || target === "oc-studio-models";
    const forceOpencodeAfterMakeMyClip = makeMyClipInBatch && target === "opencode-config";
    const optionalPending = DOCTOR_OPTIONAL_TARGETS.includes(target) && current?.fixable === true;
    if (!selfChecksOk && !optionalPending && !forceOpencodeAfterMakeMyClip && (current?.status === "ok" || (current?.status === "warning" && !current.fixable))) {
      actions.push({ target, status: "already_ok", message: current?.status === "ok" ? `${doctorTargetTitle(target)} is already up to date.` : `${doctorTargetTitle(target)} needs no automatic change: ${current?.summary}` });
      continue;
    }
    try {
      actions.push(await applyInstallTarget(activeDeps, target, before, scope, signal, executedOnce));
    } catch (error) {
      actions.push(failedAction(target, `Unexpected error: ${error instanceof Error ? error.message : String(error)}`, "unknown"));
    }
  }
  const after = await runDoctor(activeDeps, { scope });
  const itemFor = (report: DoctorReport, target: DoctorTargetId): DoctorItem | undefined =>
    report.items.find((item) => item.target === target);
  const actionable = new Set<DoctorItem["status"]>(["missing", "outdated", "unsupported", "error"]);
  const isActionable = (item: DoctorItem | undefined): boolean =>
    item !== undefined && (actionable.has(item.status) || (item.status === "warning" && item.fixable));
  const pendingOptional = (item: DoctorItem | undefined): boolean =>
    item?.target !== undefined && DOCTOR_OPTIONAL_TARGETS.includes(item.target) && item.fixable;
  const fixed = requested.filter((target) => {
    const prior = itemFor(before, target);
    const now = itemFor(after, target);
    if (prior === undefined || now?.status !== "ok" || pendingOptional(now)) return false;
    return prior.status !== "ok" || pendingOptional(prior);
  });
  const restartPending = new Set(actions
    .filter((action) => action.restartRequired === true && action.status !== "failed")
    .map((action) => action.target));
  const remaining = requested.filter((target) => {
    if (skippedUnsupported.has(target)) return false;
    const now = itemFor(after, target);
    if (!now) return false;
    if (isActionable(now) || pendingOptional(now)) return true;
    return now.status === "warning" && restartPending.has(target);
  });
  const regressed = DOCTOR_TARGET_IDS.filter((target) => {
    const prior = itemFor(before, target)?.status;
    return prior === "ok" && isActionable(itemFor(after, target));
  });
  const ok = actions.every((action) => action.status !== "failed" &&
    (action.status !== "skipped" || skippedUnsupported.has(action.target))) && remaining.length === 0;
  return { ok, scope, requested, actions, before, after, diff: { fixed, remaining, regressed } };
}
