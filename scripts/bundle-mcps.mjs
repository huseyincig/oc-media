#!/usr/bin/env node
/**
 * Bundles the built zero-dependency MCP servers (`mcps/oc-*`) into
 * `packages/oc-studio/mcps/` so `oc-studio` publishes as a single
 * self-contained npm package (plugin + Rune GUI + prompts + skills + 4 MCPs).
 */
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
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

rmSync(targetRoot, { recursive: true, force: true });
mkdirSync(targetRoot, { recursive: true });

for (const server of BUNDLED_MCPS) {
  const sourceDir = join(repoRoot, "mcps", server.name);
  const entryPath = join(sourceDir, "dist", "index.js");
  if (!existsSync(entryPath)) {
    throw new Error(
      `Missing compiled MCP entrypoint ${entryPath}. Run \`npm run build --workspaces\` before bundling.`,
    );
  }
  const destDir = join(targetRoot, server.name);
  mkdirSync(destDir, { recursive: true });
  for (const sub of server.dirs) {
    const from = join(sourceDir, sub);
    if (!existsSync(from)) continue;
    cpSync(from, join(destDir, sub), {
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

console.log(
  `Bundled ${BUNDLED_MCPS.length} MCP servers into packages/oc-studio/mcps (${BUNDLED_MCPS.map((m) => m.name).join(", ")}).`,
);
