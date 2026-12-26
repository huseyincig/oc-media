import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { resolveTaskkillPath, runGimpJob } from "../src/gimp-runner.js";
import { canSignalGroup, killProcessGroup, trackProcessGroup } from "../src/process-tree.js";
import type { GimpBinary } from "../src/types.js";

const fakeChild = (pid: number) => ({ pid, once: vi.fn() });
const killMock = () => vi.fn((_pid: number, _signal?: string | number) => true as const);

describe("oc-gimp process-tree guards", () => {
  it.each([-1, 0, 1, NaN, Infinity, process.pid])("never signals pid %s", (pid) => {
    const kill = killMock();
    const child = fakeChild(pid);
    expect(canSignalGroup(pid)).toBe(false);
    trackProcessGroup(child, { platform: "linux", sweepOnExit: true, kill });
    expect(killProcessGroup(child, "SIGKILL", { kill })).toBe(false);
    expect(kill).not.toHaveBeenCalled();
  });

  it("never group-signals an untracked mock child", () => {
    const kill = killMock();
    expect(killProcessGroup(fakeChild(4242), "SIGKILL", { kill })).toBe(false);
    expect(kill).not.toHaveBeenCalled();
  });
});

describe("oc-gimp taskkill resolution", () => {
  it.each(["\\\\evil\\share\\Windows", "//evil/share/Windows"])("ignores the UNC root %s", (root) => {
    expect(resolveTaskkillPath({ SystemRoot: root })).toBe("C:\\Windows\\System32\\taskkill.exe");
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
async function waitFor(check: () => boolean | Promise<boolean>): Promise<boolean> {
  for (let attempt = 0; attempt < 150; attempt += 1) {
    if (await check()) return true;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  return false;
}

describe.skipIf(process.platform === "win32")("oc-gimp POSIX grandchild reaping", () => {
  it.each(["timeout", "abort"] as const)("kills the grandchild on %s", async (mode) => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "oc-gimp-tree-"));
    const pidFile = path.join(dir, "grandchild.pid");
    const cliPath = path.join(dir, "fake-gimp");
    let pid = 0;
    const readPid = async (): Promise<boolean> => {
      pid = Number((await readFile(pidFile, "utf8").catch(() => "")).trim());
      return pid > 1;
    };
    try {
      await writeFile(cliPath, "#!/bin/sh\nsleep 30 &\necho $! > \"$PIDFILE\"\nwait\n");
      await chmod(cliPath, 0o755);
      const controller = new AbortController();
      const binary = { cliPath, guiPath: cliPath, source: "path", platform: process.platform } as unknown as GimpBinary;
      const run = runGimpJob(binary, { action: "inspect", workingXcfPath: path.join(dir, "a.xcf") } as never, {
        env: { PIDFILE: pidFile },
        timeoutMs: mode === "timeout" ? 1000 : 10_000,
        signal: controller.signal,
      });
      const outcome = expect(run).rejects.toThrow(mode === "timeout" ? /timed out/ : /abort/i);
      expect(await waitFor(readPid)).toBe(true);
      if (mode === "abort") controller.abort();
      await outcome;
      expect(await waitFor(() => !alive(pid))).toBe(true);
    } finally {
      if (pid > 1 && alive(pid)) process.kill(pid, "SIGKILL");
      await rm(dir, { recursive: true, force: true });
    }
  }, 15_000);
});
