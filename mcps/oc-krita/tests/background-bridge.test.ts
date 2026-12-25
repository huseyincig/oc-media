import { EventEmitter } from "node:events";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createBackgroundBridgeController, createOcKritaServer, findXvfbRun, launchKritaBackground,
  resolveMacAppBundle, stopBackgroundKrita,
  type KritaBinary, type KritaBridgeStatus, type OcKritaBridgeClient,
} from "../src/index";
import {
  isFlatpakKritaPath, resolveFlatpakKritaPaths, resolveKritaRcPathCandidates, resolveKritaResourcePaths,
} from "../src/krita-paths";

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

describe("Flatpak Krita path resolution", () => {
  it("resolves sandbox paths and recognizes them as non-host PID sources", () => {
    const exists = (p: string): boolean => p === "/var/lib/flatpak/exports/bin/org.kde.krita";
    const paths = resolveFlatpakKritaPaths("linux", {}, "/home/u", exists);
    expect(paths?.discoveryPath).toBe("/home/u/.var/app/org.kde.krita/data/krita/oc_krita_bridge.json");
    expect(paths?.kritaRcPath).toBe("/home/u/.var/app/org.kde.krita/config/kritarc");
    expect(isFlatpakKritaPath(paths!.discoveryPath)).toBe(true);
    expect(isFlatpakKritaPath("/home/u/.local/share/krita/oc_krita_bridge.json")).toBe(false);
    expect(resolveFlatpakKritaPaths("darwin", {}, "/home/u", exists)).toBeUndefined();
  });

  it("routes the public resolvers to the sandbox unless a native Krita takes precedence", () => {
    const flatpakOnly = (p: string): boolean => p === "/var/lib/flatpak/exports/bin/org.kde.krita";
    const env = { XDG_DATA_HOME: "/srv/data", XDG_CONFIG_HOME: "/srv/config" };
    expect(resolveKritaResourcePaths("linux", env, "/home/u", flatpakOnly))
      .toEqual(resolveFlatpakKritaPaths("linux", env, "/home/u", flatpakOnly));
    expect(resolveKritaRcPathCandidates("linux", env, "/home/u", flatpakOnly))
      .toEqual(["/home/u/.var/app/org.kde.krita/config/kritarc"]);
    const withNative = (p: string): boolean => p === "/usr/bin/krita" || flatpakOnly(p);
    expect(resolveKritaResourcePaths("linux", env, "/home/u", withNative).discoveryPath)
      .toBe("/srv/data/krita/oc_krita_bridge.json");
    expect(resolveKritaRcPathCandidates("linux", env, "/home/u", withNative)).toEqual(["/srv/config/kritarc"]);
  });
});

