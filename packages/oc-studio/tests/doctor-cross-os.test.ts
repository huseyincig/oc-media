import { existsSync as fsExistsSync, mkdirSync, writeFileSync } from "node:fs";
import { basename, join, posix, win32 } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { defaultMcpCommand, existingMcpSkillDirs, patchOpenCodeConfigText, repoRootOf } from "../src/doctor/doctor-config-patch.js";
import { resolveKritaBridgePaths } from "../src/doctor/doctor-krita-bridge.js";
import { planInstallTarget } from "../src/doctor/doctor-install-catalog.js";
import { applyDoctor } from "../src/doctor/doctor-installers.js";
import { findOnPath } from "../src/doctor/doctor-proc.js";
import { parseGimpVersion, probeFfmpeg, probeGimp, probeHyperframes, probeKrita, probeRealesrgan, probeRembg, probeYtDlp } from "../src/doctor/doctor-probes-apps.js";
import { windowsLocations } from "../src/doctor/doctor-probe-helper.js";
import type { DoctorDeps, DoctorExec, DoctorExecResult } from "../src/doctor/doctor-types.js";
import { cleanupTempDirs, execFail, execResult, makeRepoFixture } from "./doctor-fixtures.js";

afterEach(cleanupTempDirs);

function fakeDeps(
  overrides: Pick<DoctorDeps, "platform" | "env" | "homeDir" | "workspaceDir" | "packageRoot" | "existsSync"> &
    Partial<DoctorDeps>,
): DoctorDeps {
  return {
    exec: async (file, args) => execFail(file, args),
    readText: () => undefined,
    readDir: () => [],
    mtimeMs: () => undefined,
    fetchImpl: (async () => new Response("{}")) as typeof fetch,
    ...overrides,
  };
}

function linuxProbeDeps(
  files: string[],
  exec: DoctorExec,
  env: NodeJS.ProcessEnv = { HOME: "/home/test", PATH: "" },
): DoctorDeps {
  const set = new Set(files);
  return fakeDeps({
    platform: "linux",
    env,
    homeDir: "/home/test",
    workspaceDir: "/workspace",
    packageRoot: "/repo/packages/oc-studio",
    existsSync: (candidate) => set.has(candidate),
    exec,
  });
}

