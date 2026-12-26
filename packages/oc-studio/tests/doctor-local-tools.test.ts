import { existsSync } from "node:fs";
import { join, posix } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { planInstallTarget } from "../src/doctor/doctor-install-catalog.js";
import {
  REALESRGAN_RELEASE_SHA256,
  REALESRGAN_RELEASE_URLS,
  applyRealesrganInstall,
  edgeTtsVenvDir,
  installEdgeTts,
  parseYtDlpVersion,
  planEdgeTtsInstall,
  planRembgInstall,
  probeEdgeTts,
  probeRealesrgan,
  probeRembg,
  probeYtDlp,
  realesrganInstallDir,
  rembgVenvDir,
  verifyAndExtractRealesrganZip,
} from "../src/doctor/doctor-local-tools.js";
import { extraPathDirs } from "../src/doctor/doctor-probe-helper.js";
import { MAX_REALESRGAN_DOWNLOAD_BYTES } from "../src/doctor/doctor-realesrgan-zip.js";
import {
  DOCTOR_ALL_TARGETS,
  DOCTOR_TARGET_IDS,
  doctorTargetTitle,
} from "../src/doctor/doctor-types.js";
import type { DoctorDeps, DoctorExec } from "../src/doctor/doctor-types.js";
import { cleanupTempDirs, execFail, execResult, makeRepoFixture } from "./doctor-fixtures.js";
import { buildTestZip, sha256Hex } from "./doctor-zip-fixture.js";

afterEach(cleanupTempDirs);

interface FakeOptions {
  env?: NodeJS.ProcessEnv;
  homeDir?: string;
  files?: string[];
  readDir?: (dir: string) => string[];
  exec?: DoctorExec;
  fetchImpl?: typeof fetch;
}

function fakeDeps(platform: NodeJS.Platform, options: FakeOptions = {}): DoctorDeps {
  const win = platform === "win32";
  const homeDir = options.homeDir ?? (win ? "C:\\Users\\Alice" : "/home/u");
  const files = new Set(options.files ?? []);
  const workspaceDir = win ? "C:\\Users\\Alice\\workspace" : "/workspace";
  const packageRoot = win ? "C:\\repo\\packages\\oc-studio" : "/repo/packages/oc-studio";
  return {
    platform,
    env: options.env ?? { HOME: homeDir, USERPROFILE: homeDir, PATH: "" },
    homeDir,
    workspaceDir,
    packageRoot,
    exec: options.exec ?? (async (file, args) => execFail(file, args)),
    existsSync: (candidate) => files.has(candidate),
    readText: () => undefined,
    readDir: options.readDir ?? (() => []),
    mtimeMs: () => undefined,
    fetchImpl: options.fetchImpl ?? ((async () => new Response("{}")) as typeof fetch),
  };
}

