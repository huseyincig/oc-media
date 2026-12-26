#!/usr/bin/env node
/**
 * Checks that everything the oc-studio package declares or ships exists. Run after the build.
 * Exit codes: 0 complete, 1 problems found.
 */
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const PACKAGE_DIR = fileURLToPath(new URL("../packages/oc-studio/", import.meta.url));
const BUNDLED_MCPS = ["inkscape", "gimp", "krita", "pixabay"];
const GLOB = /[*?[\]{}!]/;
const SEMVER = /^(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*)){2}(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
const EXAMPLE_CONFIG = "examples/oc-studio.opencode-go.json";

function leaves(value, label) {
  if (value && typeof value === "object") {
    return Object.entries(value).flatMap(([key, child]) => leaves(child, `${label}[${key}]`));
  }
  return value === undefined ? [] : [[label, value]];
}

function escapes(base, path) {
  const rel = relative(base, path);
  return rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel);
}

export function checkPackage(packageDir = PACKAGE_DIR) {
  const base = resolve(packageDir);
  const errors = [];
  let checked = 0;

  const requireFile = (target, label) => {
    checked += 1;
    if (typeof target !== "string" || target === "") return void errors.push(`${label}: invalid target`);
    if (GLOB.test(target)) return void errors.push(`${label}: glob is not allowed: ${target}`);
    const path = resolve(base, target);
    if (escapes(base, path)) return void errors.push(`${label}: ${target} escapes the package`);
    if (!existsSync(path)) return void errors.push(`${label}: missing ${target}`);
    if (escapes(realpathSync(base), realpathSync(path))) errors.push(`${label}: ${target} escapes the package`);
  };
  const read = (file) => {
    try {
      return readFileSync(join(base, file), "utf8");
    } catch {
      errors.push(`missing ${file}`);
      return undefined;
    }
  };
  const readJson = (file) => {
    const text = read(file);
    if (text === undefined) return undefined;
    try {
      return JSON.parse(text);
    } catch {
      errors.push(`${file}: invalid JSON`);
      return undefined;
    }
  };

  const pkg = readJson("package.json");
  if (pkg) {
    for (const field of ["exports", "bin", "files"]) {
      for (const [label, target] of leaves(pkg[field], field)) requireFile(target, label);
    }
    if (!SEMVER.test(pkg.version ?? "")) errors.push("package.json: version must be valid SemVer");
    if (pkg.publishConfig?.access !== "public") errors.push('package.json: publishConfig.access must be "public"');
    if (pkg.name === "oc-studio" && pkg.repository?.directory !== "packages/oc-studio") {
      errors.push('package.json: repository.directory must be "packages/oc-studio"');
    }
  }
  readJson(EXAMPLE_CONFIG);

  // Monorepo-only checks: skipped when the sibling files do not exist.
  requireFile("CHANGELOG.md", "release notes");
  const rootChangelog = resolve(base, "../../CHANGELOG.md");
  const changelog = join(base, "CHANGELOG.md");
  if (existsSync(rootChangelog) && existsSync(changelog)
    && !readFileSync(rootChangelog).equals(readFileSync(changelog))) {
    errors.push("CHANGELOG.md: differs from the repository root CHANGELOG.md; run the bundle step");
  }
  for (const id of BUNDLED_MCPS) {
    const file = `../../mcps/oc-${id}/package.json`;
    if (!existsSync(resolve(base, file))) continue;
    const mcp = readJson(file);
    if (!mcp) continue;
    if (mcp.private !== true) errors.push(`mcps/oc-${id}/package.json: private must be true`);
    if (mcp.version !== pkg?.version) errors.push(`mcps/oc-${id}/package.json: version must equal the package version`);
  }
  for (const id of BUNDLED_MCPS) requireFile(`mcps/oc-${id}/dist/index.js`, "bundled MCP");

  const manifest = readJson("upstream-manifest.json");
  if (manifest !== undefined && manifest?.schemaVersion !== 1) {
    errors.push("upstream-manifest.json: schemaVersion must be 1");
  }

  const toml = read("gui-experimental/plugin.toml");
  if (toml !== undefined) {
    // Only the keys before the first table belong to the plugin itself.
    const top = toml.split(/^\s*\[/m)[0];
    for (const [key, value] of [["contract", "1.23"], ["entry", "init.js"], ["version", pkg?.version]]) {
      if (value === undefined) continue;
      const declared = new RegExp(`^${key}\\s*=\\s*"([^"]*)"`, "m").exec(top)?.[1];
      if (declared !== value) errors.push(`gui-experimental/plugin.toml: ${key} must be "${value}"`);
    }
  }
  requireFile("gui-experimental/init.js", "GUI entry");

  return { ok: errors.length === 0, checked, errors };
}

export function main(argv = process.argv.slice(2), { packageDir, write = (text) => process.stdout.write(text) } = {}) {
  const result = checkPackage(packageDir);
  if (argv.includes("--json")) write(`${JSON.stringify(result, null, 2)}\n`);
  else {
    for (const error of result.errors) write(`error: ${error}\n`);
    write(`package check: ${result.checked} targets, ${result.errors.length} errors\n`);
  }
  return result.ok ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(resolve(process.argv[1]))).href) {
  process.exitCode = main();
}
