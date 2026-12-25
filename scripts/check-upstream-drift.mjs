#!/usr/bin/env node
/**
 * Compares the pins in packages/oc-studio/upstream-manifest.json with the latest upstream releases.
 * Exit codes: 0 current, 1 drift, 2 invalid manifest or failed lookups.
 */
import { appendFileSync, readFileSync, realpathSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const MANIFEST_PATH = fileURLToPath(new URL("../packages/oc-studio/upstream-manifest.json", import.meta.url));
const TIMEOUT_MS = 10_000;
const TRACKED_POLICIES = new Set(["tested", "exact", "artifact", "host"]);
const MAX_COMPONENTS = 50;
const CONCURRENCY = 4;
const MAX_RESPONSE_BYTES = 4 * 1024 * 1024;

// Mirrors the source rules in src/doctor/upstream-manifest.ts.
const VERSION = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}$/;
const NPM_NAME = /^(?:@[a-z0-9~-][a-z0-9._~-]*\/)?[a-z0-9~-][a-z0-9._~-]*$/;
const PYPI_NAME = /^[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?$/;
const REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const RISKY_REGEX = [
  /\\[1-9]|\\k</,
  /\)[+*{]/,
  /(?:[+*?]|\{\d+,?\d*\})\s*\)[+*?{]/,
  /(?<!\\)(?:[+*]|\{\d+,?\d*\})[+*{]/,
];

function comparable(version) {
  const match = String(version).trim().match(/^([A-Za-z]*)(\d+(?:\.\d+)*)([^+]*)(?:\+.*)?$/);
  if (!match) return undefined;
  const suffix = match[3].toLowerCase();
  const stage = suffix === "" ? 0
    : /^[-.]?post\.?\d*$/.test(suffix) ? 1
      : /^(?:-[0-9a-z.-]+|\.?(?:a|b|rc|alpha|beta|dev|pre)\.?\d*)$/.test(suffix) ? -1
        : undefined;
  if (stage === undefined) return undefined;
  const prefix = match[1].toLowerCase();
  return { prefix: prefix === "v" ? "" : prefix, numbers: match[2].split(".").map(Number), stage, suffix };
}

/** Mirrors compareVersions in src/doctor/upstream-manifest.ts (a test keeps them in step). */
export function compareVersions(a, b) {
  const left = comparable(a);
  const right = comparable(b);
  if (!left || !right || left.prefix !== right.prefix) return undefined;
  const length = Math.max(left.numbers.length, right.numbers.length);
  for (let index = 0; index < length; index += 1) {
    const difference = (left.numbers[index] ?? 0) - (right.numbers[index] ?? 0);
    if (difference !== 0) return difference < 0 ? -1 : 1;
  }
  if (left.stage !== right.stage) return left.stage < right.stage ? -1 : 1;
  const order = left.suffix.localeCompare(right.suffix, "en", { numeric: true });
  return order === 0 ? 0 : order < 0 ? -1 : 1;
}

function invalid(path) {
  throw new Error(`upstream-manifest-invalid: ${path}`);
}

function matches(value, pattern) {
  return typeof value === "string" && pattern.test(value);
}

function validateSource({ type, name, repo, assetPattern }, path) {
  if (type === "npm" || type === "pypi") {
    if (!matches(name, type === "npm" ? NPM_NAME : PYPI_NAME) || name.length > 214 || name.includes("..")) {
      invalid(`${path}.name`);
    }
  } else if (type === "github") {
    if (!matches(repo, REPO) || repo.split("/").some((segment) => segment === "." || segment === "..")) {
      invalid(`${path}.repo`);
    }
    if (assetPattern === undefined) return;
    if (typeof assetPattern !== "string" || assetPattern.length > 128 ||
        RISKY_REGEX.some((risky) => risky.test(assetPattern))) {
      invalid(`${path}.assetPattern`);
    }
    try {
      new RegExp(assetPattern);
    } catch {
      invalid(`${path}.assetPattern`);
    }
  } else invalid(`${path}.type`);
}

function trackedComponents(manifest) {
  if (manifest?.schemaVersion !== 1) invalid("schemaVersion");
  if (!manifest.components || typeof manifest.components !== "object") invalid("components");
  const tracked = Object.entries(manifest.components).filter(
    ([, component]) => component?.source && TRACKED_POLICIES.has(component.policy),
  );
  if (tracked.length === 0 || tracked.length > MAX_COMPONENTS) invalid("components");
  for (const [id, component] of tracked) {
    const path = `components.${id}`;
    validateSource(component.source, `${path}.source`);
    const pin = component.policy === "host" ? "below" : "version";
    if (!matches(component[pin], VERSION)) invalid(`${path}.${pin}`);
  }
  return tracked;
}

async function readCapped(response, host) {
  const tooLarge = () => new Error(`response from ${host} exceeds ${MAX_RESPONSE_BYTES} bytes`);
  if (Number(response.headers.get("content-length")) > MAX_RESPONSE_BYTES) {
    await response.body?.cancel();
    throw tooLarge();
  }
  const chunks = [];
  let size = 0;
  // Throwing inside `for await` cancels the stream.
  for await (const chunk of response.body ?? []) {
    size += chunk.byteLength;
    if (size > MAX_RESPONSE_BYTES) throw tooLarge();
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

async function fetchJson(fetchImpl, url, headers) {
  const { host } = new URL(url);
  // Redirects are refused so a token is never replayed elsewhere; a moved source needs a manifest update.
  const response = await fetchImpl(url, { headers, redirect: "error", signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!response.ok) throw new Error(`HTTP ${response.status} from ${host}`);
  return JSON.parse(await readCapped(response, host));
}

function fetchGithub(path, { fetchImpl, env }) {
  return fetchJson(fetchImpl, `https://api.github.com/repos/${path}`, {
    accept: "application/vnd.github+json",
    "user-agent": "oc-studio-upstream-drift",
    ...(env.GITHUB_TOKEN ? { authorization: `Bearer ${env.GITHUB_TOKEN}` } : {}),
  });
}

/** Explains GitHub drift, e.g. a pin that the release filter itself excludes. Never changes the status. */
async function describePinnedRelease(component, options) {
  const tag = component.releasePage?.split("/releases/tag/")[1]?.replaceAll("{version}", component.version) ??
    component.version;
  try {
    const release = await fetchGithub(`${component.source.repo}/releases/tags/${encodeURIComponent(tag)}`, options);
    const pattern = component.source.assetPattern ? new RegExp(component.source.assetPattern) : undefined;
    const asset = pattern ? `, matching asset=${Boolean(release.assets?.some((entry) => pattern.test(entry.name)))}` : "";
    return `pinned release ${tag}: prerelease=${Boolean(release.prerelease)}, draft=${Boolean(release.draft)}${asset}`;
  } catch (error) {
    return `pinned release ${tag}: lookup failed (${error instanceof Error ? error.message : String(error)})`;
  }
}

async function latestGithubRelease(source, options) {
  const releases = await fetchGithub(`${source.repo}/releases?per_page=30`, options);
  if (!Array.isArray(releases)) throw new Error("unexpected GitHub releases response");
  const published = releases.filter(
    (release) => !release.draft && (source.includePrereleases === true || !release.prerelease),
  );
  if (published.length === 0) throw new Error("no published releases found");
  const pattern = source.assetPattern ? new RegExp(source.assetPattern) : undefined;
  const matching = pattern
    ? published.filter((release) => release.assets?.some((asset) => pattern.test(asset.name)))
    : published;
  // The API orders by creation date, so a later backport must not hide a higher version.
  return matching
    .map((release) => release.tag_name)
    .reduce((best, tag) => (best === undefined || compareVersions(tag, best) === 1 ? tag : best), undefined);
}

async function latestVersion(source, options) {
  const { fetchImpl } = options;
  if (source.type === "github") return { latest: await latestGithubRelease(source, options) };
  if (source.type === "pypi") {
    const body = await fetchJson(fetchImpl, `https://pypi.org/pypi/${source.name}/json`);
    if (typeof body?.info?.version !== "string") throw new Error("unexpected PyPI response");
    return { latest: body.info.version };
  }
  const body = await fetchJson(fetchImpl, `https://registry.npmjs.org/${source.name}/latest`);
  if (typeof body?.version !== "string") throw new Error("unexpected npm response");
  return { latest: body.version, engines: body.engines?.node };
}

function classify(component, latest) {
  if (latest === undefined) return "scheme-changed";
  if (component.policy === "host") {
    const order = compareVersions(latest, component.below);
    if (order === undefined) return "scheme-changed";
    return order === -1 ? "current" : "newer-available";
  }
  const order = compareVersions(latest, component.version);
  if (order === undefined) return "scheme-changed";
  return order === 0 ? "current" : order === 1 ? "newer-available" : "ahead";
}

async function mapBounded(items, limit, task) {
  const results = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await task(items[index]);
    }
  }));
  return results;
}

export async function checkDrift(manifest, { fetchImpl = fetch, env = process.env } = {}) {
  return mapBounded(trackedComponents(manifest), CONCURRENCY, async ([id, component]) => {
    const pinned = component.policy === "host" ? `>=${component.min} <${component.below}` : component.version;
    const base = { id, policy: component.policy, source: component.source.type, pinned };
    try {
      const { latest, engines } = await latestVersion(component.source, { fetchImpl, env });
      const status = classify(component, latest);
      const detail = status !== "current" && component.source.type === "github"
        ? await describePinnedRelease(component, { fetchImpl, env })
        : latest === undefined ? "no release has a matching asset" : undefined;
      return {
        ...base,
        ...(latest !== undefined ? { latest } : {}),
        ...(engines ? { engines } : {}),
        status,
        ...(detail ? { detail } : {}),
      };
    } catch (error) {
      return { ...base, status: "error", detail: error instanceof Error ? error.message : String(error) };
    }
  });
}

function cell(value) {
  return String(value ?? "-").replaceAll("|", "\\|").replaceAll(/\r?\n/g, " ");
}

function markdownTable(results) {
  const rows = results.map((entry) =>
    `| ${[entry.id, entry.pinned, entry.latest, entry.status, entry.engines, entry.detail].map(cell).join(" | ")} |`);
  return [
    "| Component | Pinned | Latest | Status | Node engines | Detail |",
    "| --- | --- | --- | --- | --- | --- |",
    ...rows,
  ].join("\n");
}

export async function main(argv = process.argv.slice(2), options = {}) {
  const {
    fetchImpl = fetch,
    env = process.env,
    manifestPath = MANIFEST_PATH,
    write = (text) => process.stdout.write(text),
  } = options;
  const json = argv.includes("--json");
  const checkedAt = new Date().toISOString();
  let results;
  try {
    results = await checkDrift(JSON.parse(readFileSync(manifestPath, "utf8")), { fetchImpl, env });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    write(json ? `${JSON.stringify({ checkedAt, error: message, results: [] })}\n` : `${message}\n`);
    return 2;
  }
  const table = markdownTable(results);
  write(json ? `${JSON.stringify({ checkedAt, results }, null, 2)}\n` : `${table}\n`);
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `## Upstream drift\n\n${table}\n`);
  if (results.some((entry) => entry.status === "error")) return 2;
  return results.some((entry) => entry.status !== "current") ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(resolve(process.argv[1]))).href) {
  process.exitCode = await main();
}
