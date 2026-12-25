import { EventEmitter } from "node:events";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  createBackgroundBridgeController, createOcKritaServer, findXvfbRun, launchKritaBackground,
  resolveMacAppBundle, stopBackgroundKrita,
  type KritaBinary, type KritaBridgeStatus, type OcKritaBridgeClient,
} from "../src/index";

const tempDirs: string[] = [];
function makeTempDir(): string {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "oc-krita-bg-")));
  tempDirs.push(dir);
  return dir;
}
afterEach(() => { for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

function fakeSpawn() {
  const calls: Array<{ command: string; args: string[]; env: NodeJS.ProcessEnv; windowsHide?: boolean; detached?: boolean }> = [];
  const spawnImpl = ((command: string, args: readonly string[], options: Record<string, unknown>) => {
    calls.push({
      command,
      args: [...args],
      env: (options.env ?? {}) as NodeJS.ProcessEnv,
      windowsHide: options.windowsHide as boolean | undefined,
      detached: options.detached as boolean | undefined,
    });
    const child = new EventEmitter() as EventEmitter & { pid?: number; unref?: () => void; kill?: () => void };
    child.pid = 43210;
    child.unref = () => {};
    child.kill = () => {};
    queueMicrotask(() => child.emit("spawn"));
    return child;
  }) as unknown as Parameters<typeof launchKritaBackground>[1] extends { spawnImpl?: infer S } ? S : never;
  return { calls, spawnImpl };
}

describe("cross-OS background Krita launcher", () => {
  it("uses xvfb-run with QT_QPA_PLATFORM=xcb and OC_KRITA_BACKGROUND=1 on Linux when available", async () => {
    const { calls, spawnImpl } = fakeSpawn();
    const binary: KritaBinary = {
      executablePath: "/usr/bin/krita", version: "6.0.1",
      versionParts: { major: 6, minor: 0, patch: 1, raw: "krita 6.0.1" },
      platform: "linux", source: "path", supported: true, rawVersion: "krita 6.0.1",
    };
    const res = await launchKritaBackground(binary, {
      platform: "linux",
      env: { PATH: "/usr/bin", API_KEY: "secret-should-be-scrubbed" },
      existsSyncImpl: (p) => p === "/usr/bin/xvfb-run",
      spawnImpl,
    });
    expect(res.ok).toBe(true);
    expect(res.mode).toBe("xvfb");
    expect(calls[0]?.command).toBe("/usr/bin/xvfb-run");
    expect(calls[0]?.args).toEqual(["-a", "-s", "-screen 0 1280x800x24", "/usr/bin/krita", "--nosplash"]);
    expect(calls[0]?.env.QT_QPA_PLATFORM).toBe("xcb");
    expect(calls[0]?.env.OC_KRITA_BACKGROUND).toBe("1");
    expect(calls[0]?.env.API_KEY).toBeUndefined();
    expect(findXvfbRun({ PATH: "/custom/bin" }, (p) => p === "/custom/bin/xvfb-run")).toBe("/custom/bin/xvfb-run");
  });

  it("uses open -g -j --env OC_KRITA_BACKGROUND=1 for macOS .app bundles", async () => {
    const { calls, spawnImpl } = fakeSpawn();
    expect(resolveMacAppBundle("/Applications/krita.app/Contents/MacOS/krita")).toBe("/Applications/krita.app");
    const res = await launchKritaBackground("/Applications/krita.app/Contents/MacOS/krita", {
      platform: "darwin",
      existsSyncImpl: (p) => p === "/usr/bin/open",
      spawnImpl,
    });
    expect(res.ok).toBe(true);
    expect(res.mode).toBe("macos-hidden");
    expect(calls[0]?.command).toBe("/usr/bin/open");
    expect(calls[0]?.args).toEqual(["-g", "-j", "-a", "/Applications/krita.app", "--env", "OC_KRITA_BACKGROUND=1", "--args", "--nosplash"]);
  });

  it("launches hidden --nosplash with OC_KRITA_BACKGROUND=1 on Windows", async () => {
    const { calls, spawnImpl } = fakeSpawn();
    const res = await launchKritaBackground("C:\\Program Files\\Krita (x64)\\bin\\krita.exe", {
      platform: "win32",
      spawnImpl,
    });
    expect(res.ok).toBe(true);
    expect(res.mode).toBe("background");
    expect(calls[0]?.command).toBe("C:\\Program Files\\Krita (x64)\\bin\\krita.exe");
    expect(calls[0]?.args).toEqual(["--nosplash"]);
    expect(calls[0]?.env.OC_KRITA_BACKGROUND).toBe("1");
    expect(calls[0]?.windowsHide).toBe(true);
  });

  it("terminates only valid managed PIDs and never kills self", () => {
    const killed: Array<[number, string]> = [];
    stopBackgroundKrita(
      { launcherPid: 7001, bridgePid: 7002 },
      { platform: "linux", killImpl: ((pid: number, sig?: string | number) => { killed.push([pid, String(sig)]); return true; }) as typeof process.kill },
    );
    expect(killed).toEqual([[-7001, "SIGTERM"], [7002, "SIGTERM"], [7001, "SIGTERM"]]);
  });
});

describe("single-flight on-demand background bridge controller", () => {
  const binary: KritaBinary = {
    executablePath: "/usr/bin/krita", version: "6.0.1",
    versionParts: { major: 6, minor: 0, patch: 1, raw: "krita 6.0.1" },
    platform: "linux", source: "path", supported: true, rawVersion: "krita 6.0.1",
  };
  const baseStatus = (running: boolean, pid = 8888): KritaBridgeStatus => ({
    installed: true, enabledInKritaRc: true, running,
    pluginDir: "/mock/pykrita/oc_krita_bridge", desktopFilePath: "/mock/pykrita/oc_krita_bridge.desktop",
    kritaRcPath: "/mock/kritarc", discoveryPath: "/mock/oc_krita_bridge.json",
    ...(running ? { url: "http://127.0.0.1:19797", port: 19797, pid } : {}),
  });

  it("deduplicates concurrent auto-launches and cleans up managed PID on dispose", async () => {
    let running = false;
    let launches = 0;
    const stopped: Array<{ launcherPid?: number; bridgePid?: number }> = [];
    const controller = createBackgroundBridgeController({
      enabled: true,
      resolveBinary: async () => binary,
      probeStatus: async () => baseStatus(running, 9001),
      launchBackground: async () => {
        launches += 1;
        setTimeout(() => { running = true; }, 40);
        return { ok: true, pid: 9000, mode: "xvfb" };
      },
      stopProcess: (pids) => { stopped.push(pids); },
      pollIntervalMs: 25,
      startupTimeoutMs: 2000,
      idleTimeoutMs: 60_000,
    });

    const [a, b, c] = await Promise.all([
      controller.ensureRunning(baseStatus(false)),
      controller.ensureRunning(baseStatus(false)),
      controller.ensureRunning(baseStatus(false)),
    ]);
    expect(launches).toBe(1);
    expect(a?.running).toBe(true);
    expect(b?.running).toBe(true);
    expect(c?.running).toBe(true);
    expect(controller.isManagedRunning()).toBe(true);
    expect(controller.managedPid()).toBe(9001);

    controller.dispose();
    expect(controller.isManagedRunning()).toBe(false);
    expect(stopped).toEqual([{ launcherPid: 9000, bridgePid: 9001 }]);
  });

  it("does not launch if bridge plugin is not installed or enabled, and never kills user-opened Krita", async () => {
    let launches = 0;
    const stopped: Array<{ launcherPid?: number; bridgePid?: number }> = [];
    const controller = createBackgroundBridgeController({
      enabled: true,
      resolveBinary: async () => binary,
      probeStatus: async () => baseStatus(true, 5555),
      launchBackground: async () => { launches += 1; return { ok: true, pid: 100, mode: "background" }; },
      stopProcess: (pids) => { stopped.push(pids); },
    });

    const notInstalled = await controller.ensureRunning({ ...baseStatus(false), installed: false });
    expect(notInstalled).toBeNull();
    expect(launches).toBe(0);

    const alreadyRunning = await controller.ensureRunning(baseStatus(true, 5555));
    expect(alreadyRunning?.pid).toBe(5555);
    expect(launches).toBe(0);
    controller.dispose();
    expect(stopped).toEqual([]);
  });

  it("wires on-demand auto-launch into createOcKritaServer without launching on krita_status", async () => {
    let running = false;
    let launches = 0;
    const stopped: Array<{ launcherPid?: number; bridgePid?: number }> = [];
    const bridgeClient: OcKritaBridgeClient = {
      status: async () => baseStatus(running, 7777),
      install: async () => ({ ok: true, ...baseStatus(running), restartRequired: false, files: [] }),
      uninstall: async () => ({ ok: true, ...baseStatus(false), installed: false, removed: [] }),
      call: async (op) => ({ ok: true, data: { op, source: "bridge", width: 512, height: 512, layerCount: 1, layers: [] } }),
    };
    const instance = createOcKritaServer({
      workspaceRoot: makeTempDir(),
      binary,
      bridgeClient,
      autoLaunchBridge: true,
      launchBackground: async () => {
        launches += 1;
        running = true;
        return { ok: true, pid: 7776, mode: "xvfb" };
      },
      stopBackground: (pids) => { stopped.push(pids); },
      backgroundPollIntervalMs: 25,
      backgroundStartupTimeoutMs: 2000,
    });

    // krita_status MUST NOT auto-launch Krita!
    const statusRes = await instance.server.handleMessage({
      jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "krita_status", arguments: {} },
    }) as { result: { content: Array<{ text: string }> } };
    const statusPayload = JSON.parse(statusRes.result.content[0]!.text) as Record<string, unknown>;
    expect(launches).toBe(0);
    expect(statusPayload.autoLaunchBridge).toBe(true);
    expect(statusPayload.backgroundBridgeActive).toBe(false);

    // Calling a live tool (doc_create) auto-launches silently on demand!
    const createRes = await instance.server.handleMessage({
      jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "doc_create", arguments: { width: 512, height: 512 } },
    }) as { result: { isError?: boolean } };
    expect(createRes.result.isError).not.toBe(true);
    expect(launches).toBe(1);

    instance.dispose();
    expect(stopped).toEqual([{ launcherPid: 7776, bridgePid: 7777 }]);
  });
});
