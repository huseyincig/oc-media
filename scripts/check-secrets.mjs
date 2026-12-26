#!/usr/bin/env node
/**
 * Scans tracked files for credential literals. Matched values are never printed.
 * Exit codes: 0 clean, 1 findings, 2 scan failed.
 */
import { execFileSync } from "node:child_process";
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const MAX_FILE_BYTES = 2 * 1024 * 1024;
const BINARY_PROBE_BYTES = 8000;
const SKIPPED_DIRS = /(?:^|\/)node_modules\//;
const PLACEHOLDER = /EXAMPLE|PLACEHOLDER|REDACTED|x{8}|0{8}/i;

// A capture group, when present, is the secret value the placeholder filter inspects.
const PATTERNS = [
  ["private-key", /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----/g],
  ["github-token", /gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{60,}/g],
  ["ai-provider-key", /(?<![\w-])sk-(?:ant-)?(?=[A-Za-z_-]*\d)[A-Za-z0-9_-]{32,}/g],
  ["aws-access-key", /AKIA[0-9A-Z]{16}/g],
  ["google-api-key", /AIza[0-9A-Za-z_-]{35}/g],
  ["slack-token", /xox[baprs]-[A-Za-z0-9-]{20,}/g],
  ["pixabay-key", /(?:PIXABAY\w{0,40}?KEY\w{0,20}["']?\s*[:=]\s*["']?|[?&]key=)(\d{6,10}-[0-9a-f]{20,40})/g],
];

export function scanText(text) {
  const findings = [];
  text.split("\n").forEach((content, index) => {
    for (const [pattern, regex] of PATTERNS) {
      const real = [...content.matchAll(regex)].some((match) => !PLACEHOLDER.test(match[1] ?? match[0]));
      if (real) findings.push({ line: index + 1, pattern });
    }
  });
  return findings;
}

/** Returns undefined for anything that is not a readable regular text file inside the root. */
function readText(root, file) {
  try {
    const path = join(root, file);
    const stats = lstatSync(path);
    if (!stats.isFile() || stats.size > MAX_FILE_BYTES) return undefined;
    if (!realpathSync(path).startsWith(`${realpathSync(root)}${sep}`)) return undefined;
    const buffer = readFileSync(path);
    return buffer.subarray(0, BINARY_PROBE_BYTES).includes(0) ? undefined : buffer.toString("utf8");
  } catch (error) {
    if (error?.code === "ENOENT" || error?.code === "ENOTDIR") return undefined;
    throw error;
  }
}

export function scanFiles(root, files) {
  return files.filter((file) => !SKIPPED_DIRS.test(file)).flatMap((path) => {
    const text = readText(root, path);
    return text === undefined ? [] : scanText(text).map((finding) => ({ path, ...finding }));
  });
}

export function listTrackedFiles(root) {
  const output = execFileSync("git", ["ls-files", "-z"], {
    cwd: root, encoding: "utf8", shell: false, maxBuffer: 16 * 1024 * 1024,
  });
  return output.split("\0").filter(Boolean);
}

export function main(argv = process.argv.slice(2), options = {}) {
  const { root = ROOT, files, write = (text) => process.stdout.write(text) } = options;
  let findings;
  try {
    findings = scanFiles(root, files ?? listTrackedFiles(root));
  } catch (error) {
    write(`secret check failed: ${error instanceof Error ? error.message : String(error)}\n`);
    return 2;
  }
  const ok = findings.length === 0;
  if (argv.includes("--json")) write(`${JSON.stringify({ ok, findings }, null, 2)}\n`);
  else {
    for (const { path, line, pattern } of findings) write(`${path}:${line} ${pattern}\n`);
    write(`secret check: ${findings.length} findings\n`);
  }
  return ok ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(resolve(process.argv[1]))).href) {
  process.exitCode = main();
}
