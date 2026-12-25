import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  defaultMcpCommand,
  existingMcpSkillDirs,
  isOcStudioPluginReference,
  parseJsonc,
  patchOpenCodeConfigText,
} from "../src/doctor/doctor-config-patch.js";
import { inspectOpenCodeConfig } from "../src/doctor/doctor-opencode-config.js";
import { registerDoctorCommand } from "../src/doctor/doctor-command.js";
import { applyDoctor } from "../src/doctor/doctor-installers.js";
import { installKritaBridge, probeKritaBridge, resolveBundledPykritaDir, resolveKritaBridgePaths, setPluginEnabledInRc } from "../src/doctor/doctor-krita-bridge.js";
import { buildWindowsShimInvocation, findOnPath, runCapture, scrubSecretEnv } from "../src/doctor/doctor-proc.js";
import {
  HYPERFRAMES_ALLOWED_SKILLS,
  HYPERFRAMES_CORE_SKILLS,
  isSupportedNodeVersion,
  probeFfmpeg,
  probeGimp,
  probeHyperframes,
  probeHyperframesSkills,
  probeInkscape,
  probeKrita,
  probeNode,
} from "../src/doctor/doctor-probes-apps.js";
import { normalizeMcpEntries, probeOpenCodeMcp } from "../src/doctor/doctor-probes-env.js";
import { OC_DOCTOR_APPLY_TOOL_NAME, OC_DOCTOR_TOOL_NAME, registerDoctorTools } from "../src/doctor/doctor-tools.js";
import type { DoctorToolContextLike, DoctorToolDefinitionLike } from "../src/doctor/doctor-tools.js";
import { createDoctorDeps } from "../src/doctor/doctor-types.js";
import type { DoctorDeps, DoctorExecResult, DoctorReport } from "../src/doctor/doctor-types.js";
import {
  cleanupTempDirs,
  execFail,
  execResult,
  failExec,
  listTree,
  makeRepoFixture,
  makeTempDir,
} from "./doctor-fixtures.js";

afterEach(cleanupTempDirs);