describe("doctor local tool targets and paths", () => {
  it("registers yt-dlp, realesrgan, rembg, and edge-tts with titles and explicit-only exclusions", () => {
    expect(DOCTOR_TARGET_IDS.indexOf("yt-dlp")).toBe(DOCTOR_TARGET_IDS.indexOf("hyperframes-skills") + 1);
    expect(DOCTOR_TARGET_IDS.indexOf("edge-tts")).toBe(DOCTOR_TARGET_IDS.indexOf("rembg") + 1);
    expect(DOCTOR_TARGET_IDS.slice(-8)).toEqual([
      "scenedetect",
      "makemyclip",
      "makemyclip-skills",
      "whisper-cpp",
      "whisper-model",
      "opencode-config",
      "oc-studio-models",
      "repo-update",
    ]);
    for (const target of ["yt-dlp", "realesrgan", "rembg", "edge-tts"] as const) {
      expect(DOCTOR_ALL_TARGETS).toContain(target);
    }
    expect(DOCTOR_ALL_TARGETS).not.toContain("repo-update");
    expect(DOCTOR_ALL_TARGETS).not.toContain("oc-studio-models");
    expect(doctorTargetTitle("yt-dlp")).toBe("yt-dlp");
    expect(doctorTargetTitle("realesrgan")).toBe("Real-ESRGAN NCNN Vulkan");
    expect(doctorTargetTitle("rembg")).toBe("rembg (Background Removal)");
    expect(doctorTargetTitle("edge-tts")).toBe("Edge TTS (multilingual voiceover & captions)");
    expect(doctorTargetTitle("krita")).toBe("Krita 5+");
  });

  it("resolves managed Unix and Windows tool directories", () => {
    const linux = fakeDeps("linux");
    expect(realesrganInstallDir(linux)).toBe(
      "/home/u/.local/share/oc-studio/tools/realesrgan-ncnn-vulkan",
    );
    expect(rembgVenvDir(linux)).toBe("/home/u/.local/share/oc-studio/venvs/rembg");
    expect(edgeTtsVenvDir(linux)).toBe("/home/u/.local/share/oc-studio/venvs/edge-tts");
    expect(extraPathDirs(linux)).toContain("/home/u/.local/share/oc-studio/npm/bin");

    const win = fakeDeps("win32", {
      env: { LOCALAPPDATA: "C:\\Users\\Alice\\AppData\\Local", PATH: "" },
    });
    expect(realesrganInstallDir(win)).toBe(
      "C:\\Users\\Alice\\AppData\\Local\\oc-studio\\tools\\realesrgan-ncnn-vulkan",
    );
    expect(rembgVenvDir(win)).toBe(
      "C:\\Users\\Alice\\AppData\\Local\\oc-studio\\venvs\\rembg",
    );
    expect(edgeTtsVenvDir(win)).toBe(
      "C:\\Users\\Alice\\AppData\\Local\\oc-studio\\venvs\\edge-tts",
    );
    expect(extraPathDirs(win)).toContain(
      "C:\\Users\\Alice\\AppData\\Local\\oc-studio\\npm",
    );
    const fallback = fakeDeps("win32", {
      env: { USERPROFILE: "C:\\Users\\Bob", PATH: "" },
      homeDir: "C:\\Users\\Bob",
    });
    expect(realesrganInstallDir(fallback)).toBe(
      "C:\\Users\\Bob\\AppData\\Local\\oc-studio\\tools\\realesrgan-ncnn-vulkan",
    );
    expect(rembgVenvDir(fallback)).toBe("C:\\Users\\Bob\\AppData\\Local\\oc-studio\\venvs\\rembg");
    expect(edgeTtsVenvDir(fallback)).toBe(
      "C:\\Users\\Bob\\AppData\\Local\\oc-studio\\venvs\\edge-tts",
    );
    expect(extraPathDirs(fallback)).toContain(
      "C:\\Users\\Bob\\AppData\\Local\\oc-studio\\npm",
    );
  });
});

