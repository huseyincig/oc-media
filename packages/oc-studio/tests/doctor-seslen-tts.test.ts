import { lstatSync, mkdirSync, readFileSync, readlinkSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { planInstallTarget } from "../src/doctor/doctor-install-catalog.js";
import { applyDoctor } from "../src/doctor/doctor-installers.js";
import { runDoctor } from "../src/doctor/doctor-probes-env.js";
import {
  linkSeslenTts, probeSeslenTts, seslenTtsCliPath, seslenTtsVenvDir, seslenTtsVenvPython,
} from "../src/doctor/doctor-seslen-tts.js";
import {
  DOCTOR_ALL_TARGETS, DOCTOR_OPTIONAL_TARGETS, DOCTOR_TARGET_IDS, doctorTargetTitle,
} from "../src/doctor/doctor-types.js";
import type { DoctorDeps, DoctorExec } from "../src/doctor/doctor-types.js";
import { installSpec, upstream } from "../src/doctor/upstream-manifest.js";
import { cleanupTempDirs, execFail, execResult, makeRepoFixture } from "./doctor-fixtures.js";

afterEach(cleanupTempDirs);

const PIN = upstream["seslen-tts"].version;
const SPEC = installSpec("seslen-tts");
const PIP_ARGS = ["-I", "-m", "pip", "install", "--upgrade", "--only-binary=onnxruntime,numpy,tokenizers", SPEC];
const LINUX_VENV = "/home/u/.local/share/oc-studio/venvs/seslen-tts";

interface Call { file: string; args: string[]; cwd?: string; timeoutMs?: number }

function fakeDeps(platform: NodeJS.Platform, files: string[] = [], stdout?: string) {
  const win = platform === "win32";
  const homeDir = win ? "C:\\Users\\Alice" : "/home/u";
  const calls: Call[] = [];
  const exec: DoctorExec = async (file, args, options) => {
    calls.push({
      file, args: [...args],
      ...(options?.cwd ? { cwd: options.cwd } : {}),
      ...(options?.timeoutMs ? { timeoutMs: options.timeoutMs } : {}),
    });
    return stdout === undefined ? execFail(file, args) : execResult(file, args, { stdout });
  };
  const deps: DoctorDeps = {
    platform,
    env: { HOME: homeDir, USERPROFILE: homeDir, PATH: win ? "C:\\Tools" : "/usr/bin" },
    homeDir,
    workspaceDir: homeDir,
    packageRoot: homeDir,
    exec,
    existsSync: (candidate) => files.includes(candidate),
    readText: () => undefined,
    readDir: () => [],
    mtimeMs: () => undefined,
    fetchImpl: (async () => new Response("")) as typeof fetch,
  };
  return { deps, calls };
}

const managedFiles = [`${LINUX_VENV}/bin/python`, `${LINUX_VENV}/bin/seslen-tts`];

describe("seslen-tts registration", () => {
  it("is explicit-only and never reported as missing", async () => {
    expect(DOCTOR_TARGET_IDS.indexOf("seslen-tts")).toBe(DOCTOR_TARGET_IDS.indexOf("ema-lightning") + 1);
    expect(DOCTOR_OPTIONAL_TARGETS).toContain("seslen-tts");
    expect(DOCTOR_ALL_TARGETS).not.toContain("seslen-tts");
    expect(doctorTargetTitle("seslen-tts")).toBe("Seslen TTS expressive Turkish voiceover (optional)");
    const fx = makeRepoFixture();
    const report = await runDoctor({
      ...fx.deps,
      existsSync: (candidate) => candidate.startsWith(fx.root) && fx.deps.existsSync(candidate),
    }, { scope: "project" });
    expect(report.items.find((item) => item.target === "seslen-tts")).toMatchObject({ status: "ok", fixable: true });
    expect(report.missing).not.toContain("seslen-tts");
    expect(report.outdated).not.toContain("seslen-tts");
  });
});

describe("seslen-tts layout", () => {
  it.each([
    ["linux", LINUX_VENV, `${LINUX_VENV}/bin/python`, `${LINUX_VENV}/bin/seslen-tts`],
    ["darwin", LINUX_VENV, `${LINUX_VENV}/bin/python`, `${LINUX_VENV}/bin/seslen-tts`],
    [
      "win32",
      "C:\\Users\\Alice\\AppData\\Local\\oc-studio\\venvs\\seslen-tts",
      "C:\\Users\\Alice\\AppData\\Local\\oc-studio\\venvs\\seslen-tts\\Scripts\\python.exe",
      "C:\\Users\\Alice\\AppData\\Local\\oc-studio\\venvs\\seslen-tts\\Scripts\\seslen-tts.exe",
    ],
  ] as const)("uses a dedicated managed venv on %s", (platform, dir, python, cli) => {
    const { deps } = fakeDeps(platform);
    expect(seslenTtsVenvDir(deps)).toBe(dir);
    expect(seslenTtsVenvPython(deps)).toBe(python);
    expect(seslenTtsCliPath(deps)).toBe(cli);
  });
});

describe("seslen-tts install plan", () => {
  it.each([
    ["linux", "/usr/bin/uv"],
    ["linux", "/home/u/.local/bin/uv"],
    ["darwin", "/home/u/.cargo/bin/uv"],
    ["win32", "C:\\Users\\Alice\\.local\\bin\\uv.exe"],
  ] as const)("seeds a Python 3.12 venv with uv on %s at %s", async (platform, uv) => {
    const { deps } = fakeDeps(platform, [uv]);
    const plan = await planInstallTarget("seslen-tts", deps);
    expect(plan.steps).toEqual([
      {
        file: uv,
        args: ["venv", "--no-config", "--allow-existing", "--seed", "--python", "3.12", seslenTtsVenvDir(deps)],
        timeoutMs: 600_000,
        cwd: tmpdir(),
      },
      { file: seslenTtsVenvPython(deps), args: PIP_ARGS, timeoutMs: 1_800_000, cwd: tmpdir() },
    ]);
    expect(plan.manualCommand).toContain(`"${SPEC}"`);
  });

  it.each(["linux", "darwin", "win32"] as const)("falls back to Python venv without uv on %s", async (platform) => {
    const python = platform === "win32" ? "C:\\Tools\\python.exe" : "/usr/bin/python3.12";
    const { deps } = fakeDeps(platform, [python], "Python 3.12.4");
    const plan = await planInstallTarget("seslen-tts", deps);
    expect(plan.steps).toEqual([
      { file: python, args: ["-I", "-m", "venv", "--clear", seslenTtsVenvDir(deps)], timeoutMs: 120_000, cwd: tmpdir() },
      { file: seslenTtsVenvPython(deps), args: PIP_ARGS, timeoutMs: 1_800_000, cwd: tmpdir() },
    ]);
  });

  it("returns a quoted manual command when neither uv nor a supported Python exists", async () => {
    const { deps } = fakeDeps("linux", ["/usr/bin/python3"], "Python 3.10.12");
    const plan = await planInstallTarget("seslen-tts", deps);
    expect(plan.steps).toEqual([]);
    expect(plan.manualCommand).toContain("uv or Python 3.11-3.14");
    expect(plan.manualCommand).toContain(`"${SPEC}"`);
  });
});

describe("seslen-tts probe", () => {
  const probe = async (files: string[], stdout?: string) => {
    const { deps, calls } = fakeDeps("linux", files, stdout);
    return { item: await probeSeslenTts(deps), calls };
  };

  it.each(["linux", "darwin", "win32"] as const)("spawns nothing when absent on %s", async (platform) => {
    const { deps, calls } = fakeDeps(platform);
    const item = await probeSeslenTts(deps);
    expect(item).toMatchObject({ target: "seslen-tts", status: "ok", fixable: true });
    expect(item.summary).toContain('targets: ["seslen-tts"]');
    expect(item.summary).toContain("CC BY-SA 4.0");
    expect(item.summary).toContain("first synthesis");
    expect(calls).toEqual([]);
  });

  it("ignores a CLI reachable only through a relative Windows PATH entry", async () => {
    const { deps, calls } = fakeDeps("win32");
    deps.env.PATH = ".;C:\\Tools";
    deps.existsSync = (candidate) => /^seslen-tts(\.\w+)?$/i.test(candidate);
    const item = await probeSeslenTts(deps);
    expect(item).toMatchObject({ status: "ok", fixable: true });
    expect(item.path).toBeUndefined();
    expect(item.summary).toContain("is not installed");
    expect(calls).toEqual([]);
  });

  it("reports an unmanaged CLI without running it", async () => {
    const { item, calls } = await probe(["/usr/bin/seslen-tts"]);
    expect(item).toMatchObject({ status: "ok", fixable: true, path: "/usr/bin/seslen-tts" });
    expect(item.summary).toContain("usable, version not verified");
    expect(calls).toEqual([]);
  });

  it("reports an incomplete environment", async () => {
    const noCli = await probe([managedFiles[0]!], PIN);
    const broken = await probe(managedFiles);
    for (const { item } of [noCli, broken]) {
      expect(item).toMatchObject({ status: "ok", fixable: true });
      expect(item.summary).toContain("environment is incomplete");
    }
    expect(noCli.calls).toEqual([]);
  });

  it("offers an upgrade only when older than the pin, reporting the CLI path", async () => {
    const cli = managedFiles[1];
    const older = await probe(managedFiles, "0.0.1\n");
    expect(older.item).toMatchObject({ status: "ok", fixable: true, version: "0.0.1", path: cli });
    expect(older.item.summary).toContain(PIN);
    expect((await probe(managedFiles, `${PIN}\n`)).item)
      .toMatchObject({ status: "ok", fixable: false, version: PIN, path: cli });
    const newer = await probe(managedFiles, "999.0.0\n");
    expect(newer.item).toMatchObject({ status: "ok", fixable: false, version: "999.0.0", path: cli });
    expect(newer.item.summary).toContain(`newer than tested ${PIN}; not verified with oc-studio`);
  });

  it("runs isolated from the workspace and never loads the model", async () => {
    const { calls } = await probe(managedFiles, `${PIN}\n`);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ file: managedFiles[0], cwd: tmpdir(), timeoutMs: 60_000 });
    expect(calls[0]!.args.slice(0, 2)).toEqual(["-I", "-c"]);
    const script = calls[0]!.args[2]!;
    expect(script).toContain("import numpy, onnxruntime, tokenizers");
    for (const name of ["turkce-vurgu", "turkce-normalize", "turkce-duygu", "turkce-uslup", "seslen-tts"]) {
      expect(script).toContain(`"${name}"`);
    }
    expect(script).not.toContain("seslen_tts");
  });
});

