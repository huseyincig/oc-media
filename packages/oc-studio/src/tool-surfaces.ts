import { readdirSync as fsReaddirSync, readFileSync as fsReadFileSync, statSync as fsStatSync, existsSync as fsExistsSync } from "node:fs";
import { dirname, join, relative, resolve as resolveNativePath } from "node:path";
import { scrubSecretEnv } from "./doctor/doctor-proc.js";
import { resolveWorkspacePath } from "./path-containment.js";
import {
  binaryExtraDirs, clipChildAlive as isAlive, defaultExec, defaultFind, defaultSpawn,
  terminateChild, waitForClipUrl, withClipNoOpenEnv,
} from "./tool-surfaces-clip.js";
import {
  HYPERFRAMES_CAPABILITIES,
  HYPERFRAMES_TITLE,
  MAKEMYCLIP_CAPABILITIES,
  MAKEMYCLIP_TITLE,
  MAX_MANAGED_CLIP_PROCESSES,
  TOOL_SURFACE_LAUNCH_TIMEOUT_MS,
  TOOL_SURFACE_LIST_TIMEOUT_MS,
  isLoopbackUrl,
  isRecord,
  nonEmpty,
  normalizeLoopbackUrl,
  parseJsonOutput,
  parsePreviewItems,
  selectedUrlFromOutput,
  withToolTimeout,
} from "./rpc-tool-surfaces.js";
import type {
  LaunchToolSurfaceOutput, ReadToolContextOutput, StopToolSurfaceOutput, ToolSurfaceCallOptions,
  ToolSurfaceChildLike, ToolSurfaceExecResult, ToolSurfaceFindOptions,
  ToolSurfaceInfo, ToolSurfaceManagerOptions, ToolSurfaceUpdatedEvent,
} from "./rpc-tool-surfaces.js";

export type {
  ToolSurfaceCallOptions, ToolSurfaceChildLike, ToolSurfaceExec, ToolSurfaceExecOptions,
  ToolSurfaceExecResult, ToolSurfaceFindOnPath, ToolSurfaceFindOptions, ToolSurfaceManagerOptions,
  ToolSurfaceReadableLike, ToolSurfaceSpawn, ToolSurfaceSpawnOptions,
} from "./rpc-tool-surfaces.js";
export {
  HYPERFRAMES_CAPABILITIES, HYPERFRAMES_TITLE, MAKEMYCLIP_CAPABILITIES, MAKEMYCLIP_TITLE,
  MAX_MANAGED_CLIP_PROCESSES, TOOL_SURFACE_LAUNCH_TIMEOUT_MS, TOOL_SURFACE_LIST_TIMEOUT_MS,
  isLoopbackUrl, normalizeLoopbackUrl,
} from "./rpc-tool-surfaces.js";

const HYPERFRAMES_SKIP_DIRS = new Set(["node_modules", ".git", "dist", ".oc-gimp", ".oc-inkscape", ".oc-krita", ".oc-pixabay"]);
const HYPERFRAMES_PROBE_TTL_MS = 3_000;
export const HYPERFRAMES_NO_COMPOSITION_DETAIL =
  "No HyperFrames composition in this workspace yet (needs hyperframes.json or index.html with data-composition-id).";

function isDirWithin(candidateDir: string, rootDir: string): boolean {
  const rel = relative(rootDir, candidateDir);
  return rel === "" || (!rel.startsWith("..") && !/^[a-zA-Z]:/.test(rel));
}

function hasHyperframesComposition(dir: string, exists: (p: string) => boolean): boolean {
  if (exists(join(dir, "hyperframes.json"))) return true;
  const indexPath = join(dir, "index.html");
  if (!exists(indexPath)) return false;
  try {
    const sample = fsReadFileSync(indexPath, "utf8").slice(0, 8192);
    return /data-composition-id\s*=|hyperframes/i.test(sample);
  } catch {
    return false;
  }
}

function findHyperframesCompositionDir(rootDir: string, exists: (p: string) => boolean): string | undefined {
  if (hasHyperframesComposition(rootDir, exists)) return rootDir;
  let bestDir: string | undefined;
  let bestMtime = -1;
  const walk = (dir: string, depth: number): void => {
    if (depth > 4) return;
    let entries;
    try { entries = fsReaddirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
      if (entry.name.startsWith(".") || HYPERFRAMES_SKIP_DIRS.has(entry.name)) continue;
      const full = join(dir, entry.name);
      if (hasHyperframesComposition(full, exists)) {
        let mtime = 0;
        try { mtime = fsStatSync(join(full, "index.html")).mtimeMs; } catch {
          try { mtime = fsStatSync(full).mtimeMs; } catch { mtime = 0; }
        }
        if (mtime >= bestMtime) { bestMtime = mtime; bestDir = full; }
      } else {
        walk(full, depth + 1);
      }
    }
  };
  walk(rootDir, 0);
  return bestDir;
}

