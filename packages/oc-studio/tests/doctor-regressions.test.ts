import { existsSync as fsExistsSync, mkdirSync, truncateSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { buildDoctorCommandText } from "../src/doctor/doctor-command.js";
import {
  isOcStudioPluginReference,
  isUsableMcpEntry,
  parseJsonc,
  patchOpenCodeConfigText,
} from "../src/doctor/doctor-config-patch.js";
import { inspectOpenCodeConfig } from "../src/doctor/doctor-opencode-config.js";
import { probeEnvironment, runDoctor } from "../src/doctor/doctor-probes-env.js";
import { applyWhisperModelInstall } from "../src/doctor/doctor-video-install.js";
import {
  WHISPER_MODEL_OVERRIDE_MIN_BYTES,
  inspectWhisperModelFile,
  probeMakeMyClipSkills,
} from "../src/doctor/doctor-video-tools.js";
import { cleanupTempDirs, execResult, failExec, makeRepoFixture } from "./doctor-fixtures.js";

afterEach(cleanupTempDirs);

describe("doctor MCP config hardening", () => {
  it("registers local MCP servers with protocol legacy", () => {
    const fx = makeRepoFixture({ platform: "linux" });
    const result = patchOpenCodeConfigText("{}", {
      packageRoot: fx.packageRoot,
      platform: "linux",
      existsSync: () => true,
    });
    const parsed = parseJsonc(result.content) as {
      mcp: { servers: Record<string, { type: string; protocol?: string; command?: string[] }> };
    };
    for (const server of ["oc-inkscape", "oc-gimp", "oc-krita", "oc-pixabay"]) {
      expect(parsed.mcp.servers[server]).toEqual({
        type: "local",
        command: ["node", join(fx.root, "mcps", server, "dist", "index.js").replace(/\\/g, "/")],
        protocol: "legacy",
      });
    }
  });

  it("matches only exact oc-studio plugin references and the package file URL", () => {
    const fx = makeRepoFixture({ platform: "linux" });
    const packageUrl = pathToFileURL(fx.packageRoot).href;
    expect(isOcStudioPluginReference("oc-studio", fx.packageRoot, "linux")).toBe(true);
    expect(isOcStudioPluginReference(fx.packageRoot, fx.packageRoot, "linux")).toBe(true);
    expect(isOcStudioPluginReference(fx.packageRoot.replace(/\//g, "\\"), fx.packageRoot, "linux")).toBe(
      true,
    );
    expect(isOcStudioPluginReference(packageUrl, fx.packageRoot, "linux")).toBe(true);
    expect(isOcStudioPluginReference("org/oc-studio", fx.packageRoot, "linux")).toBe(false);
    expect(isOcStudioPluginReference("my-packages/oc-studio", fx.packageRoot, "linux")).toBe(false);
    expect(isOcStudioPluginReference("file:///other/packages/oc-studio", fx.packageRoot, "linux")).toBe(
      false,
    );

    const loose = '{"plugins":["org/oc-studio"]}\n';
    const patched = patchOpenCodeConfigText(loose, {
      packageRoot: fx.packageRoot,
      platform: "linux",
      pluginEntry: "oc-studio",
    });
    expect((parseJsonc(patched.content) as { plugins: string[] }).plugins).toEqual([
      "org/oc-studio",
      "oc-studio",
    ]);
    const exactRoot = JSON.stringify({ plugins: [fx.packageRoot] });
    const rooted = patchOpenCodeConfigText(exactRoot, {
      packageRoot: fx.packageRoot,
      platform: "linux",
      pluginEntry: "oc-studio",
    });
    expect((parseJsonc(rooted.content) as { plugins: string[] }).plugins).toHaveLength(1);
    const exactUrl = JSON.stringify({ plugins: [packageUrl] });
    const urled = patchOpenCodeConfigText(exactUrl, {
      packageRoot: fx.packageRoot,
      platform: "linux",
      pluginEntry: "oc-studio",
    });
    expect((parseJsonc(urled.content) as { plugins: string[] }).plugins).toHaveLength(1);
  });

  it("reports pluginFound only for exact oc-studio references", () => {
    const fx = makeRepoFixture({ platform: "linux" });
    const configPath = join(fx.workspaceDir, ".opencode", "opencode.json");
    mkdirSync(join(fx.workspaceDir, ".opencode"), { recursive: true });
    writeFileSync(configPath, JSON.stringify({ plugins: ["org/oc-studio"] }), "utf8");
    expect(inspectOpenCodeConfig(fx.deps, "all").pluginFound).toBe(false);

    writeFileSync(
      configPath,
      JSON.stringify({ plugins: [pathToFileURL(fx.packageRoot).href] }),
      "utf8",
    );
    expect(inspectOpenCodeConfig(fx.deps, "all").pluginFound).toBe(true);
  });

  it("requires node MCP entrypoints to exist when existsSync is provided", () => {
    const entry = { type: "local", command: ["node", "/missing/mcp/index.js"] };
    expect(isUsableMcpEntry(entry)).toBe(true);
    expect(isUsableMcpEntry(entry, () => false)).toBe(false);
    expect(isUsableMcpEntry(entry, (candidate) => candidate === "/missing/mcp/index.js")).toBe(true);
    expect(isUsableMcpEntry({ type: "local", command: ["node"] }, () => true)).toBe(false);
    expect(isUsableMcpEntry({ type: "local", command: ["/usr/bin/custom"] }, () => false)).toBe(true);
    expect(isUsableMcpEntry({ type: "remote", url: "https://example.com/mcp" }, () => false)).toBe(true);

    const fx = makeRepoFixture({ platform: "linux" });
    const configPath = join(fx.workspaceDir, ".opencode", "opencode.json");
    mkdirSync(join(fx.workspaceDir, ".opencode"), { recursive: true });
    writeFileSync(
      configPath,
      JSON.stringify({
        plugins: ["oc-studio"],
        mcp: {
          servers: {
            "oc-inkscape": { type: "local", command: ["node", "/missing/index.js"] },
          },
        },
      }),
      "utf8",
    );
    const findings = inspectOpenCodeConfig(fx.deps, "all");
    expect(findings.missingServers).toContain("oc-inkscape");
    expect(findings.missingServers).toContain("oc-pixabay");
  });
});

describe("doctor command and JSONC editing regressions", () => {
  it("asks one consolidated question covering missing/outdated targets and the optional preset", () => {
    const text = buildDoctorCommandText({
      ok: false,
      platform: "linux",
      scope: "all",
      workspaceDir: "/ws",
      items: [
        {
          id: "x",
          target: "oc-studio-models",
          title: "Models",
          status: "missing",
          summary: "Preset not applied.",
          fixable: true,
        },
      ],
      missing: ["oc-studio-models"],
      outdated: [],
      warnings: [],
    });
    expect(text).toContain("ONE consolidated question");
    expect(text).toContain("missing/outdated");
    expect(text).toContain("oc-studio-models");
    expect(text).toContain("explicit-only");
    expect(text).toContain(".opencode/oc-studio.json");
    expect(text).toContain("~/.config/opencode/oc-studio.json");
    expect(text).toContain("repo-update and oc-studio-models");
    expect(text.match(/Then ask/g)).toHaveLength(1);
    expect(text.match(/\bask\b/gi)).toHaveLength(1);
    expect(text).not.toContain("explicitly ask");
    expect(text).not.toContain("Then ask the user ONCE");
  });

  it("preserves comments inside empty JSON arrays when appending items", () => {
    const fx = makeRepoFixture({ platform: "linux" });
    const source = [
      "{",
      '  "plugins": ["oc-studio"],',
      '  "skills": [',
      "    // keep this user comment",
      "  ]",
      "}",
      "",
    ].join("\n");
    const result = patchOpenCodeConfigText(source, {
      packageRoot: fx.packageRoot,
      platform: "linux",
      pluginEntry: "oc-studio",
    });
    expect(result.content).toContain("// keep this user comment");
    const parsed = parseJsonc(result.content) as { skills: string[] };
    expect(Array.isArray(parsed.skills)).toBe(true);
    expect(parsed.skills.length).toBeGreaterThan(0);
    expect(parsed.skills.every((entry) => typeof entry === "string")).toBe(true);
  });
});

describe("doctor audit round 1 regressions", () => {
  it("never reports a missing model or skill file as present after a delete race", async () => {
    const fx = makeRepoFixture({ existsSync: () => true });
    expect(
      inspectWhisperModelFile(fx.deps, join(fx.root, "deleted.bin"), { minBytes: 1 }),
    ).toEqual({ exists: false, valid: false });
    expect((await probeMakeMyClipSkills(fx.deps)).status).toBe("missing");
  });

  it("skips downloading ggml-small.bin when a valid env-override model already exists", async () => {
    for (const key of ["MAKEMYCLIP_WHISPER_MODEL", "WHISPER_MODEL_PATH"] as const) {
      const fx = makeRepoFixture();
      const override = join(fx.homeDir, "custom-model.bin");
      writeFileSync(override, "");
      truncateSync(override, WHISPER_MODEL_OVERRIDE_MIN_BYTES);
      let fetchCalls = 0;
      const deps = {
        ...fx.deps,
        env: { ...fx.deps.env, [key]: override },
        fetchImpl: (async () => {
          fetchCalls += 1;
          return new Response(null, { status: 500 });
        }) as typeof fetch,
      };
      const result = await applyWhisperModelInstall(deps);
      expect(result).toMatchObject({ target: "whisper-model", status: "already_ok" });
      expect(result.message).toContain(override);
      expect(fetchCalls).toBe(0);
    }
  });

  it("gates makemyclip-skills consistently across probeEnvironment and runDoctor", async () => {
    const unsupported = makeRepoFixture();
    const report = await runDoctor(unsupported.deps, { scope: "all" });
    const env = await probeEnvironment(unsupported.deps, "all");
    expect(report.items.find((item) => item.target === "makemyclip")?.status).toBe("unsupported");
    expect(report.items.some((item) => item.target === "makemyclip-skills")).toBe(false);
    expect(env.some((item) => item.target === "makemyclip-skills")).toBe(false);
    expect(env.some((item) => item.target === "makemyclip")).toBe(true);

    const supported = makeRepoFixture({
      exec: async (file, args) =>
        args[0] === "--version"
          ? execResult(file, args, { stdout: "v24.0.0" })
          : failExec(file, args),
    });
    const nodePath = join(supported.binDir, "node");
    writeFileSync(nodePath, "#!/bin/sh\n", { mode: 0o755 });
    supported.deps.existsSync = (candidate) =>
      candidate === nodePath || (candidate.startsWith(supported.root) && fsExistsSync(candidate));
    const supportedReport = await runDoctor(supported.deps, { scope: "all" });
    expect(supportedReport.items.find((item) => item.target === "makemyclip")?.status).toBe("missing");
    expect(supportedReport.items.some((item) => item.target === "makemyclip-skills")).toBe(true);
    const supportedEnv = await probeEnvironment(supported.deps, "all");
    expect(supportedEnv.some((item) => item.target === "makemyclip-skills")).toBe(true);
  });
});
