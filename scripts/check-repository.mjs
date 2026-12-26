#!/usr/bin/env node
/**
 * Repository hygiene, Turkish terminology and locale parity for tracked files.
 * Exit codes: 0 clean, 1 problems found, 2 check failed.
 */
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { listTrackedFiles } from "./check-secrets.mjs";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const LOCALES = "packages/oc-studio/gui-experimental/locales";
const TERMINOLOGY_PREFIXES = [
  "packages/oc-studio/gui-experimental/",
  "packages/oc-studio/prompts/",
  "packages/oc-studio/skills/",
  "packages/oc-studio/src/",
  "docs/",
  "mcps/",
  "scripts/",
];
const TERMINOLOGY_FILES = new Set([
  "CHANGELOG.md",
  "README.md",
  "README.tr.md",
  "packages/oc-studio/CHANGELOG.md",
  "packages/oc-studio/README.md",
]);
const TERMINOLOGY_EXCLUDES = new Set(["scripts/check-repository.mjs"]);
const FORBIDDEN_ROOT = /yarat/;

const PATH_RULES = [
  ["backup or merge leftover", /\.bak[^/]*$|\.(?:orig|rej|swp)$/i],
  ["system file", /(?:^|\/)(?:\.DS_Store|Thumbs\.db)$/i],
  ["environment file", /(?:^|\/)\.env(?!\.example$)(?:\.[^/]*)?$/i],
  ["private artifact", /(?:^|\/)\.agentworks\//i],
  ["archive", /\.(?:tgz|tar\.gz|zip)$/i],
  ["nested AGENTS.md", /\/AGENTS\.md$/i],
];

export function checkPaths(files) {
  return files.flatMap((file) => {
    const rule = PATH_RULES.find(([, pattern]) => pattern.test(file));
    return rule ? [`${file}: ${rule[0]} must not be tracked`] : [];
  });
}

export function checkTerminology(entries) {
  return entries.flatMap(({ path, text }) =>
    text.split("\n").flatMap((line, index) =>
      FORBIDDEN_ROOT.test(line.toLocaleLowerCase("tr")) ? [`${path}:${index + 1}: forbidden Turkish root`] : []));
}

function keys(value, prefix = "") {
  return Object.entries(value).flatMap(([key, child]) =>
    child && typeof child === "object" ? keys(child, `${prefix}${key}.`) : [`${prefix}${key}`]);
}

export function checkLocaleParity(en, tr) {
  const sets = { "en.json": new Set(keys(en)), "tr.json": new Set(keys(tr)) };
  const missing = (from, to) =>
    [...sets[from]].filter((key) => !sets[to].has(key)).map((key) => `${to}: missing key ${key}`);
  return [...missing("en.json", "tr.json"), ...missing("tr.json", "en.json")];
}

function isRegularFile(path) {
  return lstatSync(path, { throwIfNoEntry: false })?.isFile() === true;
}

function isTerminologyTarget(file) {
  if (TERMINOLOGY_EXCLUDES.has(file)) return false;
  if (TERMINOLOGY_FILES.has(file)) return true;
  if (!TERMINOLOGY_PREFIXES.some((dir) => file.startsWith(dir))) return false;
  if (file.startsWith("mcps/") && !/^mcps\/oc-[^/]+\/src\/|\.md$/.test(file)) return false;
  return true;
}

export function checkRepository(root = ROOT) {
  const files = listTrackedFiles(root);
  const entries = files
    .filter((file) => isTerminologyTarget(file) && isRegularFile(join(root, file)))
    .map((path) => ({ path, text: readFileSync(join(root, path), "utf8") }))
    .filter(({ text }) => !text.includes("\0"));
  const errors = [...checkPaths(files), ...checkTerminology(entries)];

  const locales = ["en", "tr"].map((locale) => {
    const path = join(root, LOCALES, `${locale}.json`);
    try {
      if (!isRegularFile(path)) throw new Error("not a regular file");
      return JSON.parse(readFileSync(path, "utf8"));
    } catch {
      errors.push(`${basename(path)}: missing or invalid locale file`);
      return undefined;
    }
  });
  if (locales.every(Boolean)) errors.push(...checkLocaleParity(...locales));

  return { ok: errors.length === 0, checked: files.length, errors };
}

export function main(argv = process.argv.slice(2), { root, write = (text) => process.stdout.write(text) } = {}) {
  let result;
  try {
    result = checkRepository(root);
  } catch (error) {
    write(`repository check failed: ${error instanceof Error ? error.message : String(error)}\n`);
    return 2;
  }
  if (argv.includes("--json")) write(`${JSON.stringify(result, null, 2)}\n`);
  else {
    for (const error of result.errors) write(`error: ${error}\n`);
    write(`repository check: ${result.checked} tracked files, ${result.errors.length} errors\n`);
  }
  return result.ok ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(resolve(process.argv[1]))).href) {
  process.exitCode = main();
}
