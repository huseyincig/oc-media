import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  statSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  applyOpenCodeConfigPatch,
  parseJsonc,
  patchOpenCodeConfigText,
} from "../src/doctor/doctor-config-patch.js";
import { planInstallTarget } from "../src/doctor/doctor-install-catalog.js";
import {
  installKritaBridge,
  probeKritaBridge,
  resolveBundledPykritaDir,
  resolveKritaBridgePaths,
} from "../src/doctor/doctor-krita-bridge.js";
import {
  inspectOpenCodeConfig,
  selectOpenCodeConfigPath,
} from "../src/doctor/doctor-opencode-config.js";
import { planRembgInstall } from "../src/doctor/doctor-local-tools.js";
import { windowsUninstallCandidates } from "../src/doctor/doctor-probe-helper.js";
import {
  buildWindowsShimInvocation,
  refreshWindowsPathDirs,
  resolveWindowsSystemBinary,
  scrubSecretEnv,
} from "../src/doctor/doctor-proc.js";
import { probeGimp, probeKrita } from "../src/doctor/doctor-probes-apps.js";
import { createDoctorDeps } from "../src/doctor/doctor-types.js";
import type { DoctorDeps } from "../src/doctor/doctor-types.js";
import {
  cleanupTempDirs,
  execFail,
  execResult,
  makeRepoFixture,
  makeTempDir,
} from "./doctor-fixtures.js";

afterEach(cleanupTempDirs);

function linuxBinaryDeps(
  files: Record<string, string>,
  path: string,
  extraEnv: NodeJS.ProcessEnv = {},
): DoctorDeps {
  return {
    platform: "linux",
    env: { HOME: "/home/test", PATH: path, ...extraEnv },
    homeDir: "/home/test",
    workspaceDir: "/workspace",
    packageRoot: "/repo/packages/oc-studio",
    existsSync: (candidate: string) => Object.prototype.hasOwnProperty.call(files, candidate),
    readText: () => undefined,
    readDir: () => [],
    mtimeMs: () => undefined,
    fetchImpl: (async () => new Response("{}")) as typeof fetch,
    exec: async (file, args) =>
      args[0] === "--version" && files[file]
        ? execResult(file, args, { stdout: files[file] })
        : execFail(file, args),
  };
}

