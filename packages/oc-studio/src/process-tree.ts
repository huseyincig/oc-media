/** POSIX process-group reaping so tool grandchildren do not outlive their runner. */

export interface TrackableChild {
  pid?: number | undefined;
  once?(event: string, listener: () => void): unknown;
}

export interface TrackOptions {
  /** Kill lingering descendants when the leader exits; otherwise normal exit leaves them running. */
  sweepOnExit?: boolean;
  platform?: NodeJS.Platform;
  kill?: typeof process.kill;
}

interface Tracked { pid: number; kill: typeof process.kill | undefined; }

const tracked = new Map<object, Tracked>();
const SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"] as const;

/** Rejects pids whose negation would address every process or our own group. */
export function canSignalGroup(pid: unknown): pid is number {
  return Number.isSafeInteger(pid) && (pid as number) > 1 && pid !== process.pid;
}

export function groupSpawnOptions(platform: NodeJS.Platform = process.platform): { detached?: true } {
  return platform === "win32" ? {} : { detached: true };
}

/** Only register children spawned with {@link groupSpawnOptions}: their pid doubles as the group id. */
export function trackProcessGroup(child: TrackableChild, opts: TrackOptions = {}): void {
  const { pid } = child;
  if ((opts.platform ?? process.platform) === "win32" || !canSignalGroup(pid)) return;
  if (tracked.has(child) || typeof child.once !== "function") return;
  if (tracked.size === 0) installHooks();
  tracked.set(child, { pid, kill: opts.kill });
  if (opts.sweepOnExit) {
    child.once("exit", () => {
      killProcessGroup(child, "SIGKILL");
      untrack(child);
    });
  } else {
    child.once("close", () => untrack(child));
  }
}

/** Returns false when the caller still has to signal the child itself. */
export function killProcessGroup(
  child: TrackableChild,
  signal: NodeJS.Signals,
  opts: { kill?: typeof process.kill } = {},
): boolean {
  const entry = tracked.get(child);
  if (!entry || !canSignalGroup(child.pid)) return false;
  try {
    (opts.kill ?? entry.kill ?? process.kill)(-entry.pid, signal);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ESRCH") return false;
    untrack(child);
    return true;
  }
}

function untrack(child: object): void {
  if (tracked.delete(child) && tracked.size === 0) removeHooks();
}

function reapAll(): void {
  for (const child of [...tracked.keys()]) {
    killProcessGroup(child, "SIGKILL");
    untrack(child);
  }
}

// Detached groups no longer receive the terminal's signals, so forward them ourselves.
function onSignal(signal: NodeJS.Signals): void {
  reapAll();
  if (process.listenerCount(signal) === 0) process.kill(process.pid, signal);
}

function installHooks(): void {
  process.on("exit", reapAll);
  for (const signal of SIGNALS) process.prependOnceListener(signal, onSignal);
}

function removeHooks(): void {
  process.removeListener("exit", reapAll);
  for (const signal of SIGNALS) process.removeListener(signal, onSignal);
}
