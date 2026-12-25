import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import {
  applyOpenCodeConfigPatch,
  defaultMcpCommand,
  existingMcpSkillDirs,
  isOcStudioPluginReference,
  mcpsRootOf,
  parseJsonc,
  patchOpenCodeConfigText,
  stripJsonc,
  writeFileAtomicSync,
} from "../src/doctor/doctor-config-patch.js";
import { resolveBundledPykritaDir } from "../src/doctor/doctor-krita-bridge.js";
import { inspectOpenCodeConfig } from "../src/doctor/doctor-opencode-config.js";
import { createDoctorDeps } from "../src/doctor/doctor-types.js";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function makeRepoFixture(): { root: string; packageRoot: string } {
  const root = makeTempDir("oc-doctor-patch-");
  const packageRoot = join(root, "packages", "oc-studio");
  mkdirSync(packageRoot, { recursive: true });
  for (const name of ["oc-inkscape", "oc-gimp", "oc-krita", "oc-pixabay"]) {
    mkdirSync(join(root, "mcps", name, "skills"), { recursive: true });
  }
  return { root, packageRoot };
}

function makeNpmPackageFixture(): { root: string; packageRoot: string } {
  const root = makeTempDir("oc-doctor-npm-");
  const packageRoot = join(root, "node_modules", "oc-studio");
  for (const name of ["oc-inkscape", "oc-gimp", "oc-krita", "oc-pixabay"]) {
    mkdirSync(join(packageRoot, "mcps", name, "dist"), { recursive: true });
    writeFileSync(join(packageRoot, "mcps", name, "dist", "index.js"), "// npm fixture\n");
    mkdirSync(join(packageRoot, "mcps", name, "skills"), { recursive: true });
  }
  const pykrita = join(packageRoot, "mcps", "oc-krita", "pykrita");
  mkdirSync(join(pykrita, "oc_krita_bridge"), { recursive: true });
  writeFileSync(join(pykrita, "oc_krita_bridge.desktop"), "[Desktop Entry]\n");
  writeFileSync(join(pykrita, "oc_krita_bridge", "__init__.py"), "");
  return { root, packageRoot };
}

function writeJsonc(path: string, content: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content, "utf8");
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

function listTree(root: string): string[] {
  const entries: string[] = [];
  for (const name of readdirSync(root, { withFileTypes: true })) {
    const full = join(root, name.name);
    entries.push(full);
    if (name.isDirectory()) entries.push(...listTree(full));
  }
  return entries;
}