describe("cross-OS application probes", () => {
  it("detects per-user Windows GIMP 3.2 paths, dynamic gimp-console-3.*.exe, and locale-locked env", async () => {
    const localBin = win32.join("C:\\Users\\Alice\\AppData\\Local", "Programs", "GIMP 3", "bin");
    const localExe = win32.join(localBin, "gimp-console-3.2.exe");
    const dynamicExe = win32.join(localBin, "gimp-console-3.2.8.exe");
    const winEnv = {
      ProgramFiles: "C:\\Program Files",
      "ProgramFiles(x86)": "C:\\Program Files (x86)",
      LOCALAPPDATA: "C:\\Users\\Alice\\AppData\\Local",
      APPDATA: "C:\\Users\\Alice\\AppData\\Roaming",
      USERPROFILE: "C:\\Users\\Alice",
      PATH: "",
    };
    const calls: Array<{ file: string; args: string[]; env?: NodeJS.ProcessEnv }> = [];
    const exec: DoctorExec = async (file, args, options) => {
      calls.push({ file, args: [...args], ...(options?.env ? { env: options.env } : {}) });
      if (args[0] === "--version" && /gimp/i.test(file)) {
        return execResult(file, args, { stdout: "GNU Görüntü İşleme Programı sürüm 3.2.8" });
      }
      return execFail(file, args);
    };
    const deps = fakeDeps({
      platform: "win32",
      env: winEnv,
      homeDir: "C:\\Users\\Alice",
      workspaceDir: "C:\\Users\\Alice\\workspace",
      packageRoot: "C:\\repo\\packages\\oc-studio",
      existsSync: (candidate) => candidate === localExe || candidate === dynamicExe,
      readDir: (dir) => (dir === localBin ? ["gimp-console-3.2.8.exe"] : []),
      exec,
    });
    const found = await probeGimp(deps);
    expect(found.status).toBe("ok");
    expect(found.path).toBe(localExe);
    expect(found.version).toBe("3.2.8");
    const versionCall = calls.find((call) => call.file === localExe && call.args[0] === "--version");
    expect(versionCall?.env).toMatchObject({ LANG: "C", LC_ALL: "C", LANGUAGE: "en" });

    const scanned = await probeGimp({
      ...deps,
      existsSync: (candidate) => candidate === dynamicExe,
    });
    expect(scanned.status).toBe("ok");
    expect(scanned.path).toBe(dynamicExe);
    expect(scanned.version).toBe("3.2.8");
  });

  it("does not use ProgramW6432 as the ProgramFiles(x86) fallback", () => {
    const deps = fakeDeps({
      platform: "win32",
      env: { ProgramW6432: "C:\\Program Files", PATH: "" },
      homeDir: "C:\\Users\\Alice",
      workspaceDir: "C:\\Users\\Alice\\workspace",
      packageRoot: "C:\\repo\\packages\\oc-studio",
      existsSync: () => false,
    });
    expect(windowsLocations(deps)).toMatchObject({
      programFiles: "C:\\Program Files",
      programFilesX86: "C:\\Program Files (x86)",
    });
  });

  it("parses localized Turkish and German GIMP version output", async () => {
    expect(parseGimpVersion("GNU Görüntü İşleme Programı sürüm 3.2.8")?.version).toBe("3.2.8");
    expect(parseGimpVersion("GNU Bildbearbeitungsprogramm Version 3.2.8")?.version).toBe("3.2.8");
    expect(parseGimpVersion("GNU Image Manipulation Program version 3.0.4")?.version).toBe("3.0.4");
    for (const output of [
      "GNU Görüntü İşleme Programı sürüm 3.2.8",
      "GNU Bildbearbeitungsprogramm Version 3.2.8",
    ]) {
      const exe = "C:\\Program Files\\GIMP 3\\bin\\gimp-console-3.2.exe";
      const deps = fakeDeps({
        platform: "win32",
        env: { ProgramFiles: "C:\\Program Files", PATH: "" },
        homeDir: "C:\\Users\\Alice",
        workspaceDir: "C:\\Users\\Alice\\workspace",
        packageRoot: "C:\\repo\\packages\\oc-studio",
        existsSync: (candidate) => candidate === exe,
        exec: async (file, args) => {
          if (file === exe && args[0] === "--version") {
            return execResult(file, args, { stdout: output });
          }
          return execFail(file, args);
        },
      });
      const item = await probeGimp(deps);
      expect(item.status).toBe("ok");
      expect(item.version).toBe("3.2.8");
    }
  });

  it("accepts Krita 6.0.1 with headless offscreen env and ignores failed stderr versions", async () => {
    const kritaPath = "/usr/bin/krita";
    const captured: NodeJS.ProcessEnv[] = [];
    const okDeps = linuxProbeDeps([kritaPath], async (file, args, options) => {
      if (file === kritaPath && args[0] === "--version") {
        if (options?.env) captured.push(options.env);
        return execResult(file, args, { stdout: "Krita 6.0.1" });
      }
      return execFail(file, args);
    });
    const ok = await probeKrita(okDeps);
    expect(ok.status).toBe("ok");
    expect(ok.version).toBe("6.0.1");
    expect(captured[0]?.QT_QPA_PLATFORM).toBe("offscreen");
    expect(captured[0]).toMatchObject({ LANG: "C", LC_ALL: "C", LANGUAGE: "en" });

    // Even when Desktop sets DISPLAY/WAYLAND_DISPLAY, --version probing must stay offscreen on Linux.
    const desktopCaptured: NodeJS.ProcessEnv[] = [];
    const desktopDeps = {
      ...linuxProbeDeps([kritaPath], async (file, args, options) => {
        if (file === kritaPath && args[0] === "--version") {
          if (options?.env) desktopCaptured.push(options.env);
          return execResult(file, args, { stdout: "krita 6.0.1" });
        }
        return execFail(file, args);
      }),
      env: { PATH: "/usr/bin", DISPLAY: ":0", WAYLAND_DISPLAY: "wayland-0" },
    };
    const desktopOk = await probeKrita(desktopDeps);
    expect(desktopOk.status).toBe("ok");
    expect(desktopOk.version).toBe("6.0.1");
    expect(desktopCaptured[0]?.QT_QPA_PLATFORM).toBe("offscreen");

    const failedDeps = linuxProbeDeps([kritaPath], async (file, args) => {
      if (file === kritaPath && args[0] === "--version") {
        return execResult(file, args, {
          ok: false,
          status: 134,
          stderr: "From 6.5.0, xcb-cursor0 is needed...",
        });
      }
      return execFail(file, args);
    });
    const failed = await probeKrita(failedDeps);
    expect(failed.status).toBe("missing");
    expect(failed.version).toBeUndefined();
    expect(failed.summary).toContain("Krita 5+");
    expect(failed.summary).not.toContain("5.x");

    const oldDeps = linuxProbeDeps([kritaPath], async (file, args) =>
      file === kritaPath && args[0] === "--version"
        ? execResult(file, args, { stdout: "Krita 4.4.8" })
        : execFail(file, args),
    );
    const old = await probeKrita(oldDeps);
    expect(old.status).toBe("unsupported");
    expect(old.summary).toContain("Krita 5+ is required");
    expect(old.title).toBe("Krita 5+");
  });

  it("probes HyperFrames in ~/.local/bin and the Node execPath directory", async () => {
    const localHome = "/home/test";
    const localBinary = posix.join(localHome, ".local", "bin", "hyperframes");
    const localDeps = linuxProbeDeps(
      [localBinary],
      async (file, args) =>
        file === localBinary && args[0] === "--version"
          ? execResult(file, args, { stdout: "hyperframes 2.0.0" })
          : execFail(file, args),
      { HOME: localHome, PATH: "" },
    );
    const local = await probeHyperframes(localDeps);
    expect(local.status).toBe("ok");
    expect(local.path).toBe(localBinary);
    expect(local.version).toBe("2.0.0");

    const execBinary = posix.join(posix.dirname(process.execPath), "hyperframes");
    const execDeps = linuxProbeDeps(
      [execBinary],
      async (file, args) =>
        file === execBinary && args[0] === "--version"
          ? execResult(file, args, { stdout: "hyperframes 3.1.0" })
          : execFail(file, args),
      { HOME: localHome, PATH: "" },
    );
    const fromExecPath = await probeHyperframes(execDeps);
    expect(fromExecPath.status).toBe("ok");
    expect(fromExecPath.path).toBe(execBinary);
    expect(fromExecPath.version).toBe("3.1.0");
  });

  it("discovers Windows WinGet yt-dlp and managed Real-ESRGAN/rembg binaries", async () => {
    const winBase = {
      platform: "win32" as const,
      env: { LOCALAPPDATA: "C:\\Users\\Alice\\AppData\\Local", USERPROFILE: "C:\\Users\\Alice", PATH: "" },
      homeDir: "C:\\Users\\Alice",
      workspaceDir: "C:\\workspace",
      packageRoot: "C:\\repo\\packages\\oc-studio",
    };
    const ytDlp = "C:\\Users\\Alice\\AppData\\Local\\Microsoft\\WinGet\\Links\\yt-dlp.exe";
    const yt = await probeYtDlp(fakeDeps({
      ...winBase,
      existsSync: (candidate) => candidate === ytDlp,
      exec: async (file, args) =>
        file === ytDlp && args[0] === "--version"
          ? execResult(file, args, { stdout: "2026.03.17" })
          : execFail(file, args),
    }));
    expect(yt).toMatchObject({ status: "ok", path: ytDlp, version: "2026.3.17" });

    const managed = "C:\\Users\\Alice\\AppData\\Local\\oc-studio\\tools\\realesrgan-ncnn-vulkan";
    const realBin = `${managed}\\realesrgan-ncnn-vulkan.exe`;
    const real = await probeRealesrgan(fakeDeps({
      ...winBase,
      existsSync: (candidate) =>
        candidate === realBin ||
        candidate === `${managed}\\models` ||
        candidate === `${managed}\\models\\realesrgan-x4plus.param`,
      exec: async (file, args) =>
        file === realBin && args[0] === "-h"
          ? execResult(file, args, { ok: false, status: 255, stderr: "Usage: realesrgan-ncnn-vulkan" })
          : execFail(file, args),
    }));
    expect(real).toMatchObject({ status: "ok", path: realBin });

    const venvBin = "C:\\Users\\Alice\\AppData\\Local\\oc-studio\\venvs\\rembg\\Scripts\\rembg.exe";
    const rembg = await probeRembg(fakeDeps({
      ...winBase,
      existsSync: (candidate) => candidate === venvBin,
      exec: async (file, args) =>
        file === venvBin && args[0] === "--version"
          ? execResult(file, args, { stdout: "rembg 2.0.67" })
          : execFail(file, args),
    }));
    expect(rembg).toMatchObject({ status: "ok", path: venvBin, version: "2.0.67" });
  });
});