describe("local tool probes", () => {
  it("probes yt-dlp missing state, calendar version, and YTDLP_BIN override", async () => {
    const missing = await probeYtDlp(fakeDeps("linux"));
    expect(missing).toMatchObject({
      id: "yt-dlp",
      target: "yt-dlp",
      title: "yt-dlp",
      status: "missing",
      fixable: true,
    });
    expect(parseYtDlpVersion("2026.03.17\n")).toMatchObject({
      version: "2026.3.17",
      major: 2026,
      minor: 3,
      patch: 17,
    });

    const binary = "/usr/bin/yt-dlp";
    let observedTimeoutMs: number | undefined;
    const found = await probeYtDlp(
      fakeDeps("linux", {
        files: [binary],
        exec: async (file, args, options) => {
          if (file === binary && args[0] === "--version") {
            observedTimeoutMs = options?.timeoutMs;
            return execResult(file, args, { stdout: "2026.03.17\n" });
          }
          return execFail(file, args);
        },
      }),
    );
    expect(found.status).toBe("ok");
    expect(found.path).toBe(binary);
    expect(found.version).toBe("2026.3.17");
    expect(observedTimeoutMs).toBe(20_000);

    const override = "C:\\Tools\\yt-dlp.exe";
    const overridden = await probeYtDlp(
      fakeDeps("win32", {
        files: [override],
        env: { YTDLP_BIN: override, PATH: "", USERPROFILE: "C:\\Users\\Alice" },
        exec: async (file, args) =>
          file === override && args[0] === "--version"
            ? execResult(file, args, { stdout: "2025.12.30" })
            : execFail(file, args),
      }),
    );
    expect(overridden.status).toBe("ok");
    expect(overridden.path).toBe(override);
    expect(overridden.version).toBe("2025.12.30");
  });

  it("probes Real-ESRGAN non-zero -h usage output, models warning, and override", async () => {
    expect((await probeRealesrgan(fakeDeps("linux"))).status).toBe("missing");

    const binary = "/usr/local/bin/realesrgan-ncnn-vulkan";
    const models = "/usr/local/bin/models";
    const param = "/usr/local/bin/models/realesrgan-x4plus.param";
    const exec: DoctorExec = async (file, args) =>
      file === binary && args[0] === "-h"
        ? execResult(file, args, {
            ok: false,
            status: 255,
            stderr: "Usage: realesrgan-ncnn-vulkan [options]",
          })
        : execFail(file, args);

    const ok = await probeRealesrgan(fakeDeps("linux", { files: [binary, models, param], exec }));
    expect(ok.status).toBe("ok");
    expect(ok.fixable).toBe(false);
    expect(ok.path).toBe(binary);
    expect(ok.title).toBe("Real-ESRGAN NCNN Vulkan");

    const warning = await probeRealesrgan(fakeDeps("linux", { files: [binary], exec }));
    expect(warning.status).toBe("warning");
    expect(warning.fixable).toBe(true);
    expect(warning.path).toBe(binary);
    expect(warning.summary).toMatch(/model weights|models/i);
    expect(warning.hint).toContain("oc_doctor_apply");

    const emptyModels = await probeRealesrgan(fakeDeps("linux", { files: [binary, models], exec }));
    expect(emptyModels).toMatchObject({ status: "warning", fixable: true });

    const listedModels = await probeRealesrgan(
      fakeDeps("linux", {
        files: [binary, models],
        readDir: (dir) => (dir === models ? ["realesrgan-x4plus.param"] : []),
        exec,
      }),
    );
    expect(listedModels.status).toBe("ok");

    const override = "/opt/custom/realesrgan-ncnn-vulkan";
    const overridden = await probeRealesrgan(
      fakeDeps("darwin", {
        files: [override, "/opt/custom/models", "/opt/custom/models/realesrgan-x4plus.param"],
        env: { PATH: "", REALESRGAN_BIN: override },
        exec: async (file, args) =>
          file === override && args[0] === "-h"
            ? execResult(file, args, {
                ok: false,
                status: 1,
                stderr: "Usage: realesrgan-ncnn-vulkan",
              })
            : execFail(file, args),
      }),
    );
    expect(overridden.status).toBe("ok");
    expect(overridden.path).toBe(override);
  });

  it("probes rembg in managed isolated venv and honors REMBG_BIN", async () => {
    expect((await probeRembg(fakeDeps("linux"))).status).toBe("missing");

    const linux = fakeDeps("linux");
    const venvBin = posix.join(rembgVenvDir(linux), "bin", "rembg");
    const seenTimeouts: Array<number | undefined> = [];
    const found = await probeRembg(
      fakeDeps("linux", {
        files: [venvBin],
        exec: async (file, args, opts) => {
          if (file === venvBin && args[0] === "--version") {
            seenTimeouts.push(opts?.timeoutMs);
            return execResult(file, args, { stdout: "rembg 2.0.67" });
          }
          return execFail(file, args);
        },
      }),
    );
    expect(found.status).toBe("ok");
    expect(found.path).toBe(venvBin);
    expect(found.version).toBe("2.0.67");
    expect(found.title).toBe("rembg (Background Removal)");
    expect(seenTimeouts[0]).toBeGreaterThanOrEqual(60_000);

    const stalePath = "/usr/local/bin/rembg";
    const preferred = await probeRembg(
      fakeDeps("linux", {
        files: [stalePath, venvBin],
        env: { HOME: "/home/u", PATH: "/usr/local/bin" },
        exec: async (file, args) =>
          args[0] === "--version" && (file === stalePath || file === venvBin)
            ? execResult(file, args, { stdout: "rembg 2.0.67" })
            : execFail(file, args),
      }),
    );
    expect(preferred.path).toBe(venvBin);

    const override = "/custom/bin/rembg";
    const overridden = await probeRembg(
      fakeDeps("win32", {
        files: [override],
        env: { PATH: "", USERPROFILE: "C:\\Users\\Alice", REMBG_BIN: override },
        exec: async (file, args) =>
          file === override && args[0] === "--version"
            ? execResult(file, args, { stdout: "rembg 2.0.50" })
            : execFail(file, args),
      }),
    );
    expect(overridden.status).toBe("ok");
    expect(overridden.path).toBe(override);
    expect(overridden.version).toBe("2.0.50");
  });

  it("probes Edge TTS via isolated venv, uv bin lookup, PATH, and EDGE_TTS_BIN", async () => {
    const missing = await probeEdgeTts(fakeDeps("linux"));
    expect(missing).toMatchObject({
      id: "edge-tts",
      target: "edge-tts",
      title: "Edge TTS (multilingual voiceover & captions)",
      status: "missing",
      fixable: true,
    });
    expect(missing.summary).toContain("hyperframes tts");
    expect(missing.summary).toContain("Kokoro-82M");
    expect(missing.summary).toContain("Turkish");
    expect(missing.summary).toContain("German");
    expect(missing.summary).toContain("synced captions");
    expect(missing.hint).toContain("oc_doctor_apply");
    expect(missing.hint).toContain("Kokoro-82M");

    const venvBin = posix.join(edgeTtsVenvDir(fakeDeps("linux")), "bin", "edge-tts");
    const found = await probeEdgeTts(
      fakeDeps("linux", {
        files: [venvBin],
        exec: async (file, args) =>
          file === venvBin && args[0] === "--version"
            ? execResult(file, args, { stdout: "edge-tts 7.0.2" })
            : execFail(file, args),
      }),
    );
    expect(found).toMatchObject({
      status: "ok",
      path: venvBin,
      version: "7.0.2",
      fixable: false,
    });
    expect(found.summary).toContain("Kokoro-82M");

    const uvBin = "/home/u/.local/share/uv/tools/edge-tts/bin/edge-tts";
    const fromUvTools = await probeEdgeTts(
      fakeDeps("linux", {
        files: [uvBin],
        exec: async (file, args) =>
          file === uvBin && args[0] === "--version"
            ? execResult(file, args, { stdout: "edge-tts 7.1.0" })
            : execFail(file, args),
      }),
    );
    expect(fromUvTools).toMatchObject({ status: "ok", path: uvBin, version: "7.1.0" });

    const uvReportedBin = "/opt/uv-tools-bin/edge-tts";
    const fromUvLookup = await probeEdgeTts(
      fakeDeps("linux", {
        files: [uvReportedBin],
        env: { HOME: "/home/u", PATH: "", UV_TOOL_BIN_DIR: "/opt/uv-tools-bin" },
        exec: async (file, args) =>
          file === uvReportedBin && args[0] === "--version"
            ? execResult(file, args, { stdout: "edge-tts 7.2.0" })
            : execFail(file, args),
      }),
    );
    expect(fromUvLookup).toMatchObject({ status: "ok", path: uvReportedBin, version: "7.2.0" });

    const override = "C:\\Tools\\edge-tts.exe";
    const overridden = await probeEdgeTts(
      fakeDeps("win32", {
        files: [override],
        env: { PATH: "", USERPROFILE: "C:\\Users\\Alice", EDGE_TTS_BIN: override },
        exec: async (file, args) =>
          file === override && args[0] === "--version"
            ? execResult(file, args, { stdout: "edge-tts 6.1.19" })
            : execFail(file, args),
      }),
    );
    expect(overridden).toMatchObject({ status: "ok", path: override, version: "6.1.19" });
  });
});