describe("JSONC parsing and comment-preserving patching", () => {
  it("strips comments and trailing commas without touching strings", () => {
    const source = [
      "{",
      "  // line comment",
      '  "url": "https://example.test/a//b",',
      '  "literal": "/* not a comment */",',
      "  /* block",
      "     comment */",
      '  "list": [1, 2,],',
      "}",
    ].join("\n");
    const parsed = parseJsonc(source) as Record<string, unknown>;
    expect(parsed.url).toBe("https://example.test/a//b");
    expect(parsed.literal).toBe("/* not a comment */");
    expect(parsed.list).toEqual([1, 2]);
    expect(stripJsonc(source)).not.toContain("line comment");
    expect(stripJsonc(source)).toContain("https://example.test/a//b");
  });

  it("merges plugins, mcp.servers, and skills while preserving comments and user entries", () => {
    const { root, packageRoot } = makeRepoFixture();
    const source = `{
  // top comment
  "$schema": "https://opencode.ai/config.json",
  "plugins": ["other-plugin"], // plugins comment
  "custom": { "keep": true },
  "mcp": {
    "servers": {
      // keep user server
      "my-server": { "type": "remote", "url": "https://example.test/mcp" },
      "oc-inkscape": {
        "type": "local",
        "command": ["custom/inkscape"],
        "enabled": true,
      },
      "oc-gimp": {
        "type": "local",
        "command": ["custom/gimp"],
        "disabled": true,
        "enabled": true,
      },
    },
  },
  "skills": ["C:\\\\custom\\\\skills"],
}
`;
    const warns: string[] = [];
    const result = patchOpenCodeConfigText(source, {
      packageRoot,
      platform: "linux",
      pluginEntry: "oc-studio",
    });
    warns.push(...result.warnings);
    expect(result.changed).toBe(true);
    expect(result.warnings).toEqual([]);
    expect(result.content).toContain("// top comment");
    expect(result.content).toContain("// plugins comment");
    expect(result.content).toContain("// keep user server");
    expect(result.content).not.toContain('"enabled"');
    const parsed = parseJsonc(result.content) as {
      custom: { keep: boolean };
      plugins: string[];
      skills: string[];
      mcp: { servers: Record<string, Record<string, unknown>> };
    };
    expect(parsed.custom).toEqual({ keep: true });
    expect(parsed.plugins).toEqual(["other-plugin", "oc-studio"]);
    expect(parsed.mcp.servers["my-server"]).toEqual({
      type: "remote",
      url: "https://example.test/mcp",
    });
    expect(parsed.mcp.servers["oc-inkscape"]).toEqual({
      type: "local",
      command: ["custom/inkscape"],
    });
    expect(parsed.mcp.servers["oc-gimp"]).toEqual({
      type: "local",
      command: ["custom/gimp"],
      disabled: true,
    });
    expect(parsed.mcp.servers["oc-krita"]).toEqual({
      type: "local",
      command: ["node", join(root, "mcps", "oc-krita", "dist", "index.js").replace(/\\/g, "/")],
      protocol: "legacy",
    });
    expect(parsed.mcp.servers["oc-pixabay"]).toEqual({
      type: "local",
      command: ["node", join(root, "mcps", "oc-pixabay", "dist", "index.js").replace(/\\/g, "/")],
      protocol: "legacy",
    });
    expect(parsed.skills).toContain("C:\\custom\\skills");
    for (const server of ["oc-inkscape", "oc-gimp", "oc-krita", "oc-pixabay"]) {
      expect(parsed.skills).toContain(join(root, "mcps", server, "skills").replace(/\\/g, "/"));
    }
    const again = patchOpenCodeConfigText(result.content, {
      packageRoot,
      platform: "linux",
      pluginEntry: "oc-studio",
    });
    expect(again.changed).toBe(false);
    expect(again.content).toBe(result.content);
  });

  it("translates legacy enabled:false to disabled:true only for oc-studio servers", () => {
    const { packageRoot } = makeRepoFixture();
    const source = JSON.stringify(
      {
        plugins: ["oc-studio"],
        mcp: {
          servers: {
            "oc-krita": { type: "local", command: ["custom"], enabled: false },
            "oc-pixabay": { type: "local", command: ["custom-pixabay"], enabled: false },
            "someone-else": { type: "local", command: ["x"], enabled: true },
          },
        },
      },
      null,
      2,
    );
    const result = patchOpenCodeConfigText(source, {
      packageRoot,
      platform: "linux",
      pluginEntry: "oc-studio",
    });
    const parsed = parseJsonc(result.content) as {
      mcp: { servers: Record<string, Record<string, unknown>> };
    };
    expect(parsed.mcp.servers["oc-krita"]).toEqual({
      type: "local",
      command: ["custom"],
      disabled: true,
    });
    expect(parsed.mcp.servers["oc-pixabay"]).toEqual({
      type: "local",
      command: ["custom-pixabay"],
      disabled: true,
    });
    expect(parsed.mcp.servers["someone-else"]).toEqual({
      type: "local",
      command: ["x"],
      enabled: true,
    });
  });

  it("flags legacy V1 enabled:true and missing entries via inspectOpenCodeConfig", () => {
    const { root, packageRoot } = makeRepoFixture();
    const homeDir = makeTempDir("oc-doctor-home-");
    const workspaceDir = makeTempDir("oc-doctor-ws-");
    const entryScript = join(workspaceDir, "mcp-entry.js");
    writeFileSync(entryScript, "// entry\n", "utf8");
    writeJsonc(
      join(workspaceDir, ".opencode", "opencode.json"),
      JSON.stringify(
        {
          plugins: ["oc-studio"],
          mcp: {
            servers: {
              "oc-inkscape": {
                type: "local",
                command: ["node", entryScript],
                enabled: true,
              },
            },
          },
          skills: [],
        },
        null,
        2,
      ),
    );
    const deps = createDoctorDeps({
      platform: "linux",
      env: {},
      homeDir,
      workspaceDir,
      packageRoot,
    });
    const findings = inspectOpenCodeConfig(deps, "all");
    expect(findings.pluginFound).toBe(true);
    expect(findings.legacyEnabled).toEqual([
      { server: "oc-inkscape", file: join(workspaceDir, ".opencode", "opencode.json") },
    ]);
    expect(findings.missingServers).toEqual(["oc-gimp", "oc-krita", "oc-pixabay"]);
    expect(findings.missingSkills.length).toBe(4);
    expect(findings.ok).toBe(false);
    expect(root).toContain("oc-doctor-patch-");
  });

  it("migrates legacy top-level mcp.<server> entries into V2 mcp.servers", () => {
    const { packageRoot } = makeRepoFixture();
    const source = JSON.stringify(
      {
        plugins: ["oc-studio"],
        mcp: {
          "oc-inkscape": { type: "local", command: ["legacy-wrapper"], enabled: true },
          "oc-pixabay": { type: "local", command: ["legacy-pixabay"], enabled: true },
          "unrelated": { type: "local", command: ["keep-me"] },
        },
      },
      null,
      2,
    );
    const result = patchOpenCodeConfigText(source, { packageRoot, platform: "linux", pluginEntry: "oc-studio" });
    const parsed = parseJsonc(result.content) as {
      mcp: Record<string, unknown> & { servers: Record<string, Record<string, unknown>> };
    };
    expect(parsed.mcp["oc-inkscape"]).toBeUndefined();
    expect(parsed.mcp["oc-pixabay"]).toBeUndefined();
    expect(parsed.mcp["unrelated"]).toEqual({ type: "local", command: ["keep-me"] });
    expect(parsed.mcp.servers["oc-inkscape"]).toEqual({
      type: "local",
      command: ["legacy-wrapper"],
    });
    expect(parsed.mcp.servers["oc-pixabay"]).toEqual({
      type: "local",
      command: ["legacy-pixabay"],
    });
    expect(parsed.mcp.servers["oc-gimp"]?.type).toBe("local");
    expect(parsed.mcp.servers["oc-krita"]?.type).toBe("local");
  });

  it("does not overwrite disabled:true or user-customized commands", () => {
    const { packageRoot } = makeRepoFixture();
    const source = JSON.stringify(
      {
        plugins: ["oc-studio"],
        mcp: {
          servers: {
            "oc-inkscape": { type: "local", command: ["my-wrapper"], disabled: true },
          },
        },
      },
      null,
      2,
    );
    const result = patchOpenCodeConfigText(source, {
      packageRoot,
      platform: "linux",
    });
    const parsed = parseJsonc(result.content) as {
      mcp: { servers: Record<string, Record<string, unknown>> };
    };
    expect(parsed.mcp.servers["oc-inkscape"]).toEqual({
      type: "local",
      command: ["my-wrapper"],
      disabled: true,
    });
  });
});

