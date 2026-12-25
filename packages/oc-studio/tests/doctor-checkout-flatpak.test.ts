import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import {
  isMonorepoCheckout, mcpsRootOf, patchOpenCodeConfigText,
} from "../src/doctor/doctor-config-patch.js";
import { applyDoctor } from "../src/doctor/doctor-installers.js";
import { resolveKritaBridgePaths } from "../src/doctor/doctor-krita-bridge.js";
import { inspectOpenCodeConfig, probeOpenCodeConfig } from "../src/doctor/doctor-opencode-config.js";
import { probeRepoUpdate } from "../src/doctor/doctor-repo-probe.js";
import { createDoctorDeps } from "../src/doctor/doctor-types.js";
import { cleanupTempDirs, execResult, makeRepoFixture, makeTempDir } from "./doctor-fixtures.js";

afterEach(cleanupTempDirs);

// Loaded through a variable so this package's `rootDir` typecheck does not pull in oc-krita sources.
const kritaPathsModule = fileURLToPath(new URL("../../../mcps/oc-krita/src/krita-paths.ts", import.meta.url));
type ResolveFlatpakKritaPaths = (
  platform: NodeJS.Platform, env: NodeJS.ProcessEnv, homeDir: string, existsSync: (candidate: string) => boolean,
) => unknown;

const SERVERS = ["oc-inkscape", "oc-gimp", "oc-krita", "oc-pixabay"];

function makeNpmInstall() {
  const project = makeTempDir("oc-npm-");
  const packageRoot = join(project, "node_modules", "oc-studio");
  for (const server of SERVERS) {
    for (const root of [join(packageRoot, "mcps"), join(project, "mcps")]) {
      mkdirSync(join(root, server, "dist"), { recursive: true });
      mkdirSync(join(root, server, "skills"), { recursive: true });
      writeFileSync(join(root, server, "dist", "index.js"), "// fixture\n");
    }
  }
  mkdirSync(join(project, ".git"));
  return { project, packageRoot };
}

describe("monorepo checkout detection", () => {
  it("accepts only <repo>/packages/oc-studio beside <repo>/mcps", () => {
    const exists = (): boolean => true;
    expect(isMonorepoCheckout("/repo/packages/oc-studio", exists, "linux")).toBe(true);
    expect(isMonorepoCheckout("/repo/packages/oc-studio", () => false, "linux")).toBe(false);
    expect(isMonorepoCheckout("/app/node_modules/oc-studio", exists, "linux")).toBe(false);
    expect(isMonorepoCheckout("/a/node_modules/x/packages/oc-studio", exists, "linux")).toBe(false);
    expect(isMonorepoCheckout("/repo/vendor/oc-studio", exists, "linux")).toBe(false);
    expect(isMonorepoCheckout("C:\\repo\\Packages\\OC-Studio", exists, "win32")).toBe(true);
  });

  it("uses bundled MCPs and the package specifier for npm installs", () => {
    const { packageRoot } = makeNpmInstall();
    expect(mcpsRootOf(packageRoot, existsSync)).toBe(join(packageRoot, "mcps"));
    const patched = JSON.parse(patchOpenCodeConfigText("{}", { packageRoot }).content);
    expect(patched.plugins).toEqual(["oc-studio"]);
    expect(patched.mcp.servers["oc-gimp"].command[1]).toBe(
      join(packageRoot, "mcps", "oc-gimp", "dist", "index.js").replace(/\\/g, "/"),
    );
  });

  it("never runs repo-update commands for an npm install inside a git project", async () => {
    const { project, packageRoot } = makeNpmInstall();
    const calls: string[] = [];
    const deps = createDoctorDeps({
      platform: "linux",
      env: { HOME: project, PATH: join(project, "bin") },
      homeDir: project,
      workspaceDir: project,
      packageRoot,
      exec: async (file, args) => {
        calls.push(`${file} ${args.join(" ")}`);
        return execResult(file, args, { stdout: "true\n" });
      },
      fetchImpl: (async () => new Response("{}")) as typeof fetch,
    });
    expect((await probeRepoUpdate(deps)).status).toBe("skipped");
    const result = await applyDoctor(deps, { confirm: true, targets: ["repo-update"] });
    expect(result.actions[0]).toMatchObject({ status: "skipped", errorCode: "not-a-checkout" });
    expect(calls.filter((call) => /git (pull|status)|npm (install|run)/.test(call))).toEqual([]);
  });

  it("does not adopt an ancestor git repository for a checkout without its own .git", async () => {
    const fx = makeRepoFixture({ exec: async (file, args) => execResult(file, args, { stdout: "true\n" }) });
    expect((await probeRepoUpdate(fx.deps)).status).toBe("skipped");
  });
});

