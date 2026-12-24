import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { buildDoctorCommandText } from "../src/doctor/doctor-command.js";
import {
  isOcMediaPluginReference,
  isUsableMcpEntry,
  parseJsonc,
  patchOpenCodeConfigText,
} from "../src/doctor/doctor-config-patch.js";
import { inspectOpenCodeConfig } from "../src/doctor/doctor-opencode-config.js";
import { cleanupTempDirs, makeRepoFixture } from "./doctor-fixtures.js";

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

  it("matches only exact oc-media plugin references and the package file URL", () => {
    const fx = makeRepoFixture({ platform: "linux" });
    const packageUrl = pathToFileURL(fx.packageRoot).href;
    expect(isOcMediaPluginReference("oc-media", fx.packageRoot, "linux")).toBe(true);
    expect(isOcMediaPluginReference(fx.packageRoot, fx.packageRoot, "linux")).toBe(true);
    expect(isOcMediaPluginReference(fx.packageRoot.replace(/\//g, "\\"), fx.packageRoot, "linux")).toBe(
      true,
    );
    expect(isOcMediaPluginReference(packageUrl, fx.packageRoot, "linux")).toBe(true);
    expect(isOcMediaPluginReference("org/oc-media", fx.packageRoot, "linux")).toBe(false);
    expect(isOcMediaPluginReference("my-packages/oc-media", fx.packageRoot, "linux")).toBe(false);
    expect(isOcMediaPluginReference("file:///other/packages/oc-media", fx.packageRoot, "linux")).toBe(
      false,
    );

    const loose = '{"plugins":["org/oc-media"]}\n';
    const patched = patchOpenCodeConfigText(loose, {
      packageRoot: fx.packageRoot,
      platform: "linux",
      pluginEntry: "oc-media",
    });
    expect((parseJsonc(patched.content) as { plugins: string[] }).plugins).toEqual([
      "org/oc-media",
      "oc-media",
    ]);
    const exactRoot = JSON.stringify({ plugins: [fx.packageRoot] });
    const rooted = patchOpenCodeConfigText(exactRoot, {
      packageRoot: fx.packageRoot,
      platform: "linux",
      pluginEntry: "oc-media",
    });
    expect((parseJsonc(rooted.content) as { plugins: string[] }).plugins).toHaveLength(1);
    const exactUrl = JSON.stringify({ plugins: [packageUrl] });
    const urled = patchOpenCodeConfigText(exactUrl, {
      packageRoot: fx.packageRoot,
      platform: "linux",
      pluginEntry: "oc-media",
    });
    expect((parseJsonc(urled.content) as { plugins: string[] }).plugins).toHaveLength(1);
  });

  it("reports pluginFound only for exact oc-media references", () => {
    const fx = makeRepoFixture({ platform: "linux" });
    const configPath = join(fx.workspaceDir, ".opencode", "opencode.json");
    mkdirSync(join(fx.workspaceDir, ".opencode"), { recursive: true });
    writeFileSync(configPath, JSON.stringify({ plugins: ["org/oc-media"] }), "utf8");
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
        plugins: ["oc-media"],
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
          target: "oc-media-models",
          title: "Models",
          status: "missing",
          summary: "Preset not applied.",
          fixable: true,
        },
      ],
      missing: ["oc-media-models"],
      outdated: [],
      warnings: [],
    });
    expect(text).toContain("ONE consolidated question");
    expect(text).toContain("missing/outdated");
    expect(text).toContain("oc-media-models");
    expect(text).toContain("explicit-only");
    expect(text).toContain(".opencode/oc-media.json");
    expect(text).toContain("~/.config/opencode/oc-media.json");
    expect(text).toContain("repo-update and oc-media-models");
    expect(text.match(/Then ask/g)).toHaveLength(1);
    expect(text.match(/\bask\b/gi)).toHaveLength(1);
    expect(text).not.toContain("explicitly ask");
    expect(text).not.toContain("Then ask the user ONCE");
  });

  it("preserves comments inside empty JSON arrays when appending items", () => {
    const fx = makeRepoFixture({ platform: "linux" });
    const source = [
      "{",
      '  "plugins": ["oc-media"],',
      '  "skills": [',
      "    // keep this user comment",
      "  ]",
      "}",
      "",
    ].join("\n");
    const result = patchOpenCodeConfigText(source, {
      packageRoot: fx.packageRoot,
      platform: "linux",
      pluginEntry: "oc-media",
    });
    expect(result.content).toContain("// keep this user comment");
    const parsed = parseJsonc(result.content) as { skills: string[] };
    expect(Array.isArray(parsed.skills)).toBe(true);
    expect(parsed.skills.length).toBeGreaterThan(0);
    expect(parsed.skills.every((entry) => typeof entry === "string")).toBe(true);
  });
});