describe("dual-layout MCP and plugin resolution", () => {
  it("resolves single-package npm layout MCP commands, skills, pykrita, and plugin entry", () => {
    const { root, packageRoot } = makeNpmPackageFixture();
    expect(existsSync(join(root, "mcps"))).toBe(false);
    expect(mcpsRootOf(packageRoot, existsSync, process.platform)).toBe(join(packageRoot, "mcps"));
    for (const server of ["oc-inkscape", "oc-gimp", "oc-krita", "oc-pixabay"] as const) {
      expect(defaultMcpCommand(packageRoot, server, process.platform, existsSync)).toBe(
        join(packageRoot, "mcps", server, "dist", "index.js").replace(/\\/g, "/"),
      );
    }
    expect(existingMcpSkillDirs(packageRoot, existsSync, process.platform)).toEqual(
      ["oc-inkscape", "oc-gimp", "oc-krita", "oc-pixabay"].map((server) =>
        join(packageRoot, "mcps", server, "skills").replace(/\\/g, "/"),
      ),
    );
    expect(
      resolveBundledPykritaDir(packageRoot, "/workspace", process.platform, existsSync),
    ).toBe(join(packageRoot, "mcps", "oc-krita", "pykrita"));

    const result = patchOpenCodeConfigText("{}", {
      packageRoot,
      platform: process.platform,
      existsSync,
    });
    const parsed = parseJsonc(result.content) as {
      plugins: string[];
      mcp: { servers: Record<string, { command: string[] }> };
      skills: string[];
    };
    expect(parsed.plugins).toEqual(["oc-studio"]);
    for (const server of ["oc-inkscape", "oc-gimp", "oc-krita", "oc-pixabay"]) {
      expect(parsed.mcp.servers[server]?.command).toEqual([
        "node",
        join(packageRoot, "mcps", server, "dist", "index.js").replace(/\\/g, "/"),
      ]);
      expect(parsed.skills).toContain(
        join(packageRoot, "mcps", server, "skills").replace(/\\/g, "/"),
      );
    }
  });

  it("matches oc-studio package references while rejecting lookalikes", () => {
    const { packageRoot } = makeNpmPackageFixture();
    const platform = process.platform;
    const fileUrl = pathToFileURL(packageRoot).href.replace(/\\/g, "/");
    for (const value of [
      "oc-studio",
      "oc-studio@latest",
      "oc-studio@0.1.0",
      packageRoot,
      fileUrl,
    ]) {
      expect(isOcStudioPluginReference(value, packageRoot, platform)).toBe(true);
    }
    expect(isOcStudioPluginReference("oc-studio-other", packageRoot, platform)).toBe(false);
  });

  it("keeps git monorepo layout resolving repoRoot/mcps and file URL plugin entry", () => {
    const { root, packageRoot } = makeRepoFixture();
    const platform = process.platform;
    expect(mcpsRootOf(packageRoot, existsSync, platform)).toBe(join(root, "mcps"));
    expect(defaultMcpCommand(packageRoot, "oc-krita", platform, existsSync)).toBe(
      join(root, "mcps", "oc-krita", "dist", "index.js").replace(/\\/g, "/"),
    );
    expect(existingMcpSkillDirs(packageRoot, existsSync, platform)).toEqual(
      ["oc-inkscape", "oc-gimp", "oc-krita", "oc-pixabay"].map((server) =>
        join(root, "mcps", server, "skills").replace(/\\/g, "/"),
      ),
    );
    const result = patchOpenCodeConfigText("{}", {
      packageRoot,
      platform,
      existsSync,
    });
    const parsed = parseJsonc(result.content) as {
      plugins: string[];
      mcp: { servers: Record<string, { command: string[] }> };
      skills: string[];
    };
    const packageUrl = pathToFileURL(packageRoot).href.replace(/\\/g, "/");
    expect(parsed.plugins).toEqual([packageUrl]);
    expect(isOcStudioPluginReference(packageUrl, packageRoot, platform)).toBe(true);
    for (const server of ["oc-inkscape", "oc-gimp", "oc-krita", "oc-pixabay"]) {
      expect(parsed.mcp.servers[server]?.command).toEqual([
        "node",
        join(root, "mcps", server, "dist", "index.js").replace(/\\/g, "/"),
      ]);
      expect(parsed.skills).toContain(join(root, "mcps", server, "skills").replace(/\\/g, "/"));
    }
  });
});

