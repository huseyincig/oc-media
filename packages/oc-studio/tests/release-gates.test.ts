import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));
const load = (name: string) => import(pathToFileURL(join(repoRoot, "scripts", `${name}.mjs`)).href);

const pack = await load("check-package");
const repo = await load("check-repository");

const MCPS = ["inkscape", "gimp", "krita", "pixabay"];
const PKG = "packages/oc-studio";

const tempDirs: string[] = [];
afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function fixture(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "oc-release-"));
  tempDirs.push(root);
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

describe("release package gate", () => {
  const manifest = {
    name: "oc-studio",
    version: "0.1.0",
    publishConfig: { access: "public" },
    repository: { directory: PKG },
    files: ["CHANGELOG.md"],
  };
  const toml = (version: string) => `contract = "1.23"\nentry = "init.js"\nversion = "${version}"\n`;
  const mcpManifest = (override: object = {}) => JSON.stringify({ private: true, version: "0.1.0", ...override });
  const monorepo: Record<string, string> = {
    "CHANGELOG.md": "# Changelog\n",
    [`${PKG}/CHANGELOG.md`]: "# Changelog\n",
    [`${PKG}/package.json`]: JSON.stringify(manifest),
    [`${PKG}/upstream-manifest.json`]: '{"schemaVersion":1}',
    [`${PKG}/examples/oc-studio.opencode-go.json`]: "{}",
    [`${PKG}/gui-experimental/plugin.toml`]: toml("0.1.0"),
    [`${PKG}/gui-experimental/init.js`]: "",
    ...Object.fromEntries(MCPS.map((id) => [`${PKG}/mcps/oc-${id}/dist/index.js`, ""])),
    ...Object.fromEntries(MCPS.map((id) => [`mcps/oc-${id}/package.json`, mcpManifest()])),
  };
  const check = (files: Record<string, string>) => pack.checkPackage(join(fixture(files), PKG));
  const withManifest = (override: object) => ({
    ...monorepo,
    [`${PKG}/package.json`]: JSON.stringify({ ...manifest, ...override }),
  });

  it("passes a releasable monorepo package", () => {
    expect(check(monorepo)).toMatchObject({ ok: true, errors: [] });
  });

  it.each([
    ["a non-SemVer version", withManifest({ version: "latest" }), /version must be valid SemVer/],
    ["missing publishConfig", withManifest({ publishConfig: undefined }), /publishConfig\.access/],
    ["restricted publishConfig", withManifest({ publishConfig: { access: "restricted" } }), /publishConfig\.access/],
    ["a wrong repository directory", withManifest({ repository: {} }), /repository\.directory/],
    ["a plugin.toml version mismatch", { ...monorepo, [`${PKG}/gui-experimental/plugin.toml`]: toml("0.2.0") },
      /plugin\.toml: version/],
    ["CHANGELOG.md drift", { ...monorepo, [`${PKG}/CHANGELOG.md`]: "# Old\n" }, /CHANGELOG\.md.*differs/],
    ["a publishable MCP", { ...monorepo, "mcps/oc-gimp/package.json": mcpManifest({ private: false }) },
      /oc-gimp\/package\.json: private/],
    ["an MCP version mismatch", { ...monorepo, "mcps/oc-krita/package.json": mcpManifest({ version: "0.0.9" }) },
      /oc-krita\/package\.json: version/],
    ["an invalid example", { ...monorepo, [`${PKG}/examples/oc-studio.opencode-go.json`]: "{" },
      /opencode-go\.json: invalid JSON/],
  ])("rejects %s", (_name, files, expected) => {
    const result = check(files);
    expect(result.ok).toBe(false);
    expect(result.errors.join("\n")).toMatch(expected);
  });

  it.each([`${PKG}/CHANGELOG.md`, `${PKG}/examples/oc-studio.opencode-go.json`])("rejects a missing %s", (path) => {
    const { [path]: _omitted, ...rest } = monorepo;
    expect(check(rest).errors.join("\n")).toContain(path.slice(PKG.length + 1));
  });

  it("ships a public, pinned and self-describing release", () => {
    const readJson = (path: string) => JSON.parse(readFileSync(join(repoRoot, path), "utf8"));
    const root = readJson("package.json");
    expect(root.scripts["release:check"]).toBe("npm run verify && npm pack --dry-run --workspace=packages/oc-studio");
    for (const range of Object.values(root.devDependencies)) expect(range).toMatch(/^\^\d+\.\d+\.\d+$/);
    const studio = readJson(`${PKG}/package.json`);
    expect(studio.author).toBe("Hüseyin Hadi Çığ (https://github.com/huseyincig)");
    expect(studio.files).toContain("CHANGELOG.md");
  });
});

describe("bundle step", () => {
  it("copies the root CHANGELOG.md into the oc-studio package", () => {
    const script = readFileSync(join(repoRoot, "scripts", "bundle-mcps.mjs"), "utf8");
    const files: Record<string, string> = { "scripts/bundle-mcps.mjs": script, "CHANGELOG.md": "# Changelog\n" };
    for (const id of MCPS) {
      for (const path of ["src/index.ts", "dist/index.js", "skills/s.md", "pykrita/p.py"]) {
        files[`mcps/oc-${id}/${path}`] = "";
      }
    }
    const root = fixture(files);
    mkdirSync(join(root, PKG), { recursive: true });
    execFileSync(process.execPath, [join(root, "scripts", "bundle-mcps.mjs")], { stdio: "pipe" });
    expect(readFileSync(join(root, PKG, "CHANGELOG.md"), "utf8")).toBe("# Changelog\n");
  });
});

describe("release terminology scope", () => {
  // Assembled so the forbidden root never appears in this file.
  const forbidden = ["Yar", "atıcı"].join("");
  const locales = `${PKG}/gui-experimental/locales`;

  function errorsFor(files: Record<string, string>): string[] {
    const root = fixture({ [`${locales}/en.json`]: "{}", [`${locales}/tr.json`]: "{}", ...files });
    execFileSync("git", ["init", "-q"], { cwd: root });
    execFileSync("git", ["add", "-A"], { cwd: root });
    return repo.checkRepository(root).errors;
  }

  it.each([
    "CHANGELOG.md",
    `${PKG}/CHANGELOG.md`,
    "README.tr.md",
    "docs/guide.md",
    "docs/assets/logo.svg",
    "mcps/README.md",
    "mcps/oc-gimp/README.md",
    "mcps/oc-gimp/skills/s/SKILL.md",
    "mcps/_template/README.md",
  ])("scans %s", (path) => {
    expect(errorsFor({ [path]: forbidden })).toEqual([`${path}:1: forbidden Turkish root`]);
  });

  it("skips binary docs and AGENTS.md", () => {
    expect(errorsFor({ "docs/shot.png": `\0${forbidden}`, "AGENTS.md": forbidden })).toEqual([]);
  });
});
