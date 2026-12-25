/** Single-flight on-demand background Krita bridge launcher and lifecycle controller. */
import process from "node:process";
import type { KritaBinary, KritaBridgeDiscovery, KritaBridgeStatus } from "./types.js";
import { isFlatpakKritaPath } from "./krita-paths.js";
import {
  isFlatpakKritaBinary, launchKritaBackground, stopBackgroundKrita,
  type LaunchKritaBackgroundResult,
} from "./krita-runner.js";

export const DEFAULT_BACKGROUND_STARTUP_TIMEOUT_MS = 25_000;
export const DEFAULT_BACKGROUND_POLL_INTERVAL_MS = 400;
export const DEFAULT_BACKGROUND_IDLE_MS = 10 * 60_000;

export interface BackgroundBridgeControllerOptions {
  enabled: boolean;
  resolveBinary: () => Promise<KritaBinary | null>;
  probeStatus: (signal?: AbortSignal) => Promise<KritaBridgeStatus | null>;
  /** Read the full discovery record so stale pre-launch discovery state is never adopted or killed. */
  readDiscovery?: (signal?: AbortSignal) => KritaBridgeDiscovery | null | Promise<KritaBridgeDiscovery | null>;
  /** Legacy PID-only discovery reader; prefer readDiscovery for token/startedAt change detection. */
  readDiscoveryPid?: (signal?: AbortSignal) => number | null | Promise<number | null>;
  launchBackground?: (binary: KritaBinary) => Promise<LaunchKritaBackgroundResult>;
  stopProcess?: (pids: { launcherPid?: number; bridgePid?: number }) => void;
  startupTimeoutMs?: number;
  pollIntervalMs?: number;
  idleTimeoutMs?: number;
  logger?: (message: string) => void;
  now?: () => number;
}

export interface BackgroundBridgeController {
  readonly enabled: boolean;
  isManagedRunning(): boolean;
  managedPid(): number | null;
  touch(): void;
  /** Hold off idle-stop for the duration of an in-flight bridge operation; call the returned release once. */
  beginActivity?(): () => void;
  ensureRunning(initialStatus: KritaBridgeStatus | null, signal?: AbortSignal): Promise<KritaBridgeStatus | null>;
  stopManaged(): void;
  dispose(): void;
}

function abortError(signal?: AbortSignal): Error {
  const reason = signal?.reason;
  if (reason instanceof Error && reason.name === "AbortError") return reason;
  const err = new Error(reason instanceof Error && reason.message ? reason.message : "Krita operation aborted.");
  err.name = "AbortError";
  return err;
}

function validPid(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value > 1;
}

interface DiscoverySnapshot {
  pid: number | null;
  port: number | null;
  token: string | null;
  startedAt: string | null;
}

function snapshotFromDiscovery(discovery: KritaBridgeDiscovery | null): DiscoverySnapshot | null {
  if (!discovery) return null;
  return {
    pid: validPid(discovery.pid) ? discovery.pid : null,
    port: Number.isInteger(discovery.port) ? discovery.port : null,
    token: typeof discovery.token === "string" ? discovery.token : null,
    startedAt: typeof discovery.startedAt === "string" ? discovery.startedAt : null,
  };
}

function snapshotFromStatus(status: KritaBridgeStatus | null): DiscoverySnapshot | null {
  if (!status) return null;
  const pid = validPid(status.pid) ? status.pid : null;
  const port = typeof status.port === "number" && Number.isInteger(status.port) ? status.port : null;
  if (pid === null && port === null) return null;
  return { pid, port, token: null, startedAt: null };
}

function mergeDiscoverySnapshot(
  reader: DiscoverySnapshot | null,
  status: KritaBridgeStatus | null,
): DiscoverySnapshot | null {
  const probe = snapshotFromStatus(status);
  if (!reader) return probe;
  if (!probe) return reader;
  return {
    pid: reader.pid ?? probe.pid,
    port: reader.port ?? probe.port,
    token: reader.token,
    startedAt: reader.startedAt,
  };
}

function discoveryChanged(before: DiscoverySnapshot | null, after: DiscoverySnapshot | null): boolean {
  if (!after) return false;
  if (!before) return true;
  return before.pid !== after.pid
    || before.port !== after.port
    || before.token !== after.token
    || before.startedAt !== after.startedAt;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function raceWithSignal<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(abortError(signal));
  return new Promise<T>((resolve, reject) => {
    const onAbort = (): void => { cleanup(); reject(abortError(signal)); };
    const cleanup = (): void => { signal.removeEventListener("abort", onAbort); };
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => { cleanup(); resolve(value); },
      (error) => { cleanup(); reject(error); },
    );
  });
}

