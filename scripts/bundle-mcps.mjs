#!/usr/bin/env node
/**
 * Bundles the built zero-dependency MCP servers (`mcps/oc-*`) into
 * `packages/oc-studio/mcps/` so `oc-studio` publishes as a single
 * self-contained npm package (plugin + Rune GUI + prompts + skills + 4 MCPs).
 */
import {
  chmodSync,
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  rmSync,
  statSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(scriptDir, "..");
const targetRoot = join(repoRoot, "packages", "oc-studio", "mcps");

const BUNDLED_MCPS = [
  { name: "oc-inkscape", dirs: ["dist", "skills"] },
  { name: "oc-gimp", dirs: ["dist", "skills"] },
  { name: "oc-krita", dirs: ["dist", "skills", "pykrita"] },
  { name: "oc-pixabay", dirs: ["dist", "skills"] },
];

function shouldCopy(srcPath) {
  const normalized = srcPath.replace(/\\/g, "/");
  if (/(?:^|\/)(?:__pycache__|\.pytest_cache|node_modules)(?:\/|$)/.test(normalized)) {
    return false;
  }
  if (/\.(?:pyc|pyo|tsbuildinfo)$/.test(normalized)) return false;
  return true;
}

/** Sources whose compiled `dist` counterpart is missing or older than the source. */
function findStaleSources(sourceDir) {
  const srcDir = join(sourceDir, "src");
  return readdirSync(srcDir, { recursive: true })
    .map(String)
    .filter((file) => file.endsWith(".ts") && !file.endsWith(".d.ts"))
    .filter((file) => {
      const output = join(sourceDir, "dist", file.replace(/\.ts$/, ".js"));
      return !existsSync(output) || statSync(output).mtimeMs < statSync(join(srcDir, file)).mtimeMs;
    });
}

// Validate every server before touching the existing bundle.
for (const server of BUNDLED_MCPS) {
  const sourceDir = join(repoRoot, "mcps", server.name);
  const entryPath = join(sourceDir, "dist", "index.js");
  if (!existsSync(entryPath)) {
    throw new Error(
      `Missing compiled MCP entrypoint ${entryPath}. Run \`npm run build --workspaces\` before bundling.`,
    );
  }
  for (const sub of server.dirs) {
    if (!existsSync(join(sourceDir, sub))) {
      throw new Error(`Missing declared MCP directory ${join(sourceDir, sub)}; refusing to bundle ${server.name}.`);
    }
  }
  const stale = findStaleSources(sourceDir);
  if (stale.length > 0) {
    throw new Error(
      `Stale compiled output in ${server.name} (${stale.join(", ")}). Run \`npm run build --workspaces\` before bundling.`,
    );
  }
}

rmSync(targetRoot, { recursive: true, force: true });
mkdirSync(targetRoot, { recursive: true });

for (const server of BUNDLED_MCPS) {
  const sourceDir = join(repoRoot, "mcps", server.name);
  const destDir = join(targetRoot, server.name);
  mkdirSync(destDir, { recursive: true });
  for (const sub of server.dirs) {
    cpSync(join(sourceDir, sub), join(destDir, sub), {
      recursive: true,
      force: true,
      filter: shouldCopy,
    });
  }
  const bundledEntry = join(destDir, "dist", "index.js");
  if (process.platform !== "win32" && existsSync(bundledEntry)) {
    try {
      const mode = statSync(bundledEntry).mode;
      chmodSync(bundledEntry, mode | 0o111);
    } catch {
      // Best-effort executable bit on POSIX.
    }
  }
}

// npm only packs files inside the package directory.
const changelog = join(repoRoot, "CHANGELOG.md");
if (existsSync(changelog)) {
  copyFileSync(changelog, join(repoRoot, "packages", "oc-studio", "CHANGELOG.md"));
}

console.log(
  `Bundled ${BUNDLED_MCPS.length} MCP servers into packages/oc-studio/mcps (${BUNDLED_MCPS.map((m) => m.name).join(", ")}).`,
);