describe("doctor subprocess safety", () => {
  it("scrubs secret env vars, caps tails, supports timeout/abort, and validates Windows shims", async () => {
    const scrubbed = scrubSecretEnv({
      PATH: "/bin",
      HOME: "/h",
      GITHUB_TOKEN: "ghp_x",
      OPENAI_API_KEY: "sk_x",
      DB_PASSWORD: "pw",
      SSH_AUTH_SOCK: "/sock",
      SESSION_ID: "s",
      DATABASE_URL: "postgres://x",
      REDIS_URL: "redis://x",
      AWS_SECRET_ACCESS_KEY: "secret",
      NORMAL: "keep",
    });
    expect(scrubbed).toEqual({ PATH: "/bin", HOME: "/h", NORMAL: "keep" });

    const shim = buildWindowsShimInvocation(
      "C:\\Program Files\\nodejs\\npm.cmd",
      ["install", "-g", "hyperframes@latest"],
      { ComSpec: "C:\\Windows\\System32\\cmd.exe" },
    );
    expect(shim.file).toBe("C:\\Windows\\System32\\cmd.exe");
    expect(shim.args.slice(0, 3)).toEqual(["/d", "/s", "/c"]);
    expect(shim.args[3]).toContain("\"C:\\Program Files\\nodejs\\npm.cmd\"");
    expect(shim.windowsVerbatimArguments).toBe(true);
    for (const bad of ["a&b", "a|b", "a<b", "a>b", "a^b", "a%b", "a\"b", "a\nb"]) {
      expect(() => buildWindowsShimInvocation("npm.cmd", [bad])).toThrow(/Unsafe Windows shim argument/);
    }

    const scrubbedOutput = await runCapture(
      process.execPath,
      ["-e", "console.log(process.env.TEST_TOKEN ?? 'scrubbed')"],
      { env: { ...process.env, TEST_TOKEN: "super-secret" }, timeoutMs: 5_000 },
    );
    expect(scrubbedOutput.ok).toBe(true);
    expect(scrubbedOutput.stdout.trim()).toBe("scrubbed");
    expect(scrubbedOutput.stdout).not.toContain("super-secret");
    const capped = await runCapture(
      process.execPath,
      ["-e", "console.log('x'.repeat(5000) + 'END')"],
      { timeoutMs: 5_000 },
    );
    expect(capped.ok).toBe(true);
    expect(capped.truncated).toBe(true);
    expect(capped.stdout.length).toBeLessThanOrEqual(4096);
    expect(capped.stdout.trimEnd().endsWith("END")).toBe(true);

    const timedOut = await runCapture(process.execPath, ["-e", "setTimeout(() => {}, 5000)"], {
      timeoutMs: 100,
    });
    expect(timedOut.timedOut).toBe(true);
    expect(timedOut.ok).toBe(false);

    const controller = new AbortController();
    controller.abort();
    const aborted = await runCapture(process.execPath, ["-e", "console.log('no')"], {
      signal: controller.signal,
    });
    expect(aborted.aborted).toBe(true);
    expect(aborted.ok).toBe(false);
  });

  it("finds executables using refreshed Windows registry PATH entries", async () => {
    const queried: string[][] = [];
    const seen = new Set(["c:\\tools\\bin\\ffmpeg.exe"]);
    const exec = async (file: string, args: string[]): Promise<DoctorExecResult> => {
      queried.push(args);
      if (args[0] === "query" && args.includes("/v") && args.includes("Path")) {
        return execResult(file, args, {
          stdout: "HKEY_CURRENT_USER\\Environment\n    Path    REG_EXPAND_SZ    C:\\Tools\\bin;%LOCALAPPDATA%\\bin\n",
        });
      }
      return execFail(file, args);
    };
    const found = await findOnPath("ffmpeg", {
      platform: "win32",
      env: {
        PATH: "C:\\Windows",
        SystemRoot: "C:\\Windows",
        LOCALAPPDATA: "C:\\Users\\Alice\\AppData\\Local",
      },
      existsSync: (candidate) => seen.has(candidate.toLowerCase()),
      exec,
    });
    expect(found?.toLowerCase()).toBe("c:\\tools\\bin\\ffmpeg.exe");
    expect(queried.some((args) => args.includes("HKCU\\Environment"))).toBe(true);
  });
});

