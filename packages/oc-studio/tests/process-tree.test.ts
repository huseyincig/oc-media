import { afterEach, describe, expect, it, vi } from "vitest";
import { runCapture, runStream } from "../src/doctor/doctor-proc.js";
import {
  canSignalGroup, groupSpawnOptions, killProcessGroup, trackProcessGroup,
} from "../src/process-tree.js";
import { defaultSpawn, terminateChild } from "../src/tool-surfaces-clip.js";

const HOOKS = ["exit", "SIGINT", "SIGTERM", "SIGHUP"] as const;
const hookCounts = (): number[] => HOOKS.map((event) => process.rawListeners(event).length);

type Listener = () => void;
function fakeChild(pid: number) {
  const listeners = new Map<string, Listener[]>();
  return {
    pid,
    once(event: string, listener: Listener) { listeners.set(event, [...(listeners.get(event) ?? []), listener]); },
    emit(event: string) {
      const current = listeners.get(event) ?? [];
      listeners.delete(event);
      for (const listener of current) listener();
    },
  };
}
const errno = (code: string): Error => Object.assign(new Error(code), { code });
const killMock = () => vi.fn((_pid: number, _signal?: string | number) => true as const);

describe("process-tree guards", () => {
  afterEach(() => vi.restoreAllMocks());

  it.each([-1, 0, 1, NaN, Infinity, 2.5, process.pid, undefined, "42"])("never signals pid %s", (pid) => {
    const kill = killMock();
    const child = fakeChild(pid as number);
    expect(canSignalGroup(pid)).toBe(false);
    trackProcessGroup(child, { platform: "linux", sweepOnExit: true, kill });
    expect(killProcessGroup(child, "SIGKILL", { kill })).toBe(false);
    child.emit("exit");
    expect(kill).not.toHaveBeenCalled();
  });

  it("accepts an ordinary pid", () => {
    expect(canSignalGroup(4242)).toBe(true);
  });

  it("detaches only on POSIX", () => {
    expect(groupSpawnOptions("linux")).toEqual({ detached: true });
    expect(groupSpawnOptions("darwin")).toEqual({ detached: true });
    expect(groupSpawnOptions("win32")).toEqual({});
  });

  it("never group-signals an untracked mock child", () => {
    const kill = killMock();
    expect(killProcessGroup(fakeChild(4242), "SIGTERM", { kill })).toBe(false);
    expect(kill).not.toHaveBeenCalled();
  });

  it("does not track on win32", () => {
    const kill = killMock();
    const child = fakeChild(4242);
    const before = hookCounts();
    trackProcessGroup(child, { platform: "win32", kill });
    expect(killProcessGroup(child, "SIGTERM", { kill })).toBe(false);
    expect(hookCounts()).toEqual(before);
  });

  it("signals the group, installs hooks once and removes them when the set drains", () => {
    const kill = killMock();
    const before = hookCounts();
    const first = fakeChild(4242);
    const second = fakeChild(4343);
    trackProcessGroup(first, { platform: "linux", kill });
    trackProcessGroup(second, { platform: "linux", kill });
    expect(hookCounts()).toEqual(before.map((count) => count + 1));
    expect(killProcessGroup(first, "SIGTERM")).toBe(true);
    expect(kill).toHaveBeenLastCalledWith(-4242, "SIGTERM");
    first.emit("close");
    expect(killProcessGroup(first, "SIGTERM")).toBe(false);
    second.emit("close");
    expect(hookCounts()).toEqual(before);
  });

  it("treats ESRCH as already gone and untracks", () => {
    const kill = vi.fn(() => { throw errno("ESRCH"); });
    const before = hookCounts();
    const child = fakeChild(4242);
    trackProcessGroup(child, { platform: "linux", kill });
    expect(killProcessGroup(child, "SIGKILL")).toBe(true);
    expect(killProcessGroup(child, "SIGKILL")).toBe(false);
    expect(hookCounts()).toEqual(before);
  });

  it("reports EPERM as not handled", () => {
    const kill = vi.fn(() => { throw errno("EPERM"); });
    const child = fakeChild(4242);
    trackProcessGroup(child, { platform: "linux", kill });
    expect(killProcessGroup(child, "SIGKILL")).toBe(false);
    child.emit("close");
  });

  it("sweeps the group on exit only when asked", () => {
    const kill = killMock();
    const swept = fakeChild(4242);
    const kept = fakeChild(4343);
    trackProcessGroup(swept, { platform: "linux", sweepOnExit: true, kill });
    trackProcessGroup(kept, { platform: "linux", sweepOnExit: false, kill });
    swept.emit("exit");
    kept.emit("exit");
    expect(kill.mock.calls).toEqual([[-4242, "SIGKILL"]]);
    expect(killProcessGroup(swept, "SIGKILL")).toBe(false);
    kept.emit("close");
    expect(killProcessGroup(kept, "SIGKILL")).toBe(false);
  });

  it.each([[0, 1], [1, 0]])("reaps on a signal and re-raises when %s other listeners remain", (others, raised) => {
    const groupKill = killMock();
    const before = hookCounts();
    const prior = new Set(process.listeners("SIGTERM"));
    trackProcessGroup(fakeChild(4242), { platform: "linux", kill: groupKill });
    const handler = process.listeners("SIGTERM").find((listener) => !prior.has(listener))!;
    const selfKill = vi.spyOn(process, "kill").mockReturnValue(true);
    vi.spyOn(process, "listenerCount").mockReturnValue(others);
    handler("SIGTERM");
    expect(groupKill.mock.calls).toEqual([[-4242, "SIGKILL"]]);
    expect(selfKill.mock.calls).toEqual(raised ? [[process.pid, "SIGTERM"]] : []);
    expect(hookCounts()).toEqual(before);
  });

  it("reaps every tracked group on host exit", () => {
    const kill = killMock();
    const before = hookCounts();
    const prior = new Set(process.listeners("exit"));
    trackProcessGroup(fakeChild(4242), { platform: "linux", kill });
    trackProcessGroup(fakeChild(4343), { platform: "linux", kill });
    const handler = process.listeners("exit").find((listener) => !prior.has(listener))!;
    handler(0);
    expect(kill.mock.calls).toEqual([[-4242, "SIGKILL"], [-4343, "SIGKILL"]]);
    expect(hookCounts()).toEqual(before);
  });
});

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ESRCH") return false;
    throw error;
  }
}
async function waitForDeath(pid: number): Promise<boolean> {
  for (let attempt = 0; attempt < 100 && alive(pid); attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  return !alive(pid);
}
function reap(pid: number): void {
  if (pid > 1 && pid !== process.pid && alive(pid)) process.kill(pid, "SIGKILL");
}

const WAITING_PARENT = "sleep 30 & echo $!; wait";

describe.skipIf(process.platform === "win32")("POSIX grandchild reaping", () => {
  it("kills the grandchild on runCapture timeout", async () => {
    let pid = 0;
    try {
      const result = await runCapture("/bin/sh", ["-c", WAITING_PARENT], { timeoutMs: 500 });
      pid = Number(result.stdout.trim());
      expect(result.timedOut).toBe(true);
      expect(pid).toBeGreaterThan(1);
      expect(await waitForDeath(pid)).toBe(true);
    } finally {
      reap(pid);
    }
  });

  it("kills the grandchild on abort", async () => {
    let pid = 0;
    const controller = new AbortController();
    try {
      const result = await runStream(
        "/bin/sh", ["-c", WAITING_PARENT], { timeoutMs: 10_000, signal: controller.signal },
        (_stream, text) => { pid = Number(text.trim()); controller.abort(); },
      );
      expect(result.aborted).toBe(true);
      expect(pid).toBeGreaterThan(1);
      expect(await waitForDeath(pid)).toBe(true);
    } finally {
      reap(pid);
    }
  });

  it.each([
    ["terminateChild", WAITING_PARENT],
    ["terminateChild with a SIGTERM-immune grandchild", "(trap '' TERM; exec sleep 30) & echo $!; wait"],
  ])("kills the grandchild through %s", async (_name, script) => {
    let pid = 0;
    const child = defaultSpawn("/bin/sh", ["-c", script], { stdio: ["ignore", "pipe", "pipe"] });
    try {
      pid = await new Promise<number>((resolve) => {
        child.stdout!.on("data", (chunk) => resolve(Number(chunk.toString().trim())));
      });
      expect(pid).toBeGreaterThan(1);
      await terminateChild(child, 500);
      expect(await waitForDeath(pid)).toBe(true);
    } finally {
      child.kill("SIGKILL");
      reap(pid);
    }
  });

  it("leaves a detached-stdio grandchild alive after a successful runCapture", async () => {
    let pid = 0;
    try {
      const result = await runCapture("/bin/sh", ["-c", "sleep 30 </dev/null >/dev/null 2>&1 & echo $!"]);
      pid = Number(result.stdout.trim());
      expect(result.ok).toBe(true);
      expect(pid).toBeGreaterThan(1);
      expect(alive(pid)).toBe(true);
    } finally {
      reap(pid);
    }
  });
});