describe("stale managed config repair", () => {
  const oldRoot = "/gone/oc-studio-0.0.9/mcps";

  it("repairs missing entrypoints and preserves commands that cannot be checked", () => {
    const fx = makeRepoFixture();
    const custom = ["node", "--enable-source-maps", "/custom/server.js"];
    const input = JSON.stringify({
      mcp: { servers: {
        "oc-gimp": { type: "local", command: ["node", "/gone/elsewhere/dist/index.js"] },
        "oc-krita": { type: "local", command: custom },
        "oc-pixabay": { type: "local", command: ["node", "./relative.js"] },
      } },
    });
    const servers = JSON.parse(patchOpenCodeConfigText(input, { packageRoot: fx.packageRoot }).content).mcp.servers;
    expect(servers["oc-gimp"].command[1]).toBe(
      join(fx.root, "mcps", "oc-gimp", "dist", "index.js").replace(/\\/g, "/"),
    );
    expect(servers["oc-krita"].command).toEqual(custom);
    expect(servers["oc-pixabay"].command).toEqual(["node", "./relative.js"]);
  });

  it("repoints existing managed commands and skill paths, keeping comments and user entries", () => {
    const fx = makeRepoFixture();
    const old = join(makeTempDir("oc-old-"), "oc-media", "mcps").replace(/\\/g, "/");
    mkdirSync(join(old, "oc-gimp", "dist"), { recursive: true });
    writeFileSync(join(old, "oc-gimp", "dist", "index.js"), "");
    const current = (server: string): string => join(fx.root, "mcps", server, "skills").replace(/\\/g, "/");
    const input = `{
  "skills": [
    // mine
    "/home/me/skills",
    "${old}/oc-gimp/skills",
    "${current("oc-krita")}",
    "${oldRoot}/oc-krita/skills"
  ],
  "mcp": { "servers": { "oc-gimp": { "type": "local", "command": ["node", "${old}/oc-gimp/dist/index.js", "--flag"] } } }
}`;
    const { content } = patchOpenCodeConfigText(input, { packageRoot: fx.packageRoot });
    expect(content).toContain("// mine");
    expect(content).not.toContain(old);
    expect(content).not.toContain(oldRoot);
    const parsed = JSON.parse(content.replace("// mine", ""));
    expect(parsed.skills.filter((entry: string) => entry === current("oc-krita"))).toHaveLength(1);
    expect(parsed.skills).toContain("/home/me/skills");
    expect(parsed.skills).toContain(current("oc-gimp"));
    expect(parsed.mcp.servers["oc-gimp"].command).toEqual([
      "node", join(fx.root, "mcps", "oc-gimp", "dist", "index.js").replace(/\\/g, "/"), "--flag",
    ]);
    expect(patchOpenCodeConfigText(content, { packageRoot: fx.packageRoot }).changed).toBe(false);
  });

  it("reports outdated managed paths so apply does not skip them", () => {
    const fx = makeRepoFixture();
    const path = join(fx.workspaceDir, ".opencode", "opencode.json");
    mkdirSync(join(fx.workspaceDir, ".opencode"));
    const complete = patchOpenCodeConfigText("{}", { packageRoot: fx.packageRoot }).content;
    writeFileSync(path, complete);
    expect(probeOpenCodeConfig(fx.deps).status).toBe("ok");
    const config = JSON.parse(complete);
    config.skills.push(`${oldRoot}/oc-gimp/skills`);
    writeFileSync(path, JSON.stringify(config));
    expect(inspectOpenCodeConfig(fx.deps).staleManaged).toEqual([`skills: ${oldRoot}/oc-gimp/skills`]);
    expect(probeOpenCodeConfig(fx.deps)).toMatchObject({ status: "outdated", fixable: true });
  });
});

describe("Flatpak Krita paths", () => {
  const app = "/home/u/.var/app/org.kde.krita";
  const wrapper = "/var/lib/flatpak/exports/bin/org.kde.krita";
  const env = { PATH: "/usr/bin" };

  it.each([
    ["flatpak only", env, [wrapper], true],
    ["leftover sandbox data", env, [`${app}/data/krita`], true],
    ["native wins", env, [wrapper, "/usr/bin/krita"], false],
    ["KRITA_BIN flatpak", { KRITA_BIN: wrapper }, ["/usr/bin/krita"], true],
    ["KRITA_BIN native", { KRITA_BIN: "/opt/krita/bin/krita" }, [wrapper], false],
    ["nothing", env, [], false],
  ])("%s: doctor and oc-krita agree", async (_name, variables, present, flatpak) => {
    const { resolveFlatpakKritaPaths } = await import(kritaPathsModule) as {
      resolveFlatpakKritaPaths: ResolveFlatpakKritaPaths;
    };
    const exists = (candidate: string): boolean => present.includes(candidate);
    const doctor = resolveKritaBridgePaths("linux", variables, "/home/u", exists);
    const mcp = resolveFlatpakKritaPaths("linux", variables, "/home/u", exists);
    expect(doctor.dataDir).toBe(flatpak ? `${app}/data/krita` : "/home/u/.local/share/krita");
    expect(doctor.kritaRcPath).toBe(flatpak ? `${app}/config/kritarc` : "/home/u/.config/kritarc");
    if (flatpak) {
      const { kritaRcCandidates: _ignored, ...shared } = doctor;
      expect(mcp).toEqual(shared);
    } else expect(mcp).toBeUndefined();
  });
});

describe("prepack", () => {
  it("compiles oc-studio and every bundled MCP before bundling", () => {
    const read = (relative: string): string =>
      readFileSync(fileURLToPath(new URL(relative, import.meta.url)), "utf8");
    const steps: string[] = JSON.parse(read("../package.json")).scripts.prepack.split(" && ");
    const bundled = [...read("../../../scripts/bundle-mcps.mjs").matchAll(/name: "(oc-[a-z]+)"/g)].map((m) => m[1]);
    expect(steps).toEqual([
      "tsc -p tsconfig.build.json",
      ...bundled.map((name) => `tsc -p ../../mcps/${name}/tsconfig.build.json`),
      "node ../../scripts/bundle-mcps.mjs",
    ]);
  });
});