describe("cross-OS package-manager and HyperFrames installs", () => {
  it("runs apt-get update once per apply run and returns the exact manual command on permission denied", async () => {
    const fx = makeRepoFixture({ platform: "linux" });
    const aptGet = join(fx.binDir, "apt-get");
    const sudo = join(fx.binDir, "sudo");
    writeFileSync(aptGet, "#!/bin/sh\n", { mode: 0o755 });
    writeFileSync(sudo, "#!/bin/sh\n", { mode: 0o755 });
    const calls: Array<{ file: string; args: string[]; env?: NodeJS.ProcessEnv }> = [];
    const exec: DoctorExec = async (file, args, options) => {
      calls.push({ file, args: [...args], ...(options?.env ? { env: options.env } : {}) });
      if (file === sudo && args.includes(aptGet)) {
        return execResult(file, args, { stdout: "installed" });
      }
      return execFail(file, args);
    };
    const deps: DoctorDeps = {
      ...fx.deps,
      existsSync: (candidate) => candidate.startsWith(fx.root) && fsExistsSync(candidate),
      exec,
    };
    const result = await applyDoctor(deps, { confirm: true, targets: ["inkscape", "gimp"] });
    expect(result.actions.map((action) => action.status)).toEqual(["installed", "installed"]);
    const aptCalls = calls.filter((call) => call.file === sudo && call.args.includes(aptGet));
    expect(aptCalls.map((call) => call.args.join(" "))).toEqual([
      `-n ${aptGet} update`,
      `-n ${aptGet} install -y inkscape`,
      `-n ${aptGet} install -y gimp`,
    ]);
    expect(aptCalls.every((call) => call.env?.DEBIAN_FRONTEND === "noninteractive")).toBe(true);

    const deniedFx = makeRepoFixture({ platform: "linux" });
    const deniedAptGet = join(deniedFx.binDir, "apt-get");
    const deniedSudo = join(deniedFx.binDir, "sudo");
    writeFileSync(deniedAptGet, "#!/bin/sh\n", { mode: 0o755 });
    writeFileSync(deniedSudo, "#!/bin/sh\n", { mode: 0o755 });
    const denied = await applyDoctor(
      {
        ...deniedFx.deps,
        existsSync: (candidate) => candidate.startsWith(deniedFx.root) && fsExistsSync(candidate),
        exec: async (file, args) => {
          if (file === deniedSudo && args.includes(deniedAptGet)) {
            return execResult(file, args, {
              ok: false,
              status: 1,
              stderr: "sudo: a password is required",
            });
          }
          return execFail(file, args);
        },
      },
      { confirm: true, targets: ["inkscape"] },
    );
    expect(denied.actions[0]).toMatchObject({
      target: "inkscape",
      status: "failed",
      errorCode: "permission-denied",
    });
    expect(denied.actions[0]?.message).toContain(`${deniedSudo} ${deniedAptGet} install -y inkscape`);
  });

  it("retries flatpak remote-add with --user and uses --user for install", async () => {
    const fx = makeRepoFixture({ platform: "linux" });
    const flatpak = join(fx.binDir, "flatpak");
    writeFileSync(flatpak, "#!/bin/sh\n", { mode: 0o755 });
    const flatpakCalls: string[][] = [];
    const exec: DoctorExec = async (file, args) => {
      if (file === flatpak) {
        flatpakCalls.push([...args]);
        if (args[0] === "remote-add" && !args.includes("--user")) {
          return execResult(file, args, { ok: false, status: 1, stderr: "permission denied" });
        }
        return execResult(file, args, { stdout: "ok" });
      }
      return execFail(file, args);
    };
    const deps: DoctorDeps = {
      ...fx.deps,
      existsSync: (candidate) => candidate.startsWith(fx.root) && fsExistsSync(candidate),
      exec,
    };
    const result = await applyDoctor(deps, { confirm: true, targets: ["inkscape"] });
    expect(result.actions[0]?.status).toBe("installed");
    expect(flatpakCalls).toEqual([
      ["remote-add", "--if-not-exists", "flathub", "https://flathub.org/repo/flathub.flatpakrepo"],
      ["remote-add", "--if-not-exists", "--user", "flathub", "https://flathub.org/repo/flathub.flatpakrepo"],
      ["install", "-y", "--user", "flathub", "org.inkscape.Inkscape"],
    ]);
  });

  it("falls back from a failing flatpak install plan to apt-get", async () => {
    const fx = makeRepoFixture({ platform: "linux" });
    const flatpak = join(fx.binDir, "flatpak");
    const aptGet = join(fx.binDir, "apt-get");
    const sudo = join(fx.binDir, "sudo");
    for (const path of [flatpak, aptGet, sudo]) writeFileSync(path, "#!/bin/sh\n", { mode: 0o755 });
    const calls: Array<{ file: string; args: string[] }> = [];
    const exec: DoctorExec = async (file, args) => {
      calls.push({ file, args: [...args] });
      if (file === flatpak && args[0] === "remote-add") return execResult(file, args, { stdout: "ok" });
      if (file === flatpak && args[0] === "install") {
        return execResult(file, args, { ok: false, status: 1, stderr: "flatpak install failed" });
      }
      if (file === sudo && args.includes(aptGet)) return execResult(file, args, { stdout: "installed" });
      return execFail(file, args);
    };
    const deps: DoctorDeps = {
      ...fx.deps,
      existsSync: (candidate) => candidate.startsWith(fx.root) && fsExistsSync(candidate),
      exec,
    };
    const result = await applyDoctor(deps, { confirm: true, targets: ["inkscape"] });
    expect(result.actions[0]?.status).toBe("installed");
    expect(calls.filter((call) => call.file === flatpak).map((call) => call.args)).toEqual([
      ["remote-add", "--if-not-exists", "flathub", "https://flathub.org/repo/flathub.flatpakrepo"],
      ["install", "-y", "flathub", "org.inkscape.Inkscape"],
    ]);
    expect(calls.filter((call) => call.file === sudo).map((call) => call.args)).toEqual([
      ["-n", aptGet, "update"],
      ["-n", aptGet, "install", "-y", "inkscape"],
    ]);
  });

  it("retries HyperFrames npm EACCES with --prefix ~/.local and re-probes it", async () => {
    const fx = makeRepoFixture({ platform: "linux" });
    writeFileSync(join(fx.binDir, "node"), "#!/bin/sh\n", { mode: 0o755 });
    const prefixDir = join(fx.homeDir, ".local");
    const npmCalls: string[][] = [];
    const exec: DoctorExec = async (file, args) => {
      if (file === "npm" && args[0] === "prefix" && args[1] === "-g") return execFail(file, args);
      if (file === "npm" && args[0] === "install") {
        npmCalls.push([...args]);
        if (args.includes("--prefix")) {
          const prefix = args[args.indexOf("--prefix") + 1]!;
          mkdirSync(join(prefix, "bin"), { recursive: true });
          writeFileSync(join(prefix, "bin", "hyperframes"), "#!/bin/sh\n");
          return execResult(file, args, { stdout: "installed" });
        }
        return execResult(file, args, {
          ok: false,
          status: 1,
          error: "npm ERR! code EACCES",
          stderr: "npm ERR! code EACCES\nnpm ERR! Error: EACCES: permission denied",
        });
      }
      if (file === "npx" && args.join(" ") === "--yes hyperframes@0.10.72 browser ensure") return execResult(file, args);
      if (args[0] === "--version") {
        if (basename(file).toLowerCase() === "node") {
          return execResult(file, args, { stdout: "v22.19.0" });
        }
        if (file.endsWith("hyperframes")) {
          return execResult(file, args, { stdout: "hyperframes 1.2.3" });
        }
      }
      return execFail(file, args);
    };
    const deps: DoctorDeps = {
      ...fx.deps,
      existsSync: (candidate) => candidate.startsWith(fx.root) && fsExistsSync(candidate),
      exec,
    };
    const result = await applyDoctor(deps, { confirm: true, targets: ["hyperframes"] });
    expect(result.actions[0]?.status).toBe("installed");
    expect(result.diff.fixed).toContain("hyperframes");
    expect(result.ok).toBe(true);
    expect(fsExistsSync(prefixDir)).toBe(true);
    expect(npmCalls).toEqual([
      ["install", "-g", "hyperframes@0.10.72"],
      ["install", "-g", "--prefix", prefixDir, "hyperframes@0.10.72"],
    ]);
  });
});