describe("application probes", () => {
  it("detects Windows apps via known paths, WinGet links, PATH refresh, and Uninstall keys", async () => {
    const winEnv = {
      ProgramFiles: "C:\\Program Files",
      "ProgramFiles(x86)": "C:\\Program Files (x86)",
      LOCALAPPDATA: "C:\\Users\\Alice\\AppData\\Local",
      APPDATA: "C:\\Users\\Alice\\AppData\\Roaming",
      USERPROFILE: "C:\\Users\\Alice",
      SystemRoot: "C:\\Windows",
      PATH: "C:\\Windows",
      PATHEXT: ".com;.exe;.cmd",
      ComSpec: "C:\\Windows\\System32\\cmd.exe",
    };
    const files = new Set([
      "C:\\RegistryApps\\Inkscape\\bin\\inkscape.com",
      "C:\\Program Files\\GIMP 3\\bin\\gimp-console-3.0.exe",
      "C:\\Apps\\Krita\\bin\\krita.exe",
      "C:\\Users\\Alice\\AppData\\Local\\Microsoft\\WinGet\\Links\\ffmpeg.exe",
      "C:\\Users\\Alice\\AppData\\Local\\Microsoft\\WinGet\\Links\\ffprobe.exe",
      "C:\\Users\\Alice\\AppData\\Local\\Programs\\nodejs\\node.exe",
      "C:\\Users\\Alice\\AppData\\Roaming\\npm\\hyperframes.cmd",
    ]);
    const exec = async (file: string, args: string[]): Promise<DoctorExecResult> => {
      if (args[0] === "query" && args.includes("/v") && args.includes("Path")) {
        return execResult(file, args, {
          stdout: "HKCU\\Environment\n    Path    REG_EXPAND_SZ    C:\\RegistryApps\\Inkscape\\bin\n",
        });
      }
      if (args[0] === "query" && args.includes("/f")) {
        const pattern = args[args.indexOf("/f") + 1];
        if (pattern === "Krita") {
          return execResult(file, args, {
            stdout: "HKEY_LOCAL_MACHINE\\Software\\Krita\n    InstallLocation    REG_SZ    C:\\Apps\\Krita\n",
          });
        }
        return execResult(file, args, { stdout: "" });
      }
      if (args[0] === "-version") {
        const lower = file.toLowerCase();
        if (lower.includes("ffprobe")) return execResult(file, args, { stdout: "ffprobe version 7.1.1" });
        if (lower.includes("ffmpeg")) return execResult(file, args, { stdout: "ffmpeg version 7.1.1 Copyright (c) 2000-2024" });
      }
      if (args[0] === "--version") {
        const lower = file.toLowerCase();
        const versions: Array<[string, string]> = [
          ["inkscape", "Inkscape 1.4.2 (dcaf3da3, 2024-11-17)"],
          ["gimp", "GNU Image Manipulation Program version 3.0.4"],
          ["krita", "Krita 5.2.9"],
          ["node", "v22.19.0"],
          ["hyperframes", "hyperframes 1.2.3"],
        ];
        const match = versions.find(([needle]) => lower.includes(needle));
        if (match) return execResult(file, args, { stdout: match[1] });
      }
      return execFail(file, args);
    };
    const deps = makeRepoFixture({
      platform: "win32",
      env: winEnv,
      existsSync: (candidate) => files.has(candidate),
      exec,
      readDir: () => [],
      readText: () => undefined,
    }).deps;

    expect((await probeInkscape(deps)).status).toBe("ok");
    expect((await probeInkscape(deps)).path).toBe("C:\\RegistryApps\\Inkscape\\bin\\inkscape.com");
    expect((await probeGimp(deps)).status).toBe("ok");
    const krita = await probeKrita(deps);
    expect(krita.status).toBe("ok");
    expect(krita.path).toBe("C:\\Apps\\Krita\\bin\\krita.exe");
    const ffmpeg = await probeFfmpeg(deps);
    expect(ffmpeg.status).toBe("ok");
    expect(ffmpeg.summary).toContain("7.1.1");
    const node = await probeNode(deps);
    expect(node.status).toBe("ok");
    expect(node.version).toBe("22.19.0");
    const hyperframes = await probeHyperframes(deps);
    expect(hyperframes.status).toBe("ok");
    expect(hyperframes.version).toBe("1.2.3");
  });

  function linuxBinaryDeps(files: Record<string, string>): DoctorDeps {
    return makeRepoFixture({
      env: { PATH: "" },
      existsSync: (candidate) => Object.prototype.hasOwnProperty.call(files, candidate),
      exec: async (file, args) =>
        args[0] === "--version" && files[file]
          ? execResult(file, args, { stdout: files[file] })
          : execFail(file, args),
    }).deps;
  }

  it("flags GIMP 2.x, unsupported Krita versions, partial FFmpeg, and old Node", async () => {
    const gimp2 = await probeGimp(linuxBinaryDeps({ "/usr/bin/gimp": "GNU Image Manipulation Program version 2.10.36" }));
    expect(gimp2.status).toBe("unsupported");
    expect(gimp2.fixable).toBe(true);
    expect(gimp2.summary).toContain("2.10.36");

    const krita6 = await probeKrita(linuxBinaryDeps({ "/usr/bin/krita": "Krita 6.0.1" }));
    expect(krita6.status).toBe("ok");
    expect(krita6.version).toBe("6.0.1");

    const partial = await probeFfmpeg(linuxBinaryDeps({ "/usr/bin/ffmpeg": "ffmpeg version 7.1.1" }));
    expect(partial.status).toBe("missing");
    expect(partial.summary).toContain("ffprobe");

    const oldNode = await probeNode(linuxBinaryDeps({ "/usr/bin/node": "v22.18.9" }));
    expect(oldNode.status).toBe("outdated");
    expect(oldNode.fixable).toBe(false);
    expect(isSupportedNodeVersion("22.19.0")).toBe(true);
    expect(isSupportedNodeVersion("22.18.9")).toBe(false);
    expect(isSupportedNodeVersion("23.0.0")).toBe(true);
  });

  it("scans HyperFrames upstream core skills without treating media-use or reverse-any-video as conflicts", async () => {
    expect(HYPERFRAMES_CORE_SKILLS).toEqual([
      "hyperframes",
      "hyperframes-cli",
      "hyperframes-registry",
      "media-use",
      "reverse-any-video",
      "style-sampling",
    ]);
    expect(HYPERFRAMES_ALLOWED_SKILLS).toEqual([
      ...HYPERFRAMES_CORE_SKILLS,
      "remotion-to-hyperframes",
    ]);

    const textOnly = makeRepoFixture();
    mkdirSync(join(textOnly.homeDir, ".agents", "skills", "random-skill"), { recursive: true });
    writeFileSync(
      join(textOnly.homeDir, ".agents", "skills", "random-skill", "SKILL.md"),
      "# HyperFrames mention only\n",
    );
    expect((await probeHyperframesSkills(textOnly.deps)).status).toBe("missing");

    const fx = makeRepoFixture();
    for (const name of ["hyperframes", "hyperframes-cli", "hyperframes-registry", "media-use", "reverse-any-video", "style-sampling"]) {
      mkdirSync(join(fx.homeDir, ".agents", "skills", name), { recursive: true });
      writeFileSync(join(fx.homeDir, ".agents", "skills", name, "SKILL.md"), `# ${name}\n`);
    }
    const found = await probeHyperframesSkills(fx.deps);
    expect(found.status).toBe("ok");
    expect(HYPERFRAMES_CORE_SKILLS.some((name) => found.path?.includes(name))).toBe(true);

    const empty = makeRepoFixture();
    const missing = await probeHyperframesSkills(empty.deps);
    expect(missing.status).toBe("missing");
    expect(missing.fixable).toBe(true);
    expect(missing.summary).toContain("hyperframes-cli");
    expect(missing.hint).toContain("media-use");
  });

  it("warns when a required HyperFrames core skill such as media-use is missing", async () => {
    const fx = makeRepoFixture();
    for (const name of ["hyperframes", "hyperframes-cli", "hyperframes-registry", "style-sampling"]) {
      mkdirSync(join(fx.homeDir, ".agents", "skills", name), { recursive: true });
      writeFileSync(join(fx.homeDir, ".agents", "skills", name, "SKILL.md"), `# ${name}\n`);
    }
    const partial = await probeHyperframesSkills(fx.deps);
    expect(partial).toMatchObject({ status: "warning", fixable: true });
    expect(partial.summary).toContain("media-use");
    expect(partial.hint).toContain("hyperframes-skills");
  });

  it("follows symlinked skill roots when probing", async () => {
    if (process.platform === "win32") return;
    const fx = makeRepoFixture();
    const external = join(fx.root, "external-skills");
    for (const name of ["hyperframes", "hyperframes-cli", "hyperframes-registry", "media-use"]) {
      mkdirSync(join(external, name), { recursive: true });
      writeFileSync(join(external, name, "SKILL.md"), `# ${name}\n`);
    }
    mkdirSync(join(fx.workspaceDir, ".opencode"), { recursive: true });
    symlinkSync(external, join(fx.workspaceDir, ".opencode", "skills"), "dir");
    expect((await probeHyperframesSkills(fx.deps)).status).toBe("ok");
  });

  it("follows a symlinked .agents parent and ignores dangling skill links", async () => {
    if (process.platform === "win32") return;
    const fx = makeRepoFixture();
    mkdirSync(join(fx.workspaceDir, ".opencode"), { recursive: true });
    symlinkSync(join(fx.root, "nowhere"), join(fx.workspaceDir, ".opencode", "skills"), "dir");
    expect((await probeHyperframesSkills(fx.deps)).status).toBe("missing");
    const external = join(fx.root, "dotfiles-agents");
    for (const name of ["hyperframes", "hyperframes-cli", "hyperframes-registry", "media-use"]) {
      mkdirSync(join(external, "skills", name), { recursive: true });
    }
    symlinkSync(external, join(fx.homeDir, ".agents"), "dir");
    expect((await probeHyperframesSkills(fx.deps)).status).toBe("ok");
  });
});