describe("atomic config writes", () => {
  it("creates a missing config with V2 mcp.servers and leaves no backup or temp files", () => {
    const { root, packageRoot } = makeRepoFixture();
    const configPath = join(makeTempDir("oc-doctor-write-"), ".opencode", "opencode.json");
    const result = applyOpenCodeConfigPatch({ path: configPath, packageRoot, platform: "linux" });
    expect(result.changed).toBe(true);
    expect(existsSync(configPath)).toBe(true);
    const entries = readdirSync(dirname(configPath));
    expect(entries).toEqual(["opencode.json"]);
    expect(entries.some((name) => name.startsWith(".bak") || name.endsWith(".tmp"))).toBe(false);
    const parsed = parseJsonc(readFileSync(configPath, "utf8")) as {
      plugins: string[];
      mcp: { servers: Record<string, { type: string; command: string[] }> };
      skills: string[];
    };
    expect(parsed.plugins).toHaveLength(1);
    expect(parsed.plugins[0]).toContain("oc-studio");
    for (const server of ["oc-inkscape", "oc-gimp", "oc-krita", "oc-pixabay"]) {
      expect(parsed.mcp.servers[server]?.type).toBe("local");
      const expectedCommand = join(root, "mcps", server, "dist", "index.js").replace(/\\/g, "/");
      expect(parsed.mcp.servers[server]?.command).toEqual(["node", expectedCommand]);
      expect(parsed.mcp.servers[server]?.command[1]).not.toContain("\\");
      expect(parsed.skills).toContain(join(root, "mcps", server, "skills").replace(/\\/g, "/"));
    }
    expect(parsed.mcp).not.toHaveProperty("oc-inkscape");
    expect(parsed.mcp).not.toHaveProperty("oc-pixabay");
  });

  it("preserves symlinked dotfiles by writing to their resolved target", () => {
    const root = makeTempDir("oc-doctor-symlink-");
    const dotfiles = join(root, "dotfiles");
    mkdirSync(dotfiles, { recursive: true });
    const target = join(dotfiles, "opencode.json");
    writeFileSync(target, "{}\n", "utf8");
    const link = join(root, ".opencode", "opencode.json");
    mkdirSync(dirname(link), { recursive: true });
    symlinkSync(target, link);
    writeFileAtomicSync(link, '{"updated":true}\n');
    expect(lstatSync(link).isSymbolicLink()).toBe(true);
    expect(readFileSync(target, "utf8")).toBe('{"updated":true}\n');
  });

  it("flags stale MakeMyClip env paths and preserves valid custom paths during patching", () => {
    const { packageRoot } = makeRepoFixture();
    const workspaceDir = makeTempDir("oc-doctor-env-ws-");
    const homeDir = makeTempDir("oc-doctor-env-home-");
    const validFfmpeg = join(homeDir, "custom-ffmpeg");
    const staleWhisper = join(homeDir, "deleted-whisper");
    const validModel = join(homeDir, "custom-model.bin");
    const expectedModel = join(homeDir, "expected-model.bin");
    writeFileSync(validFfmpeg, "");
    writeFileSync(validModel, "");
    writeFileSync(expectedModel, "");
    const configPath = join(workspaceDir, ".opencode", "opencode.json");
    const base = parseJsonc(
      patchOpenCodeConfigText(JSON.stringify({ plugins: ["oc-studio"] }), { packageRoot, platform: "linux" }).content,
    ) as { mcp: { servers: Record<string, unknown> }; skills: string[] };
    base.mcp.servers["makemyclip-editor"] = {
      type: "local",
      command: ["clip", "mcp"],
      env: {
        MAKEMYCLIP_FFMPEG_PATH: validFfmpeg,
        MAKEMYCLIP_WHISPER_PATH: staleWhisper,
        MAKEMYCLIP_WHISPER_MODEL: validModel,
        MAKEMYCLIP_WORKSPACE: workspaceDir,
      },
    };
    writeJsonc(configPath, JSON.stringify(base, null, 2));
    const deps = createDoctorDeps({
      platform: "linux",
      env: { HOME: homeDir },
      homeDir,
      workspaceDir,
      packageRoot,
    });
    const makeMyClip = {
      ffmpegPath: join(homeDir, "expected-ffmpeg"),
      whisperPath: join(homeDir, "expected-whisper"),
      whisperModelPath: expectedModel,
      workspaceDir,
    };
    const findings = inspectOpenCodeConfig(deps, "project", { makeMyClipInstalled: true, makeMyClip });
    expect(findings.makeMyClipEnvIssues).toEqual([expect.stringContaining("MAKEMYCLIP_WHISPER_PATH")]);
    const patched = patchOpenCodeConfigText(readFileSync(configPath, "utf8"), {
      packageRoot,
      platform: "linux",
      makeMyClip,
    });
    const env = (parseJsonc(patched.content) as {
      mcp: { servers: { "makemyclip-editor": { env: Record<string, string> } } };
    }).mcp.servers["makemyclip-editor"].env;
    expect(env.MAKEMYCLIP_FFMPEG_PATH).toBe(validFfmpeg);
    expect(env.MAKEMYCLIP_WHISPER_PATH).toBe(join(homeDir, "expected-whisper"));
    expect(env.MAKEMYCLIP_WHISPER_MODEL).toBe(validModel);
    expect(env.MAKEMYCLIP_WORKSPACE).toBe(workspaceDir);
  });

  it("cleans up the temp file when atomic rename fails and never creates .bak files", () => {
    const parent = makeTempDir("oc-doctor-atomic-");
    const target = join(parent, "config.json");
    mkdirSync(join(target, "child"), { recursive: true });
    expect(() => writeFileAtomicSync(target, "{}\n")).toThrow();
    const entries = readdirSync(parent);
    expect(entries).toEqual(["config.json"]);
    expect(listTree(parent).some((entry) => entry.includes(".tmp") || entry.includes(".bak"))).toBe(false);
  });
});