describe("local tool install planning", () => {
  it("plans yt-dlp with winget, brew, native Linux packages, and uv/pipx fallbacks", async () => {
    const win = await planInstallTarget("yt-dlp", fakeDeps("win32"));
    expect(win.steps[0]).toMatchObject({
      file: "winget",
      args: [
        "install",
        "--id",
        "yt-dlp.yt-dlp",
        "-e",
        "--silent",
        "--accept-package-agreements",
        "--accept-source-agreements",
      ],
    });

    const mac = await planInstallTarget(
      "yt-dlp",
      fakeDeps("darwin", { files: ["/opt/homebrew/bin/brew"] }),
    );
    expect(mac.steps[0]).toMatchObject({
      file: "/opt/homebrew/bin/brew",
      args: ["install", "yt-dlp"],
    });
    const noBrew = await planInstallTarget("yt-dlp", fakeDeps("darwin"));
    expect(noBrew.steps).toEqual([]);
    expect(noBrew.manualCommand).toContain("https://brew.sh");
    expect(noBrew.manualCommand).toContain("brew install yt-dlp");

    const apt = await planInstallTarget(
      "yt-dlp",
      fakeDeps("linux", { files: ["/usr/bin/apt-get", "/usr/bin/sudo"] }),
    );
    expect(apt.steps[0]).toMatchObject({
      file: "/usr/bin/sudo",
      args: ["-n", "/usr/bin/apt-get", "update"],
    });
    expect(apt.steps[1]).toMatchObject({
      file: "/usr/bin/sudo",
      args: ["-n", "/usr/bin/apt-get", "install", "-y", "yt-dlp"],
    });

    const uv = await planInstallTarget("yt-dlp", fakeDeps("linux", { files: ["/usr/bin/uv"] }));
    expect(uv.steps[0]).toMatchObject({
      file: "/usr/bin/uv",
      args: ["tool", "install", "--no-config", "yt-dlp"],
    });
    const pipx = await planInstallTarget("yt-dlp", fakeDeps("linux", { files: ["/usr/bin/pipx"] }));
    expect(pipx.steps[0]).toMatchObject({
      file: "/usr/bin/pipx",
      args: ["install", "yt-dlp"],
    });
    const none = await planInstallTarget("yt-dlp", fakeDeps("linux"));
    expect(none.steps).toEqual([]);
    expect(none.manualCommand).toContain("uv tool install yt-dlp");
    expect(none.manualCommand).toContain("pipx install yt-dlp");
  });

  it("plans isolated rembg installs via uv, pipx, or a dedicated venv, never global pip", async () => {
    const uvPlan = await planInstallTarget("rembg", fakeDeps("linux", { files: ["/usr/bin/uv"] }));
    expect(uvPlan.kind).toBe("command");
    expect(uvPlan.steps).toHaveLength(1);
    expect(uvPlan.steps[0]).toMatchObject({
      file: "/usr/bin/uv",
      args: [
        "tool", "install", "--no-config",
        "--no-build-package", "llvmlite",
        "--no-build-package", "numba",
        "--no-build-package", "onnxruntime",
        "--no-build-package", "numpy",
        "--no-build-package", "scipy",
        "rembg[cpu,cli]",
      ],
    });
    expect(uvPlan.manualCommand).toBe(
      '/usr/bin/uv tool install --no-build-package llvmlite --no-build-package numba --no-build-package onnxruntime --no-build-package numpy --no-build-package scipy "rembg[cpu,cli]"',
    );

    const pipxPlan = await planInstallTarget(
      "rembg",
      fakeDeps("linux", { files: ["/usr/bin/pipx"] }),
    );
    expect(pipxPlan.steps[0]).toMatchObject({
      file: "/usr/bin/pipx",
      args: ["install", "--pip-args=--only-binary=llvmlite,numba,onnxruntime,numpy,scipy", "rembg[cpu,cli]"],
    });
    expect(pipxPlan.manualCommand).toBe(
      '/usr/bin/pipx install --pip-args=--only-binary=llvmlite,numba,onnxruntime,numpy,scipy "rembg[cpu,cli]"',
    );

    const pythonDeps = fakeDeps("linux", { files: ["/usr/bin/python3"] });
    const venvDir = rembgVenvDir(pythonDeps);
    const venvPlan = await planRembgInstall(pythonDeps);
    expect(venvPlan.steps).toHaveLength(2);
    expect(venvPlan.steps[0]).toMatchObject({
      file: "/usr/bin/python3",
      args: ["-I", "-m", "venv", venvDir],
    });
    expect(venvPlan.steps[1]).toMatchObject({
      file: posix.join(venvDir, "bin", "python"),
      args: ["-I", "-m", "pip", "install", "--upgrade", "--only-binary=llvmlite,numba,onnxruntime,numpy,scipy", "rembg[cpu,cli]"],
    });
    expect(venvPlan.steps.every((step) => step.file !== "pip")).toBe(true);
    expect(venvPlan.manualCommand).toContain("python3");
    expect(venvPlan.manualCommand).toContain("--only-binary=llvmlite,numba,onnxruntime,numpy,scipy");

    const none = await planInstallTarget("rembg", fakeDeps("linux"));
    expect(none.steps).toEqual([]);
    expect(none.manualCommand).toContain(
      'uv tool install --no-build-package llvmlite --no-build-package numba --no-build-package onnxruntime --no-build-package numpy --no-build-package scipy "rembg[cpu,cli]"',
    );
    expect(none.manualCommand).toContain(
      'pipx install --pip-args=--only-binary=llvmlite,numba,onnxruntime,numpy,scipy "rembg[cpu,cli]"',
    );

    const internal = await planInstallTarget("realesrgan", fakeDeps("linux"));
    expect(internal).toMatchObject({ target: "realesrgan", kind: "internal", steps: [] });
    expect(internal.manualCommand).toContain("Real-ESRGAN");
  });

  it("plans and installs Edge TTS via uv, pipx, or an isolated venv, never global pip", async () => {
    const uvPlan = await planInstallTarget("edge-tts", fakeDeps("linux", { files: ["/usr/bin/uv"] }));
    expect(uvPlan.kind).toBe("command");
    expect(uvPlan.steps[0]).toMatchObject({
      file: "/usr/bin/uv",
      args: ["tool", "install", "--no-config", "edge-tts>=6.1.12"],
    });
    expect(uvPlan.manualCommand).toContain("uv tool install edge-tts>=6.1.12");

    const pipxPlan = await planInstallTarget(
      "edge-tts",
      fakeDeps("linux", { files: ["/usr/bin/pipx"] }),
    );
    expect(pipxPlan.steps[0]).toMatchObject({
      file: "/usr/bin/pipx",
      args: ["install", "edge-tts>=6.1.12"],
    });

    const pythonDeps = fakeDeps("linux", { files: ["/usr/bin/python3"] });
    const venvDir = edgeTtsVenvDir(pythonDeps);
    const venvPlan = await planEdgeTtsInstall(pythonDeps);
    expect(venvPlan.steps).toHaveLength(2);
    expect(venvPlan.steps[0]).toMatchObject({
      file: "/usr/bin/python3",
      args: ["-I", "-m", "venv", venvDir],
    });
    expect(venvPlan.steps[1]).toMatchObject({
      file: posix.join(venvDir, "bin", "python"),
      args: ["-I", "-m", "pip", "install", "--upgrade", "edge-tts>=6.1.12"],
    });
    expect(venvPlan.steps.every((step) => step.file !== "pip")).toBe(true);

    const none = await planInstallTarget("edge-tts", fakeDeps("linux"));
    expect(none.steps).toEqual([]);
    expect(none.manualCommand).toContain("uv tool install edge-tts>=6.1.12");
    expect(none.manualCommand).toContain("pipx install edge-tts>=6.1.12");

    const installDeps = fakeDeps("linux", {
      files: ["/usr/bin/uv"],
      exec: async (file, args) =>
        file === "/usr/bin/uv" && args.join(" ") === "tool install --no-config edge-tts>=6.1.12"
          ? execResult(file, args, { stdout: "installed" })
          : execFail(file, args),
    });
    expect(await installEdgeTts(installDeps)).toMatchObject({
      target: "edge-tts",
      status: "installed",
    });

    const noToolAction = await installEdgeTts(fakeDeps("linux"));
    expect(noToolAction).toMatchObject({
      target: "edge-tts",
      status: "failed",
      errorCode: "not-found",
    });
    expect(noToolAction.message).toContain("uv tool install edge-tts>=6.1.12");

    const denied = await installEdgeTts(
      fakeDeps("linux", {
        files: ["/usr/bin/uv"],
        exec: async (file, args) =>
          execResult(file, args, {
            ok: false,
            status: 1,
            stderr: "permission denied",
          }),
      }),
    );
    expect(denied).toMatchObject({
      target: "edge-tts",
      status: "failed",
      errorCode: "permission-denied",
    });
    expect(denied.message).toContain("Permission was denied");
    expect(denied.message).toContain("uv tool install edge-tts>=6.1.12");
  });

  it("skips Microsoft Store WindowsApps python stubs and uses py -3 when needed", async () => {
    const stub = "C:\\Users\\Alice\\AppData\\Local\\Microsoft\\WindowsApps\\python3.exe";
    const realPython = "C:\\Users\\Alice\\AppData\\Local\\Programs\\Python\\Python312\\python.exe";
    const winEnv = {
      USERPROFILE: "C:\\Users\\Alice",
      LOCALAPPDATA: "C:\\Users\\Alice\\AppData\\Local",
      PATH: "C:\\Users\\Alice\\AppData\\Local\\Microsoft\\WindowsApps",
    };
    const withReal = await planRembgInstall(
      fakeDeps("win32", {
        env: winEnv,
        files: [stub, realPython],
      }),
    );
    expect(withReal.steps[0]).toMatchObject({
      file: realPython,
      args: ["-I", "-m", "venv", "C:\\Users\\Alice\\AppData\\Local\\oc-studio\\venvs\\rembg"],
    });
    expect(withReal.steps[0]?.file).not.toMatch(/WindowsApps/i);

    const pyLauncher = "C:\\Windows\\py.exe";
    const withLauncher = await planRembgInstall(
      fakeDeps("win32", {
        env: { ...winEnv, SystemRoot: "C:\\Windows" },
        files: [stub, pyLauncher],
      }),
    );
    expect(withLauncher.steps[0]).toMatchObject({
      file: pyLauncher,
      args: ["-3", "-I", "-m", "venv", "C:\\Users\\Alice\\AppData\\Local\\oc-studio\\venvs\\rembg"],
    });
  });
});