describe.skipIf(process.platform === "win32")("seslen-tts CLI link", () => {
  function fixture() {
    const fx = makeRepoFixture();
    const cli = seslenTtsCliPath(fx.deps);
    const link = join(fx.homeDir, ".local", "bin", "seslen-tts");
    mkdirSync(dirname(cli), { recursive: true });
    writeFileSync(cli, "#!/bin/sh\n", { mode: 0o755 });
    return { fx, cli, link };
  }

  it("creates and refreshes a managed link", () => {
    const { fx, cli, link } = fixture();
    linkSeslenTts(fx.deps);
    expect(readlinkSync(link)).toBe(cli);
    linkSeslenTts(fx.deps);
    expect(readlinkSync(link)).toBe(cli);
  });

  it("preserves a foreign file and a foreign symlink", () => {
    const { fx, link } = fixture();
    mkdirSync(dirname(link), { recursive: true });
    writeFileSync(link, "keep me");
    linkSeslenTts(fx.deps);
    expect(lstatSync(link).isFile()).toBe(true);
    expect(readFileSync(link, "utf8")).toBe("keep me");
    unlinkSync(link);
    const outside = join(fx.root, "outside");
    writeFileSync(outside, "#!/bin/sh\n", { mode: 0o755 });
    symlinkSync(outside, link);
    linkSeslenTts(fx.deps);
    expect(readlinkSync(link)).toBe(outside);
  });

  it("does nothing on Windows", () => {
    const { fx, link } = fixture();
    linkSeslenTts({ ...fx.deps, platform: "win32" });
    expect(() => lstatSync(link)).toThrow();
  });
});

