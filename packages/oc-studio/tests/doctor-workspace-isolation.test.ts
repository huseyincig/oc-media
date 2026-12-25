import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { planInstallTarget } from "../src/doctor/doctor-install-catalog.js";
import { applyDoctor } from "../src/doctor/doctor-installers.js";
import { installEdgeTts } from "../src/doctor/doctor-local-tools.js";
import { applyOcStudioModels } from "../src/doctor/doctor-models.js";
import type { DoctorExecOptions } from "../src/doctor/doctor-types.js";
import { cleanupTempDirs, execResult, makeRepoFixture } from "./doctor-fixtures.js";

afterEach(cleanupTempDirs);

const PRESET = JSON.stringify({ roles: { copywriter: { model: "openai/gpt-test" } } });

function modelsFixture() {
  const fx = makeRepoFixture({
    listModels: async () => [{ id: "gpt-test", modelID: "gpt-test", providerID: "openai" }],
  });
  mkdirSync(join(fx.packageRoot, "examples"), { recursive: true });
  writeFileSync(join(fx.packageRoot, "examples", "oc-studio.opencode-go.json"), PRESET);
  return fx;
}

describe("project oc-studio.json confinement", () => {
  it.each([
    ["a file symlink leaving the workspace", "file", "outside"],
    ["a file symlink inside the workspace", "file", "inside"],
    ["a dangling file symlink", "file", "dangling"],
    ["a directory symlink leaving the workspace", "directory", "outside"],
    ["a directory symlink inside the workspace", "directory", "inside"],
  ] as const)("refuses %s without reading or writing through it", async (_name, kind, where) => {
    const fx = modelsFixture();
    const base = where === "inside" ? fx.workspaceDir : fx.root;
    const realDir = join(base, "elsewhere");
    const realFile = join(realDir, "oc-studio.json");
    mkdirSync(realDir, { recursive: true });
    if (where !== "dangling") writeFileSync(realFile, "{}\n");
    const configDir = join(fx.workspaceDir, ".opencode");
    if (kind === "directory") {
      symlinkSync(realDir, configDir, "dir");
    } else {
      mkdirSync(configDir);
      symlinkSync(realFile, join(configDir, "oc-studio.json"), "file");
    }
    const reads: string[] = [];
    const readText = fx.deps.readText;
    const action = await applyOcStudioModels(
      { ...fx.deps, readText: (path) => { reads.push(path); return readText(path); } },
      "project",
    );
    expect(action).toMatchObject({ status: "failed", errorCode: "config-io-error" });
    expect(reads).toEqual([]);
    if (where !== "dangling") expect(readFileSync(realFile, "utf8")).toBe("{}\n");
  });

  it("still writes a regular project config", async () => {
    const fx = modelsFixture();
    expect(await applyOcStudioModels(fx.deps, "project")).toMatchObject({ status: "fixed" });
  });

  it("does not echo file content in parse errors", async () => {
    const fx = modelsFixture();
    mkdirSync(join(fx.workspaceDir, ".opencode"));
    writeFileSync(join(fx.workspaceDir, ".opencode", "oc-studio.json"), "hunter2-secret");
    const action = await applyOcStudioModels(fx.deps, "project");
    expect(action).toMatchObject({ status: "failed", errorCode: "config-invalid" });
    expect(action.message).not.toContain("hunter2");
  });
});

describe("installer isolation from the workspace", () => {
  const hostileEnv = (homeDir: string, binDir: string): NodeJS.ProcessEnv => ({
    HOME: homeDir,
    PATH: binDir,
    NODE_OPTIONS: "--require ./evil.js",
    PIP_CONFIG_FILE: "./pip.conf",
    uv_config_file: "./uv.toml",
  });

  function installerFixture(tool: "uv" | "pipx" | "python3") {
    const fx = makeRepoFixture();
    writeFileSync(join(fx.binDir, tool), "");
    const calls: Array<{ args: string[]; options: DoctorExecOptions | undefined }> = [];
    const deps = {
      ...fx.deps,
      env: hostileEnv(fx.homeDir, fx.binDir),
      existsSync: (path: string) => path === join(fx.binDir, tool),
      exec: async (file: string, args: string[], options?: DoctorExecOptions) => {
        calls.push({ args, options });
        return execResult(file, args);
      },
    };
    return { deps, calls };
  }

  it.each([
    ["uv", [["tool", "install", "--no-config", "edge-tts>=6.1.12"]]],
    ["pipx", [["install", "edge-tts>=6.1.12"]]],
  ] as const)("runs %s from a neutral cwd with a scrubbed env", async (tool, expected) => {
    const { deps, calls } = installerFixture(tool);
    expect(await installEdgeTts(deps)).toMatchObject({ status: "installed" });
    expect(calls.map((call) => call.args)).toEqual(expected);
    for (const { options } of calls) {
      expect(options?.cwd).toBe(tmpdir());
      expect(Object.keys(options?.env ?? {}).sort()).toEqual(["HOME", "PATH"]);
    }
  });

  it("runs the Python probe, venv and pip in isolated mode", async () => {
    const { deps, calls } = installerFixture("python3");
    expect(await installEdgeTts(deps)).toMatchObject({ status: "installed" });
    expect(calls).toHaveLength(3);
    for (const { args, options } of calls) {
      expect(args[0]).toBe("-I");
      expect(options?.cwd).toBe(tmpdir());
      expect(Object.keys(options?.env ?? {}).map((key) => key.toLowerCase())).not.toEqual(
        expect.arrayContaining(["node_options"]),
      );
      expect(options?.env?.PIP_CONFIG_FILE).toBeUndefined();
      expect(options?.env?.uv_config_file).toBeUndefined();
    }
  });

  it("installs hyperframes from a neutral cwd", async () => {
    const fx = makeRepoFixture();
    const plan = await planInstallTarget("hyperframes", fx.deps);
    expect(plan.steps.map((step) => step.cwd)).toEqual([tmpdir(), tmpdir()]);
  });

  it("scrubs the env of catalog install steps", async () => {
    const fx = makeRepoFixture();
    const envs: NodeJS.ProcessEnv[] = [];
    await applyDoctor(
      {
        ...fx.deps,
        env: hostileEnv(fx.homeDir, fx.binDir),
        exec: async (file, args, options) => {
          if (args[0] === "install") envs.push(options?.env ?? {});
          if (file.endsWith("node")) return execResult(file, args, { stdout: "v24.0.0\n" });
          return execResult(file, args, { ok: false, status: 1 });
        },
      },
      { confirm: true, targets: ["antv-infographic"] },
    );
    expect(envs).toHaveLength(1);
    expect(envs[0]?.NODE_OPTIONS).toBeUndefined();
    expect(envs[0]?.PIP_CONFIG_FILE).toBeUndefined();
  });
});
