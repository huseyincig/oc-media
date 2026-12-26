import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const LIMIT = 500;

/** Legacy files over the limit, at their exact size. Ratchet down only; never add. */
const DEBT: Record<string, number> = {
  "mcps/oc-krita/src/krita-runner.ts": 547,
  "packages/oc-studio/src/config.ts": 531,
  "packages/oc-studio/src/doctor/doctor-config-patch.ts": 634,
  "packages/oc-studio/src/doctor/doctor-installers.ts": 559,
  "packages/oc-studio/src/doctor/doctor-krita-bridge.ts": 590,
  "packages/oc-studio/src/doctor/doctor-local-tools.ts": 648,
  "packages/oc-studio/src/doctor/doctor-opencode-config.ts": 536,
  "packages/oc-studio/src/doctor/doctor-probes-apps.ts": 558,
  "packages/oc-studio/src/doctor/doctor-video-tools.ts": 551,
  "packages/oc-studio/src/fonts/fonts-install.ts": 732,
  "packages/oc-studio/src/index.ts": 616,
  "packages/oc-studio/src/rpc-tool-surfaces.ts": 533,
  "packages/oc-studio/src/server-handlers.ts": 539,
  "packages/oc-studio/src/tool-surfaces.ts": 728,
};

/**
 * Existing cycles broken at load time by a require() inside a function body.
 * Remove an entry once its edge is gone; do not add new ones.
 */
const DEFERRED_CYCLE_EDGES: ReadonlyArray<readonly [from: string, to: string]> = [
  [
    "packages/oc-studio/gui-experimental/shell/embed-surface.js",
    "packages/oc-studio/gui-experimental/shell/studio-registry-redact.js",
  ],
];

function sourceFiles(root: string): string[] {
  return readdirSync(root, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name === "node_modules" || entry.name === "dist") return [];
    const path = join(root, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.(?:ts|js|mjs)$/.test(entry.name) ? [path] : [];
  });
}

function lineCount(path: string): number {
  const text = readFileSync(path, "utf8");
  return text.split("\n").length - (text.endsWith("\n") ? 1 : 0);
}

const posix = (path: string): string => relative(REPO, path).split(sep).join("/");

const ESM_EDGE =
  /^\s*(?:import|export)\s+(?!type\b)(?:[^'";]*?\s+from\s+)?["'](\.{1,2}\/[^'"]+)["']|\bimport\(\s*["'](\.{1,2}\/[^'"]+)["']\s*\)(?!\.[A-Z])/gm;
const CJS_EDGE = /\brequire\(\s*["'](\.{1,2}\/[^'"]+)["']\s*\)/g;

/** Relative runtime imports of one module (type-only ones are erased). */
function runtimeImports(path: string): string[] {
  const text = readFileSync(path, "utf8");
  const typescript = path.endsWith(".ts");
  return [...text.matchAll(typescript ? ESM_EDGE : CJS_EDGE)].map((match) => {
    const specifier = (match[1] ?? match[2])!;
    return resolve(dirname(path), typescript ? specifier.replace(/\.js$/, ".ts") : specifier);
  });
}

const mcpRoots = readdirSync(join(REPO, "mcps"))
  .filter((name) => name.startsWith("oc-"))
  .map((name) => `mcps/${name}/src`);

describe("module size guard", () => {
  it("keeps every source module within the line limit", () => {
    const roots = [
      "packages/oc-studio/src",
      "packages/oc-studio/gui-experimental",
      "scripts",
      ...mcpRoots,
    ];
    const violations: string[] = [];
    for (const root of roots) {
      const files = sourceFiles(join(REPO, root));
      if (files.length === 0) violations.push(`${root}: no source files scanned`);
      for (const file of files) {
        const name = posix(file);
        const lines = lineCount(file);
        const allowed = DEBT[name] ?? LIMIT;
        if (lines > allowed) violations.push(`${name}: ${lines} lines > ${allowed}`);
      }
    }
    for (const name of Object.keys(DEBT)) {
      const path = join(REPO, name);
      if (!statSync(path, { throwIfNoEntry: false })) violations.push(`${name}: missing DEBT path`);
      else if (lineCount(path) <= LIMIT) violations.push(`${name}: remove stale DEBT entry`);
      else if (lineCount(path) !== DEBT[name]) {
        violations.push(`${name}: set DEBT to the current ${lineCount(path)} lines, never higher`);
      }
    }
    expect(violations).toEqual([]);
  });

  it.each([
    "packages/oc-studio/src",
    "packages/oc-studio/gui-experimental",
    ...mcpRoots,
  ])("has no runtime import cycles in %s", (root) => {
    const files = sourceFiles(join(REPO, root));
    const graph = new Map(files.map((file) => [file, runtimeImports(file)]));
    for (const [from, to] of DEFERRED_CYCLE_EDGES) {
      if (!from.startsWith(`${root}/`)) continue;
      const source = join(REPO, from);
      const target = join(REPO, to);
      expect(graph.get(source), `stale deferred edge from ${from}`).toContain(target);
      // Column-zero declarations run at load time, which would make the cycle real.
      expect(readFileSync(source, "utf8")).not.toMatch(
        new RegExp(`^(?:var|let|const)\\b.*require\\(.*${to.split("/").pop()}`, "m"),
      );
      graph.set(source, graph.get(source)!.filter((edge) => edge !== target));
    }
    const done = new Set<string>();
    const stack: string[] = [];
    const cycles: string[] = [];
    const visit = (file: string): void => {
      if (done.has(file)) return;
      const at = stack.indexOf(file);
      if (at >= 0) {
        cycles.push([...stack.slice(at), file].map(posix).join(" -> "));
        return;
      }
      stack.push(file);
      for (const next of graph.get(file) ?? []) visit(next);
      stack.pop();
      done.add(file);
    };
    files.forEach(visit);
    // An edge that resolves to no scanned file would silently escape the check.
    const edges = [...graph.values()].flat();
    expect(edges.length).toBeGreaterThan(0);
    expect(edges.filter((edge) => !graph.has(edge)).map(posix)).toEqual([]);
    expect(cycles).toEqual([]);
  });
});
