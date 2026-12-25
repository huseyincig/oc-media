import {
  existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, symlinkSync, unlinkSync, writeFileSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { applyDoctor, planInstallTarget } from "../src/doctor/doctor-installers.js";
import { probeHyperframes } from "../src/doctor/doctor-probes-apps.js";
import { planIsolatedPythonToolInstall, rembgVenvDir } from "../src/doctor/doctor-local-tools.js";
import { extractSafeTarGz } from "../src/doctor/doctor-tar.js";
import type { DoctorDeps, DoctorExec } from "../src/doctor/doctor-types.js";
import {
  applyWhisperModelInstall, installWhisperTar, linkManagedMakeMyClip, planMakeMyClipInstall,
  planMakeMyClipSkillsInstall,
} from "../src/doctor/doctor-video-install.js";
import {
  findBundledMakeMyClipSkillsDir, managedNpmPrefixDir, probeMakeMyClip, probeMakeMyClipSkills, probeScenedetect,
  whisperInstallDir,
} from "../src/doctor/doctor-video-tools.js";
import {
  buildTestTarGz, cleanupTempDirs, execFail, execResult, makeRepoFixture, makeTempDir,
} from "./doctor-fixtures.js";
import type { TestTarEntry } from "./doctor-fixtures.js";

afterEach(cleanupTempDirs);

describe("doctor live regression fixes", () => {
  it("allows us.aws.cdn.hf.co redirects for pinned Whisper model downloads", async () => {
    const fx = makeRepoFixture({ platform: "linux" });
    let calls = 0;
    const action = await applyWhisperModelInstall({
      ...fx.deps,
      fetchImpl: (async () => {
        calls += 1;
        if (calls === 1) {
          return new Response(null, { status: 302, headers: { location: "https://us.aws.cdn.hf.co/model/ggml-small.bin" } });
        }
        return new Response("corrupt", { status: 200 });
      }) as typeof fetch,
    });
    expect(calls).toBe(2);
    expect(action.status).toBe("failed");
    expect(action.message).toMatch(/SHA-256/i);
    expect(action.message).not.toMatch(/not allowed/i);
    const evil = await applyWhisperModelInstall({
      ...fx.deps,
      fetchImpl: (async () => new Response(null, {
        status: 302, headers: { location: "https://evil.example/ggml-small.bin" },
      })) as typeof fetch,
    });
    expect(evil.message).toMatch(/not allowed|evil\.example/i);
  });

  it("accepts safe tar symlinks, rejects unsafe entries, and defers symlink creation", () => {
    const outer = makeTempDir("oc-tar-live-");
    const stage = join(outer, "stage");
    mkdirSync(stage);
    extractSafeTarGz(buildTestTarGz([
      { name: "whisper-bin/libwhisper.so.1.9.6", data: "lib", mode: 0o644 },
      { name: "whisper-bin/libwhisper.so.1", type: "2", linkName: "libwhisper.so.1.9.6" },
      { name: "whisper-bin/libwhisper.so", type: "2", linkName: "libwhisper.so.1" },
    ]), stage);
    expect(lstatSync(join(stage, "whisper-bin/libwhisper.so")).isSymbolicLink()).toBe(true);
    expect(readlinkSync(join(stage, "whisper-bin/libwhisper.so.1"))).toBe("libwhisper.so.1.9.6");
    expect(readFileSync(join(stage, "whisper-bin/libwhisper.so"), "utf8")).toBe("lib");

    const badEntries: TestTarEntry[][] = [
      [{ name: "link", type: "2", linkName: "/etc/passwd" }],
      [{ name: "link", type: "2", linkName: "../escape" }],
      [{ name: "dir/link", type: "2", linkName: "../../escape" }],
      [{ name: "link", type: "2", linkName: "C:/Windows/evil" }],
      [{ name: "link", type: "2", linkName: "..\\escape" }],
      [{ name: "link", type: "2" }],
      [{ name: "link", type: "2", linkName: "bad\u0000tail" }],
      [{ name: "hard", type: "1", linkName: "whisper-cli" }],
    ];
    for (const entries of badEntries) {
      const badStage = join(makeTempDir("oc-tar-badlive-"), "stage");
      mkdirSync(badStage);
      expect(() => extractSafeTarGz(buildTestTarGz(entries), badStage))
        .toThrow(/symlink|hardlink|NUL|target|invalid/i);
      expect(readdirSync(badStage)).toEqual([]);
    }

    const deferred = join(makeTempDir("oc-tar-deferred-"), "stage");
    mkdirSync(deferred);
    expect(() => extractSafeTarGz(buildTestTarGz([
      { name: "inner", type: "2", linkName: "sub" },
      { name: "inner/file.txt", data: "payload" },
      { name: "sub", data: "", mode: 0o755 },
    ]), deferred)).toThrow(/symlink/i);
    expect(existsSync(join(deferred, "sub", "file.txt"))).toBe(false);
    expect(readFileSync(join(deferred, "inner", "file.txt"), "utf8")).toBe("payload");
  });

  it("unwraps a single top-level Whisper archive directory and links whisper-cli", () => {
    const fx = makeRepoFixture({ platform: "linux" });
    const destDir = whisperInstallDir(fx.deps);
    const archive = buildTestTarGz([
      { name: "whisper-bin-ubuntu-x64/whisper-cli", data: "#!/bin/sh\n", mode: 0o755 },
      { name: "whisper-bin-ubuntu-x64/libwhisper.so.1.9.6", data: "lib", mode: 0o644 },
      { name: "whisper-bin-ubuntu-x64/libwhisper.so.1", type: "2", linkName: "libwhisper.so.1.9.6" },
      { name: "whisper-bin-ubuntu-x64/libwhisper.so", type: "2", linkName: "libwhisper.so.1" },
    ]);
    const action = installWhisperTar(fx.deps, archive, destDir, "manual", undefined);
    expect(action).toMatchObject({ target: "whisper-cpp", status: "installed" });
    expect(existsSync(join(destDir, "whisper-cli"))).toBe(true);
    expect(existsSync(join(destDir, "whisper-bin-ubuntu-x64"))).toBe(false);
    expect(lstatSync(join(destDir, "libwhisper.so")).isSymbolicLink()).toBe(true);
    expect(readFileSync(join(destDir, "libwhisper.so"), "utf8")).toBe("lib");
    const linked = join(fx.homeDir, ".local", "bin", "whisper-cli");
    expect(lstatSync(linked).isSymbolicLink()).toBe(true);
    expect(readlinkSync(linked)).toBe(join(destDir, "whisper-cli"));
    expect(readdirSync(dirname(destDir)).filter((name) => name.startsWith(".oc-whisper-stage-"))).toEqual([]);
  });

  it("falls back to a managed npm prefix for MakeMyClip and discovers managed CLI/skills", async () => {
    const fx = makeRepoFixture({ platform: "linux" });
    const node = join(fx.binDir, "node");
    writeFileSync(node, "#!/bin/sh\n", { mode: 0o755 });
    const missingPrefix = "/nonexistent-oc-studio-global-prefix";
    const baseExec: DoctorExec = async (file, args) => {
      if (basename(file) === "node" && args[0] === "--version") return execResult(file, args, { stdout: "v24.0.0" });
      if (basename(file) === "npm" && args[0] === "prefix" && args[1] === "-g") {
        return execResult(file, args, { stdout: `${missingPrefix}\n` });
      }
      if (basename(file) === "clip" && args[0] === "--version") {
        return execResult(file, args, { stdout: "MakeMyClip Editor 1.2.3" });
      }
      return execFail(file, args);
    };
    const deps = { ...fx.deps, exec: baseExec };
    const managed = managedNpmPrefixDir(deps);
    expect(managed).toBe(join(fx.homeDir, ".local", "share", "oc-studio", "npm"));
    const plan = await planMakeMyClipInstall(deps);
    expect(plan.steps[0]).toMatchObject({
      file: "npm", args: ["install", "-g", "--prefix", managed, "@makemyclip/editor@0.7.7"],
    });
    expect(plan.manualCommand).toBe(`npm install -g --prefix ${managed} @makemyclip/editor@0.7.7`);

    const writable = join(fx.root, "writable-prefix");
    mkdirSync(join(writable, "bin"), { recursive: true });
    mkdirSync(join(writable, "lib", "node_modules"), { recursive: true });
    const writableDeps = {
      ...deps,
      exec: (async (file: string, args: string[]) =>
        basename(file) === "npm" && args[0] === "prefix" && args[1] === "-g"
          ? execResult(file, args, { stdout: `${writable}\n` }) : baseExec(file, args)) as DoctorExec,
    };
    expect((await planMakeMyClipInstall(writableDeps)).steps[0]).toMatchObject({
      args: ["install", "-g", "@makemyclip/editor@0.7.7"],
    });

    const managedClip = join(managed, "bin", "clip");
    const skillDir = join(managed, "lib", "node_modules", "@makemyclip", "editor", "skills");
    const bundledSkill = join(skillDir, "editor", "SKILL.md");
    mkdirSync(dirname(managedClip), { recursive: true });
    mkdirSync(dirname(bundledSkill), { recursive: true });
    writeFileSync(managedClip, "#!/bin/sh\n", { mode: 0o755 });
    writeFileSync(bundledSkill, "# MakeMyClip\n");
    expect(await probeMakeMyClip(deps)).toMatchObject({ status: "ok", path: managedClip, version: "1.2.3" });
    expect(await findBundledMakeMyClipSkillsDir(deps)).toBe(skillDir);
    expect(await probeMakeMyClipSkills(deps)).toMatchObject({ status: "ok", path: bundledSkill });

    const homeBin = join(fx.homeDir, ".local", "bin");
    const homeClip = join(homeBin, "clip");
    mkdirSync(homeBin, { recursive: true });
    writeFileSync(homeClip, "keep me");
    linkManagedMakeMyClip(deps);
    expect(lstatSync(homeClip).isFile()).toBe(true);
    expect(readFileSync(homeClip, "utf8")).toBe("keep me");
    unlinkSync(homeClip);
    linkManagedMakeMyClip(deps);
    expect(lstatSync(homeClip).isSymbolicLink()).toBe(true);
    expect(readlinkSync(homeClip)).toBe(managedClip);
    unlinkSync(homeClip);
    const outside = join(fx.root, "outside-clip");
    writeFileSync(outside, "#!/bin/sh\n", { mode: 0o755 });
    symlinkSync(outside, homeClip);
    linkManagedMakeMyClip(deps);
    expect(readlinkSync(homeClip)).toBe(outside);
  });

  it("links managed clip into ~/.local/bin after applyDoctor installs MakeMyClip", async () => {
    const fx = makeRepoFixture({ platform: "linux" });
    const node = join(fx.binDir, "node");
    writeFileSync(node, "#!/bin/sh\n", { mode: 0o755 });
    const managed = managedNpmPrefixDir(fx.deps);
    const managedClip = join(managed, "bin", "clip");
    const missingPrefix = "/nonexistent-oc-studio-global-prefix";
    const deps: DoctorDeps = {
      ...fx.deps,
      exec: (async (file, args) => {
        if (basename(file) === "node" && args[0] === "--version") return execResult(file, args, { stdout: "v24.0.0" });
        if (basename(file) === "npm" && args[0] === "prefix" && args[1] === "-g") {
          return execResult(file, args, { stdout: `${missingPrefix}\n` });
        }
        if (basename(file) === "npm" && args[0] === "install") {
          expect(args).toEqual(["install", "-g", "--prefix", managed, "@makemyclip/editor@0.7.7"]);
          mkdirSync(dirname(managedClip), { recursive: true });
          writeFileSync(managedClip, "#!/bin/sh\n", { mode: 0o755 });
          return execResult(file, args, { stdout: "installed" });
        }
        if (basename(file) === "clip" && args[0] === "--version") {
          return execResult(file, args, { stdout: "MakeMyClip Editor 1.2.3" });
        }
        return execFail(file, args);
      }) as DoctorExec,
    };
    const result = await applyDoctor(deps, { confirm: true, targets: ["makemyclip"] });
    expect(result.actions.find((action) => action.target === "makemyclip")?.status).toBe("installed");
    const linked = join(fx.homeDir, ".local", "bin", "clip");
    expect(lstatSync(linked).isSymbolicLink()).toBe(true);
    expect(readlinkSync(linked)).toBe(managedClip);
  });

  it("installs MakeMyClip skills globally for OpenCode without prompts", async () => {
    const fx = makeRepoFixture({ platform: "linux" });
    const plan = await planMakeMyClipSkillsInstall(fx.deps);
    expect(plan.steps[0]).toMatchObject({
      file: "npx",
      args: ["--yes", "skills", "add", "MakeMyClip/editor", "--global", "--agent", "opencode", "--yes"],
    });
    expect(plan.manualCommand).toBe("npx --yes skills add MakeMyClip/editor --global --agent opencode --yes");
  });

  it("reports actionable ensurepip guidance instead of a broken venv plan", async () => {
    const python = "/usr/bin/python3";
    const fx = makeRepoFixture({ platform: "linux", existsSync: (candidate) => candidate === python });
    const deps: DoctorDeps = {
      ...fx.deps,
      exec: (async (file, args) => {
        if (file === python && args[1] === "-c" && args[2] === "import ensurepip") {
          return execResult(file, args, { ok: false, status: 1, stderr: "ModuleNotFoundError: No module named 'ensurepip'" });
        }
        return execFail(file, args);
      }) as DoctorExec,
    };
    const plan = await planIsolatedPythonToolInstall(deps, "rembg[cpu,cli]", rembgVenvDir(deps), true);
    expect(plan.steps).toEqual([]);
    expect(plan.manualCommand).toContain("curl -LsSf https://astral.sh/uv/install.sh | sh");
    expect(plan.manualCommand).toContain("sudo apt-get install -y python3-venv pipx");
    expect(plan.manualCommand).toContain("oc_doctor_apply");
    const fallbackPlan = await planIsolatedPythonToolInstall(
      { ...fx.deps, exec: (async (file, args) => execFail(file, args)) as DoctorExec },
      "rembg[cpu,cli]", rembgVenvDir(deps), true,
    );
    expect(fallbackPlan.steps).toHaveLength(2);
  });

  const chromeMissing = {
    name: "Chrome",
    ok: true,
    detail: "Not downloaded yet: render downloads chrome-headless-shell ... first.",
    hint: "Run: npx hyperframes browser ensure",
  };
  const chromeCached = { name: "Chrome", ok: true, detail: "cache: /home/u/.cache/chrome-headless-shell" };

  function hyperframesFixture(chrome: () => object) {
    const fx = makeRepoFixture({ platform: "linux" });
    const cli = join(fx.binDir, "hyperframes");
    const node = join(fx.binDir, "node");
    writeFileSync(cli, "#!/bin/sh\n", { mode: 0o755 });
    writeFileSync(node, "#!/bin/sh\n", { mode: 0o755 });
    const calls: string[][] = [];
    const exec: DoctorExec = async (file, args, options) => {
      if (file === node && args[0] === "--version") return execResult(file, args, { stdout: "v24.0.0" });
      if (file !== cli) return execFail(file, args);
      calls.push([...args]);
      if (args[0] === "--version") return execResult(file, args, { stdout: "0.10.72" });
      expect(options?.env?.HYPERFRAMES_NO_TELEMETRY).toBe("1");
      if (args.join(" ") === "doctor --json") {
        const checks = [
          chrome(),
          ...["Memory", "TTS (Kokoro)", "BGM (MusicGen)", "Docker", "whisper-cpp"].map((name) => ({ name, ok: false, detail: "not found" })),
        ];
        return execResult(file, args, { stdout: JSON.stringify({ ok: false, renderReady: false, checks }) });
      }
      return execResult(file, args);
    };
    return { fx, cli, calls, deps: { ...fx.deps, exec } as DoctorDeps };
  }

  it("warns when HyperFrames Chrome is not downloaded, even though upstream marks the check ok", async () => {
    const { cli, deps } = hyperframesFixture(() => chromeMissing);
    expect(await probeHyperframes(deps)).toMatchObject({ status: "warning", fixable: true, path: cli, version: "0.10.72" });
  });

  it("ignores optional and memory checks when HyperFrames Chrome is cached", async () => {
    const { calls, deps } = hyperframesFixture(() => chromeCached);
    expect(await probeHyperframes(deps)).toMatchObject({ status: "ok", fixable: false });
    expect(calls.some((args) => args[0] === "browser")).toBe(false);
  });

  it("plans only browser ensure for an existing HyperFrames CLI, otherwise install then ensure", async () => {
    const { cli, deps } = hyperframesFixture(() => chromeMissing);
    const env = { HYPERFRAMES_NO_TELEMETRY: "1" };
    expect((await planInstallTarget("hyperframes", deps)).steps).toMatchObject([
      { file: cli, args: ["browser", "ensure"], env },
    ]);
    const absent = makeRepoFixture({ platform: "linux" });
    expect((await planInstallTarget("hyperframes", absent.deps)).steps).toMatchObject([
      { file: "npm", args: ["install", "-g", "hyperframes@0.10.72"] },
      { file: "npx", args: ["--yes", "hyperframes@0.10.72", "browser", "ensure"], env },
    ]);
  });

  it("repairs missing HyperFrames Chrome through applyDoctor", async () => {
    let cached = false;
    const { calls, deps } = hyperframesFixture(() => (cached ? chromeCached : chromeMissing));
    const exec = deps.exec;
    const result = await applyDoctor({
      ...deps,
      exec: async (file, args, options) => {
        if (args.join(" ") === "browser ensure") cached = true;
        return exec(file, args, options);
      },
    }, { confirm: true, targets: ["hyperframes"] });
    expect(result.actions).toMatchObject([{ target: "hyperframes", status: "installed" }]);
    expect(calls).toContainEqual(["browser", "ensure"]);
    expect(result.after.items.find((item) => item.id === "hyperframes")?.status).toBe("ok");
    expect(result.diff.fixed).toEqual(["hyperframes"]);
  });

  it("probes PySceneDetect via `version` subcommand and MakeMyClip via `--help` + package.json", async () => {
    const fx = makeRepoFixture({ platform: "linux" });
    const sc = join(fx.binDir, "scenedetect");
    const node = join(fx.binDir, "node");
    const managed = managedNpmPrefixDir(fx.deps);
    const clip = join(managed, "bin", "clip");
    const pkgJson = join(managed, "lib", "node_modules", "@makemyclip", "editor", "package.json");
    mkdirSync(dirname(clip), { recursive: true });
    mkdirSync(dirname(pkgJson), { recursive: true });
    writeFileSync(sc, "#!/bin/sh\n", { mode: 0o755 });
    writeFileSync(node, "#!/bin/sh\n", { mode: 0o755 });
    writeFileSync(clip, "#!/bin/sh\n", { mode: 0o755 });
    writeFileSync(pkgJson, JSON.stringify({ name: "@makemyclip/editor", version: "0.7.7" }));
    const deps: DoctorDeps = {
      ...fx.deps,
      exec: (async (file, args) => {
        if (file === sc && args[0] === "version") return execResult(file, args, { stdout: "[PySceneDetect] PySceneDetect 0.7.4" });
        if (file === node && args[0] === "--version") return execResult(file, args, { stdout: "v26.13.1" });
        if (file === clip && args[0] === "--help") {
          return execResult(file, args, { stdout: "clip — MakeMyClip Editor\n  clip ui  Start on http://127.0.0.1:5573.\n" });
        }
        return execFail(file, args);
      }) as DoctorExec,
    };
    expect(await probeScenedetect(deps)).toMatchObject({ status: "ok", version: "0.7.4", path: sc });
    expect(await probeMakeMyClip(deps)).toMatchObject({ status: "ok", version: "0.7.7", path: clip });
  });
});