describe("Real-ESRGAN ZIP and download validation", () => {
  const validEntries = [
    { name: "realesrgan-ncnn-vulkan", data: "#!/bin/sh\n" },
    { name: "models/realesrgan-x4plus.param", data: "param" },
  ];

  it("rejects SHA-256 mismatches before extracting and enforces pinned digests", async () => {
    expect(REALESRGAN_RELEASE_SHA256).toMatchObject({
      win32: "abc02804e17982a3be33675e4d471e91ea374e65b70167abc09e31acb412802d",
      darwin: "e0ad05580abfeb25f8d8fb55aaf7bedf552c375b5b4d9bd3c8d59764d2cc333a",
      linux: "e5aa6eb131234b87c0c51f82b89390f5e3e642b7b70f2b9bbe95b6a285a40c96",
    });
    const fx = makeRepoFixture({ platform: "linux" });
    const zip = buildTestZip(validEntries);
    const destDir = realesrganInstallDir(fx.deps);
    expect(() =>
      verifyAndExtractRealesrganZip(zip, destDir, "linux", "0".repeat(64)),
    ).toThrow(/SHA-256/i);
    expect(existsSync(destDir)).toBe(false);
    const action = await applyRealesrganInstall({
      ...fx.deps,
      fetchImpl: (async () => new Response(new Uint8Array(zip))) as typeof fetch,
    });
    expect(action).toMatchObject({ target: "realesrgan", status: "failed" });
    expect(action.message).toMatch(/SHA-256/i);
    expect(action.message).toContain(REALESRGAN_RELEASE_URLS.linux!);
    expect(existsSync(destDir)).toBe(false);
  });

  it("rejects oversized downloads from content-length and streamed chunks", async () => {
    const fx = makeRepoFixture({ platform: "linux" });
    const headerResponse = {
      ok: true,
      status: 200,
      headers: new Headers({ "content-length": String(MAX_REALESRGAN_DOWNLOAD_BYTES + 1) }),
      body: null,
    } as unknown as Response;
    const viaHeader = await applyRealesrganInstall({
      ...fx.deps,
      fetchImpl: (async () => headerResponse) as typeof fetch,
    });
    expect(viaHeader).toMatchObject({ status: "failed", errorCode: "command-failed" });
    expect(viaHeader.message).toMatch(/exceeds|limit/i);

    const oversizedChunk = { byteLength: MAX_REALESRGAN_DOWNLOAD_BYTES + 1 } as Uint8Array;
    const streamResponse = {
      ok: true,
      status: 200,
      headers: new Headers(),
      body: {
        getReader: () => ({
          read: async () => ({ done: false, value: oversizedChunk }),
          cancel: async () => undefined,
          releaseLock: () => undefined,
        }),
      },
    } as unknown as Response;
    const viaStream = await applyRealesrganInstall({
      ...fx.deps,
      fetchImpl: (async () => streamResponse) as typeof fetch,
    });
    expect(viaStream).toMatchObject({ status: "failed", errorCode: "command-failed" });
    expect(viaStream.message).toMatch(/exceeds|limit/i);
  });

  it("rejects symlink entries, local header mismatches, and trailing-space traversal", () => {
    const fx = makeRepoFixture({ platform: "linux" });
    const destDir = join(fx.root, "extract-target");
    const cases: Array<[Buffer, RegExp]> = [
      [
        buildTestZip([
          ...validEntries,
          { name: "link", data: "x", externalAttributes: (0o120777 << 16) >>> 0 },
        ]),
        /symlink/i,
      ],
      [
        buildTestZip([{ ...validEntries[0]!, localName: "evil-name" }, validEntries[1]!]),
        /mismatch/i,
      ],
      [buildTestZip([...validEntries, { name: ".. ", data: "evil" }]), /unsafe|traversal/i],
      [buildTestZip([...validEntries, { name: ".. .", data: "evil" }]), /unsafe|traversal/i],
    ];
    for (const [zip, pattern] of cases) {
      expect(() => verifyAndExtractRealesrganZip(zip, destDir, "linux", sha256Hex(zip))).toThrow(pattern);
      expect(existsSync(destDir)).toBe(false);
    }
    for (const name of ["../evil.txt", "/absolute.txt", "C:\\evil.txt", "dir/../../evil.txt"]) {
      const zip = buildTestZip([...validEntries, { name, data: "evil" }]);
      expect(() => verifyAndExtractRealesrganZip(zip, destDir, "linux", sha256Hex(zip))).toThrow(
        /unsafe|traversal/i,
      );
    }
  });
});