describe("Krita bridge", () => {
  it("probes, installs atomically, and verifies the bridge over loopback", async () => {
    const fx = makeRepoFixture();
    const source = join(fx.root, "mcps", "oc-krita", "pykrita");
    mkdirSync(join(source, "oc_krita_bridge"), { recursive: true });
    writeFileSync(join(source, "oc_krita_bridge.desktop"), "[Desktop Entry]\nX-Krita-Version=28\n");
    writeFileSync(join(source, "oc_krita_bridge", "__init__.py"), "from . import bridge_server\n");
    writeFileSync(join(source, "oc_krita_bridge", "bridge_server.py"), "# bridge server\n");
    const before = await probeKritaBridge(fx.deps);
    expect(before.status).toBe("missing");
    expect(before.fixable).toBe(true);
    installKritaBridge(fx.deps);
    const paths = resolveKritaBridgePaths("linux", fx.env, fx.homeDir);
    expect(existsSync(paths.desktopFilePath)).toBe(true);
    expect(existsSync(join(paths.pluginDir, "bridge_server.py"))).toBe(true);
    const rc = readFileSync(paths.kritaRcPath, "utf8");
    expect(rc).toContain("[python]");
    expect(rc).toContain("enable_oc_krita_bridge=true");
    const tree = listTree(fx.homeDir);
    expect(tree.some((entry) => entry.includes(".bak") || entry.includes(".tmp") || entry.includes(".old"))).toBe(false);
    writeFileSync(paths.discoveryPath, JSON.stringify({ port: 51234, token: "t".repeat(32) }), "utf8");
    let seenUrl = "";
    let seenToken = "";
    const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
      seenUrl = String(input);
      seenToken = new Headers(init?.headers).get("X-OC-Krita-Token") ?? "";
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }) as typeof fetch;
    const after = await probeKritaBridge({ ...fx.deps, fetchImpl });
    expect(after.status).toBe("ok");
    expect(seenUrl).toBe("http://127.0.0.1:51234/v1/rpc");
    expect(seenToken).toBe("t".repeat(32));
  });

  it("resolves Windows kritarc/discovery paths and preserves kritarc sections", () => {
    const paths = resolveKritaBridgePaths(
      "win32",
      { LOCALAPPDATA: "C:\\Users\\Alice\\AppData\\Local", APPDATA: "C:\\Users\\Alice\\AppData\\Roaming" },
      "C:\\Users\\Alice",
    );
    expect(paths.kritaRcPath).toBe("C:\\Users\\Alice\\AppData\\Local\\kritarc");
    expect(paths.pluginDir).toBe("C:\\Users\\Alice\\AppData\\Roaming\\krita\\pykrita\\oc_krita_bridge");
    expect(paths.discoveryPath).toBe("C:\\Users\\Alice\\AppData\\Roaming\\krita\\oc_krita_bridge.json");
    expect(setPluginEnabledInRc("[General]\nfoo=bar\n", true)).toBe("[General]\nfoo=bar\n\n[python]\nenable_oc_krita_bridge=true\n");
  });
});

