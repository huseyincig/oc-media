/** Single-flight on-demand background Krita bridge launcher and lifecycle controller. */
import process from "node:process";
import type { KritaBinary, KritaBridgeStatus } from "./types.js";
import {
  launchKritaBackground, stopBackgroundKrita,
  type LaunchKritaBackgroundResult,
} from "./krita-runner.js";

export const DEFAULT_BACKGROUND_STARTUP_TIMEOUT_MS = 25_000;
export const DEFAULT_BACKGROUND_POLL_INTERVAL_MS = 400;
export const DEFAULT_BACKGROUND_IDLE_MS = 10 * 60_000;

export interface BackgroundBridgeControllerOptions {
  enabled: boolean;
  resolveBinary: () => Promise<KritaBinary | null>;
  probeStatus: (signal?: AbortSignal) => Promise<KritaBridgeStatus | null>;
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

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    timer.unref?.();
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
  let idleTimer: NodeJS.Timeout | null = null;
  let disposed = false;

  const clearIdleTimer = (): void => {
    if (idleTimer) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
  };

  const stopManaged = (): void => {
    clearIdleTimer();
    const bridgePid = managedBridgePid;
    const launcherPid = managedLauncherPid;
    managedBridgePid = null;
    managedLauncherPid = null;
    if (bridgePid === null && launcherPid === null) return;
    options.logger?.(`stopping managed background Krita bridge (bridgePid=${bridgePid ?? "none"}, launcherPid=${launcherPid ?? "none"})`);
    stopProcess({
      ...(launcherPid !== null ? { launcherPid } : {}),
      ...(bridgePid !== null ? { bridgePid } : {}),
    });
  };

  const scheduleIdleStop = (): void => {
    clearIdleTimer();
    if (disposed || idleTimeoutMs <= 0) return;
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

    options.logger?.(`auto-launching Krita silently in background (${binary.executablePath})`);
    const launched = await launchBackground(binary);
    if (!launched.ok) {
      throw new Error(`Failed to auto-launch background Krita bridge: ${launched.error ?? "unknown spawn error"}`);
    }
    const launcherPid = launched.mode === "macos-hidden" ? undefined : launched.pid;
    const deadline = now() + startupTimeoutMs;

    while (!disposed && now() < deadline) {
      await delay(Math.min(pollIntervalMs, Math.max(25, deadline - now())));
      if (disposed) break;
      const probe = await options.probeStatus();
      if (probe?.running) {
        managedBridgePid = typeof probe.pid === "number" && probe.pid > 1 ? probe.pid : null;
        managedLauncherPid = launched.mode === "xvfb" && typeof launcherPid === "number" && launcherPid > 1
          ? launcherPid
          : null;
        if (managedBridgePid === null && typeof launcherPid === "number" && launcherPid > 1) {
          managedLauncherPid = launcherPid;
        }
        scheduleIdleStop();
        options.logger?.(`background Krita bridge ready (mode=${launched.mode ?? "background"}, pid=${managedBridgePid ?? "unknown"})`);
        return probe;
      }
    }

    if (typeof launcherPid === "number" && launcherPid > 1) {
      stopProcess({ launcherPid });
    }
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
    if (initialStatus?.running) {
      if (managedBridgePid !== null && initialStatus.pid === managedBridgePid) scheduleIdleStop();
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
    isManagedRunning: () => managedBridgePid !== null || managedLauncherPid !== null,
    managedPid: () => managedBridgePid ?? managedLauncherPid,
    touch: () => {
      if (managedBridgePid !== null || managedLauncherPid !== null) scheduleIdleStop();
    },
    ensureRunning,
    stopManaged,
    dispose: () => {
      disposed = true;
      stopManaged();
    },
  };
}