describe("Windows path preservation under simulated linux platform", () => {
  it("preserves drive-letter and UNC paths across doctor path helpers", async () => {
    const pkg = "C:\\Users\\Alice\\repo\\packages\\oc-studio";
    expect(repoRootOf(pkg, "linux")).toBe("C:\\Users\\Alice\\repo");
    expect(repoRootOf("\\\\server\\share\\repo\\packages\\oc-studio", "linux")).toBe(
      "\\\\server\\share\\repo",
    );
    expect(defaultMcpCommand(pkg, "oc-krita", "linux")).toBe(
      "C:/Users/Alice/repo/mcps/oc-krita/dist/index.js",
    );
    expect(defaultMcpCommand(pkg, "oc-pixabay", "linux")).toBe(
      "C:/Users/Alice/repo/mcps/oc-pixabay/dist/index.js",
    );
    expect(existingMcpSkillDirs(pkg, (candidate) => candidate.includes("oc-krita/skills"), "linux")).toEqual(
      ["C:/Users/Alice/repo/mcps/oc-krita/skills"],
    );
    expect(existingMcpSkillDirs(pkg, (candidate) => candidate.includes("oc-pixabay/skills"), "linux")).toEqual(
      ["C:/Users/Alice/repo/mcps/oc-pixabay/skills"],
    );

    const env = { HOME: "C:\\Users\\Alice", PATH: "C:\\Tools\\bin" };
    const deps = fakeDeps({
      platform: "linux",
      env,
      homeDir: "C:\\Users\\Alice",
      workspaceDir: "C:\\Users\\Alice\\workspace",
      packageRoot: pkg,
      existsSync: (candidate) => candidate === "C:\\Tools\\bin\\apt-get",
    });
    const plan = await planInstallTarget("repo-update", deps);
    expect(plan.steps[0]?.cwd).toBe("C:\\Users\\Alice\\repo");
    expect(await findOnPath("apt-get", { platform: "linux", env, existsSync: deps.existsSync })).toBe(
      "C:\\Tools\\bin\\apt-get",
    );
    const paths = resolveKritaBridgePaths("linux", {}, "C:\\Users\\Alice");
    expect(paths.kritaRcPath).toBe("C:\\Users\\Alice\\.config\\kritarc");
    expect(paths.pluginDir).toBe("C:\\Users\\Alice\\.local\\share\\krita\\pykrita\\oc_krita_bridge");
    const uncRoot = "\\\\server\\share\\repo\\packages\\oc-studio";
    const patched = patchOpenCodeConfigText("{}", {
      packageRoot: uncRoot,
      platform: "win32",
      existsSync: () => true,
    });
    expect(patched.content).toContain('"file://server/share/repo/packages/oc-studio"');
  });

  it("probes ffmpeg and ffprobe with single-dash -version so strict exit-0 checks pass", async () => {
    const seenArgs: Array<[string, string[]]> = [];
    const deps = linuxProbeDeps(
      ["/usr/bin/ffmpeg", "/usr/bin/ffprobe"],
      async (file, args) => {
        seenArgs.push([file, [...args]]);
        if (args[0] !== "-version") return execResult(file, args, { ok: false, status: 8, stderr: "Unrecognized option '-version'." });
        if (file.endsWith("ffmpeg")) return execResult(file, args, { stdout: "ffmpeg version 8.0.1-3ubuntu2" });
        if (file.endsWith("ffprobe")) return execResult(file, args, { stdout: "ffprobe version 8.0.1-3ubuntu2" });
        return execFail(file, args);
      },
    );
    const item = await probeFfmpeg(deps);
    expect(item.status).toBe("ok");
    expect(item.version).toBe("8.0.1");
    expect(seenArgs).toEqual([
      ["/usr/bin/ffmpeg", ["-version"]],
      ["/usr/bin/ffprobe", ["-version"]],
    ]);
  });
});