describe.skipIf(process.platform === "win32")("seslen-tts apply", () => {
  it("installs when named, links the CLI, then reports already_ok", async () => {
    const fx = makeRepoFixture();
    const uv = join(fx.binDir, "uv");
    writeFileSync(uv, "#!/bin/sh\n", { mode: 0o755 });
    const python = seslenTtsVenvPython(fx.deps);
    const cli = seslenTtsCliPath(fx.deps);
    const create = (path: string): void => {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, "#!/bin/sh\n", { mode: 0o755 });
    };
    let installs = 0;
    const deps: DoctorDeps = {
      ...fx.deps,
      existsSync: (candidate) => candidate.startsWith(fx.root) && fx.deps.existsSync(candidate),
      exec: async (file, args) => {
        if (file === uv && args[0] === "venv") {
          create(python);
          return execResult(file, args);
        }
        if (file === python && args.includes("pip")) {
          installs += 1;
          create(cli);
          return execResult(file, args);
        }
        if (file === python) return execResult(file, args, { stdout: `${PIN}\n` });
        return execFail(file, args);
      },
    };
    const result = await applyDoctor(deps, { confirm: true, targets: ["seslen-tts"] });
    expect(result.actions).toMatchObject([{ target: "seslen-tts", status: "installed" }]);
    expect(result.diff.fixed).toEqual(["seslen-tts"]);
    expect(result.ok).toBe(true);
    expect(readlinkSync(join(fx.homeDir, ".local", "bin", "seslen-tts"))).toBe(cli);
    const again = await applyDoctor(deps, { confirm: true, targets: ["seslen-tts"] });
    expect(again.actions).toMatchObject([{ target: "seslen-tts", status: "already_ok" }]);
    expect(installs).toBe(1);
  });
});
