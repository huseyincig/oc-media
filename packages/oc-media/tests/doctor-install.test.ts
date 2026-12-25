import {
  existsSync as fsExistsSync, mkdirSync, readFileSync, rmSync, truncateSync, writeFileSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { resolveKritaBridgePaths } from "../src/doctor/doctor-krita-bridge.js";
import { applyDoctor } from "../src/doctor/doctor-installers.js";
import { resolveWindowsSystemBinary } from "../src/doctor/doctor-proc.js";
import { distNeedsRebuild, probeOcMediaConfig, staleWorkspacePackages } from "../src/doctor/doctor-probes-env.js";
import { probeHyperframesSkills } from "../src/doctor/doctor-probes-apps.js";
import { formatDoctorApplyResult } from "../src/doctor/doctor-tools.js";
import { WHISPER_SMALL_MODEL_BYTES } from "../src/doctor/doctor-video-tools.js";
import type { DoctorDeps, DoctorExecResult } from "../src/doctor/doctor-types.js";
import { createDoctorDeps } from "../src/doctor/doctor-types.js";
import { cleanupTempDirs, execFail, execResult, failExec, makeRepoFixture } from "./doctor-fixtures.js";

afterEach(cleanupTempDirs);

function setupApplyWorld(options: { nodeVersion?: string } = {}): {
  fx: ReturnType<typeof makeRepoFixture>;
  deps: DoctorDeps;
  calls: Array<{ file: string; args: string[]; cwd?: string }>;
  reloads: { mcp: number; skill: number };
} {
  const fx = makeRepoFixture();
  const bridge = resolveKritaBridgePaths("linux", fx.env, fx.homeDir);
  mkdirSync(bridge.pluginDir, { recursive: true });
  writeFileSync(bridge.desktopFilePath, "[Desktop Entry]\n");
  writeFileSync(join(bridge.pluginDir, "__init__.py"), "# init\n");
  writeFileSync(join(bridge.pluginDir, "bridge_server.py"), "# server\n");
  mkdirSync(dirname(bridge.kritaRcPath), { recursive: true });
  writeFileSync(bridge.kritaRcPath, "[python]\nenable_oc_krita_bridge=true\n");
  for (const name of ["hyperframes", "hyperframes-cli", "hyperframes-registry", "style-sampling"]) {
    mkdirSync(join(fx.homeDir, ".agents", "skills", name), { recursive: true });
    writeFileSync(join(fx.homeDir, ".agents", "skills", name, "SKILL.md"), `# ${name}\n`);
  }
  mkdirSync(join(fx.homeDir, ".agents", "skills", "editor"), { recursive: true });
  writeFileSync(join(fx.homeDir, ".agents", "skills", "editor", "SKILL.md"), "# MakeMyClip\n");
  for (const name of [
    "inkscape",
    "gimp",
    "krita",
    "node",
    "hyperframes",
    "scenedetect",
    "clip",
    "whisper-cli",
    "yt-dlp",
    "realesrgan-ncnn-vulkan",
    "rembg",
    "edge-tts",
    "apt-get",
    "sudo",
  ]) {
    writeFileSync(join(fx.binDir, name), "#!/bin/sh\n", { mode: 0o755 });
  }
  const modelPath = join(fx.homeDir, ".cache", "oc-media", "whisper", "ggml-small.bin");
  mkdirSync(join(fx.homeDir, ".cache", "oc-media", "whisper"), { recursive: true });
  writeFileSync(modelPath, "");
  truncateSync(modelPath, WHISPER_SMALL_MODEL_BYTES);
  mkdirSync(join(fx.binDir, "models"), { recursive: true });
  writeFileSync(join(fx.binDir, "models", "realesrgan-x4plus.param"), "weights");
  const aptGet = join(fx.binDir, "apt-get");
  const sudo = join(fx.binDir, "sudo");
  const calls: Array<{ file: string; args: string[]; cwd?: string }> = [];
  const reloads = { mcp: 0, skill: 0 };
  const nodeVersion = options.nodeVersion ?? "v24.0.0";
  const exec = async (file: string, args: string[], options?: { cwd?: string }): Promise<DoctorExecResult> => {
    calls.push({ file, args: [...args], ...(options?.cwd ? { cwd: options.cwd } : {}) });
    if (file === sudo && args.includes(aptGet)) {
      if (args.includes("install")) {
        writeFileSync(join(fx.binDir, "ffmpeg"), "#!/bin/sh\n", { mode: 0o755 });
        writeFileSync(join(fx.binDir, "ffprobe"), "#!/bin/sh\n", { mode: 0o755 });
      }
      return execResult(file, args, { stdout: "installed" });
    }
    const baseName = basename(file).toLowerCase();
    if (args[0] === "-version" && (baseName === "ffmpeg" || baseName === "ffprobe")) {
      return execResult(file, args, { stdout: `${baseName} version 7.1.1` });
    }
    if (args[0] === "-h" && baseName === "realesrgan-ncnn-vulkan") {
      return execResult(file, args, {
        ok: false,
        status: 255,
        stderr: "Usage: realesrgan-ncnn-vulkan [options]",
      });
    }
    if ((args[0] === "--help" || args[0] === "-h") && baseName === "whisper-cli") {
      return execResult(file, args, { stdout: "usage: whisper-cli [options]" });
    }
    if (args[0] === "--version") {
      const outputs: Record<string, string> = {
        inkscape: "Inkscape 1.4.2",
        gimp: "GNU Image Manipulation Program version 3.0.4",
        krita: "Krita 5.2.9",
        node: nodeVersion,
        hyperframes: "hyperframes 1.2.3",
        scenedetect: "PySceneDetect 0.6.7",
        clip: "MakeMyClip Editor 1.2.3",
        "yt-dlp": "2026.03.17",
        rembg: "rembg 2.0.67",
        "edge-tts": "edge-tts 7.0.2",
      };
      const output = outputs[baseName];
      if (output) return execResult(file, args, { stdout: output });
    }
    return execFail(file, args);
  };
  const normalizedRoot = fx.root.replace(/\\/g, "/");
  const deps = createDoctorDeps({
    platform: "linux",
    env: { HOME: fx.homeDir, PATH: fx.binDir },
    homeDir: fx.homeDir,
    workspaceDir: fx.workspaceDir,
    packageRoot: fx.packageRoot,
    exec,
    existsSync: (candidate) =>
      candidate === modelPath ||
      (candidate.replace(/\\/g, "/").startsWith(normalizedRoot) && fsExistsSync(candidate)),
    mcpList: async () => ({
      location: {},
      data: ["oc-inkscape", "oc-gimp", "oc-krita", "oc-pixabay"].map((name) => ({
        name,
        status: "connected",
      })),
    }),
    reloadMcp: async () => {
      reloads.mcp += 1;
    },
    reloadSkill: async () => {
      reloads.skill += 1;
    },
    fetchImpl: (async () => new Response("{}")) as typeof fetch,
  });
  return { fx, deps, calls, reloads };
}

describe("oc_doctor_apply orchestration", () => {
  it("expands all without repo-update, applies sequential fixes, re-probes, and is idempotent", async () => {
    const { fx, deps, calls, reloads } = setupApplyWorld();
    const result = await applyDoctor(deps, { confirm: true, targets: ["all"] });
    expect(result.requested).not.toContain("repo-update");
    expect(result.requested).toEqual(["ffmpeg", "opencode-config"]);
    expect(result.actions.find((action) => action.target === "ffmpeg")?.status).toBe("installed");
    expect(result.actions.find((action) => action.target === "opencode-config")?.status).toBe("fixed");
    expect(result.diff.fixed).toEqual(["ffmpeg", "opencode-config"]);
    expect(result.diff.remaining).toEqual([]);
    expect(result.diff.regressed).toEqual([]);
    expect(result.ok).toBe(true);
    expect(reloads).toEqual({ mcp: 1, skill: 1 });
    expect(result.before.items.find((item) => item.target === "ffmpeg")?.status).toBe("missing");
    expect(result.after.items.find((item) => item.target === "ffmpeg")?.status).toBe("ok");
    expect(result.after.items.find((item) => item.target === "opencode-config")?.status).toBe("ok");
    const configPath = join(fx.workspaceDir, ".opencode", "opencode.json");
    expect(fsExistsSync(configPath)).toBe(true);
    const config = JSON.parse(readFileSync(configPath, "utf8")) as {
      mcp: { servers: Record<string, { type: string; command: string[]; protocol?: string }> };
      skills: string[];
    };
    expect(config.mcp.servers["oc-pixabay"]).toEqual({
      type: "local",
      command: [
        "node",
        join(fx.root, "mcps", "oc-pixabay", "dist", "index.js").replace(/\\/g, "/"),
      ],
      protocol: "legacy",
    });
    expect(config.skills).toContain(join(fx.root, "mcps", "oc-pixabay", "skills").replace(/\\/g, "/"));
    const fallbackApt = join(fx.binDir, "apt-get");
    const fallbackSudo = join(fx.binDir, "sudo");
    expect(
      calls.some(
        (call) =>
          call.file === fallbackSudo &&
          call.args.join(" ") === `-n ${fallbackApt} install -y ffmpeg`,
      ),
    ).toBe(true);

    const installCalls = calls.filter(
      (call) => call.file === fallbackSudo && call.args.includes(fallbackApt),
    ).length;
    const again = await applyDoctor(deps, { confirm: true, targets: ["ffmpeg"] });
    expect(again.actions[0]?.status).toBe("already_ok");
    expect(again.ok).toBe(true);
    expect(
      calls.filter((call) => call.file === fallbackSudo && call.args.includes(fallbackApt)).length,
    ).toBe(installCalls);
  });

  it("skips unsupported non-fixable targets in an all batch instead of failing", async () => {
    const { deps } = setupApplyWorld({ nodeVersion: "v22.19.0" });
    const result = await applyDoctor(deps, { confirm: true, targets: ["all"] });
    expect(result.requested).toContain("makemyclip");
    expect(result.requested).not.toContain("makemyclip-skills");
    const skipped = result.actions.find((action) => action.target === "makemyclip");
    expect(skipped).toMatchObject({ target: "makemyclip", status: "skipped" });
    expect(skipped?.message).toContain("Node.js");
    expect(result.diff.remaining).not.toContain("makemyclip");
    expect(result.ok).toBe(true);

    const explicit = await applyDoctor(deps, { confirm: true, targets: ["makemyclip"] });
    expect(explicit.actions.find((action) => action.target === "makemyclip")?.status).toBe("failed");
    expect(explicit.ok).toBe(false);
  });

  it("selects fixable warning targets on all and keeps ok false while warning remains", async () => {
    const { fx, deps } = setupApplyWorld();
    rmSync(join(fx.binDir, "models", "realesrgan-x4plus.param"), { force: true });
    const result = await applyDoctor(deps, { confirm: true, targets: ["all"] });
    expect(result.before.items.find((item) => item.target === "realesrgan")).toMatchObject({
      status: "warning",
      fixable: true,
    });
    expect(result.requested).toContain("realesrgan");
    expect(result.actions.find((action) => action.target === "realesrgan")?.status).toBe("failed");
    expect(result.diff.remaining).toContain("realesrgan");
    expect(result.ok).toBe(false);
  });

  it("falls back from failed Linux native yt-dlp install to uv or pipx", async () => {
    for (const tool of ["uv", "pipx"] as const) {
      const fx = makeRepoFixture({ platform: "linux" });
      for (const name of ["apt-get", "sudo", tool]) {
        writeFileSync(join(fx.binDir, name), "#!/bin/sh\n", { mode: 0o755 });
      }
      const toolPath = join(fx.binDir, tool);
      const targetBin = join(fx.homeDir, ".local", "bin", "yt-dlp");
      const calls: string[][] = [];
      const exec = async (file: string, args: string[]): Promise<DoctorExecResult> => {
        calls.push([file, ...args]);
        if (file === join(fx.binDir, "sudo")) {
          return execResult(file, args, {
            ok: false,
            status: 1,
            stderr: "sudo: a password is required",
          });
        }
        if (file === toolPath) {
          mkdirSync(dirname(targetBin), { recursive: true });
          writeFileSync(targetBin, "#!/bin/sh\n", { mode: 0o755 });
          return execResult(file, args, { stdout: "installed" });
        }
        if (file === targetBin && args[0] === "--version") {
          return execResult(file, args, { stdout: "2026.03.17" });
        }
        return execFail(file, args);
      };
      const deps = createDoctorDeps({
        platform: "linux",
        env: { HOME: fx.homeDir, PATH: fx.binDir },
        homeDir: fx.homeDir,
        workspaceDir: fx.workspaceDir,
        packageRoot: fx.packageRoot,
        exec,
        existsSync: (candidate) => candidate.startsWith(fx.root) && fsExistsSync(candidate),
        fetchImpl: (async () => new Response("{}")) as typeof fetch,
      });
      const result = await applyDoctor(deps, { confirm: true, targets: ["yt-dlp"] });
      expect(result.actions[0]).toMatchObject({ target: "yt-dlp", status: "installed" });
      expect(result.ok).toBe(true);
      expect(calls.some((call) => call[0] === join(fx.binDir, "sudo"))).toBe(true);
      const toolCalls = calls.filter((call) => call[0] === toolPath);
      expect(toolCalls).toHaveLength(1);
      expect(toolCalls[0]).toContain("yt-dlp");
    }
  });

  it("passes AbortSignal through and skips work when already aborted", async () => {
    const { deps } = setupApplyWorld();
    const controller = new AbortController();
    controller.abort();
    const result = await applyDoctor(deps, {
      confirm: true,
      targets: ["ffmpeg"],
      signal: controller.signal,
    });
    expect(result.actions[0]).toMatchObject({ target: "ffmpeg", status: "skipped", errorCode: "aborted" });
    expect(result.ok).toBe(false);
  });

  it("requires clean git tree for repo-update and runs pull/install/build in order", async () => {
    const fx = makeRepoFixture();
    mkdirSync(join(fx.root, ".git"));
    mkdirSync(join(fx.packageRoot, "dist"), { recursive: true });
    writeFileSync(join(fx.packageRoot, "dist", "index.js"), "// built\n");
    let dirty = true;
    const calls: Array<{ file: string; args: string[]; cwd?: string }> = [];
    const exec = async (file: string, args: string[], options?: { cwd?: string }): Promise<DoctorExecResult> => {
      calls.push({ file, args: [...args], ...(options?.cwd ? { cwd: options.cwd } : {}) });
      if (file === "git" && args[0] === "status" && args[1] === "--porcelain") {
        return execResult(file, args, { stdout: dirty ? " M changed.ts\n" : "" });
      }
      if (file === "git" || file === "npm") return execResult(file, args, { stdout: "ok\n" });
      return execFail(file, args);
    };
    const deps = createDoctorDeps({
      platform: "linux",
      env: { HOME: fx.homeDir, PATH: fx.binDir },
      homeDir: fx.homeDir,
      workspaceDir: fx.workspaceDir,
      packageRoot: fx.packageRoot,
      exec,
      fetchImpl: (async () => new Response("{}")) as typeof fetch,
    });
    const blocked = await applyDoctor(deps, { confirm: true, targets: ["repo-update"] });
    expect(blocked.actions[0]?.status).toBe("failed");
    expect(blocked.actions[0]?.errorCode).toBe("git-dirty");
    expect(calls.some((call) => call.file === "git" && call.args[0] === "pull")).toBe(false);

    dirty = false;
    calls.length = 0;
    const updated = await applyDoctor(deps, { confirm: true, targets: ["repo-update"] });
    expect(updated.actions[0]?.status).toBe("fixed");
    const pull = calls.filter((call) => call.file === "git" && call.args[0] !== "status");
    expect(pull.map((call) => `${call.file} ${call.args.join(" ")}`)).toEqual(["git pull --ff-only"]);
    const npmCommands = calls
      .filter(
        (call) =>
          call.file === "npm" &&
          call.args[0] !== "prefix" &&
          call.args[0] !== "root",
      )
      .map((call) => `${call.args.join(" ")} @ ${call.cwd}`);
    expect(npmCommands).toEqual([`install @ ${fx.root}`, `run build @ ${fx.root}`]);
  });

  it("detects stale dist output and oc-media.json warnings", () => {
    const fx = makeRepoFixture();
    const srcDir = join(fx.packageRoot, "src");
    const distIndex = join(fx.packageRoot, "dist", "index.js");
    const mtimes: Record<string, number> = { [distIndex]: 100, [join(srcDir, "index.ts")]: 200 };
    const staleDeps = createDoctorDeps({
      platform: "linux",
      env: { HOME: fx.homeDir },
      homeDir: fx.homeDir,
      workspaceDir: fx.workspaceDir,
      packageRoot: fx.packageRoot,
      existsSync: () => false,
      readDir: (candidate) => (candidate === srcDir ? ["index.ts"] : []),
      mtimeMs: (candidate) => mtimes[candidate],
    });
    expect(distNeedsRebuild(staleDeps)).toBe(true);
    mtimes[join(srcDir, "index.ts")] = 50;
    expect(distNeedsRebuild(staleDeps)).toBe(false);

    const configDeps = createDoctorDeps({
      platform: "linux",
      env: { HOME: fx.homeDir },
      homeDir: fx.homeDir,
      workspaceDir: fx.workspaceDir,
      packageRoot: fx.packageRoot,
    });
    const badConfig = join(fx.workspaceDir, ".opencode", "oc-media.json");
    mkdirSync(dirname(badConfig), { recursive: true });
    writeFileSync(badConfig, JSON.stringify({ global: { defaultEffort: "bogus" }, roles: { copywriter: { mode: "weird" } } }));
    const warning = probeOcMediaConfig(configDeps);
    expect(warning.status).toBe("warning");
    expect(warning.detail).toContain("invalid global.defaultEffort");
    expect(warning.detail).toContain("invalid mode");
  });

  it("validates Windows system binary paths and reports stale dist across workspace packages", async () => {
    expect(resolveWindowsSystemBinary(["System32", "taskkill.exe"], {
      env: { SystemRoot: "relative" },
      existsSync: () => true,
    })).toBeUndefined();
    expect(resolveWindowsSystemBinary(["System32", "taskkill.exe"], {
      env: { SystemRoot: "C:\\Windows\\..\\evil" },
      existsSync: () => true,
    })).toBeUndefined();
    expect(resolveWindowsSystemBinary(["System32", "taskkill.exe"], {
      env: { SystemRoot: "C:\\Windows" },
      existsSync: (candidate) => candidate === "C:\\Windows\\System32\\taskkill.exe",
    })).toBe("C:\\Windows\\System32\\taskkill.exe");
    expect(resolveWindowsSystemBinary(["System32", "WindowsPowerShell", "v1.0", "powershell.exe"], {
      env: { SystemRoot: "C:\\Windows" },
      existsSync: (candidate) => candidate === "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe",
    })).toBe("C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe");
    expect(resolveWindowsSystemBinary(["System32", "taskkill.exe"], {
      env: { SystemRoot: "C:\\Windows" },
      existsSync: () => false,
    })).toBeUndefined();

    const fx = makeRepoFixture();
    const mediaSrc = join(fx.packageRoot, "src");
    const mediaDist = join(fx.packageRoot, "dist", "index.js");
    const mcpsRoot = join(fx.root, "mcps");
    const gimpSrc = join(mcpsRoot, "oc-gimp", "src");
    const gimpDist = join(mcpsRoot, "oc-gimp", "dist", "index.js");
    const mtimes: Record<string, number> = {
      [mediaDist]: 100,
      [join(mediaSrc, "index.ts")]: 50,
      [gimpDist]: 100,
      [join(gimpSrc, "index.ts")]: 200,
    };
    const deps = createDoctorDeps({
      platform: "linux",
      env: { HOME: fx.homeDir },
      homeDir: fx.homeDir,
      workspaceDir: fx.workspaceDir,
      packageRoot: fx.packageRoot,
      existsSync: (candidate) =>
        candidate === mcpsRoot || candidate === join(mcpsRoot, "oc-gimp") || candidate === gimpSrc,
      readDir: (candidate) => {
        if (candidate === mediaSrc || candidate === gimpSrc) return ["index.ts"];
        if (candidate === mcpsRoot) return ["_template", "oc-gimp"];
        return [];
      },
      mtimeMs: (candidate) => mtimes[candidate],
      exec: failExec,
    });
    expect(staleWorkspacePackages(deps)).toEqual(["mcps/oc-gimp"]);
    expect(distNeedsRebuild(deps)).toBe(true);
    mtimes[join(gimpSrc, "index.ts")] = 50;
    expect(staleWorkspacePackages(deps)).toEqual([]);
    expect(distNeedsRebuild(deps)).toBe(false);
  });

  it("installs Krita bridge as ready on demand when Krita is closed, and flags outdated plugin files", async () => {
    const fx = makeRepoFixture();
    const source = join(fx.root, "mcps", "oc-krita", "pykrita");
    mkdirSync(join(source, "oc_krita_bridge"), { recursive: true });
    writeFileSync(join(source, "oc_krita_bridge.desktop"), "[Desktop Entry]\n");
    writeFileSync(join(source, "oc_krita_bridge", "__init__.py"), "# init v1\n");
    writeFileSync(join(source, "oc_krita_bridge", "bridge_server.py"), "# server v1\n");
    const deps = createDoctorDeps({
      platform: "linux",
      env: { HOME: fx.homeDir, PATH: fx.binDir },
      homeDir: fx.homeDir,
      workspaceDir: fx.workspaceDir,
      packageRoot: fx.packageRoot,
      exec: failExec,
      fetchImpl: (async () => new Response("{}")) as typeof fetch,
    });
    const result = await applyDoctor(deps, { confirm: true, targets: ["krita-bridge"] });
    expect(result.actions[0]).toMatchObject({
      target: "krita-bridge",
      status: "fixed",
      restartRequired: false,
    });
    expect(result.diff.fixed).toContain("krita-bridge");
    expect(result.diff.remaining).not.toContain("krita-bridge");
    expect(result.ok).toBe(true);

    // Updating the bundled plugin makes probeKritaBridge report "outdated" until re-applied.
    writeFileSync(join(source, "oc_krita_bridge", "ops_errors.py"), "# new helper\n");
    const updated = await applyDoctor(deps, { confirm: true, targets: ["krita-bridge"] });
    expect(updated.before.outdated).toContain("krita-bridge");
    expect(updated.after.outdated).not.toContain("krita-bridge");
    expect(updated.ok).toBe(true);
    const paths = resolveKritaBridgePaths("linux", { HOME: fx.homeDir }, fx.homeDir);
    expect(fsExistsSync(join(paths.pluginDir, "ops_errors.py"))).toBe(true);
  });

  it("installs Edge TTS through an isolated uv tool install and re-probes it", async () => {
    const fx = makeRepoFixture({ platform: "linux" });
    const uv = join(fx.binDir, "uv");
    const edgeTts = join(fx.homeDir, ".local", "bin", "edge-tts");
    writeFileSync(uv, "#!/bin/sh\n", { mode: 0o755 });
    const calls: string[][] = [];
    const deps: DoctorDeps = {
      ...fx.deps,
      exec: async (file, args) => {
        calls.push([file, ...args]);
        if (file === uv && args[0] === "tool" && args[1] === "install" && args[2] === "edge-tts>=6.1.12") {
          mkdirSync(dirname(edgeTts), { recursive: true });
          writeFileSync(edgeTts, "#!/bin/sh\n", { mode: 0o755 });
          return execResult(file, args, { stdout: "installed" });
        }
        if (file === edgeTts && args[0] === "--version") {
          return execResult(file, args, { stdout: "edge-tts 7.0.2" });
        }
        return execFail(file, args);
      },
    };
    const result = await applyDoctor(deps, { confirm: true, targets: ["edge-tts"] });
    expect(result.before.items.find((item) => item.target === "edge-tts")?.status).toBe("missing");
    expect(result.actions[0]).toMatchObject({ target: "edge-tts", status: "installed" });
    expect(result.after.items.find((item) => item.target === "edge-tts")).toMatchObject({
      status: "ok",
      version: "7.0.2",
      path: edgeTts,
    });
    expect(result.diff.fixed).toContain("edge-tts");
    expect(result.diff.remaining).not.toContain("edge-tts");
    expect(result.ok).toBe(true);
    expect(calls.some((call) => call.some((entry) => entry.includes("edge-tts")))).toBe(true);
    expect(result.actions[0]?.message).toContain("isolated");
  });

  it("warns on conflicting HyperFrames skills and prunes them after skills update", async () => {
    const fx = makeRepoFixture({ platform: "linux" });
    const node = join(fx.binDir, "node");
    writeFileSync(node, "#!/bin/sh\n", { mode: 0o755 });
    const agentsSkills = join(fx.homeDir, ".agents", "skills");
    const opencodeSkills = join(fx.homeDir, ".config", "opencode", "skills");
    const allowedSkill = join(agentsSkills, "hyperframes");
    const keepSkill = join(agentsSkills, "keep-me");
    const mediaUse = join(agentsSkills, "media-use");
    const reverseVideo = join(opencodeSkills, "reverse-any-video");
    mkdirSync(allowedSkill, { recursive: true });
    writeFileSync(join(allowedSkill, "SKILL.md"), "# HyperFrames\n");
    mkdirSync(keepSkill, { recursive: true });
    writeFileSync(join(keepSkill, "SKILL.md"), "# Keep\n");
    mkdirSync(mediaUse, { recursive: true });
    writeFileSync(join(mediaUse, "nested.txt"), "remove\n");
    mkdirSync(reverseVideo, { recursive: true });
    writeFileSync(join(reverseVideo, "nested.txt"), "remove\n");

    let updateCalls = 0;
    const deps: DoctorDeps = {
      ...fx.deps,
      exec: async (file, args) => {
        if (basename(file) === "node" && args[0] === "--version") {
          return execResult(file, args, { stdout: "v24.0.0" });
        }
        if (file === "npx" && args.includes("skills") && args.includes("update")) {
          updateCalls += 1;
          for (const name of ["hyperframes-cli", "hyperframes-registry", "style-sampling"]) {
            const skillDir = join(agentsSkills, name);
            mkdirSync(skillDir, { recursive: true });
            writeFileSync(join(skillDir, "SKILL.md"), `# ${name}\n`);
          }
          mkdirSync(mediaUse, { recursive: true });
          mkdirSync(reverseVideo, { recursive: true });
          writeFileSync(join(mediaUse, "nested.txt"), "remove again\n");
          writeFileSync(join(reverseVideo, "nested.txt"), "remove again\n");
          return execResult(file, args, { stdout: "skills updated" });
        }
        return execFail(file, args);
      },
    };
    const before = await probeHyperframesSkills(deps);
    expect(before).toMatchObject({ status: "warning", fixable: true });
    expect(before.summary).toContain("media-use");
    expect(before.summary).toContain("reverse-any-video");
    expect(before.summary).toContain("hyperframes-cli");
    expect(before.hint).toContain("hyperframes-skills");

    const result = await applyDoctor(deps, { confirm: true, targets: ["hyperframes-skills"] });
    expect(updateCalls).toBe(1);
    expect(result.before.items.find((item) => item.target === "hyperframes-skills")).toMatchObject({
      status: "warning",
      fixable: true,
    });
    expect(result.actions[0]).toMatchObject({ target: "hyperframes-skills", status: "installed" });
    expect(result.actions[0]?.message).toContain("media-use");
    expect(result.actions[0]?.message).toContain("reverse-any-video");
    expect(result.after.items.find((item) => item.target === "hyperframes-skills")?.status).toBe("ok");
    expect(result.diff.fixed).toContain("hyperframes-skills");
    expect(result.diff.remaining).toEqual([]);
    expect(result.ok).toBe(true);
    expect(fsExistsSync(mediaUse)).toBe(false);
    expect(fsExistsSync(reverseVideo)).toBe(false);
    expect(fsExistsSync(join(keepSkill, "SKILL.md"))).toBe(true);
    expect(fsExistsSync(join(allowedSkill, "SKILL.md"))).toBe(true);
  });

  it("prunes conflicting HyperFrames skills without update when all allowlisted skills exist", async () => {
    const fx = makeRepoFixture({ platform: "linux" });
    const node = join(fx.binDir, "node");
    writeFileSync(node, "#!/bin/sh\n", { mode: 0o755 });
    const agentsSkills = join(fx.homeDir, ".agents", "skills");
    const opencodeSkills = join(fx.homeDir, ".config", "opencode", "skills");
    for (const name of ["hyperframes", "hyperframes-cli", "hyperframes-registry", "style-sampling"]) {
      const dir = join(agentsSkills, name);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "SKILL.md"), `# ${name}\n`);
    }
    const mediaUse = join(agentsSkills, "media-use");
    const reverseVideo = join(opencodeSkills, "reverse-any-video");
    mkdirSync(join(mediaUse, "nested"), { recursive: true });
    writeFileSync(join(mediaUse, "nested", "file.txt"), "remove\n");
    mkdirSync(reverseVideo, { recursive: true });
    writeFileSync(join(reverseVideo, "file.txt"), "remove\n");

    let updateCalls = 0;
    const deps: DoctorDeps = {
      ...fx.deps,
      exec: async (file, args) => {
        if (basename(file) === "node" && args[0] === "--version") {
          return execResult(file, args, { stdout: "v24.0.0" });
        }
        if (file === "npx" && args.includes("skills") && args.includes("update")) {
          updateCalls += 1;
          return execFail(file, args);
        }
        return execFail(file, args);
      },
    };
    expect(await probeHyperframesSkills(deps)).toMatchObject({ status: "warning", fixable: true });
    const result = await applyDoctor(deps, { confirm: true, targets: ["hyperframes-skills"] });
    expect(updateCalls).toBe(0);
    expect(result.actions[0]).toMatchObject({ target: "hyperframes-skills", status: "fixed" });
    expect(result.actions[0]?.message).toContain("Pruned");
    expect(result.actions[0]?.message).toContain("media-use");
    expect(result.actions[0]?.message).toContain("reverse-any-video");
    expect(result.after.items.find((item) => item.target === "hyperframes-skills")?.status).toBe("ok");
    expect(result.diff.fixed).toContain("hyperframes-skills");
    expect(result.diff.remaining).toEqual([]);
    expect(result.ok).toBe(true);
    expect(fsExistsSync(mediaUse)).toBe(false);
    expect(fsExistsSync(reverseVideo)).toBe(false);
  });

  it("still prunes conflicting HyperFrames skills when skills update fails", async () => {
    const fx = makeRepoFixture({ platform: "linux" });
    const node = join(fx.binDir, "node");
    writeFileSync(node, "#!/bin/sh\n", { mode: 0o755 });
    const agentsSkills = join(fx.homeDir, ".agents", "skills");
    const opencodeSkills = join(fx.homeDir, ".config", "opencode", "skills");
    const allowed = join(agentsSkills, "hyperframes");
    const mediaUse = join(agentsSkills, "media-use");
    const reverseVideo = join(opencodeSkills, "reverse-any-video");
    mkdirSync(allowed, { recursive: true });
    writeFileSync(join(allowed, "SKILL.md"), "# hyperframes\n");
    mkdirSync(mediaUse, { recursive: true });
    writeFileSync(join(mediaUse, "file.txt"), "remove\n");
    mkdirSync(reverseVideo, { recursive: true });
    writeFileSync(join(reverseVideo, "file.txt"), "remove\n");

    let updateCalls = 0;
    const deps: DoctorDeps = {
      ...fx.deps,
      exec: async (file, args) => {
        if (basename(file) === "node" && args[0] === "--version") {
          return execResult(file, args, { stdout: "v24.0.0" });
        }
        if (file === "npx" && args.includes("skills") && args.includes("update")) {
          updateCalls += 1;
          return execResult(file, args, {
            ok: false,
            status: 1,
            stderr: "network unavailable",
          });
        }
        return execFail(file, args);
      },
    };
    const result = await applyDoctor(deps, { confirm: true, targets: ["hyperframes-skills"] });
    expect(updateCalls).toBe(1);
    expect(result.actions[0]).toMatchObject({ target: "hyperframes-skills", status: "failed" });
    expect(fsExistsSync(mediaUse)).toBe(false);
    expect(fsExistsSync(reverseVideo)).toBe(false);
    const afterItem = result.after.items.find((item) => item.target === "hyperframes-skills");
    expect(afterItem).toMatchObject({ status: "warning", fixable: true });
    expect(afterItem?.summary).not.toContain("media-use");
    expect(afterItem?.summary).not.toContain("reverse-any-video");
  });
});