describe("dual-layout MCP and plugin resolution", () => {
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

  it("resolves single-package npm layout MCPs, skills, Krita bridge, and oc-studio plugin cleanly", () => {
    const { root, packageRoot } = makeNpmPackageFixture();
    const platform = process.platform;
    expect(existsSync(join(root, "mcps"))).toBe(false);
    for (const server of ["oc-inkscape", "oc-gimp", "oc-krita", "oc-pixabay"] as const) {
      expect(defaultMcpCommand(packageRoot, server, platform, existsSync)).toBe(
        join(packageRoot, "mcps", server, "dist", "index.js").replace(/\\/g, "/"),
      );
    }
    expect(existingMcpSkillDirs(packageRoot, existsSync, platform)).toEqual(
      ["oc-inkscape", "oc-gimp", "oc-krita", "oc-pixabay"].map((server) =>
        join(packageRoot, "mcps", server, "skills").replace(/\\/g, "/"),
      ),
    );
    expect(resolveBundledPykritaDir(packageRoot, "/workspace", platform, existsSync)).toBe(
      join(packageRoot, "mcps", "oc-krita", "pykrita"),
    );

    const homeDir = makeTempDir("oc-doctor-npm-home-");
    const workspaceDir = makeTempDir("oc-doctor-npm-ws-");
    const deps = makeRepoFixture({
      platform,
      env: { HOME: homeDir, PATH: "" },
      homeDir,
      workspaceDir,
      packageRoot,
    }).deps;
    const patched = patchOpenCodeConfigText("{}", { packageRoot, platform, existsSync });
    const parsed = parseJsonc(patched.content) as {
      plugins: string[];
      mcp: { servers: Record<string, { command: string[] }> };
      skills: string[];
    };
    expect(parsed.plugins).toEqual(["oc-studio"]);
    const configPath = join(workspaceDir, ".opencode", "opencode.json");
    mkdirSync(join(workspaceDir, ".opencode"), { recursive: true });
    writeFileSync(configPath, patched.content, "utf8");
    const findings = inspectOpenCodeConfig(deps, "project");
    expect(findings.pluginFound).toBe(true);
    expect(findings.missingServers).toEqual([]);
    expect(findings.missingSkills).toEqual([]);
    expect(findings.errors).toEqual([]);
    expect(findings.ok).toBe(true);
  });

  it("keeps monorepo checkout resolution under repoRoot/mcps with file URL plugin entry", () => {
    const fx = makeRepoFixture();
    const platform = fx.deps.platform;
    const patched = patchOpenCodeConfigText("{}", {
      packageRoot: fx.packageRoot,
      platform,
      existsSync: fx.deps.existsSync,
    });
    const parsed = parseJsonc(patched.content) as {
      plugins: string[];
      mcp: { servers: Record<string, { command: string[] }> };
      skills: string[];
    };
    expect(parsed.plugins[0]).toMatch(/^file:\/\//);
    expect(parsed.plugins[0]).toContain("oc-studio");
    expect(isOcStudioPluginReference("oc-studio@0.1.0", fx.packageRoot, platform)).toBe(true);
    expect(isOcStudioPluginReference("oc-studio-other", fx.packageRoot, platform)).toBe(false);
    for (const server of ["oc-inkscape", "oc-gimp", "oc-krita", "oc-pixabay"]) {
      expect(parsed.mcp.servers[server]?.command).toEqual([
        "node",
        join(fx.root, "mcps", server, "dist", "index.js").replace(/\\/g, "/"),
      ]);
      expect(parsed.skills).toContain(
        join(fx.root, "mcps", server, "skills").replace(/\\/g, "/"),
      );
    }
  });
});

describe("OpenCode status, tools, and /oc-doctor", () => {
  it("normalizes verified and defensive MCP list shapes", async () => {
    expect(
      normalizeMcpEntries({
        location: { directory: "/w" },
        data: [
          { name: "oc-krita", status: "connected" },
          { name: "oc-gimp", status: { status: "failed", error: "boom" } },
        ],
      }),
    ).toEqual([
      { name: "oc-krita", status: "connected" },
      { name: "oc-gimp", status: "failed", error: "boom" },
    ]);
    expect(normalizeMcpEntries([{ name: "oc-inkscape", status: "failed" }])).toEqual([
      { name: "oc-inkscape", status: "failed" },
    ]);
    expect(normalizeMcpEntries({ "oc-krita": "connected" })).toEqual([
      { name: "oc-krita", status: "connected" },
    ]);
    const connected = makeRepoFixture({
      mcpList: async () => ({
        location: { directory: "/w" },
        data: [
          { name: "oc-inkscape", status: "connected" },
          { name: "oc-gimp", status: "connected" },
          { name: "oc-krita", status: "connected" },
          { name: "oc-pixabay", status: "connected" },
        ],
      }),
    }).deps;
    expect((await probeOpenCodeMcp(connected)).status).toBe("ok");
    const missingPixabay = makeRepoFixture({
      mcpList: async () => ({
        location: { directory: "/w" },
        data: [
          { name: "oc-inkscape", status: "connected" },
          { name: "oc-gimp", status: "connected" },
          { name: "oc-krita", status: "connected" },
        ],
      }),
    }).deps;
    const missingItem = await probeOpenCodeMcp(missingPixabay);
    expect(missingItem.status).toBe("warning");
    expect(missingItem.summary).toContain("oc-pixabay");
    expect(missingItem.detail).toContain("oc-pixabay: not registered");
    const unavailable = makeRepoFixture().deps;
    expect((await probeOpenCodeMcp(unavailable)).status).toBe("warning");
  });

  it("registers matching schemas and validates oc_doctor_apply inputs", async () => {
    const fx = makeRepoFixture({
      existsSync: () => false,
      readText: () => undefined,
      readDir: () => [],
      mtimeMs: () => undefined,
      exec: failExec,
      fetchImpl: (async () => new Response("{}")) as typeof fetch,
    });
    const tools: DoctorToolDefinitionLike[] = [];
    const editor = {
      get: (name: string) => tools.find((tool) => tool.name === name),
      add: (tool: DoctorToolDefinitionLike) => {
        tools.push(tool);
      },
    };
    const names = registerDoctorTools(editor, {
      workspaceDir: fx.workspaceDir,
      packageRoot: fx.packageRoot,
      deps: {
        platform: "linux",
        env: { HOME: fx.homeDir, PATH: "" },
        homeDir: fx.homeDir,
        existsSync: () => false,
        readText: () => undefined,
        readDir: () => [],
        mtimeMs: () => undefined,
        exec: failExec,
        fetchImpl: (async () => new Response("{}")) as typeof fetch,
      },
    });
    expect(names).toEqual([OC_DOCTOR_TOOL_NAME, OC_DOCTOR_APPLY_TOOL_NAME]);
    const doctorTool = tools.find((tool) => tool.name === OC_DOCTOR_TOOL_NAME)!;
    const applyTool = tools.find((tool) => tool.name === OC_DOCTOR_APPLY_TOOL_NAME)!;
    expect(doctorTool.options).toEqual({ codemode: { idempotent: true } });
    expect(applyTool.options).toEqual({ codemode: false });
    expect(doctorTool.output).toBeDefined(); expect(applyTool.output).toBeDefined();
    expect((doctorTool.output as { required: string[] }).required).toContain("items");
    expect((applyTool.input as { required: string[] }).required).toEqual(["confirm", "targets"]);

    const reportResult = await doctorTool.execute({}, {} as DoctorToolContextLike);
    const report = reportResult.output as DoctorReport;
    expect(report.ok).toBe(false);
    expect(report.platform).toBe("linux");
    expect(report.items.some((item) => item.id === "inkscape" && item.status === "missing")).toBe(true);
    for (const target of ["yt-dlp", "realesrgan", "rembg", "edge-tts"] as const) {
      expect(report.items.some((item) => item.target === target && item.status === "missing")).toBe(true);
    }
    expect(doctorTool.description).toContain("Krita 5+");
    expect(doctorTool.description).toContain("Edge TTS");
    expect(doctorTool.description).toContain("yt-dlp");
    expect(doctorTool.description).toContain("Real-ESRGAN NCNN Vulkan");
    expect(doctorTool.description).toContain("rembg");
    await expect(doctorTool.execute({ scope: "bogus" })).rejects.toThrow(/invalid-scope/);
    await expect(applyTool.execute({ confirm: false, targets: ["ffmpeg"] })).rejects.toThrow(/confirmation-required/);
    await expect(applyTool.execute({ confirm: true, targets: [] })).rejects.toThrow(/invalid-targets/);
    await expect(applyTool.execute({ confirm: true, targets: ["nope"] })).rejects.toThrow(/invalid-targets/);
    await expect(applyTool.execute({ confirm: true, targets: ["ffmpeg"], scope: "bogus" })).rejects.toThrow(/invalid-scope/);
  });

  it("reloads agents after oc-studio-models fixes role models and flags restart when reload is unavailable", async () => {
    const makeModelsFixture = (reloadAgent?: () => Promise<void>) => {
      const fx = makeRepoFixture({
        listModels: async () => [
          {
            providerID: "openai",
            id: "gpt-test",
            modelID: "gpt-test",
            variants: [{ id: "low" }, { id: "medium" }],
          },
        ],
        ...(reloadAgent ? { reloadAgent } : {}),
      });
      mkdirSync(join(fx.packageRoot, "examples"), { recursive: true });
      writeFileSync(
        join(fx.packageRoot, "examples", "oc-studio.opencode-go.json"),
        `${JSON.stringify(
          {
            roles: {
              copywriter: {
                model: "openai/gpt-test",
                defaultEffort: "balanced",
                variantsByEffort: { balanced: "medium" },
              },
            },
          },
          null,
          2,
        )}\n`,
        "utf8",
      );
      return fx;
    };

    let reloads = 0;
    const reloaded = makeModelsFixture(async () => {
      reloads += 1;
    });
    const result = await applyDoctor(reloaded.deps, {
      confirm: true,
      targets: ["oc-studio-models"],
      scope: "project",
    });
    expect(result.actions[0]).toMatchObject({ target: "oc-studio-models", status: "fixed" });
    expect(reloads).toBe(1);
    expect(result.actions[0]?.restartRequired).toBeUndefined();

    const missingReload = makeModelsFixture();
    const missingResult = await applyDoctor(missingReload.deps, {
      confirm: true,
      targets: ["oc-studio-models"],
      scope: "project",
    });
    expect(missingResult.actions[0]).toMatchObject({
      target: "oc-studio-models",
      status: "fixed",
      restartRequired: true,
    });

    const throwing = makeModelsFixture(async () => {
      throw new Error("reload failed");
    });
    const throwingResult = await applyDoctor(throwing.deps, {
      confirm: true,
      targets: ["oc-studio-models"],
      scope: "project",
    });
    expect(throwingResult.actions[0]).toMatchObject({
      target: "oc-studio-models",
      status: "fixed",
      restartRequired: true,
    });
  });

  it("injects a synthetic turn for /oc-doctor and falls back to session.prompt", async () => {
    const fx = makeRepoFixture({
      existsSync: () => false,
      readText: () => undefined,
      readDir: () => [],
      mtimeMs: () => undefined,
      exec: failExec,
      fetchImpl: (async () => new Response("{}")) as typeof fetch,
    });
    const partialDeps: Partial<DoctorDeps> = {
      platform: "linux",
      env: { HOME: fx.homeDir, PATH: "" },
      homeDir: fx.homeDir,
      existsSync: () => false,
      readText: () => undefined,
      readDir: () => [],
      mtimeMs: () => undefined,
      exec: failExec,
      fetchImpl: (async () => new Response("{}")) as typeof fetch,
    };
    const syntheticCalls: unknown[] = [];
    const promptCalls: unknown[] = [];
    const commands = new Map<string, { execute: (input: { sessionID: string }) => Promise<void> }>();
    registerDoctorCommand(
      { add: (definition) => { commands.set(definition.name, definition); } },
      {
        ctx: { session: { synthetic: async (input) => { syntheticCalls.push(input); }, prompt: async (input) => { promptCalls.push(input); } } },
        workspaceDir: fx.workspaceDir,
        packageRoot: fx.packageRoot,
        deps: partialDeps,
      },
    );
    await commands.get("oc-doctor")!.execute({ sessionID: "s1" });
    expect(syntheticCalls).toHaveLength(1);
    expect(promptCalls).toHaveLength(0);
    const injected = syntheticCalls[0] as { sessionID: string; text: string; description: string; resume: boolean };
    expect(injected.sessionID).toBe("s1");
    expect(injected.description).toBe("oc-doctor");
    expect(injected.resume).toBe(true);
    expect(injected.text).toContain("oc_doctor_apply");
    expect(injected.text).toContain("confirm: true");
    expect(injected.text).toContain("Inkscape");

    const fallbackCommands = new Map<string, { execute: (input: { sessionID: string }) => Promise<void> }>();
    registerDoctorCommand(
      { add: (definition) => { fallbackCommands.set(definition.name, definition); } },
      {
        ctx: {
          session: {
            synthetic: async () => { throw new Error("synthetic failed"); },
            prompt: async (input) => { promptCalls.push(input); },
          },
        },
        workspaceDir: fx.workspaceDir,
        packageRoot: fx.packageRoot,
        deps: partialDeps,
      },
    );
    await fallbackCommands.get("oc-doctor")!.execute({ sessionID: "s2" });
    expect(promptCalls).toHaveLength(1);
    expect((promptCalls[0] as { sessionID: string }).sessionID).toBe("s2");
  });
});