describe("review regression: probes and installers", () => {
  it("prefers supported GIMP/Krita candidates and honors env overrides first", async () => {
    const gimp = await probeGimp(
      linuxBinaryDeps(
        {
          "/fake/bin/gimp": "GNU Image Manipulation Program version 2.10.36",
          "/usr/bin/gimp": "GNU Image Manipulation Program version 3.0.4",
        },
        "/fake/bin",
      ),
    );
    expect(gimp.status).toBe("ok");
    expect(gimp.path).toBe("/usr/bin/gimp");
    expect(gimp.version).toBe("3.0.4");

    const krita = await probeKrita(
      linuxBinaryDeps(
        {
          "/fake/bin/krita": "Krita 5.2.9",
          "/custom/krita": "Krita 5.1.0",
        },
        "/fake/bin",
        { KRITA_BIN: "/custom/krita" },
      ),
    );
    expect(krita.status).toBe("ok");
    expect(krita.path).toBe("/custom/krita");
    expect(krita.version).toBe("5.1.0");
  });

  it("repairs broken type/command server entries and ignores them in inspection", () => {
    const fx = makeRepoFixture();
    const source = JSON.stringify(
      {
        plugins: ["oc-studio"],
        mcp: {
          servers: {
            "oc-inkscape": { type: "", command: [] },
            "oc-gimp": { type: "local", command: [] },
            "oc-krita": { type: "", command: ["custom/krita"] },
            "oc-pixabay": { type: "", command: [] },
          },
        },
      },
      null,
      2,
    );
    const result = patchOpenCodeConfigText(source, {
      packageRoot: fx.packageRoot,
      platform: "linux",
      pluginEntry: "oc-studio",
    });
    expect(result.warnings).toEqual([]);
    const parsed = parseJsonc(result.content) as {
      mcp: { servers: Record<string, { type: string; command: string[] }> };
    };
    for (const server of ["oc-inkscape", "oc-gimp", "oc-krita", "oc-pixabay"]) {
      expect(parsed.mcp.servers[server]?.type).toBe("local");
      expect(parsed.mcp.servers[server]?.command.length).toBeGreaterThan(0);
    }
    expect(parsed.mcp.servers["oc-krita"]?.command).toEqual(["custom/krita"]);
    expect(parsed.mcp.servers["oc-pixabay"]?.command).toEqual([
      "node",
      join(fx.root, "mcps", "oc-pixabay", "dist", "index.js").replace(/\\/g, "/"),
    ]);

    const workspaceDir = makeTempDir("oc-doctor-broken-ws-");
    const configPath = join(workspaceDir, ".opencode", "opencode.json");
    mkdirSync(dirname(configPath), { recursive: true });
    writeFileSync(configPath, source, "utf8");
    const deps = createDoctorDeps({
      platform: "linux",
      env: {},
      homeDir: fx.homeDir,
      workspaceDir,
      packageRoot: fx.packageRoot,
    });
    const findings = inspectOpenCodeConfig(deps, "all");
    expect(findings.missingServers).toEqual(["oc-inkscape", "oc-gimp", "oc-krita", "oc-pixabay"]);
  });

  it("uses a neutral cwd for hyperframes skills and resolves win32 installers via registry PATH", async () => {
    const fx = makeRepoFixture();
    const plan = await planInstallTarget("hyperframes-skills", fx.deps);
    expect(plan.steps[0]).toMatchObject({
      file: "npx",
      args: ["--yes", "hyperframes@0.10.72", "skills", "update"],
      cwd: tmpdir(),
    });

    const exec = async (file: string, args: string[]) =>
      args[0] === "query" && args.includes("Path")
        ? execResult(file, args, {
            stdout: "HKCU\\Environment\n    Path    REG_EXPAND_SZ    C:\\Tools\n",
          })
        : execFail(file, args);
    const win = makeRepoFixture({
      platform: "win32",
      env: { SystemRoot: "C:\\Windows", PATH: "C:\\Windows" },
      existsSync: (candidate) =>
        candidate.toLowerCase() === "c:\\tools\\npm.cmd" ||
        candidate.toLowerCase() === "c:\\windows\\system32\\reg.exe",
      exec,
    });
    const winPlan = await planInstallTarget("hyperframes", win.deps);
    expect(winPlan.steps[0]?.file.toLowerCase()).toBe("c:\\tools\\npm.cmd");
  });

  it("rejects unsafe Windows shim paths and broadens secret env scrubbing", () => {
    expect(() => buildWindowsShimInvocation("npm&evil.cmd", [])).toThrow(
      /Unsafe Windows shim path/,
    );
    const scrubbed = scrubSecretEnv({
      PATH: "/bin",
      AWS_KEY: "k",
      MY_KEY_ID: "i",
      SENTRY_DSN: "dsn",
      BEARER_TOKEN_HEADER: "b",
      PRIVATE_THING: "p",
      WEBHOOK_URL: "h",
      KEYBOARD_LAYOUT: "keep",
    });
    expect(scrubbed).toEqual({ PATH: "/bin", KEYBOARD_LAYOUT: "keep" });
  });
});

