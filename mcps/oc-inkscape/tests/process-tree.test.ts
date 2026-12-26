import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { queryAllGeometry, resolveTaskkillPath } from "../src/inkscape-runner.js";
import type { InkscapeBinary } from "../src/types.js";

describe("oc-inkscape taskkill resolution", () => {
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

describe.skipIf(process.platform === "win32")("oc-inkscape POSIX grandchild reaping", () => {
  it.each(["timeout", "abort", "exit"] as const)("kills the grandchild on %s", async (mode) => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "oc-inkscape-tree-"));
    const pidFile = path.join(dir, "grandchild.pid");
    const cliPath = path.join(dir, "fake-inkscape");
    let pid = 0;
    const readPid = async (): Promise<boolean> => {
      pid = Number((await readFile(pidFile, "utf8").catch(() => "")).trim());
      return pid > 1;
    };
    try {
      const sleeper = mode === "exit" ? "sleep 30 >/dev/null 2>&1 &" : "sleep 30 &";
      const tail = mode === "exit" ? "" : "wait\n";
      await writeFile(cliPath, `#!/bin/sh\n${sleeper}\necho $! > "$PIDFILE"\n${tail}`);
      await chmod(cliPath, 0o755);
      const controller = new AbortController();
      const binary = { cliPath, guiPath: cliPath, platform: process.platform } as unknown as InkscapeBinary;
      const run = queryAllGeometry(binary, path.join(dir, "a.svg"), "0 0 10 10", {
        env: { PIDFILE: pidFile },
        timeoutMs: mode === "timeout" ? 1000 : 10_000,
        signal: controller.signal,
      });
      const outcome = mode === "exit"
        ? expect(run).resolves.toEqual({})
        : expect(run).rejects.toThrow(mode === "timeout" ? /timed out/ : /abort/i);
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
