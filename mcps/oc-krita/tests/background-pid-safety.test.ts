import { EventEmitter } from "node:events";
import { describe, expect, it } from "vitest";
import {
  createBackgroundBridgeController, launchKritaBackground,
  type KritaBinary, type KritaBridgeDiscovery, type KritaBridgeStatus,
} from "../src/index";

const binary: KritaBinary = {
  executablePath: "/usr/bin/krita", version: "6.0.1",
  versionParts: { major: 6, minor: 0, patch: 1, raw: "krita 6.0.1" },
  platform: "linux", source: "path", supported: true, rawVersion: "krita 6.0.1",
};
const status = (running: boolean): KritaBridgeStatus => ({
  installed: true, enabledInKritaRc: true, running,
  pluginDir: "/mock/plugin", desktopFilePath: "/mock/plugin.desktop",
  kritaRcPath: "/mock/kritarc", discoveryPath: "/mock/oc_krita_bridge.json",
  ...(running ? { pid: 9001, port: 19797 } : {}),
});
const record = (pid: number, token: string): KritaBridgeDiscovery => ({
  url: "http://127.0.0.1:19797", port: 19797, token: token.repeat(40), pid,
  startedAt: "2026-01-01T00:00:00.000Z", discoveryPath: "/mock/oc_krita_bridge.json",
});

async function startManaged() {
  let launched = false, discovery: KritaBridgeDiscovery | null = null, exit: (() => void) | undefined;
  const stopped: Array<{ launcherPid?: number; bridgePid?: number }> = [];
  const controller = createBackgroundBridgeController({
    enabled: true,
    resolveBinary: async () => binary,
    probeStatus: async () => status(launched),
    readDiscovery: () => discovery,
    launchBackground: async () => {
      launched = true;
      discovery = record(9001, "a");
      return { ok: true, pid: 9000, mode: "xvfb", onExit: (listener) => { exit = listener; } };
    },
    stopProcess: (pids) => { stopped.push(pids); },
    pollIntervalMs: 25,
    startupTimeoutMs: 2000,
  });
  await controller.ensureRunning(status(false));
  expect(controller.managedPid()).toBe(9001);
  return {
    controller, stopped,
    exitLauncher: () => exit!(),
    setDiscovery: (next: KritaBridgeDiscovery | null) => { discovery = next; },
  };
}

describe("background Krita PID reuse safety", () => {
  it("signals both PIDs while the launcher is alive and discovery is unchanged", async () => {
    const { controller, stopped } = await startManaged();
    controller.dispose();
    expect(stopped).toEqual([{ launcherPid: 9000, bridgePid: 9001 }]);
  });

  it("never signals the launcher PID or its group after the child exited", async () => {
    const { controller, stopped, exitLauncher } = await startManaged();
    exitLauncher();
    controller.dispose();
    expect(stopped).toEqual([{ bridgePid: 9001 }]);
  });

  it.each([
    ["disappeared", null],
    ["names another PID", record(5555, "a")],
    ["has another token", record(9001, "b")],
  ])("does not signal the bridge PID when the discovery file %s", async (_name, next) => {
    const { controller, stopped, setDiscovery } = await startManaged();
    setDiscovery(next);
    controller.dispose();
    expect(stopped).toEqual([{ launcherPid: 9000 }]);
  });

  it("forgets every PID once the launcher exited and discovery disappeared", async () => {
    const { controller, stopped, exitLauncher, setDiscovery } = await startManaged();
    exitLauncher();
    setDiscovery(null);
    expect(controller.managedPid()).toBeNull();
    expect(controller.isManagedRunning()).toBe(false);
    controller.dispose();
    expect(stopped).toEqual([]);
  });

  it("does not signal an exited launcher during startup timeout cleanup", async () => {
    let clock = 0;
    const stopped: unknown[] = [];
    const controller = createBackgroundBridgeController({
      enabled: true,
      resolveBinary: async () => binary,
      probeStatus: async () => { clock += 1000; return status(false); },
      launchBackground: async () => ({ ok: true, pid: 9000, mode: "xvfb", onExit: (listener) => listener() }),
      stopProcess: (pids) => { stopped.push(pids); },
      now: () => clock,
      pollIntervalMs: 25,
      startupTimeoutMs: 500,
    });
    await expect(controller.ensureRunning(status(false))).rejects.toThrow(/Timed out/);
    expect(stopped).toEqual([]);
  });

  it("reports child exit from launchKritaBackground", async () => {
    const child = Object.assign(new EventEmitter(), { pid: 43210, unref: () => {} });
    const spawnImpl = (() => { queueMicrotask(() => child.emit("spawn")); return child; }) as never;
    const result = await launchKritaBackground(binary, { platform: "linux", useXvfb: false, spawnImpl });
    let exits = 0;
    result.onExit?.(() => { exits += 1; });
    expect(exits).toBe(0);
    child.emit("exit", 0);
    expect(exits).toBe(1);
    result.onExit?.(() => { exits += 1; });
    expect(exits).toBe(2);
  });
});