describe.skipIf(process.platform === "win32")("Flatpak discovery PIDs are never signalled on the host", () => {
  const native: KritaBinary = {
    executablePath: "/usr/bin/krita", version: "5.2.0",
    versionParts: { major: 5, minor: 2, patch: 0, raw: "krita 5.2.0" },
    platform: "linux", source: "path", supported: true, rawVersion: "krita 5.2.0",
  };
  const flatpakBinary: KritaBinary = { ...native, executablePath: "/usr/bin/flatpak", source: "flatpak" };
  const nativeDiscovery = "/home/u/.local/share/krita/oc_krita_bridge.json";
  const flatpakDiscovery = "/home/u/.var/app/org.kde.krita/data/krita/oc_krita_bridge.json";
  const cases = [
    { name: "Flatpak discovery path", binary: native, discoveryPath: flatpakDiscovery },
    { name: "Flatpak launch", binary: flatpakBinary, discoveryPath: nativeDiscovery },
  ];

  for (const { name, binary, discoveryPath } of cases) {
    for (const ready of [true, false]) {
      it(`${name}: stops only the spawned launcher (bridge ${ready ? "ready" : "timed out"})`, async () => {
        const signalled: number[] = [];
        const kill = vi.spyOn(process, "kill").mockImplementation((pid) => {
          signalled.push(pid);
          throw Object.assign(new Error("ESRCH"), { code: "ESRCH" });
        });
        try {
          let launched = false, clock = 0;
          const status = (running: boolean): KritaBridgeStatus => ({
            installed: true, enabledInKritaRc: true, running, discoveryPath,
            pluginDir: "/mock/plugin", desktopFilePath: "/mock/plugin.desktop", kritaRcPath: "/mock/kritarc",
            ...(launched ? { pid: 4242, port: 19797 } : {}),
          });
          const controller = createBackgroundBridgeController({
            enabled: true,
            resolveBinary: async () => binary,
            probeStatus: async () => { if (launched && !ready) clock += 1000; return status(launched && ready); },
            readDiscovery: () => launched ? {
              url: "http://127.0.0.1:19797", port: 19797, token: "t".repeat(40), pid: 4242,
              startedAt: "new", discoveryPath,
            } : null,
            launchBackground: async () => { launched = true; return { ok: true, pid: 9000, mode: "background" }; },
            now: () => clock,
            pollIntervalMs: 25,
            startupTimeoutMs: 500,
          });
          const pending = controller.ensureRunning(status(false));
          if (ready) {
            await expect(pending).resolves.toMatchObject({ running: true });
            expect(controller.managedPid()).toBe(9000);
          } else {
            await expect(pending).rejects.toThrow(/Timed out/);
          }
          controller.dispose();
          expect(signalled).toContain(9000);
          expect(signalled.filter((pid) => Math.abs(pid) !== 9000)).toEqual([]);
        } finally {
          kill.mockRestore();
        }
      });
    }
  }
});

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
    const live = new Set([7001, 7002]);
    const killImpl = ((pid: number, sig?: string | number) => {
      killed.push([pid, String(sig)]);
      if (sig === 0) {
        const target = pid < 0 ? -pid : pid;
        if (!live.has(target)) {
          const error = new Error("ESRCH") as NodeJS.ErrnoException;
          error.code = "ESRCH";
          throw error;
        }
        return true;
      }
      if (sig === "SIGTERM") {
        if (pid < 0) live.clear(); else live.delete(pid);
        return true;
      }
      return true;
    }) as typeof process.kill;
    stopBackgroundKrita(
      { launcherPid: 7001, bridgePid: 7002 },
      { platform: "linux", killImpl, graceMs: 25 },
    );
    expect(killed.slice(0, 3)).toEqual([[-7001, "SIGTERM"], [7002, "SIGTERM"], [7001, "SIGTERM"]]);
    expect(killed.some(([, sig]) => sig === "SIGKILL")).toBe(false);
  });
  it("escalates to SIGKILL after a bounded grace when SIGTERM is ignored", () => {
    const killed: Array<[number, string]> = [];
    const live = new Set([7002]);
    const killImpl = ((pid: number, sig?: string | number) => {
      killed.push([pid, String(sig)]);
      if (sig === 0) {
        if (!live.has(pid)) {
          const error = new Error("ESRCH") as NodeJS.ErrnoException;
          error.code = "ESRCH";
          throw error;
        }
        return true;
      }
      if (sig === "SIGKILL") live.delete(pid);
      return true;
    }) as typeof process.kill;
    stopBackgroundKrita({ bridgePid: 7002 }, { platform: "linux", killImpl, graceMs: 15 });
    expect(killed.some(([pid, sig]) => pid === 7002 && sig === "SIGTERM")).toBe(true);
    expect(killed.some(([pid, sig]) => pid === 7002 && sig === "SIGKILL")).toBe(true);
    expect(live.size).toBe(0);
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

  it("captures a discovery PID before ping on startup timeout and disposes the macOS-hidden orphan", async () => {
    let pollCount = 0, clock = 0;
    const stopped: Array<{ launcherPid?: number; bridgePid?: number }> = [];
    const controller = createBackgroundBridgeController({
      enabled: true,
      resolveBinary: async () => binary,
      probeStatus: async () => {
        pollCount += 1;
        if (pollCount > 1) {
          clock += 1000;
          return { ...baseStatus(false), pid: 4242 };
        }
        return baseStatus(false);
      },
      launchBackground: async () => ({ ok: true, mode: "macos-hidden" }),
      stopProcess: (pids) => { stopped.push(pids); },
      now: () => clock,
      pollIntervalMs: 25,
      startupTimeoutMs: 500,
    });
    await expect(controller.ensureRunning(baseStatus(false))).rejects.toThrow(/Timed out/);
    expect(stopped).toEqual([{ bridgePid: 4242 }]);
  });

  it("reads the discovery PID during polling and cleans it up on dispose before the bridge is ready", async () => {
    let pollCount = 0;
    const stopped: Array<{ launcherPid?: number; bridgePid?: number }> = [];
    const controller = createBackgroundBridgeController({
      enabled: true,
      resolveBinary: async () => binary,
      probeStatus: async () => {
        pollCount += 1;
        return pollCount > 1 ? { ...baseStatus(false), pid: 4343 } : baseStatus(false);
      },
      launchBackground: async () => ({ ok: true, mode: "macos-hidden" }),
      stopProcess: (pids) => { stopped.push(pids); },
      pollIntervalMs: 25,
      startupTimeoutMs: 2000,
    });
    const pending = controller.ensureRunning(baseStatus(false));
    await new Promise((resolve) => setTimeout(resolve, 45));
    controller.dispose();
    await expect(pending).rejects.toThrow(/cancelled/);
    expect(stopped).toEqual([{ bridgePid: 4343 }]);
  });

  it("never adopts or kills an unchanged stale discovery PID on timeout", async () => {
    const staleDiscovery = {
      url: "http://127.0.0.1:19797", port: 19797, token: "a".repeat(40), pid: 1234,
      startedAt: "2026-01-01T00:00:00.000Z", discoveryPath: "/mock/oc_krita_bridge.json",
    };
    let pollCount = 0, clock = 0;
    const stopped: Array<{ launcherPid?: number; bridgePid?: number }> = [];
    const controller = createBackgroundBridgeController({
      enabled: true,
      resolveBinary: async () => binary,
      probeStatus: async () => { pollCount += 1; if (pollCount > 1) clock += 1000; return baseStatus(false); },
      readDiscovery: () => staleDiscovery,
      launchBackground: async () => ({ ok: true, mode: "macos-hidden" }),
      stopProcess: (pids) => { stopped.push(pids); },
      now: () => clock,
      pollIntervalMs: 25,
      startupTimeoutMs: 500,
    });
    await expect(controller.ensureRunning(baseStatus(false))).rejects.toThrow(/Timed out/);
    expect(stopped).toEqual([]);
  });

  it("does not fall back to a stale probe PID when the post-launch discovery file is unreadable", async () => {
    const staleDiscovery = {
      url: "http://127.0.0.1:19797", port: 19797, token: "a".repeat(40), pid: 1234,
      startedAt: "2026-01-01T00:00:00.000Z", discoveryPath: "/mock/oc_krita_bridge.json",
    };
    let launched = false, pollCount = 0, clock = 0;
    const stopped: Array<{ launcherPid?: number; bridgePid?: number }> = [];
    const controller = createBackgroundBridgeController({
      enabled: true,
      resolveBinary: async () => binary,
      probeStatus: async () => {
        pollCount += 1;
        if (pollCount > 1) { clock += 1000; return { ...baseStatus(false), pid: 1234, port: 19797 }; }
        return baseStatus(false);
      },
      readDiscovery: () => launched ? null : staleDiscovery,
      launchBackground: async () => { launched = true; return { ok: true, mode: "macos-hidden" }; },
      stopProcess: (pids) => { stopped.push(pids); },
      now: () => clock,
      pollIntervalMs: 25,
      startupTimeoutMs: 500,
    });
    await expect(controller.ensureRunning(baseStatus(false))).rejects.toThrow(/Timed out/);
    expect(stopped).toEqual([]);
  });

  it("does not treat a missing post-launch discovery read as a changed stale PID", async () => {
    const staleDiscovery = {
      url: "http://127.0.0.1:19797", port: 19797, token: "a".repeat(40), pid: 1234,
      startedAt: "2026-01-01T00:00:00.000Z", discoveryPath: "/mock/oc_krita_bridge.json",
    };
    let launched = false, pollCount = 0, clock = 0;
    const stopped: Array<{ launcherPid?: number; bridgePid?: number }> = [];
    const controller = createBackgroundBridgeController({
      enabled: true,
      resolveBinary: async () => binary,
      probeStatus: async () => { pollCount += 1; if (pollCount > 1) clock += 1000; return { ...baseStatus(false), ...(pollCount > 1 ? { pid: 1234 } : {}) }; },
      readDiscovery: () => launched ? null : staleDiscovery,
      launchBackground: async () => { launched = true; return { ok: true, mode: "macos-hidden" }; },
      stopProcess: (pids) => { stopped.push(pids); },
      now: () => clock,
      pollIntervalMs: 25,
      startupTimeoutMs: 500,
    });
    await expect(controller.ensureRunning(baseStatus(false))).rejects.toThrow(/Timed out/);
    expect(stopped).toEqual([]);
  });

  it("adopts a changed discovery PID after launch and cleans it up on timeout and dispose", async () => {
    const tokenA = "a".repeat(40), tokenB = "b".repeat(40);
    const before = {
      url: "http://127.0.0.1:19797", port: 19797, token: tokenA, pid: 1234,
      startedAt: "2026-01-01T00:00:00.000Z", discoveryPath: "/mock/oc_krita_bridge.json",
    };
    const after = { ...before, token: tokenB, pid: 4242, startedAt: "2026-01-02T00:00:00.000Z" };
    let launched = false, pollCount = 0, clock = 0;
    const stopped: Array<{ launcherPid?: number; bridgePid?: number }> = [];
    const controller = createBackgroundBridgeController({
      enabled: true,
      resolveBinary: async () => binary,
      probeStatus: async () => { pollCount += 1; if (pollCount > 1) clock += 1000; return baseStatus(false); },
      readDiscovery: () => launched ? after : before,
      launchBackground: async () => { launched = true; return { ok: true, mode: "macos-hidden" }; },
      stopProcess: (pids) => { stopped.push(pids); },
      now: () => clock,
      pollIntervalMs: 25,
      startupTimeoutMs: 500,
    });
    await expect(controller.ensureRunning(baseStatus(false))).rejects.toThrow(/Timed out/);
    expect(stopped).toEqual([{ bridgePid: 4242 }]);
  });

  it("rejects an unverified non-macos-hidden discovery PID that differs from the launcher PID", async () => {
    const before = {
      url: "http://127.0.0.1:19797", port: 19797, token: "a".repeat(40), pid: 1234,
      startedAt: "old", discoveryPath: "/mock/oc_krita_bridge.json",
    };
    const after = { ...before, token: "b".repeat(40), pid: 4242, startedAt: "new" };
    let launched = false, pollCount = 0, clock = 0;
    const stopped: Array<{ launcherPid?: number; bridgePid?: number }> = [];
    const controller = createBackgroundBridgeController({
      enabled: true,
      resolveBinary: async () => binary,
      probeStatus: async () => { pollCount += 1; if (pollCount > 1) clock += 1000; return baseStatus(false); },
      readDiscovery: () => launched ? after : before,
      launchBackground: async () => { launched = true; return { ok: true, pid: 9000, mode: "xvfb" }; },
      stopProcess: (pids) => { stopped.push(pids); },
      now: () => clock,
      pollIntervalMs: 25,
      startupTimeoutMs: 500,
    });
    await expect(controller.ensureRunning(baseStatus(false))).rejects.toThrow(/Timed out/);
    expect(stopped).toEqual([{ launcherPid: 9000 }]);
  });

  it("holds off idle-stop while a live bridge activity is in flight", async () => {
    let running = false;
    const stopped: Array<{ launcherPid?: number; bridgePid?: number }> = [];
    const controller = createBackgroundBridgeController({
      enabled: true,
      resolveBinary: async () => binary,
      probeStatus: async () => baseStatus(running, 9001),
      launchBackground: async () => {
        setTimeout(() => { running = true; }, 10);
        return { ok: true, pid: 9000, mode: "xvfb" };
      },
      stopProcess: (pids) => { stopped.push(pids); },
      pollIntervalMs: 25,
      startupTimeoutMs: 1000,
      idleTimeoutMs: 40,
    });
    await controller.ensureRunning(baseStatus(false));
    const release = controller.beginActivity?.();
    expect(release).toBeTypeOf("function");
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(stopped).toEqual([]);
    release?.();
    await new Promise((resolve) => setTimeout(resolve, 70));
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

  it("ignores unchanged stale discovery files and kills a changed discovery PID through server wiring", async () => {
    for (const changed of [false, true]) {
      const root = makeTempDir(), discoveryPath = path.join(root, "oc_krita_bridge.json");
      const stale = {
        url: "http://127.0.0.1:19797", port: 19797, token: "s".repeat(40), pid: 5151,
        startedAt: "2026-01-01T00:00:00.000Z",
      };
      writeFileSync(discoveryPath, JSON.stringify(stale));
      const stopped: Array<{ launcherPid?: number; bridgePid?: number }> = [];
      let calls = 0;
      const bridgeClient: OcKritaBridgeClient = {
        status: async () => { calls += 1; if (changed && calls > 1) return baseStatus(false); return baseStatus(false); },
        call: async () => ({ ok: true, data: {} }),
        install: async () => ({ ok: true, ...baseStatus(false), restartRequired: false, files: [] }),
        uninstall: async () => ({ ok: true, ...baseStatus(false), installed: false, removed: [] }),
      };
      const instance = createOcKritaServer({
        workspaceRoot: root, binary, bridgeClient, autoLaunchBridge: true,
        resourcePaths: { discoveryPath },
        launchBackground: async () => {
          if (changed) writeFileSync(discoveryPath, JSON.stringify({
            ...stale, token: "n".repeat(40), pid: 6161, startedAt: "2026-02-02T00:00:00.000Z",
          }));
          return { ok: true, mode: "macos-hidden" };
        },
        stopBackground: (pids) => { stopped.push(pids); },
        backgroundPollIntervalMs: 25,
        backgroundStartupTimeoutMs: 500,
      });
      await expect(instance.runtime.backgroundBridge!.ensureRunning(baseStatus(false))).rejects.toThrow(/Timed out/);
      expect(stopped).toEqual(changed ? [{ bridgePid: 6161 }] : []);
      instance.dispose();
    }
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
    const tempDir = makeTempDir();
    const instance = createOcKritaServer({
      workspaceRoot: tempDir,
      resourcePaths: {
        dataDir: tempDir,
        pykritaDir: path.join(tempDir, "pykrita"),
        pluginDir: path.join(tempDir, "pykrita", "oc_krita_bridge"),
        desktopFilePath: path.join(tempDir, "pykrita", "oc_krita_bridge.desktop"),
        kritaRcPath: path.join(tempDir, "kritarc"),
        discoveryPath: path.join(tempDir, "oc_krita_bridge.json"),
      },
      binary,
      bridgeClient,
      autoLaunchBridge: true,
      launchBackground: async () => {
        launches += 1;
        running = true;
        writeFileSync(path.join(tempDir, "oc_krita_bridge.json"), JSON.stringify({
          url: "http://127.0.0.1:19797", port: 19797, token: "d".repeat(40), pid: 7777, startedAt: "2026-02-02T00:00:00.000Z",
        }));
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
