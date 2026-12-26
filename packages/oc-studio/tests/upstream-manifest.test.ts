import {
  existsSync as fsExistsSync, mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { basename, dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { planInstallTarget } from "../src/doctor/doctor-install-catalog.js";
import { applyDoctor } from "../src/doctor/doctor-installers.js";
import { probeEmaLightning } from "../src/doctor/doctor-optional-tools.js";
import { detectMakeMyClipConfig } from "../src/doctor/doctor-opencode-config.js";
import { probeHyperframes } from "../src/doctor/doctor-probes-apps.js";
import { probeEnvironment, runDoctor } from "../src/doctor/doctor-probes-env.js";
import type { DoctorDeps, DoctorExec } from "../src/doctor/doctor-types.js";
import { probeMakeMyClip } from "../src/doctor/doctor-video-tools.js";
import {
  compareVersions, installSpec, loadUpstreamManifest, shortVersion, upstream,
} from "../src/doctor/upstream-manifest.js";
import { cleanupTempDirs, execFail, execResult, makeRepoFixture } from "./doctor-fixtures.js";

afterEach(cleanupTempDirs);

const packageDir = fileURLToPath(new URL("../", import.meta.url));
const manifestText = readFileSync(join(packageDir, "upstream-manifest.json"), "utf8");
const driftScriptUrl = pathToFileURL(join(packageDir, "..", "..", "scripts", "check-upstream-drift.mjs")).href;

const HF_PIN = upstream.hyperframes.version;
const CLIP_PIN = upstream.makemyclip.version;
const EMA_PIN = upstream["ema-lightning"].version;
const SESLEN_PIN = upstream["seslen-tts"].version;
const OLDER = "0.0.1";
const NEWER = "999.0.0";

const VERSION_CASES: Array<[string, string, -1 | 0 | 1 | undefined]> = [
  ["1.0.0", "1.0.0", 0],
  ["1.0", "1.0.0", 0],
  ["v0.2.5.0", "0.2.5.0", 0],
  ["0.10.9", "0.10.72", -1],
  ["0.11.0", "0.10.72", 1],
  ["0.2.5.1", "0.2.5.0", 1],
  ["b5907", "b6000", -1],
  ["b5907", "b5907", 0],
  ["v1.8.0", "b5907", undefined],
  ["2.10.0+cpu", "2.10", 0],
  ["1.0.0-rc.1", "1.0.0", -1],
  ["1.3.0rc1", "1.3.0", -1],
  ["1.3.0.post1", "1.3.0", 1],
  ["1.0.0-rc.2", "1.0.0-rc.10", -1],
  ["", "1.0.0", undefined],
  ["latest", "1.0.0", undefined],
  ["2026.03.17", "2025.12.01", 1],
];

/** Linux fixture with fake node, HyperFrames and MakeMyClip binaries whose versions tests can change. */
function toolFixture(state: { hyperframes?: string; clip?: string; chrome?: boolean }) {
  const fx = makeRepoFixture({ platform: "linux" });
  const node = join(fx.binDir, "node");
  const hyperframes = join(fx.binDir, "hyperframes");
  const clip = join(fx.binDir, "clip");
  writeFileSync(node, "#!/bin/sh\n", { mode: 0o755 });
  if (state.hyperframes !== undefined) writeFileSync(hyperframes, "#!/bin/sh\n", { mode: 0o755 });
  if (state.clip !== undefined) writeFileSync(clip, "#!/bin/sh\n", { mode: 0o755 });
  const calls: Array<{ file: string; args: string[] }> = [];
  const exec: DoctorExec = async (file, args) => {
    calls.push({ file, args: [...args] });
    if (file === node && args[0] === "--version") return execResult(file, args, { stdout: "v24.0.0" });
    if (file === hyperframes && args[0] === "--version") return execResult(file, args, { stdout: state.hyperframes! });
    if (file === hyperframes && args.join(" ") === "doctor --json") {
      const chrome = state.chrome === false ? { name: "Chrome", ok: false } : { name: "Chrome", ok: true };
      return execResult(file, args, { stdout: JSON.stringify({ checks: [chrome] }) });
    }
    if (file === clip && args[0] === "--help") return execResult(file, args, { stdout: "clip — MakeMyClip Editor" });
    if (file === clip && args[0] === "--version") return execResult(file, args, { stdout: state.clip! });
    return execFail(file, args);
  };
  const norm = (value: string) => value.replace(/\\/g, "/");
  const normRoot = norm(fx.root);
  const deps: DoctorDeps = {
    ...fx.deps,
    exec,
    existsSync: (candidate) => norm(candidate).startsWith(normRoot) && fsExistsSync(candidate),
  };
  return { fx, deps, calls, node, hyperframes, clip };
}

describe("version comparison", () => {
  it.each(VERSION_CASES)("compares %j with %j", (a, b, expected) => {
    expect(compareVersions(a, b)).toBe(expected);
  });

  it("matches the drift script implementation", async () => {
    const script = await import(driftScriptUrl);
    for (const [a, b] of VERSION_CASES) {
      expect(script.compareVersions(a, b)).toBe(compareVersions(a, b));
      expect(script.compareVersions(b, a)).toBe(compareVersions(b, a));
    }
  });

  it("shortens trailing zero segments", () => {
    expect(shortVersion("24.0.0")).toBe("24");
    expect(shortVersion("1.4.0")).toBe("1.4");
    expect(shortVersion("22.19")).toBe("22.19");
    expect(shortVersion("2.10")).toBe("2.10");
  });
});

describe("manifest validation", () => {
  const mutated = (mutate: (manifest: any) => void): unknown => {
    const manifest = JSON.parse(manifestText);
    mutate(manifest);
    return manifest;
  };

  it("loads the shipped manifest and expands templates", () => {
    expect(loadUpstreamManifest(manifestText).schemaVersion).toBe(1);
    expect(loadUpstreamManifest(JSON.parse(manifestText)).components.hyperframes.version).toBe(HF_PIN);
    expect(installSpec("hyperframes")).toBe(`hyperframes@${HF_PIN}`);
    expect(installSpec("makemyclip")).toBe(`@makemyclip/editor@${CLIP_PIN}`);
    expect(installSpec("ema-lightning")).toBe(`ema-lightning==${EMA_PIN}`);
    expect(installSpec("seslen-tts")).toBe(`seslen-tts[hepsi]==${SESLEN_PIN}`);
    expect(installSpec("torch")).toBe("torch>=2.10");
    expect(installSpec("edge-tts")).toBe("edge-tts>=6.1.12");
    expect(installSpec("rembg")).toBe("rembg[cpu,cli]");
    expect(installSpec("scenedetect")).toBe("scenedetect-headless");
    expect(() => installSpec("ffmpeg")).toThrow(/upstream-manifest-invalid: components\.ffmpeg\.spec/);
    expect(JSON.stringify(upstream)).not.toMatch(/\{version\}/);
  });

  it.each<[string, (manifest: any) => void]>([
    ["schemaVersion", (m) => { m.schemaVersion = 2; }],
    ["components", (m) => { delete m.components; }],
    ["components.gimp", (m) => { delete m.components.gimp; }],
    ["components.hyperframes.version", (m) => { delete m.components.hyperframes.version; }],
    ["components.hyperframes.policy", (m) => { m.components.hyperframes.policy = "rolling"; }],
    ["components.hyperframes.spec", (m) => { delete m.components.hyperframes.spec; }],
    ["components.hyperframes.source", (m) => { delete m.components.hyperframes.source; }],
    ["components.node.min", (m) => { delete m.components.node.min; }],
    ["components.opencode.below", (m) => { delete m.components.opencode.below; }],
    ["components.gui-contract.version", (m) => { delete m.components["gui-contract"].version; }],
    ["components.tessdata.assets.tur", (m) => { delete m.components.tessdata.assets.tur; }],
    ["components.realesrgan.assets.linux.sha256", (m) => { m.components.realesrgan.assets.linux.sha256 = "abc"; }],
    ["components.whisper-cpp.assets.linux-x64.url", (m) => {
      m.components["whisper-cpp"].assets["linux-x64"].url = "http://example.com/a.tar.gz";
    }],
    ["components.whisper-model.assets.ggml-small.bytes", (m) => {
      m.components["whisper-model"].assets["ggml-small"].bytes = -1;
    }],
    ["components.hyperframes.spec", (m) => { m.components.hyperframes.spec = "hyperframes@{tag}"; }],
    ["components.cmudict", (m) => { delete m.components.cmudict; }],
    ["components.cmudict.assets.license", (m) => { delete m.components.cmudict.assets.license; }],
    ["components.cmudict.assets.dict.sha256", (m) => { m.components.cmudict.assets.dict.sha256 = "abc"; }],
    ["components.cmudict.assets.dict.bytes", (m) => { delete m.components.cmudict.assets.dict.bytes; }],
    ["components.cmudict.assets.license.bytes", (m) => { m.components.cmudict.assets.license.bytes = 1.5; }],
    ["components.cmudict.assets.license.url", (m) => {
      m.components.cmudict.assets.license.url = "http://example.com/LICENSE";
    }],
  ])("rejects an invalid %s", (path, mutate) => {
    expect(() => loadUpstreamManifest(mutated(mutate))).toThrow(`upstream-manifest-invalid: ${path}`);
  });

  it("pins the CMUdict dictionary and license to one commit", () => {
    const base = "https://raw.githubusercontent.com/cmusphinx/cmudict/74790861f652b15e4ac49015a90074ad62a27690/";
    expect(upstream.cmudict.assets).toEqual({
      dict: {
        url: `${base}cmudict.dict`,
        sha256: "81917843c7f44ce2b094ac63873c2c7a4cf802040792c455ba3ca406891c3d22",
        bytes: 3618488,
      },
      license: {
        url: `${base}LICENSE`,
        sha256: "bd4ce8e44170a5f9f481310ca85c51de3c4f851a65e679b40e603b143bd3542a",
        bytes: 1754,
      },
    });
  });

  const setAt = (path: string, value: unknown) => mutated((manifest) => {
    const keys = path.split("/");
    const last = keys.pop()!;
    keys.reduce((node, key) => node[key], manifest.components)[last] = value;
  });

  it.each<[string, unknown]>([
    ["hyperframes/version", "--registry=https://evil"],
    ["hyperframes/version", "1.0.0 --force"],
    ["hyperframes/version", "1.0.0\n"],
    ["node/min", "-1"],
    ["opencode/below", "https://evil"],
    ["hyperframes/spec", "--registry=https://evil"],
    ["hyperframes/spec", "git+https://evil"],
    ["hyperframes/spec", "hyperframes@file:../evil"],
    ["hyperframes/spec", "hyperframes@evil.tgz"],
    ["rembg/spec", "rembg --index-url=https://evil"],
    ["torch/spec", "evil.whl"],
    ["hyperframes/source/name", "--registry=https://evil"],
    ["hyperframes/source/name", "../../evil"],
    ["ema-lightning/source/name", "a..b"],
    ["realesrgan/source/repo", "xinntao/Real-ESRGAN/../../evil"],
    ["realesrgan/source/repo", "../evil"],
    ["realesrgan/source/repo", "xinntao/Real-ESRGAN?x=1"],
    ["realesrgan/source/assetPattern", "^(a+)+$"],
    ["realesrgan/source/assetPattern", "^(a|aa)*$"],
    ["realesrgan/source/assetPattern", "^(a{2,})?{3}$"],
    ["realesrgan/source/assetPattern", "a**"],
    ["realesrgan/source/assetPattern", "^(a)\\1$"],
    ["realesrgan/source/assetPattern", "("],
    ["realesrgan/source/assetPattern", "a".repeat(129)],
    ["realesrgan/assets/linux/url", "https://user:pass@example.com/a.zip"],
    ["realesrgan/assets/linux/url", "https://user@example.com/a.zip"],
    ["realesrgan/assets/linux/url", "https://example.com:8443/a.zip"],
    ["realesrgan/assets/linux/url", "https://exa mple.com/a.zip"],
    ["tessdata/baseUrl", "https://user:pass@example.com/"],
  ])("rejects unsafe %s %j", (path, value) => {
    const [component, ...rest] = path.split("/");
    expect(() => loadUpstreamManifest(setAt(path, value)))
      .toThrow(`upstream-manifest-invalid: components.${[component, ...rest].join(".")}`);
  });

  it("accepts an explicit default HTTPS port", () => {
    expect(() => loadUpstreamManifest(setAt("realesrgan/assets/linux/url", "https://example.com:443/a.zip")))
      .not.toThrow();
  });

  it("accepts an optional boolean includePrereleases, set only for whisper-cpp", () => {
    const optedIn = Object.entries(JSON.parse(manifestText).components as Record<string, any>)
      .filter(([, component]) => component.source?.includePrereleases !== undefined)
      .map(([id, component]) => [id, component.source.includePrereleases]);
    expect(optedIn).toEqual([["whisper-cpp", true]]);
    expect(() => loadUpstreamManifest(mutated((m) => { m.components.realesrgan.source.includePrereleases = false; })))
      .not.toThrow();
    for (const bad of ["true", 1, null]) {
      expect(() => loadUpstreamManifest(mutated((m) => { m.components["whisper-cpp"].source.includePrereleases = bad; })))
        .toThrow("upstream-manifest-invalid: components.whisper-cpp.source.includePrereleases");
    }
  });

  it("agrees with package.json and the GUI plugin contract", () => {
    const pkg = JSON.parse(readFileSync(join(packageDir, "package.json"), "utf8"));
    const host = upstream.opencode;
    expect(pkg.peerDependencies["@opencode/plugin"]).toBe(`>=${host.min} <${host.below}`);
    expect(pkg.files).toContain("upstream-manifest.json");
    const toml = readFileSync(join(packageDir, "gui-experimental", "plugin.toml"), "utf8");
    expect(toml).toContain(`contract = "${upstream["gui-contract"].version}"`);
  });

  it("keeps install specs and tested versions out of doctor sources", () => {
    const dir = join(packageDir, "src", "doctor");
    const pinned = [
      HF_PIN, CLIP_PIN, EMA_PIN, SESLEN_PIN, upstream["antv-infographic"].version,
      upstream["whisper-cpp"].version, upstream.realesrgan.version, upstream.tessdata.version,
    ];
    for (const name of readdirSync(dir).filter((entry) => entry.endsWith(".ts"))) {
      const code = readFileSync(join(dir, name), "utf8")
        .split("\n")
        .filter((line) => !/^\s*(\/\/|\/?\*)/.test(line))
        .join("\n");
      expect(code, name).not.toContain("@latest");
      for (const version of pinned) expect(code, `${name} duplicates ${version}`).not.toContain(version);
    }
  });
});

describe("HyperFrames version policy", () => {
  it("reports absent, older, equal, newer, and unreadable installs", async () => {
    expect((await probeHyperframes(toolFixture({}).deps)).status).toBe("missing");
    const older = await probeHyperframes(toolFixture({ hyperframes: OLDER, chrome: false }).deps);
    expect(older).toMatchObject({ status: "outdated", fixable: true, version: OLDER });
    expect(older.summary).toContain(HF_PIN);
    expect(await probeHyperframes(toolFixture({ hyperframes: HF_PIN }).deps))
      .toMatchObject({ status: "ok", fixable: false, version: HF_PIN });
    const newer = await probeHyperframes(toolFixture({ hyperframes: NEWER }).deps);
    expect(newer).toMatchObject({ status: "ok", fixable: false, version: NEWER });
    expect(newer.summary).toContain(`newer than tested ${HF_PIN}; not verified with oc-studio`);
    expect(await probeHyperframes(toolFixture({ hyperframes: "dev build" }).deps))
      .toMatchObject({ status: "ok", fixable: false });
  });

  it("keeps report.ok unaffected by a newer install", async () => {
    const { deps } = toolFixture({ hyperframes: NEWER, clip: NEWER });
    const report = await runDoctor(deps);
    for (const id of ["hyperframes", "makemyclip"]) {
      expect(report.items.find((item) => item.id === id)).toMatchObject({ status: "ok", fixable: false });
    }
    const others = report.items.filter((item) => item.id !== "hyperframes" && item.id !== "makemyclip");
    const onlyOthersFail = others.every((item) => item.status === "ok" || item.status === "skipped");
    expect(report.ok).toBe(onlyOthersFail);
    expect(report.outdated).not.toContain("hyperframes");
    expect(report.warnings.join("\n")).not.toMatch(/newer than tested/);
  });

  it("upgrades an older CLI and only ensures Chrome otherwise", async () => {
    const older = toolFixture({ hyperframes: OLDER });
    expect((await planInstallTarget("hyperframes", older.deps)).steps).toMatchObject([
      { file: "npm", args: ["install", "-g", `hyperframes@${HF_PIN}`] },
      { file: "npx", args: ["--yes", `hyperframes@${HF_PIN}`, "browser", "ensure"] },
    ]);
    for (const version of [HF_PIN, NEWER]) {
      const current = toolFixture({ hyperframes: version, chrome: false });
      expect((await planInstallTarget("hyperframes", current.deps)).steps).toMatchObject([
        { file: current.hyperframes, args: ["browser", "ensure"] },
      ]);
    }
    expect((await planInstallTarget("hyperframes-skills", older.deps)).steps[0]?.args)
      .toEqual(["--yes", `hyperframes@${HF_PIN}`, "skills", "update"]);
  });

  it("upgrades an older CLI through \"all\"", async () => {
    const state = { hyperframes: OLDER };
    const { deps } = toolFixture(state);
    const result = await applyDoctor({
      ...deps,
      exec: async (file, args, options) => {
        if (file === "npm" && args[0] === "install" && args.includes(installSpec("hyperframes"))) {
          state.hyperframes = HF_PIN;
          return execResult(file, args);
        }
        if (file === "npx") return execResult(file, args);
        return deps.exec(file, args, options);
      },
    }, { confirm: true, targets: ["all"] });
    expect(result.actions.find((action) => action.target === "hyperframes")?.status).toBe("installed");
    expect(result.diff.fixed).toContain("hyperframes");
  });

  it("never downgrades a newer CLI", async () => {
    const { deps, calls } = toolFixture({ hyperframes: NEWER });
    const result = await applyDoctor(deps, { confirm: true, targets: ["hyperframes"] });
    expect(result.actions).toMatchObject([{ target: "hyperframes", status: "already_ok" }]);
    expect(calls.some((call) => call.args[0] === "install")).toBe(false);
  });

  it("fails when an older binary earlier on PATH shadows the upgrade", async () => {
    const { deps, hyperframes } = toolFixture({ hyperframes: OLDER });
    const result = await applyDoctor({
      ...deps,
      exec: async (file, args, options) =>
        file === "npm" || file === "npx" ? execResult(file, args) : deps.exec(file, args, options),
    }, { confirm: true, targets: ["hyperframes"] });
    expect(result.actions).toMatchObject([{ target: "hyperframes", status: "failed", errorCode: "command-failed" }]);
    expect(result.actions[0]?.message).toContain(hyperframes);
    expect(result.actions[0]?.message).toContain(OLDER);
    expect(result.ok).toBe(false);
  });

  it("keeps the pin in the EACCES fallback command and manual hint", async () => {
    const { deps, fx } = toolFixture({ hyperframes: OLDER });
    const installs: string[][] = [];
    const result = await applyDoctor({
      ...deps,
      exec: async (file, args, options) => {
        if (file === "npm" && args[0] === "install") {
          installs.push([...args]);
          return execResult(file, args, { ok: false, status: 1, stderr: "npm ERR! code EACCES" });
        }
        return deps.exec(file, args, options);
      },
    }, { confirm: true, targets: ["hyperframes"] });
    const spec = installSpec("hyperframes");
    const prefix = join(fx.homeDir, ".local");
    expect(installs).toEqual([["install", "-g", spec], ["install", "-g", "--prefix", prefix, spec]]);
    expect(result.actions[0]?.message).toContain(`npm install -g --prefix ${prefix} ${spec}`);
  });
});

describe("MakeMyClip version policy", () => {
  it("reports absent, older, equal, newer, and unreadable installs", async () => {
    expect((await probeMakeMyClip(toolFixture({}).deps)).status).toBe("missing");
    const older = await probeMakeMyClip(toolFixture({ clip: `MakeMyClip Editor ${OLDER}` }).deps);
    expect(older).toMatchObject({ status: "outdated", fixable: true, version: OLDER });
    expect(older.summary).toContain(CLIP_PIN);
    expect(await probeMakeMyClip(toolFixture({ clip: CLIP_PIN }).deps))
      .toMatchObject({ status: "ok", fixable: false, version: CLIP_PIN });
    const newer = await probeMakeMyClip(toolFixture({ clip: NEWER }).deps);
    expect(newer).toMatchObject({ status: "ok", fixable: false, version: NEWER });
    expect(newer.summary).toContain(`newer than tested ${CLIP_PIN}; not verified with oc-studio`);
    const unreadable = await probeMakeMyClip(toolFixture({ clip: "clip ui starts on http://127.0.0.1:5573" }).deps);
    expect(unreadable).toMatchObject({ status: "ok", fixable: false });
    expect(unreadable.version).toBeUndefined();
  });

  it("prefers the package owning the resolved clip binary", async () => {
    const { deps, fx, clip } = toolFixture({});
    const pkg = join(fx.root, "owner", "lib", "node_modules", "@makemyclip", "editor");
    mkdirSync(join(pkg, "dist"), { recursive: true });
    writeFileSync(join(pkg, "package.json"), JSON.stringify({ name: "@makemyclip/editor", version: OLDER }));
    writeFileSync(join(pkg, "dist", "cli.js"), "#!/bin/sh\n", { mode: 0o755 });
    symlinkSync(join(pkg, "dist", "cli.js"), clip);
    const exec: DoctorExec = async (file, args, options) =>
      file === clip ? execResult(file, args, { stdout: `MakeMyClip Editor ${NEWER}` }) : deps.exec(file, args, options);
    expect(await probeMakeMyClip({ ...deps, exec })).toMatchObject({ status: "outdated", version: OLDER });
  });

  it("reads the Windows-style and prefix-style sibling packages", async () => {
    for (const parts of [["..", "lib", "node_modules"], ["node_modules"]]) {
      const { deps, clip } = toolFixture({ clip: "" });
      const manifest = join(dirname(clip), ...parts, "@makemyclip", "editor", "package.json");
      mkdirSync(dirname(manifest), { recursive: true });
      writeFileSync(manifest, JSON.stringify({ name: "@makemyclip/editor", version: OLDER }));
      expect(await probeMakeMyClip(deps)).toMatchObject({ status: "outdated", version: OLDER });
    }
  });

  it("never reports outdated from a package.json in another npm root", async () => {
    const { deps, fx } = toolFixture({ clip: "" });
    const otherRoot = join(fx.root, "other-root");
    const manifest = join(otherRoot, "@makemyclip", "editor", "package.json");
    mkdirSync(dirname(manifest), { recursive: true });
    writeFileSync(manifest, JSON.stringify({ name: "@makemyclip/editor", version: OLDER }));
    const exec: DoctorExec = async (file, args, options) =>
      basename(file) === "npm" && args[0] === "root"
        ? execResult(file, args, { stdout: `${otherRoot}\n` })
        : deps.exec(file, args, options);
    expect(await probeMakeMyClip({ ...deps, exec })).toMatchObject({ status: "ok", fixable: false, version: OLDER });
  });

  it("keeps config and environment wiring for an outdated install", async () => {
    const older = toolFixture({ clip: OLDER });
    expect((await probeMakeMyClip(older.deps)).status).toBe("outdated");
    expect(await detectMakeMyClipConfig(older.deps)).toMatchObject({ command: [older.clip, "mcp"] });
    const configItem = async (deps: DoctorDeps) =>
      (await probeEnvironment(deps)).find((item) => item.id === "opencode-config")!;
    const current = toolFixture({ clip: CLIP_PIN });
    const strip = (text: string, root: string) => {
      const escaped = JSON.stringify(root).slice(1, -1);
      const posixRoot = root.replace(/\\/g, "/");
      return text.split(escaped).join("<root>").split(posixRoot).join("<root>").split(root).join("<root>");
    };
    const outdatedItem = await configItem(older.deps);
    const currentItem = await configItem(current.deps);
    expect(strip(JSON.stringify(outdatedItem), older.fx.root)).toBe(strip(JSON.stringify(currentItem), current.fx.root));
    await applyDoctor(older.deps, { confirm: true, targets: ["opencode-config"], scope: "project" });
    const written = readdirSync(older.fx.workspaceDir, { recursive: true })
      .map(String)
      .filter((entry) => /opencode\.jsonc?$/.test(entry))
      .map((entry) => readFileSync(join(older.fx.workspaceDir, entry), "utf8"))
      .join("\n");
    expect(written).toContain("makemyclip");
  });

  it("upgrades an outdated install without rewriting an already-ok config", async () => {
    const state = { clip: OLDER };
    const { deps } = toolFixture(state);
    await applyDoctor(deps, { confirm: true, targets: ["opencode-config"], scope: "project" });
    const result = await applyDoctor({
      ...deps,
      exec: async (file, args, options) => {
        if (file === "npm" && args[0] === "install") {
          state.clip = CLIP_PIN;
          return execResult(file, args);
        }
        return deps.exec(file, args, options);
      },
    }, { confirm: true, targets: ["makemyclip"], scope: "project" });
    expect(result.before.items.find((item) => item.id === "opencode-config")?.status).toBe("ok");
    expect(result.requested).toEqual(["makemyclip"]);
    expect(result.actions).toMatchObject([{ target: "makemyclip", status: "installed" }]);
  });

  it("ignores a bare version from a clip binary that never identifies itself as MakeMyClip", async () => {
    const { deps, clip } = toolFixture({ clip: "" });
    const foreign = (versionOutput: string): DoctorDeps => ({
      ...deps,
      exec: async (file, args, options) => file === clip
        ? execResult(file, args, { stdout: args[0] === "--version" ? versionOutput : "usage: clip [file]" })
        : deps.exec(file, args, options),
    });
    for (const output of ["0.1.0", "clip 0.1.0"]) {
      const item = await probeMakeMyClip(foreign(output));
      expect(item).toMatchObject({ status: "ok", fixable: false });
      expect(item.version).toBeUndefined();
    }
    expect(await probeMakeMyClip(foreign("MakeMyClip Editor 0.0.1")))
      .toMatchObject({ status: "outdated", version: OLDER });
  });

  it("upgrades through \"all\" and fails when the upgrade is shadowed", async () => {
    const state = { clip: OLDER };
    const upgraded = toolFixture(state);
    const run = (deps: DoctorDeps, onInstall: () => void) => applyDoctor({
      ...deps,
      exec: async (file, args, options) => {
        if (file === "npm" && args[0] === "install" && args.includes(installSpec("makemyclip"))) {
          onInstall();
          return execResult(file, args);
        }
        return deps.exec(file, args, options);
      },
    }, { confirm: true, targets: ["all"] });
    const ok = await run(upgraded.deps, () => { state.clip = CLIP_PIN; });
    expect(ok.actions.find((action) => action.target === "makemyclip")?.status).toBe("installed");

    const shadowed = toolFixture({ clip: OLDER });
    const failed = await run(shadowed.deps, () => {});
    const action = failed.actions.find((entry) => entry.target === "makemyclip");
    expect(action).toMatchObject({ status: "failed", errorCode: "command-failed" });
    expect(action?.message).toContain(shadowed.clip);
    expect(action?.message).toContain(OLDER);
  });
});

describe("EMA Lightning version policy", () => {
  async function probe(version: string) {
    const fx = makeRepoFixture({ platform: "linux" });
    const python = join(fx.homeDir, ".local", "share", "oc-studio", "venvs", "ema-lightning", "bin", "python");
    let args: string[] = [];
    const item = await probeEmaLightning({
      ...fx.deps,
      existsSync: (candidate) => candidate === python,
      exec: async (file, argv) => {
        args = argv;
        return execResult(file, argv, { stdout: `${version}\n2.10.0+cpu\n` });
      },
    });
    return { item, args };
  }

  it("offers an upgrade only when older than tested", async () => {
    const older = await probe(OLDER);
    expect(older.item).toMatchObject({ status: "ok", fixable: true, version: OLDER });
    expect(older.item.summary).toContain(EMA_PIN);
    expect((await probe(EMA_PIN)).item).toMatchObject({ status: "ok", fixable: false, version: EMA_PIN });
    const newer = await probe(NEWER);
    expect(newer.item).toMatchObject({ status: "ok", fixable: false, version: NEWER });
    expect(newer.item.summary).toContain(`newer than tested ${EMA_PIN}; not verified with oc-studio`);
    expect((await probe("unknown")).item).toMatchObject({ status: "ok", fixable: false });
    expect(older.args[0]).toBe("-I");
    expect(older.args[2]).toContain('version("ema-lightning")');
    expect(older.args[2]).toContain("__version__");
  });
});

describe("upstream drift script", () => {
  const manifest = () => JSON.parse(manifestText);
  const sha = "a".repeat(64);
  type Route = () => Response | Promise<Response>;

  function upstreamRoutes(overrides: Record<string, Route> = {}) {
    const json = (body: unknown) => () => new Response(JSON.stringify(body));
    const release = (tag: string, asset: string, extra: object = {}) =>
      ({ tag_name: tag, draft: false, prerelease: false, assets: [{ name: asset }], ...extra });
    const assetName = (url: string) => url.slice(url.lastIndexOf("/") + 1);
    const m = manifest().components;
    const whisper = assetName(m["whisper-cpp"].assets["linux-x64"].url);
    const esrgan = assetName(m.realesrgan.assets.linux.url);
    const routes: Record<string, Route> = {
      "registry.npmjs.org/hyperframes/latest": json({ version: HF_PIN, engines: { node: ">=22.19" } }),
      "registry.npmjs.org/@makemyclip/editor/latest": json({ version: CLIP_PIN, engines: { node: ">=24" } }),
      "registry.npmjs.org/@antv/infographic/latest": json({ version: upstream["antv-infographic"].version }),
      "registry.npmjs.org/@opencode/plugin/latest": json({ version: "2.9.0" }),
      "pypi.org/pypi/ema-lightning/json": json({ info: { version: EMA_PIN } }),
      "pypi.org/pypi/seslen-tts/json": json({ info: { version: SESLEN_PIN } }),
      "api.github.com/repos/ggml-org/whisper.cpp/releases": json([release(upstream["whisper-cpp"].version, whisper)]),
      "api.github.com/repos/xinntao/Real-ESRGAN/releases": json([release(`v${upstream.realesrgan.version}`, esrgan)]),
      "api.github.com/repos/tesseract-ocr/tessdata_fast/releases": json([release(upstream.tessdata.version, "x")]),
      ...overrides,
    };
    const seen: Array<{ url: string; authorization: string | null; signal: boolean }> = [];
    const fetchImpl = (async (input: string | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      seen.push({
        url: url.href,
        authorization: new Headers(init?.headers).get("authorization"),
        signal: init?.signal instanceof AbortSignal,
      });
      const route = routes[`${url.host}${decodeURIComponent(url.pathname)}`];
      return route ? route() : new Response("not found", { status: 404 });
    }) as typeof fetch;
    return { fetchImpl, seen, json, release, whisper, esrgan, sha };
  }

  async function check(overrides: Record<string, Route> = {}, env: NodeJS.ProcessEnv = {}) {
    const script = await import(driftScriptUrl);
    const routes = upstreamRoutes(overrides);
    const results = await script.checkDrift(manifest(), { fetchImpl: routes.fetchImpl, env });
    const byId = (id: string) => results.find((entry: { id: string }) => entry.id === id);
    return { results, byId, seen: routes.seen };
  }

  const { json, release, esrgan } = upstreamRoutes();

  it("reports every tracked component as current", async () => {
    const { results, byId, seen } = await check();
    expect(results.map((entry: { id: string }) => entry.id).sort()).toEqual([
      "antv-infographic", "ema-lightning", "hyperframes", "makemyclip",
      "opencode", "realesrgan", "seslen-tts", "tessdata", "whisper-cpp",
    ]);
    expect(results.every((entry: { status: string }) => entry.status === "current")).toBe(true);
    expect(byId("hyperframes").engines).toBe(">=22.19");
    expect(seen.every((request) => request.signal)).toBe(true);
  });

  it("classifies newer, ahead, scheme changes, and errors in isolation", async () => {
    const { byId } = await check({
      "registry.npmjs.org/hyperframes/latest": json({ version: NEWER }),
      "registry.npmjs.org/@makemyclip/editor/latest": json({ version: OLDER }),
      "api.github.com/repos/ggml-org/whisper.cpp/releases": json([
        release("v9.9.9", "whisper-bin-ubuntu-x64.tar.gz"),
      ]),
      "pypi.org/pypi/ema-lightning/json": () => new Response("boom", { status: 500 }),
      "registry.npmjs.org/@antv/infographic/latest": () => {
        throw new DOMException("The operation timed out.", "TimeoutError");
      },
    });
    expect(byId("hyperframes")).toMatchObject({ status: "newer-available", latest: NEWER });
    expect(byId("makemyclip").status).toBe("ahead");
    expect(byId("whisper-cpp").status).toBe("scheme-changed");
    expect(byId("ema-lightning")).toMatchObject({ status: "error", detail: expect.stringContaining("500") });
    expect(byId("antv-infographic")).toMatchObject({ status: "error", detail: expect.stringContaining("timed out") });
    expect(byId("tessdata").status).toBe("current");
  });

  it("ignores drafts, prereleases, and releases without the pinned asset kind", async () => {
    const path = "api.github.com/repos/xinntao/Real-ESRGAN/releases";
    const filtered = await check({
      [path]: json([
        release("v9.0.0", esrgan, { draft: true }),
        release("v8.0.0", esrgan, { prerelease: true }),
        release("v0.3.0", "source-only.zip"),
        release(`v${upstream.realesrgan.version}`, esrgan),
      ]),
    });
    expect(filtered.byId("realesrgan")).toMatchObject({ status: "current" });
    const renamed = await check({ [path]: json([release("v0.3.0", "renamed.tar.gz")]) });
    expect(renamed.byId("realesrgan").status).toBe("scheme-changed");
  });

  it("explains GitHub drift with the state of the pinned release", async () => {
    const pin = upstream["whisper-cpp"].version;
    const list = "api.github.com/repos/ggml-org/whisper.cpp/releases";
    const older = release("b1000", "whisper-bin-ubuntu-x64.tar.gz");
    const found = await check({
      [list]: json([older]),
      [`${list}/tags/${pin}`]: json(release(pin, "whisper-bin-ubuntu-x64.tar.gz", { prerelease: true })),
    });
    expect(found.byId("whisper-cpp")).toMatchObject({
      status: "ahead", detail: `pinned release ${pin}: prerelease=true, draft=false, matching asset=true`,
    });
    const gone = await check({ [list]: json([older]) });
    expect(gone.byId("whisper-cpp")).toMatchObject({
      status: "ahead", detail: expect.stringContaining(`pinned release ${pin}: lookup failed (HTTP 404`),
    });
  });

  it("counts prereleases only for a source that opts in, still skipping drafts and other assets", async () => {
    const { whisper } = upstreamRoutes();
    const pin = upstream["whisper-cpp"].version;
    const routes = {
      "api.github.com/repos/ggml-org/whisper.cpp/releases": json([
        release("b9999", whisper, { draft: true }),
        release("b9998", "source-only.zip", { prerelease: true }),
        release("b6000", whisper, { prerelease: true }),
        release("b1000", whisper),
      ]),
      "api.github.com/repos/xinntao/Real-ESRGAN/releases": json([
        release("v9.0.0", esrgan, { prerelease: true }),
        release(`v${upstream.realesrgan.version}`, esrgan),
      ]),
    };
    const opted = await check(routes);
    expect(opted.byId("whisper-cpp")).toMatchObject({ status: "newer-available", latest: "b6000" });
    expect(opted.byId("realesrgan").status).toBe("current");

    const script = await import(driftScriptUrl);
    for (const value of [undefined, false]) {
      const changed = manifest();
      changed.components["whisper-cpp"].source.includePrereleases = value;
      const results = await script.checkDrift(changed, { fetchImpl: upstreamRoutes(routes).fetchImpl, env: {} });
      expect(results.find((entry: { id: string }) => entry.id === "whisper-cpp"))
        .toMatchObject({ status: "ahead", latest: "b1000" });
    }
    const current = await check({
      "api.github.com/repos/ggml-org/whisper.cpp/releases": json([release(pin, whisper, { prerelease: true })]),
    });
    expect(current.byId("whisper-cpp").status).toBe("current");
  });

  it("rejects unsafe sources before any request", async () => {
    const script = await import(driftScriptUrl);
    const cases: Array<[string, string, string]> = [
      ["hyperframes", "name", "../../evil"],
      ["ema-lightning", "name", "--x"],
      ["realesrgan", "repo", "a/b/../../c"],
      ["realesrgan", "assetPattern", "^(a+)+$"],
    ];
    for (const [id, field, value] of cases) {
      const changed = manifest();
      changed.components[id].source[field] = value;
      const routes = upstreamRoutes();
      await expect(script.checkDrift(changed, { fetchImpl: routes.fetchImpl, env: {} }))
        .rejects.toThrow(`upstream-manifest-invalid: components.${id}.source.${field}`);
      expect(routes.seen).toEqual([]);
    }
  });

  it("rejects oversized responses, declared or streamed", async () => {
    const limit = 4 * 1024 * 1024;
    let pulled = 0;
    const endless = () => new Response(new ReadableStream({
      pull(controller) {
        pulled += 1;
        controller.enqueue(new Uint8Array(1024 * 1024).fill(32));
      },
    }));
    const { byId } = await check({
      "registry.npmjs.org/hyperframes/latest": endless,
      "pypi.org/pypi/ema-lightning/json": () =>
        new Response("{}", { headers: { "content-length": String(limit + 1) } }),
    });
    for (const id of ["hyperframes", "ema-lightning"]) {
      expect(byId(id)).toMatchObject({ status: "error", detail: expect.stringContaining("exceeds") });
    }
    expect(pulled).toBeLessThan(10);
    expect(byId("makemyclip").status).toBe("current");
  });

  it("never follows a redirect from a credentialed GitHub fetch", async () => {
    const leaked: string[] = [];
    const listen = async (handler: Parameters<typeof createServer>[1]) => {
      const server = createServer(handler);
      await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
      return { server, origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
    };
    const other = await listen((request, response) => {
      leaked.push(request.headers.authorization ?? "");
      response.end("[]");
    });
    const github = await listen((_request, response) => {
      response.writeHead(302, { location: `${other.origin}/releases` }).end();
    });
    try {
      const script = await import(driftScriptUrl);
      const routes = upstreamRoutes();
      const fetchImpl = (async (input: string | URL, init?: RequestInit) =>
        new URL(String(input)).host === "api.github.com"
          ? fetch(github.origin, init)
          : routes.fetchImpl(input, init)) as typeof fetch;
      const results = await script.checkDrift(manifest(), { fetchImpl, env: { GITHUB_TOKEN: "ghs_secret" } });
      expect(results.find((entry: { id: string }) => entry.id === "realesrgan").status).toBe("error");
      expect(leaked).toEqual([]);
    } finally {
      github.server.close();
      other.server.close();
    }
  });

  it("limits the number of components and concurrent requests", async () => {
    const script = await import(driftScriptUrl);
    const many = (count: number) => {
      const changed = manifest();
      for (let index = 0; index < count; index += 1) {
        changed.components[`extra-${index}`] = changed.components.hyperframes;
      }
      return changed;
    };
    let active = 0;
    let peak = 0;
    const fetchImpl = (async () => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((done) => setTimeout(done, 2));
      active -= 1;
      return new Response("", { status: 503 });
    }) as typeof fetch;
    expect(await script.checkDrift(many(12), { fetchImpl, env: {} })).toHaveLength(21);
    expect(peak).toBe(4);
    await expect(script.checkDrift(many(43), { fetchImpl, env: {} }))
      .rejects.toThrow("upstream-manifest-invalid: components");
  });

  it("reports host drift only at or above the supported ceiling", async () => {
    const path = "registry.npmjs.org/@opencode/plugin/latest";
    expect((await check({ [path]: json({ version: "2.99.0" }) })).byId("opencode").status).toBe("current");
    expect((await check({ [path]: json({ version: "3.0.0" }) })).byId("opencode").status).toBe("newer-available");
  });

  it("sends GITHUB_TOKEN only to api.github.com", async () => {
    const { seen } = await check({}, { GITHUB_TOKEN: "ghs_secret" });
    for (const request of seen) {
      const github = new URL(request.url).host === "api.github.com";
      expect(request.authorization, request.url).toBe(github ? "Bearer ghs_secret" : null);
    }
  });

  it("emits clean JSON, a step summary, and drift exit codes", async () => {
    const script = await import(driftScriptUrl);
    const summary = join(makeRepoFixture().root, "summary.md");
    const run = async (overrides: Record<string, Route>, manifestPath?: string) => {
      let stdout = "";
      const code = await script.main(["--json"], {
        fetchImpl: upstreamRoutes(overrides).fetchImpl,
        env: { GITHUB_STEP_SUMMARY: summary },
        write: (text: string) => { stdout += text; },
        ...(manifestPath ? { manifestPath } : {}),
      });
      return { code, stdout };
    };
    const current = await run({});
    expect(current.code).toBe(0);
    expect(JSON.parse(current.stdout)).toMatchObject({ checkedAt: expect.any(String), results: expect.any(Array) });
    expect(readFileSync(summary, "utf8")).toContain("| hyperframes |");
    const hf = "registry.npmjs.org/hyperframes/latest";
    expect((await run({ [hf]: json({ version: NEWER }) })).code).toBe(1);
    expect((await run({ [hf]: () => new Response("", { status: 503 }) })).code).toBe(2);
    const bad = join(dirname(summary), "bad.json");
    writeFileSync(bad, JSON.stringify({ schemaVersion: 9 }));
    const invalid = await run({}, bad);
    expect(invalid.code).toBe(2);
    expect(JSON.parse(invalid.stdout).error).toContain("upstream-manifest-invalid");
  });
});