describe("Windows system root hardening", () => {
  const hostile = [
    "\\\\evil\\share\\Windows",
    "//evil/share/Windows",
    "Windows",
    "\\Windows",
    "C:\\Windows\\..\\evil",
    'C:\\Win"dows',
    "C:\\Win\0dows",
  ];

  it.each(hostile)("never executes or probes tools under SystemRoot %j", async (systemRoot) => {
    const executed: string[] = [];
    const probed: string[] = [];
    const deps: DoctorDeps = {
      ...linuxBinaryDeps({}, ""),
      platform: "win32",
      env: { SystemRoot: systemRoot, USERPROFILE: "C:\\Users\\Alice", PATH: "" },
      homeDir: "C:\\Users\\Alice",
      existsSync: (candidate) => {
        probed.push(candidate);
        return false;
      },
      exec: async (file, args) => {
        executed.push(file);
        return execFail(file, args);
      },
    };
    await refreshWindowsPathDirs(deps.exec, deps.env);
    await windowsUninstallCandidates(deps, "yt-dlp", ["yt-dlp.exe"]);
    await planRembgInstall(deps);

    expect(new Set(executed)).toEqual(new Set(["C:\\Windows\\System32\\reg.exe"]));
    expect(probed.filter((entry) => /py\.exe$/i.test(entry))).toContain("C:\\Windows\\py.exe");
    expect(probed.filter((entry) => /evil|"|\0|^Windows|^\\Windows/.test(entry))).toEqual([]);
    expect(buildWindowsShimInvocation("npm.cmd", [], { SystemRoot: systemRoot }).file).toBe(
      "C:\\Windows\\System32\\cmd.exe",
    );
  });

  it.each([
    "\\\\evil\\share\\cmd.exe",
    "//evil/share/cmd.exe",
    "cmd.exe",
    "C:\\Windows\\..\\evil\\cmd.exe",
    "C:\\Tools\\evil.exe",
  ])("ignores an untrusted ComSpec %j", (comSpec) => {
    expect(
      buildWindowsShimInvocation("npm.cmd", [], { ComSpec: comSpec, SystemRoot: "D:\\Windows" }).file,
    ).toBe("D:\\Windows\\System32\\cmd.exe");
  });

  it("keeps a drive-rooted ComSpec and rejects UNC roots for system binaries", () => {
    expect(buildWindowsShimInvocation("npm.cmd", [], { ComSpec: "D:\\Win\\System32\\CMD.EXE" }).file).toBe(
      "D:\\Win\\System32\\CMD.EXE",
    );
    for (const root of ["\\\\evil\\share", "//evil/share"]) {
      expect(
        resolveWindowsSystemBinary(["System32", "taskkill.exe"], {
          env: { SystemRoot: root },
          existsSync: () => true,
        }),
      ).toBeUndefined();
    }
  });
});

describe("review regression: config safety", () => {
  it("rejects symlinked project .opencode directory and candidate escapes", () => {
    if (process.platform === "win32") return;
    const fx = makeRepoFixture();
    const outside = makeTempDir("oc-doctor-outside-");
    const outsideConfig = join(outside, "opencode.json");
    writeFileSync(outsideConfig, JSON.stringify({ plugins: ["oc-studio"] }), "utf8");
    symlinkSync(outside, join(fx.workspaceDir, ".opencode"), "dir");
    const deps = createDoctorDeps({
      platform: "linux",
      env: {},
      homeDir: fx.homeDir,
      workspaceDir: fx.workspaceDir,
      packageRoot: fx.packageRoot,
    });
    const findings = inspectOpenCodeConfig(deps, "all");
    expect(findings.files).not.toContain(outsideConfig);
    expect(findings.errors.some((entry) => entry.includes("config-io-error"))).toBe(true);
    expect(() => selectOpenCodeConfigPath(deps, "project")).toThrow(/config-io-error/);
    expect(() => selectOpenCodeConfigPath(deps, "all")).toThrow(/config-io-error/);
    expect(readFileSync(outsideConfig, "utf8")).toBe(JSON.stringify({ plugins: ["oc-studio"] }));

    const fx2 = makeRepoFixture();
    const outsideFile = join(outside, "outside.json");
    writeFileSync(outsideFile, "{}\n", "utf8");
    mkdirSync(join(fx2.workspaceDir, ".opencode"), { recursive: true });
    symlinkSync(outsideFile, join(fx2.workspaceDir, ".opencode", "opencode.json"));
    const deps2 = createDoctorDeps({
      platform: "linux",
      env: {},
      homeDir: fx2.homeDir,
      workspaceDir: fx2.workspaceDir,
      packageRoot: fx2.packageRoot,
    });
    expect(inspectOpenCodeConfig(deps2, "all").files).toEqual([]);
    expect(() => selectOpenCodeConfigPath(deps2, "all")).toThrow(/config-io-error/);
  });

  it("throws config-io-error for unreadable existing config without overwriting it", () => {
    const fx = makeRepoFixture();
    const configPath = join(makeTempDir("oc-doctor-unreadable-"), "opencode.json");
    const original = '{"plugins":["oc-studio"]}\n';
    writeFileSync(configPath, original, "utf8");
    expect(() =>
      applyOpenCodeConfigPatch({
        path: configPath,
        packageRoot: fx.packageRoot,
        platform: "linux",
        readText: () => {
          throw Object.assign(new Error("EACCES denied"), { code: "EACCES" });
        },
      }),
    ).toThrow(/config-io-error/);
    expect(readFileSync(configPath, "utf8")).toBe(original);
    expect(() =>
      applyOpenCodeConfigPatch({
        path: configPath,
        packageRoot: fx.packageRoot,
        platform: "linux",
        readText: () => undefined,
      }),
    ).toThrow(/config-io-error/);
    expect(readFileSync(configPath, "utf8")).toBe(original);
  });

  it("preserves existing POSIX mode and creates new configs as 0600", () => {
    const fx = makeRepoFixture();
    const existing = join(makeTempDir("oc-doctor-mode-"), "opencode.json");
    writeFileSync(existing, "{}\n", "utf8");
    chmodSync(existing, 0o640);
    applyOpenCodeConfigPatch({ path: existing, packageRoot: fx.packageRoot, platform: "linux" });
    if (process.platform !== "win32") {
      expect(statSync(existing).mode & 0o777).toBe(0o640);
    }
    const fresh = join(makeTempDir("oc-doctor-mode-new-"), "opencode.json");
    applyOpenCodeConfigPatch({ path: fresh, packageRoot: fx.packageRoot, platform: "linux" });
    if (process.platform !== "win32") {
      expect(statSync(fresh).mode & 0o777).toBe(0o600);
    }
  });

  it("preserves dominant CRLF newlines in JSONC insert/append formatting", () => {
    const fx = makeRepoFixture();
    const source = '{\r\n  // keep\r\n  "plugins": ["other"]\r\n}\r\n';
    const result = patchOpenCodeConfigText(source, {
      packageRoot: fx.packageRoot,
      platform: "linux",
      pluginEntry: "oc-studio",
    });
    expect(result.content).toContain("\r\n");
    expect(result.content.replace(/\r\n/g, "")).not.toContain("\n");
    expect((parseJsonc(result.content) as { plugins: string[] }).plugins).toEqual([
      "other",
      "oc-studio",
    ]);
  });
});

describe("review regression: Krita bridge hardening", () => {
  it("resolves bundled Krita source only from packageRoot and rejects symlinked files", () => {
    const fx = makeRepoFixture();
    const workspaceSource = join(fx.workspaceDir, "mcps", "oc-krita", "pykrita");
    mkdirSync(join(workspaceSource, "oc_krita_bridge"), { recursive: true });
    writeFileSync(join(workspaceSource, "oc_krita_bridge.desktop"), "[Desktop Entry]\n");
    writeFileSync(join(workspaceSource, "oc_krita_bridge", "__init__.py"), "# init\n");
    expect(resolveBundledPykritaDir(fx.packageRoot, fx.workspaceDir, "linux")).toBeUndefined();

    const bundled = join(fx.root, "mcps", "oc-krita", "pykrita");
    mkdirSync(join(bundled, "oc_krita_bridge"), { recursive: true });
    writeFileSync(join(bundled, "oc_krita_bridge.desktop"), "[Desktop Entry]\n");
    writeFileSync(join(bundled, "oc_krita_bridge", "__init__.py"), "# init\n");
    writeFileSync(join(bundled, "oc_krita_bridge", "bridge_server.py"), "# server\n");
    expect(resolveBundledPykritaDir(fx.packageRoot, fx.workspaceDir, "linux")).toBe(bundled);

    const outside = join(makeTempDir("oc-doctor-src-outside-"), "evil.desktop");
    writeFileSync(outside, "[Desktop Entry]\n");
    const desktop = join(bundled, "oc_krita_bridge.desktop");
    unlinkSync(desktop);
    symlinkSync(outside, desktop);
    expect(() => installKritaBridge(fx.deps)).toThrow(/symlink|regular/i);
    unlinkSync(desktop);
    writeFileSync(desktop, "[Desktop Entry]\n");
    const init = join(bundled, "oc_krita_bridge", "__init__.py");
    unlinkSync(init);
    symlinkSync(outside, init);
    expect(() => installKritaBridge(fx.deps)).toThrow(/symlink|regular/i);
    const paths = resolveKritaBridgePaths("linux", fx.env, fx.homeDir);
    expect(existsSync(paths.pluginDir)).toBe(false);
  });

  it("mirrors Krita bridge discovery URL, port, path, and pid validation", async () => {
    const fx = makeRepoFixture();
    const paths = resolveKritaBridgePaths("linux", fx.env, fx.homeDir);
    mkdirSync(paths.pluginDir, { recursive: true });
    writeFileSync(paths.desktopFilePath, "[Desktop Entry]\n");
    writeFileSync(join(paths.pluginDir, "__init__.py"), "# init\n");
    mkdirSync(dirname(paths.kritaRcPath), { recursive: true });
    writeFileSync(paths.kritaRcPath, "[python]\nenable_oc_krita_bridge=true\n");
    const token = "t".repeat(32);
    const cases: Array<[Record<string, unknown>, RegExp]> = [
      [{ port: 51234, token, url: "https://127.0.0.1:51234" }, /loopback|http/i],
      [{ port: 51234, token, url: "http://user:pass@127.0.0.1:51234" }, /loopback|http/i],
      [{ port: 51234, token, url: "http://127.0.0.1:51235" }, /port/i],
      [{ port: 51234, token, url: "http://127.0.0.1:51234/path" }, /path/i],
      [{ port: 51234, token, pid: -1 }, /pid/i],
      [{ port: 51234, token, pid: 1.5 }, /pid/i],
    ];
    for (const [payload, pattern] of cases) {
      writeFileSync(paths.discoveryPath, JSON.stringify(payload), "utf8");
      const item = await probeKritaBridge({
        ...fx.deps,
        fetchImpl: (async () => new Response("{}")) as typeof fetch,
      });
      expect(item.status).toBe("warning");
      expect(item.summary).toMatch(pattern);
    }
    writeFileSync(
      paths.discoveryPath,
      JSON.stringify({ port: 51234, token, url: "http://127.0.0.1:51234/", pid: 0 }),
      "utf8",
    );
    const ok = await probeKritaBridge({
      ...fx.deps,
      fetchImpl: (async () =>
        new Response(JSON.stringify({ ok: true }), { status: 200 })) as typeof fetch,
    });
    expect(ok.status).toBe("ok");
  });

  it("flags obsolete installed .py files and unreadable bridge files as warnings", async () => {
    const fx = makeRepoFixture();
    const bundled = join(fx.root, "mcps", "oc-krita", "pykrita");
    mkdirSync(join(bundled, "oc_krita_bridge"), { recursive: true });
    writeFileSync(join(bundled, "oc_krita_bridge.desktop"), "[Desktop Entry]\n");
    writeFileSync(join(bundled, "oc_krita_bridge", "__init__.py"), "# init\n");
    writeFileSync(join(bundled, "oc_krita_bridge", "bridge_server.py"), "# server\n");
    const paths = resolveKritaBridgePaths("linux", fx.env, fx.homeDir);
    mkdirSync(paths.pluginDir, { recursive: true });
    writeFileSync(paths.desktopFilePath, "[Desktop Entry]\n");
    writeFileSync(join(paths.pluginDir, "__init__.py"), "# init\n");
    writeFileSync(join(paths.pluginDir, "bridge_server.py"), "# server\n");
    writeFileSync(join(paths.pluginDir, "obsolete.py"), "# obsolete\n");
    mkdirSync(dirname(paths.kritaRcPath), { recursive: true });
    writeFileSync(paths.kritaRcPath, "[python]\nenable_oc_krita_bridge=true\n");
    const outdated = await probeKritaBridge(fx.deps);
    expect(outdated.status).toBe("outdated");
    expect(`${outdated.summary} ${outdated.detail ?? ""}`).toContain("obsolete.py");
    const unreadable = await probeKritaBridge({
      ...fx.deps,
      readText: (candidate: string) => {
        if (candidate === paths.kritaRcPath) {
          throw Object.assign(new Error("EACCES denied"), { code: "EACCES" });
        }
        return fx.deps.readText(candidate);
      },
    });
    expect(unreadable.status).toBe("warning");
    expect(unreadable.summary).toMatch(/could not read|EACCES/i);
  });
});