/** Creates a single-flight controller that starts Krita silently in the background only on demand. */
export function createBackgroundBridgeController(
  options: BackgroundBridgeControllerOptions,
): BackgroundBridgeController {
  const startupTimeoutMs = Math.max(500, options.startupTimeoutMs ?? DEFAULT_BACKGROUND_STARTUP_TIMEOUT_MS);
  const pollIntervalMs = Math.max(25, options.pollIntervalMs ?? DEFAULT_BACKGROUND_POLL_INTERVAL_MS);
  const idleTimeoutMs = options.idleTimeoutMs ?? DEFAULT_BACKGROUND_IDLE_MS;
  const now = options.now ?? (() => Date.now());
  const launchBackground = options.launchBackground ?? ((binary) => launchKritaBackground(binary));
  const stopProcess = options.stopProcess ?? ((pids) => stopBackgroundKrita(pids, { platform: process.platform }));

  let inflightStart: Promise<KritaBridgeStatus> | null = null;
  let managedBridgePid: number | null = null;
  let managedLauncherPid: number | null = null;
  let pendingBridgePid: number | null = null;
  let pendingLauncherPid: number | null = null;
  let managedBridgeToken: string | null = null;
  let pendingBridgeToken: string | null = null;
  /** Our spawned child, tracked only while its exit is observable and has not happened. */
  let liveLauncherPid: number | null = null;
  let managedInFlatpak = false;
  let lastStoppedBridgePid: number | null = null;
  let idleTimer: NodeJS.Timeout | null = null;
  let activeActivities = 0;
  let disposed = false;

  const clearIdleTimer = (): void => {
    if (idleTimer) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
  };

  /** Whether the discovery file still names this PID (and token), so it has not been recycled. */
  const discoveryStillNames = (pid: number, token: string | null): boolean | Promise<boolean> => {
    const reader = options.readDiscovery ?? options.readDiscoveryPid;
    // Without any discovery reader there is nothing to re-check against.
    if (!reader) return true;
    const matches = (value: KritaBridgeDiscovery | number | null): boolean => {
      if (!options.readDiscovery) return value === pid;
      const record = value as KritaBridgeDiscovery | null;
      return record !== null && record.pid === pid && token !== null && record.token === token;
    };
    try {
      const value = reader();
      return value instanceof Promise ? value.then(matches, () => false) : matches(value);
    } catch {
      return false;
    }
  };

  const signalOwned = (launcherPid: number | null, bridgePid: number | null, token: string | null): void => {
    const signal = (verifiedBridgePid: number | null): void => {
      if (verifiedBridgePid === null && launcherPid === null) return;
      options.logger?.(`stopping managed background Krita bridge (bridgePid=${verifiedBridgePid ?? "none"}, launcherPid=${launcherPid ?? "none"})`);
      stopProcess({
        ...(launcherPid !== null ? { launcherPid } : {}),
        ...(verifiedBridgePid !== null ? { bridgePid: verifiedBridgePid } : {}),
      });
    };
    if (bridgePid === null || bridgePid === liveLauncherPid) {
      signal(bridgePid);
      return;
    }
    const verified = discoveryStillNames(bridgePid, token);
    if (typeof verified === "boolean") signal(verified ? bridgePid : null);
    else void verified.then((ok) => signal(ok ? bridgePid : null));
  };

  /** Drop an adopted bridge PID as soon as the discovery file no longer vouches for it. */
  const reconcile = (): void => {
    const pid = managedBridgePid;
    if (pid === null) return;
    const drop = (ok: boolean): void => {
      if (ok || managedBridgePid !== pid) return;
      if (pid === liveLauncherPid) managedLauncherPid = pid;
      managedBridgePid = null;
    };
    const verified = discoveryStillNames(pid, managedBridgeToken);
    if (typeof verified === "boolean") drop(verified);
    else void verified.then(drop);
  };

  const forgetExitedPid = (pid: number): void => {
    if (liveLauncherPid === pid) liveLauncherPid = null;
    if (managedLauncherPid === pid) managedLauncherPid = null;
    if (pendingLauncherPid === pid) pendingLauncherPid = null;
    if (managedBridgePid === pid) managedBridgePid = null;
    if (pendingBridgePid === pid) pendingBridgePid = null;
    if (managedBridgePid === null && managedLauncherPid === null) clearIdleTimer();
  };

  const stopManaged = (): void => {
    clearIdleTimer();
    const bridgePid = managedBridgePid ?? pendingBridgePid;
    const token = managedBridgePid !== null ? managedBridgeToken : pendingBridgeToken;
    const launcherPid = managedLauncherPid ?? pendingLauncherPid;
    managedBridgePid = null;
    managedLauncherPid = null;
    pendingBridgePid = null;
    pendingLauncherPid = null;
    if (bridgePid !== null) lastStoppedBridgePid = bridgePid;
    signalOwned(launcherPid, bridgePid, token);
  };

  const scheduleIdleStop = (): void => {
    clearIdleTimer();
    if (disposed || idleTimeoutMs <= 0 || activeActivities > 0) return;
    if (managedBridgePid === null && managedLauncherPid === null) return;
    idleTimer = setTimeout(() => {
      idleTimer = null;
      stopManaged();
    }, idleTimeoutMs);
    idleTimer.unref?.();
  };

  const startAndWait = async (binary: KritaBinary): Promise<KritaBridgeStatus> => {
    const existing = await options.probeStatus();
    if (existing?.running) return existing;
    // Flatpak discovery PIDs belong to the container namespace and must never be signalled on the host.
    let inFlatpak = isFlatpakKritaBinary(binary);
    const noteDiscoveryPath = (discoveryPath: string | undefined): void => {
      if (discoveryPath && isFlatpakKritaPath(discoveryPath)) inFlatpak = true;
    };
    noteDiscoveryPath(existing?.discoveryPath);
    const readDiscoverySnapshot = async (): Promise<DiscoverySnapshot | null> => {
      if (options.readDiscovery) {
        try {
          const discovery = await options.readDiscovery();
          noteDiscoveryPath(discovery?.discoveryPath);
          return snapshotFromDiscovery(discovery);
        } catch {
          return null;
        }
      }
      if (options.readDiscoveryPid) {
        try {
          const pid = await options.readDiscoveryPid();
          return validPid(pid) ? { pid, port: null, token: null, startedAt: null } : null;
        } catch {
          return null;
        }
      }
      return null;
    };
    // Snapshot discovery state BEFORE launching so a stale pre-launch PID is never adopted or killed.
    const rawPreLaunchReader = await readDiscoverySnapshot();
    const preLaunchDiscovery = mergeDiscoverySnapshot(rawPreLaunchReader, existing);
    const combineDiscovery = (
      reader: DiscoverySnapshot | null,
      probe: KritaBridgeStatus | null,
    ): DiscoverySnapshot | null => reader === null && rawPreLaunchReader !== null
      ? null
      : mergeDiscoverySnapshot(reader, probe);

    options.logger?.(`auto-launching Krita silently in background (${binary.executablePath})`);
    lastStoppedBridgePid = null;
    const launched = await launchBackground(binary);
    if (!launched.ok) {
      throw new Error(`Failed to auto-launch background Krita bridge: ${launched.error ?? "unknown spawn error"}`);
    }
    const launchMode = launched.mode ?? "background";
    const launcherPid = launchMode === "macos-hidden" ? undefined : launched.pid;
    pendingLauncherPid = validPid(launcherPid) ? launcherPid : null;
    let launcherExited = false;
    if (validPid(launcherPid) && launched.onExit) {
      liveLauncherPid = launcherPid;
      launched.onExit(() => {
        launcherExited = true;
        forgetExitedPid(launcherPid);
      });
    }
    const deadline = now() + startupTimeoutMs;
    let lastProbe: KritaBridgeStatus | null = null;

    const acceptedBridgePid = (
      current: DiscoverySnapshot | null,
      probe: KritaBridgeStatus | null,
    ): number | null => {
      noteDiscoveryPath(probe?.discoveryPath);
      if (inFlatpak) return null;
      const changed = discoveryChanged(preLaunchDiscovery, current);
      if (!changed) return null;
      const verified = probe?.running === true;
      const candidate = validPid(current?.pid)
        ? current!.pid
        : verified && validPid(probe?.pid) ? probe!.pid! : null;
      if (!validPid(candidate)) return null;
      if (launcherExited && candidate === launcherPid) return null;
      if (launchMode === "macos-hidden") return candidate;
      if (validPid(launcherPid) && candidate === launcherPid) return candidate;
      if (verified) return candidate;
      return null;
    };

    const applyDiscoveryState = (
      reader: DiscoverySnapshot | null,
      probe: KritaBridgeStatus | null,
    ): number | null => {
      const current = combineDiscovery(reader, probe);
      const accepted = acceptedBridgePid(current, probe);
      if (accepted !== null && accepted !== lastStoppedBridgePid) {
        pendingBridgePid = accepted;
        pendingBridgeToken = current?.token ?? null;
      }
      return accepted;
    };

    while (!disposed && now() < deadline) {
      await delay(Math.min(pollIntervalMs, Math.max(25, deadline - now())));
      if (disposed) break;
      const readerSnapshot = await readDiscoverySnapshot();
      // Capture a changed discovery PID even if the ping hangs or fails.
      applyDiscoveryState(readerSnapshot, null);
      let probe: KritaBridgeStatus | null = null;
      try {
        probe = await options.probeStatus();
      } catch (error) {
        lastProbe = null;
        applyDiscoveryState(readerSnapshot, null);
        if (disposed) break;
        options.logger?.(`background bridge probe failed while starting: ${error instanceof Error ? error.message : String(error)}`);
        continue;
      }
      lastProbe = probe;
      const acceptedPid = applyDiscoveryState(readerSnapshot, probe);
      if (disposed) break;
      if (probe?.running) {
        // The discovery file may have appeared only after this iteration's read; capture its current token.
        const record = acceptedPid !== null ? await readDiscoverySnapshot() : null;
        if (disposed) break;
        managedBridgePid = launcherExited && acceptedPid === launcherPid ? null : acceptedPid;
        managedBridgeToken = record && record.pid === acceptedPid ? record.token : pendingBridgeToken;
        const ownLauncherPid = !launcherExited && validPid(launcherPid) ? launcherPid : null;
        managedLauncherPid = launchMode === "xvfb" || managedBridgePid === null ? ownLauncherPid : null;
        pendingBridgePid = null;
        pendingLauncherPid = null;
        managedInFlatpak = inFlatpak;
        scheduleIdleStop();
        options.logger?.(`background Krita bridge ready (mode=${launchMode}, pid=${managedBridgePid ?? "unknown"})`);
        return probe;
      }
    }

    // Capture a changed discovery PID written just before timeout/dispose even when the ping never succeeded.
    const finalReaderSnapshot = await readDiscoverySnapshot();
    const finalCurrent = combineDiscovery(finalReaderSnapshot, lastProbe);
    const finalAccepted = acceptedBridgePid(finalCurrent, lastProbe);
    if (finalAccepted !== null && finalAccepted !== lastStoppedBridgePid) {
      pendingBridgePid = finalAccepted;
      pendingBridgeToken = finalCurrent?.token ?? null;
    }
    const bridgePid = pendingBridgePid, launcherPidToStop = pendingLauncherPid;
    pendingBridgePid = null;
    pendingLauncherPid = null;
    signalOwned(launcherPidToStop, bridgePid, pendingBridgeToken);
    if (disposed) {
      throw new Error("Krita background bridge startup was cancelled during server shutdown.");
    }
    throw new Error(`Timed out after ${startupTimeoutMs} ms waiting for background Krita bridge to start.`);
  };

  const ensureRunning = async (
    initialStatus: KritaBridgeStatus | null,
    signal?: AbortSignal,
  ): Promise<KritaBridgeStatus | null> => {
    if (signal?.aborted) throw abortError(signal);
    reconcile();
    if (initialStatus?.running) {
      const ownsBridge = managedBridgePid !== null
        ? initialStatus.pid === managedBridgePid
        : managedInFlatpak && managedLauncherPid !== null;
      if (ownsBridge) scheduleIdleStop();
      return initialStatus;
    }
    if (!options.enabled || disposed) return null;
    if (!initialStatus?.installed || !initialStatus?.enabledInKritaRc) return null;

    const binary = await options.resolveBinary();
    if (signal?.aborted) throw abortError(signal);
    if (!binary || !binary.supported) return null;

    if (!inflightStart) {
      inflightStart = startAndWait(binary).finally(() => {
        inflightStart = null;
      });
    }
    return await raceWithSignal(inflightStart, signal);
  };

  return {
    get enabled() { return options.enabled; },
    isManagedRunning: () => { reconcile(); return managedBridgePid !== null || managedLauncherPid !== null; },
    managedPid: () => { reconcile(); return managedBridgePid ?? managedLauncherPid; },
    touch: () => {
      reconcile();
      if (managedBridgePid !== null || managedLauncherPid !== null) scheduleIdleStop();
    },
    beginActivity: () => {
      let released = false;
      activeActivities += 1;
      clearIdleTimer();
      return () => {
        if (released) return;
        released = true;
        activeActivities = Math.max(0, activeActivities - 1);
        if (activeActivities === 0) scheduleIdleStop();
      };
    },
    ensureRunning,
    stopManaged,
    dispose: () => {
      disposed = true;
      stopManaged();
    },
  };
}