function pickHyperframesSession(
  items: Array<{ url?: string; dir?: string }>,
  targetDir?: string,
): { url?: string; dir?: string } | undefined {
  const withUrl = items.filter((item) => Boolean(item.url));
  if (withUrl.length === 0) return undefined;
  if (targetDir) {
    const exact = withUrl.find((item) => item.dir && targetKeyMatch(item.dir, targetDir));
    if (exact) return exact;
    const nested = withUrl.find((item) => item.dir && isDirWithin(resolveNativePath(item.dir), resolveNativePath(targetDir)));
    if (nested) return nested;
  }
  return withUrl[0];
}

function targetKeyMatch(a: string, b: string): boolean {
  const normA = resolveNativePath(a);
  const normB = resolveNativePath(b);
  return process.platform === "win32" ? normA.toLowerCase() === normB.toLowerCase() : normA === normB;
}

function errorMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  return raw.split(/\r?\n/)[0]?.slice(0, 240) || "Tool surface operation failed.";
}

function hyperframesSurface(status: ToolSurfaceInfo["status"], fields: Partial<ToolSurfaceInfo> = {}): ToolSurfaceInfo {
  return { id: "hyperframes", title: HYPERFRAMES_TITLE, status, capabilities: [...HYPERFRAMES_CAPABILITIES], ...fields };
}
function makemyclipSurface(status: ToolSurfaceInfo["status"], fields: Partial<ToolSurfaceInfo> = {}): ToolSurfaceInfo {
  return { id: "makemyclip", title: MAKEMYCLIP_TITLE, status, capabilities: [...MAKEMYCLIP_CAPABILITIES], ...fields };
}
function cloneSurface(surface: ToolSurfaceInfo): ToolSurfaceInfo {
  return { ...surface, ...(surface.capabilities ? { capabilities: [...surface.capabilities] } : {}) };
}
/** Creates the injectable HyperFrames + MakeMyClip surface manager. */
export function createToolSurfaceManager(options: ToolSurfaceManagerOptions = {}) {
  const exec = options.exec ?? defaultExec;
  const spawn = options.spawn ?? defaultSpawn;
  const exists = options.existsSync ?? fsExistsSync;
  const find = options.findOnPath ?? defaultFind;
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  const launchTimeoutMs = options.launchTimeoutMs ?? TOOL_SURFACE_LAUNCH_TIMEOUT_MS;
  const commandTimeoutMs = options.commandTimeoutMs ?? TOOL_SURFACE_LIST_TIMEOUT_MS;
  const killGraceMs = options.killGraceMs ?? 500;
  const snapshots = new Map<string, ToolSurfaceInfo[]>();
  const hyperframesProbeAt = new Map<string, number>();
  let snapshotGen = 0;
  const toolGen: Record<string, number> = { hyperframes: 0, makemyclip: 0 };
  interface TerminableClip { child?: ToolSurfaceChildLike; termination?: Promise<void>; }
  interface ManagedClip extends TerminableClip {
    sessionID: string; targetDir: string; child: ToolSurfaceChildLike; url: string; exited: boolean;
  }
  interface PendingClip extends TerminableClip {
    key: string; targetDir: string; cancelled: boolean; cancelReason?: string;
    controller: AbortController; promise: Promise<LaunchToolSurfaceOutput>;
  }
  interface PendingHyperframes {
    targetDir: string; launchDir?: string; started: boolean; cancelled: boolean;
    promise: Promise<LaunchToolSurfaceOutput>;
  }
  const managedClips = new Map<string, ManagedClip>();
  const pendingClips = new Map<string, PendingClip>();
  const pendingHyperframes = new Map<string, PendingHyperframes>();
  const managedHyperframes = new Map<string, { detected: { file: string; prefix: string[] }; dir: string; workspace: string }>();
  /** Live clip of the requested directory, else one nested inside it; never a sibling project's. */
  const liveClipFor = (targetDir: string | undefined): ManagedClip | undefined => {
    if (!targetDir) return undefined;
    const isLive = (entry: ManagedClip): boolean => !entry.exited && isAlive(entry.child);
    const exact = managedClips.get(targetKey(targetDir));
    if (exact && isLive(exact)) return exact;
    return [...managedClips.values()].filter((entry) => isLive(entry) && isDirWithin(entry.targetDir, targetDir)).at(-1);
  };
  const terminateLaunch = (holder: TerminableClip): Promise<void> => {
    if (!holder.child) return Promise.resolve();
    holder.termination ??= terminateChild(holder.child, killGraceMs);
    return holder.termination;
  };
  let disposed = false;
  const notify = (event: ToolSurfaceUpdatedEvent): void => {
    try {
      const result = options.onSurfaceChange?.(event);
      if (result && typeof (result as Promise<unknown>).then === "function") void (result as Promise<unknown>).catch(() => undefined);
    } catch {
      // Observability only.
    }
  };
  const resolveWorkspace = (raw?: string): string => nonEmpty(raw) ?? nonEmpty(options.workspaceDir) ?? process.cwd();
  const workspaceKey = (workspace: string): string => {
    const resolved = resolveWorkspacePath(workspace, ".") ?? workspace;
    return process.platform === "win32" ? resolved.toLowerCase() : resolved;
  };

  const targetKey = (targetDir: string): string => process.platform === "win32" ? targetDir.toLowerCase() : targetDir;
  const resolveTargetDir = (workspace: string, target: { project?: string; path?: string }): { dir?: string; error?: string } => {
    const root = resolveWorkspacePath(workspace, ".");
    if (!root) return { error: "Workspace directory is invalid." };
    const rawPath = nonEmpty(target.path);
    if (rawPath) {
      const resolved = resolveWorkspacePath(root, rawPath);
      if (!resolved) return { error: "Path is outside the workspace." };
      try {
        if (!fsStatSync(resolved).isDirectory()) {
          const parent = resolveWorkspacePath(root, dirname(resolved));
          return parent ? { dir: resolveNativePath(parent) } : { error: "Path is outside the workspace." };
        }
      } catch {
        // Non-existent paths remain directory targets.
      }
      return { dir: resolveNativePath(resolved) };
    }
    const rawProject = nonEmpty(target.project);
    if (rawProject) {
      if (rawProject === "all" || rawProject === "__brand__" || rawProject === ".") return { dir: resolveNativePath(root) };
      if (rawProject === ".." || /[\0/\\]/.test(rawProject)) return { error: "Project path is outside the workspace." };
      const resolved = resolveWorkspacePath(root, `projects/${rawProject}`);
      return resolved ? { dir: resolveNativePath(resolved) } : { error: "Project path is outside the workspace." };
    }
    return { dir: resolveNativePath(root) };
  };
  const normalizeCall = (first: unknown, second?: unknown): ToolSurfaceCallOptions => {
    if (typeof first === "string") return { sessionID: first, ...(typeof second === "string" ? { project: second } : isRecord(second) ? second : {}) } as ToolSurfaceCallOptions;
    if (!isRecord(first)) return {};
    const merged = { ...first, ...(isRecord(second) ? second : {}) };
    const result: ToolSurfaceCallOptions = {};
    for (const key of ["sessionID", "workspaceDir", "project", "path", "toolId"] as const) {
      if (typeof merged[key] === "string") result[key] = merged[key] as string;
    }
    return result;
  };

  const runExec = async (
    command: { file: string; prefix: string[] }, args: string[], workspace: string, timeoutMs = commandTimeoutMs,
  ): Promise<ToolSurfaceExecResult> => {
    try {
      return (await withToolTimeout(exec(command.file, [...command.prefix, ...args], { timeoutMs, env, cwd: workspace }), timeoutMs)) ?? { ok: false, error: "Tool command returned no result." };
    } catch (error) {
      return { ok: false, error: errorMessage(error), stdout: "", stderr: "" };
    }
  };
  const resultOk = (result: ToolSurfaceExecResult): boolean => result.ok === true || result.status === 0;
  const resultError = (result: ToolSurfaceExecResult): string =>
    nonEmpty(result.error) ?? nonEmpty(result.stderr) ?? (result.timedOut ? "Tool command timed out." : "Tool command failed.");

  const findOptions: ToolSurfaceFindOptions = {
    env,
    existsSync: exists,
    extraDirs: binaryExtraDirs(platform),
    platform,
  };
  /** A PATH hit under the workspace's node_modules is client code, not an installed CLI. */
  const isWorkspaceModule = (workspace: string, file: string): boolean => {
    const resolved = resolveNativePath(workspace, file);
    return isDirWithin(resolved, resolveNativePath(workspace)) &&
      relative(resolveNativePath(workspace), resolved).split(/[\\/]/).includes("node_modules");
  };
  /** Configured, managed or PATH-installed CLI only; never one from the client workspace. */
  const detectHyperframes = async (workspace: string): Promise<{ file: string; prefix: string[] } | undefined> => {
    if (nonEmpty(options.hyperframesBinary)) return { file: options.hyperframesBinary!.trim(), prefix: [] };
    const direct = await Promise.resolve().then(() => find("hyperframes", findOptions)).catch(() => undefined);
    return direct && !isWorkspaceModule(workspace, direct) ? { file: direct, prefix: [] } : undefined;
  };
  const unavailableHyperframes = (): ToolSurfaceInfo =>
    hyperframesSurface("unavailable", { detail: "HyperFrames CLI is not installed." });
  /** Installed CLI with no running preview; a local fs check only, so it is safe on every read. */
  const idleHyperframesSurface = (targetDir: string | undefined): ToolSurfaceInfo => {
    const compDir = targetDir ? findHyperframesCompositionDir(targetDir, exists) : undefined;
    return compDir
      ? hyperframesSurface("available", { projectDir: compDir, launchable: true })
      : hyperframesSurface("stopped", {
          ...(targetDir ? { projectDir: targetDir } : {}),
          launchable: false,
          detail: HYPERFRAMES_NO_COMPOSITION_DETAIL,
        });
  };
  const detectClip = async (workspace: string): Promise<{ file: string; prefix: string[] } | undefined> => {
    if (nonEmpty(options.clipBinary)) {
      const file = options.clipBinary!.trim();
      if (platform === "win32" && /[\\/]clip\.exe$/i.test(file)) return undefined;
      return { file, prefix: [] };
    }
    if (platform === "win32") {
      const candidatePaths: string[] = [];
      const findCandidate = async (command: string): Promise<string | undefined> =>
        Promise.resolve().then(() => find(command, findOptions)).catch(() => undefined);
      const cmd = await findCandidate("clip.cmd");
      if (cmd) candidatePaths.push(cmd);
      const plain = await findCandidate("clip");
      if (plain && !candidatePaths.some((entry) => entry.toLowerCase() === plain.toLowerCase())) {
        candidatePaths.push(plain);
      }
      for (const file of candidatePaths) {
        if (/[\\/]clip\.exe$/i.test(file)) continue;
        const help = await runExec({ file, prefix: [] }, ["--help"], workspace, commandTimeoutMs);
        const raw = `${help.stdout ?? ""}\n${help.stderr ?? ""}\n${help.error ?? ""}`;
        if (/makemyclip/i.test(raw)) return { file, prefix: [] };
      }
      return undefined;
    }
    const found = await Promise.resolve().then(() => find("clip", findOptions)).catch(() => undefined);
    return found ? { file: found, prefix: [] } : undefined;
  };
  const mergeSnapshot = (workspace: string, surface: ToolSurfaceInfo): void => {
    snapshotGen += 1;
    toolGen[surface.id] = (toolGen[surface.id] ?? 0) + 1;
    const key = workspaceKey(workspace);
    const next = (snapshots.get(key) ?? []).filter((entry) => entry.id !== surface.id);
    next.push(cloneSurface(surface));
    next.sort((left, right) => left.id.localeCompare(right.id));
    snapshots.set(key, next);
  };
  const recordSnapshot = (workspace: string, surfaces: ToolSurfaceInfo[]): void => {
    snapshotGen += 1;
    for (const surface of surfaces) toolGen[surface.id] = (toolGen[surface.id] ?? 0) + 1;
    snapshots.set(workspaceKey(workspace), surfaces.map(cloneSurface));
  };

  const launchClip = async (workspace: string, targetDir: string, sessionID: string): Promise<LaunchToolSurfaceOutput> => {
    const key = targetKey(targetDir);
    const existing = managedClips.get(key);
    if (existing && !existing.exited && isAlive(existing.child)) {
      notify({ sessionID, toolId: "makemyclip", status: "running", url: existing.url });
      return { ok: true, surface: makemyclipSurface("running", { url: existing.url, projectDir: existing.targetDir }) };
    }
    if (existing) managedClips.delete(key);
    const pending = pendingClips.get(key);
    if (pending) return pending.promise;
    const aliveCount = [...managedClips.values()].filter((entry) => !entry.exited && isAlive(entry.child)).length + pendingClips.size;
    if (aliveCount >= MAX_MANAGED_CLIP_PROCESSES) {
      return { ok: false, error: `Maximum of ${MAX_MANAGED_CLIP_PROCESSES} managed tool processes reached.` };
    }
    const launching: PendingClip = {
      key, targetDir, cancelled: false, controller: new AbortController(),
      promise: Promise.resolve({ ok: false, error: "MakeMyClip UI was cancelled." }),
    };
    const task = (async (): Promise<LaunchToolSurfaceOutput> => {
      const clip = await detectClip(workspace);
      if (launching.cancelled || disposed) {
        return { ok: false, error: launching.cancelReason ?? "MakeMyClip UI was cancelled." };
      }
      if (!clip) return { ok: false, error: "MakeMyClip Editor CLI is not installed." };
      let child: ToolSurfaceChildLike;
      try {
        child = spawn(clip.file, [...clip.prefix, "ui"], {
          env: withClipNoOpenEnv({ ...scrubSecretEnv(env), MAKEMYCLIP_WORKSPACE: targetDir }),
          cwd: targetDir,
          stdio: ["ignore", "pipe", "ignore"] as unknown as ["ignore", "pipe", "pipe"],
          shell: false,
          windowsHide: true,
        });
      } catch (error) {
        return { ok: false, error: errorMessage(error) };
      }
      launching.child = child;
      if (launching.cancelled || disposed) {
        launching.cancelReason ??= "MakeMyClip UI was cancelled.";
        await terminateLaunch(launching);
        return { ok: false, error: launching.cancelReason };
      }
      const result = await waitForClipUrl(child, launchTimeoutMs, launching.controller.signal, launching.cancelReason);
      if (!result.url || disposed || launching.cancelled) {
        await terminateLaunch(launching);
        return { ok: false, error: launching.cancelReason ?? result.error ?? "MakeMyClip UI was cancelled." };
      }
      const entry: ManagedClip = { sessionID, targetDir, child, url: result.url, exited: false };
      managedClips.set(key, entry);
      const onStop = (): void => {
        // Intentional stops mark the entry first and report it themselves.
        if (entry.exited) return;
        entry.exited = true;
        if (managedClips.get(key) === entry) managedClips.delete(key);
        mergeSnapshot(workspace, makemyclipSurface("stopped", { projectDir: targetDir }));
        notify({ sessionID: "", toolId: "makemyclip", status: "stopped" });
      };
      child.on("exit", onStop);
      child.on("error", onStop);
      const surface = makemyclipSurface("running", { url: result.url, projectDir: targetDir });
      mergeSnapshot(workspace, surface);
      notify({ sessionID, toolId: "makemyclip", status: "running", url: result.url });
      return { ok: true, surface };
    })();
    launching.promise = task;
    pendingClips.set(key, launching);
    try {
      return await task;
    } finally {
      if (pendingClips.get(key) === launching) pendingClips.delete(key);
    }
  };
  const cancelPendingClip = async (key: string, reason: string): Promise<boolean> => {
    const pending = pendingClips.get(key);
    if (!pending) return false;
    pendingClips.delete(key);
    pending.cancelled = true;
    pending.cancelReason ??= reason;
    try { pending.controller.abort(); } catch { /* no-op */ }
    if (pending.child) await terminateLaunch(pending);
    return true;
  };

  const list = async (first?: unknown, second?: unknown): Promise<ToolSurfaceInfo[]> => {
    const call = normalizeCall(first, second);
    const workspace = resolveWorkspace(call.workspaceDir);
    const listGen = snapshotGen;
    const targetDir = resolveTargetDir(workspace, call).dir;
    const [hyperframes, clip] = await Promise.all([detectHyperframes(workspace), detectClip(workspace)]);
    let hyperframesInfo: ToolSurfaceInfo;
    if (!hyperframes) {
      hyperframesInfo = unavailableHyperframes();
    } else {
      const run = await runExec(hyperframes, ["preview", "--list", "--json"], workspace, commandTimeoutMs);
      const items = resultOk(run) ? parsePreviewItems(run.stdout ?? "") : [];
      const chosen = pickHyperframesSession(items, targetDir);
      hyperframesProbeAt.set(workspaceKey(workspace), Date.now());
      hyperframesInfo = chosen?.url
        ? hyperframesSurface("running", {
            url: chosen.url,
            ...(chosen.dir ? { projectDir: chosen.dir } : targetDir ? { projectDir: targetDir } : {}),
          })
        : idleHyperframesSurface(targetDir);
    }
    const clipEntry = liveClipFor(targetDir);
    let clipInfo: ToolSurfaceInfo;
    if (clipEntry) {
      clipInfo = makemyclipSurface("running", { url: clipEntry.url, projectDir: clipEntry.targetDir });
    } else if (!clip) {
      clipInfo = makemyclipSurface("unavailable", { detail: "MakeMyClip Editor CLI is not installed." });
    } else {
      clipInfo = makemyclipSurface("available", { ...(targetDir ? { projectDir: targetDir } : {}) });
    }
    const surfaces = [hyperframesInfo, clipInfo];
    if (snapshotGen === listGen) recordSnapshot(workspace, surfaces);
    return surfaces;
  };

  const launch = async (first: unknown, second?: unknown, third?: unknown): Promise<LaunchToolSurfaceOutput> => {
    const call = isRecord(first)
      ? normalizeCall(first, second)
      : normalizeCall(first, {
          ...(typeof second === "string" ? { toolId: second } : {}),
          ...(isRecord(third) ? third : typeof third === "string" ? { project: third } : {}),
        });
    const toolId = nonEmpty(call.toolId);
    if (toolId !== "hyperframes" && toolId !== "makemyclip") {
      return { ok: false, error: `Unsupported tool surface: ${toolId ?? "(empty)"}.` };
    }
    const workspace = resolveWorkspace(call.workspaceDir);
    const target = resolveTargetDir(workspace, call);
    if (!target.dir) return { ok: false, error: target.error ?? "Invalid project directory." };
    const targetDir = target.dir;
    if (toolId === "makemyclip") return launchClip(workspace, targetDir, call.sessionID ?? "");
    const key = targetKey(targetDir);
    const pending = pendingHyperframes.get(key);
    if (pending) return pending.promise;
    const cancelled: LaunchToolSurfaceOutput = { ok: false, error: "HyperFrames launch was cancelled." };
    const launching: PendingHyperframes = {
      targetDir, started: false, cancelled: false, promise: Promise.resolve(cancelled),
    };
    const task = (async (): Promise<LaunchToolSurfaceOutput> => {
      const detected = await detectHyperframes(workspace);
      if (launching.cancelled || disposed) return cancelled;
      if (!detected) return { ok: false, error: "HyperFrames CLI is not installed." };
      const adoptRunningPreview = async (): Promise<LaunchToolSurfaceOutput | undefined> => {
        const listed = await runExec(detected, ["preview", "--list", "--json"], workspace, commandTimeoutMs);
        if (launching.cancelled || disposed) return cancelled;
        const existing = resultOk(listed) ? pickHyperframesSession(parsePreviewItems(listed.stdout ?? ""), targetDir) : undefined;
        if (!existing?.url) return undefined;
        const surface = hyperframesSurface("running", {
          url: existing.url,
          projectDir: existing.dir ?? targetDir,
        });
        hyperframesProbeAt.set(workspaceKey(workspace), Date.now());
        mergeSnapshot(workspace, surface);
        notify({ sessionID: call.sessionID ?? "", toolId: "hyperframes", status: "running", url: existing.url });
        return { ok: true, surface };
      };
      const launchDir = call.path ? targetDir : findHyperframesCompositionDir(targetDir, exists);
      if (!launchDir) return (await adoptRunningPreview()) ?? { ok: false, error: HYPERFRAMES_NO_COMPOSITION_DETAIL };
      launching.launchDir = launchDir;
      const run = await runExec(detected, ["preview", "--background", "--no-open", "--json", launchDir], workspace, launchTimeoutMs);
      if (resultOk(run)) {
        // Recorded even when cancelled, so stop() and dispose() can shut it down.
        launching.started = true;
        managedHyperframes.set(targetKey(launchDir), { detected, dir: launchDir, workspace });
      }
      if (launching.cancelled || disposed) return cancelled;
      const parsed = resultOk(run) ? selectedUrlFromOutput(run.stdout ?? "", run.stderr ?? "") : { error: resultError(run) };
      if (parsed.url) {
        const surface = hyperframesSurface("running", { url: parsed.url, projectDir: launchDir });
        hyperframesProbeAt.set(workspaceKey(workspace), Date.now());
        mergeSnapshot(workspace, surface);
        notify({ sessionID: call.sessionID ?? "", toolId: "hyperframes", status: "running", url: parsed.url });
        return { ok: true, surface };
      }
      // If starting on targetDir failed (e.g. "No composition found" at workspace root),
      // adopt an already-running HyperFrames preview server if one is active.
      if (!call.path) {
        const adopted = await adoptRunningPreview();
        if (adopted) return adopted;
      }
      return { ok: false, error: parsed.error ?? resultError(run) };
    })();
    launching.promise = task;
    pendingHyperframes.set(key, launching);
    try {
      return await task;
    } finally {
      if (pendingHyperframes.get(key) === launching) pendingHyperframes.delete(key);
    }
  };

  const stop = async (first: unknown, second?: unknown, third?: unknown): Promise<StopToolSurfaceOutput> => {
    const call = isRecord(first)
      ? normalizeCall(first, second)
      : normalizeCall(first, {
          ...(typeof second === "string" ? { toolId: second } : {}),
          ...(isRecord(third) ? third : typeof third === "string" ? { project: third } : {}),
        });
    const toolId = nonEmpty(call.toolId);
    if (toolId !== "hyperframes" && toolId !== "makemyclip") {
      return { ok: false, stopped: false, error: `Unsupported tool surface: ${toolId ?? "(empty)"}.` };
    }
    const workspace = resolveWorkspace(call.workspaceDir);
    const target = resolveTargetDir(workspace, call);
    if (!target.dir) return { ok: false, stopped: false, error: target.error ?? "Invalid project directory." };
    const targetDir = target.dir;
    if (toolId === "makemyclip") {
      const pendingKeys = [...pendingClips.values()]
        .filter((pending) => isDirWithin(pending.targetDir, targetDir))
        .map((pending) => pending.key);
      const cancelledClips = await Promise.all(
        pendingKeys.map((key) => cancelPendingClip(key, "MakeMyClip UI was cancelled.")),
      );
      const entry = liveClipFor(targetDir) ?? managedClips.get(targetKey(targetDir));
      if (!cancelledClips.includes(true) && !entry) return { ok: true, stopped: false };
      if (entry) {
        entry.exited = true;
        managedClips.delete(targetKey(entry.targetDir));
        await terminateLaunch(entry);
      }
      mergeSnapshot(workspace, makemyclipSurface("stopped", { projectDir: target.dir }));
      notify({ sessionID: call.sessionID ?? "", toolId: "makemyclip", status: "stopped" });
      return { ok: true, stopped: true };
    }
    const cancelled = [...pendingHyperframes].filter(([, pending]) =>
      isDirWithin(pending.targetDir, targetDir) ||
      Boolean(pending.launchDir && isDirWithin(pending.launchDir, targetDir)));
    for (const [key, pending] of cancelled) {
      pending.cancelled = true;
      pendingHyperframes.delete(key);
    }
    await Promise.allSettled(cancelled.map(([, pending]) => pending.promise));
    const detected = await detectHyperframes(workspace);
    if (!detected) return { ok: false, stopped: false, error: "HyperFrames CLI is not installed." };
    const cachedHf = (snapshots.get(workspaceKey(workspace)) ?? []).find((entry) => entry.id === "hyperframes");
    const cachedDir = cachedHf?.projectDir;
    const cachedInScope = Boolean(cachedDir && isDirWithin(resolveNativePath(cachedDir), targetDir));
    const stopDirs = new Set(
      cancelled.flatMap(([, pending]) => (pending.started ? [pending.launchDir!] : [])),
    );
    // A cancelled launch that never started a server leaves nothing that has to stop cleanly.
    const bestEffort = cancelled.length > 0 && stopDirs.size === 0;
    if (cachedInScope) stopDirs.add(cachedDir!);
    if (stopDirs.size === 0) stopDirs.add(findHyperframesCompositionDir(targetDir, exists) ?? targetDir);
    for (const stopDir of stopDirs) {
      const run = await runExec(detected, ["preview", "--stop", stopDir], workspace, commandTimeoutMs);
      if (!resultOk(run) && !bestEffort) return { ok: false, stopped: false, error: resultError(run) };
      managedHyperframes.delete(targetKey(stopDir));
    }
    // Another project's running preview stays recorded.
    if (cachedInScope || cachedHf?.status !== "running" || !cachedDir) {
      mergeSnapshot(workspace, hyperframesSurface("stopped", { projectDir: target.dir }));
    }
    notify({ sessionID: call.sessionID ?? "", toolId: "hyperframes", status: "stopped" });
    return { ok: true, stopped: true };
  };

  const summarizeValue = (value: unknown, limit = 120): string => {
    if (value === null) return "null";
    if (typeof value === "string") return value.trim().slice(0, limit);
    if (typeof value === "number" || typeof value === "boolean") return String(value);
    if (Array.isArray(value)) {
      if (value.length === 0) return "empty";
      const first = value[0];
      const label = isRecord(first) && typeof first.label === "string"
        ? first.label
        : isRecord(first) && typeof first.name === "string" ? first.name : undefined;
      return label ? `${value.length} item(s), first: ${label}` : `${value.length} item(s)`;
    }
    if (!isRecord(value)) return String(value);
    const keys = ["label", "name", "title", "text", "selector", "id", "project", "composition", "file", "path", "width", "height", "fps", "duration"];
    const parts: string[] = [];
    for (const key of keys) {
      const entry = value[key];
      if (typeof entry === "string" || typeof entry === "number" || typeof entry === "boolean") {
        parts.push(`${key}=${String(entry).slice(0, 40)}`);
      }
      if (parts.length >= 4) break;
    }
    if (parts.length > 0) return parts.join(", ");
    const keysList = Object.keys(value);
    return keysList.length > 0 ? `keys: ${keysList.slice(0, 6).join(", ")}` : "object";
  };
  const buildSummary = (selection: unknown, context: unknown): string => {
    const parts: string[] = [];
    if (selection !== undefined) parts.push(`Selection: ${summarizeValue(selection)}`);
    if (context !== undefined) parts.push(`Context: ${summarizeValue(context)}`);
    return parts.join(" | ").slice(0, 280) || "No HyperFrames selection or context available.";
  };

  const readContext = async (first?: unknown, second?: unknown, third?: unknown): Promise<ReadToolContextOutput> => {
    const call = typeof first === "string" && second === "hyperframes"
      ? normalizeCall(first, { toolId: "hyperframes", ...(isRecord(third) ? third : {}) })
      : normalizeCall(first, second);
    if (call.toolId && call.toolId !== "hyperframes") return { ok: false, error: "Only HyperFrames supports context reading." };
    const workspace = resolveWorkspace(call.workspaceDir);
    const target = resolveTargetDir(workspace, call);
    if (!target.dir) return { ok: false, error: target.error ?? "Invalid project directory." };
    const detected = await detectHyperframes(workspace);
    if (!detected) return { ok: false, error: "HyperFrames CLI is not installed." };
    const [selectionRun, contextRun] = await Promise.all([
      runExec(detected, ["preview", "--selection", "--json", target.dir], workspace, commandTimeoutMs),
      runExec(detected, ["preview", "--context", "--json", target.dir], workspace, commandTimeoutMs),
    ]);
    const selectionOk = resultOk(selectionRun);
    const contextOkResult = resultOk(contextRun);
    if (!selectionOk && !contextOkResult) return { ok: false, error: resultError(selectionRun) };
    const parseValue = (run: ToolSurfaceExecResult): unknown => {
      const parsed = parseJsonOutput(run.stdout ?? "");
      if (parsed !== undefined) return parsed;
      const text = (run.stdout ?? "").trim();
      return text.length > 0 ? text : undefined;
    };
    const selection = selectionOk ? parseValue(selectionRun) : undefined;
    const context = contextOkResult ? parseValue(contextRun) : undefined;
    if (selection === undefined && context === undefined) {
      return { ok: false, error: resultError(selectionOk ? contextRun : selectionRun) };
    }
    return {
      ok: true,
      ...(selection !== undefined ? { selection } : {}),
      ...(context !== undefined ? { context } : {}),
      summary: buildSummary(selection, context),
    };
  };

  const getCachedSurfaces = async (first?: unknown, second?: unknown): Promise<ToolSurfaceInfo[]> => {
    const call = normalizeCall(first, second);
    const workspace = resolveWorkspace(call.workspaceDir);
    const wsKey = workspaceKey(workspace);
    const targetDir = resolveTargetDir(workspace, call).dir;
    const cached = new Map((snapshots.get(wsKey) ?? []).map((surface) => [surface.id, cloneSurface(surface)]));
    const project = targetDir ? { projectDir: targetDir } : {};
    const probeExpired = Date.now() - (hyperframesProbeAt.get(wsKey) ?? 0) >= HYPERFRAMES_PROBE_TTL_MS;
    // Idle snapshots are re-derived so composition changes show without waiting for the probe TTL.
    const refreshIdle = (surface: ToolSurfaceInfo): ToolSurfaceInfo =>
      surface.status === "running" || surface.status === "unavailable" ? surface : idleHyperframesSurface(targetDir);
    const resolveHyperframes = async (): Promise<ToolSurfaceInfo> => {
      const existing = cached.get("hyperframes");
      if (existing && !probeExpired) return refreshIdle(existing);
      const present = await detectHyperframes(workspace);
      if (!present) return existing?.status === "running" ? existing : unavailableHyperframes();
      const probeGen = toolGen.hyperframes ?? 0;
      const run = await runExec(present, ["preview", "--list", "--json"], workspace, Math.min(commandTimeoutMs, 4_000));
      hyperframesProbeAt.set(wsKey, Date.now());
      if ((toolGen.hyperframes ?? 0) !== probeGen) {
        const newer = (snapshots.get(wsKey) ?? []).find((entry) => entry.id === "hyperframes");
        if (newer) return refreshIdle(cloneSurface(newer));
      }
      const chosen = resultOk(run) ? pickHyperframesSession(parsePreviewItems(run.stdout ?? ""), targetDir) : undefined;
      if (chosen?.url) {
        const running = hyperframesSurface("running", { url: chosen.url, projectDir: chosen.dir ?? targetDir });
        mergeSnapshot(workspace, running);
        return running;
      }
      if (existing?.status === "running") {
        if (!resultOk(run)) return existing;
        const idle = idleHyperframesSurface(targetDir);
        mergeSnapshot(workspace, idle);
        return idle;
      }
      const surface = idleHyperframesSurface(targetDir);
      if ((toolGen.hyperframes ?? 0) === probeGen) mergeSnapshot(workspace, surface);
      return surface;
    };
    const resolveClip = async (): Promise<ToolSurfaceInfo> => {
      const live = liveClipFor(targetDir);
      if (live) {
        return makemyclipSurface("running", { url: live.url, projectDir: live.targetDir });
      }
      const existing = cached.get("makemyclip");
      if (
        existing && existing.status !== "running" &&
        (!existing.projectDir || (targetDir && targetKeyMatch(existing.projectDir, targetDir)))
      ) return existing;
      const clipGen = toolGen.makemyclip ?? 0;
      const surface = (await detectClip(workspace))
        ? makemyclipSurface("available", project)
        : makemyclipSurface("unavailable", { detail: "MakeMyClip Editor CLI is not installed." });
      if ((toolGen.makemyclip ?? 0) === clipGen) mergeSnapshot(workspace, surface);
      return surface;
    };
    const surfaces = await Promise.all([resolveHyperframes(), resolveClip()]);
    return surfaces.map(cloneSurface);
  };

  const dispose = async (): Promise<void> => {
    disposed = true;
    const entries = [...managedClips.values()];
    const pending = [...pendingClips.values()];
    managedClips.clear();
    pendingClips.clear();
    const tasks: Promise<unknown>[] = entries.map((entry) => {
      entry.exited = true;
      return terminateLaunch(entry);
    });
    for (const launch of pending) {
      launch.cancelled = true;
      launch.cancelReason ??= "MakeMyClip UI was cancelled.";
      try { launch.controller.abort(); } catch { /* no-op */ }
      if (launch.child) tasks.push(terminateLaunch(launch));
      tasks.push(launch.promise);
    }
    // In-flight launches record their server before settling, so wait before stopping.
    await Promise.allSettled([...pendingHyperframes.values()].map((launch) => launch.promise));
    for (const { detected, dir, workspace } of managedHyperframes.values()) {
      tasks.push(runExec(detected, ["preview", "--stop", dir], workspace, commandTimeoutMs));
    }
    managedHyperframes.clear();
    await Promise.allSettled(tasks);
  };

  return { list, launch, stop, readContext, getCachedSurfaces, dispose, isLoopbackUrl };
}

export type ToolSurfaceManager = ReturnType<typeof createToolSurfaceManager>;
