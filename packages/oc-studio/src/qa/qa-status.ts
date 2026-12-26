/** Compares the proofs stored in qa-report.json rows with the files on disk now. */
import { lstatSync, readFileSync } from "node:fs";
import type { Stats } from "node:fs";
import { resolveWorkspacePath } from "../path-containment.js";
import { hashFile } from "./qa-hash.js";
import { MAX_QA_REPORT_BYTES, QA_REPORT_NAME, checkedOf, isRecord, proofsOf } from "./qa-report.js";
import type { AssetQaStatus, QaFileHash } from "./qa-types.js";

const MAX_CACHE_ENTRIES = 128;
const MAX_LISTING_BYTES = 512 * 1024 * 1024;

export interface QaStatusOptions {
  hash?: typeof hashFile;
  maxBytes?: number;
}

interface Listing {
  workspaceRoot: string;
  signal: AbortSignal | undefined;
  hash: typeof hashFile;
  remaining: number;
}

const cache = new Map<string, string>();
const inFlight = new Map<string, Promise<string>>();

const cacheKey = (absPath: string, stat: Stats): string =>
  JSON.stringify([absPath, stat.size, stat.mtimeMs, stat.ctimeMs, stat.ino]);

function remember(key: string, sha256: string): void {
  cache.delete(key);
  cache.set(key, sha256);
  if (cache.size > MAX_CACHE_ENTRIES) cache.delete(cache.keys().next().value!);
}

/** Records a hash already taken for these exact bytes, so listings need not read them again. */
export function seedHashCache(absPath: string, stat: Stats, sha256: string): void {
  remember(cacheKey(absPath, stat), sha256);
}

/** A regular, contained, non-symlink file, or undefined. */
function containedFile(workspaceRoot: string, path: string): { absPath: string; stat: Stats } | undefined {
  try {
    const absPath = resolveWorkspacePath(workspaceRoot, path);
    const stat = absPath === undefined ? undefined : lstatSync(absPath);
    return absPath !== undefined && stat?.isFile() ? { absPath, stat } : undefined;
  } catch {
    return undefined;
  }
}

async function cachedHash(absPath: string, stat: Stats, listing: Listing): Promise<string | undefined> {
  const key = cacheKey(absPath, stat);
  const hit = cache.get(key);
  if (hit !== undefined) {
    remember(key, hit);
    return hit;
  }
  const pending = inFlight.get(key);
  // Another caller's abort or failure is not ours; fall through and hash again.
  if (pending) {
    const shared = await pending.catch(() => undefined);
    if (shared !== undefined) return shared;
  }
  listing.signal?.throwIfAborted();
  if (stat.size > listing.remaining) return undefined;
  listing.remaining -= stat.size;
  const run = listing.hash(absPath, listing.signal).then(({ sha256 }) => sha256);
  inFlight.set(key, run);
  try {
    const sha256 = await run;
    remember(key, sha256);
    return sha256;
  } finally {
    if (inFlight.get(key) === run) inFlight.delete(key);
  }
}

async function fileStatus(proof: QaFileHash, listing: Listing): Promise<AssetQaStatus["files"][number]["hashStatus"]> {
  const found = containedFile(listing.workspaceRoot, proof.path);
  if (!found) return "missing";
  if (typeof proof.sizeBytes === "number" && proof.sizeBytes !== found.stat.size) return "changed";
  try {
    const sha256 = await cachedHash(found.absPath, found.stat, listing);
    return sha256 === undefined ? "unchecked" : sha256 === proof.sha256 ? "match" : "changed";
  } catch {
    listing.signal?.throwIfAborted();
    return "unchecked";
  }
}

const unavailable = (): AssetQaStatus => ({ hashStatus: "unavailable", stale: false, files: [] });

async function reportStatus(reportPath: string, listing: Listing): Promise<AssetQaStatus> {
  const found = containedFile(listing.workspaceRoot, reportPath);
  if (!found || found.stat.size > MAX_QA_REPORT_BYTES) return unavailable();
  let report: unknown;
  try {
    report = JSON.parse(readFileSync(found.absPath, "utf8"));
  } catch {
    return unavailable();
  }
  if (!isRecord(report)) return unavailable();

  const proofs = new Map(proofsOf(report).map((proof) => [proof.path, proof]));
  // Legacy entries may be relative to the project or the report folder.
  const bases = ["", /^projects\/[^/]+\//.exec(reportPath)?.[0] ?? "", reportPath.slice(0, reportPath.lastIndexOf("/") + 1)];
  const checked = checkedOf(report).map((entry) =>
    bases.map((base) => base + entry).find((path) => proofs.has(path)) ?? entry);

  const statuses = new Map<string, AssetQaStatus["files"][number]["hashStatus"]>();
  let overBudget = false;
  for (const path of new Set([...checked, ...proofs.keys()])) {
    listing.signal?.throwIfAborted();
    const proof = proofs.get(path);
    const status = proof ? await fileStatus(proof, listing) : "unchecked";
    if (proof && status === "unchecked") overBudget = true;
    statuses.set(path, status);
  }

  const stale = [...statuses.values()].some((status) => status === "changed" || status === "missing");
  const verified = checked.length > 0 && checked.every((path) => statuses.get(path) === "match");
  return {
    hashStatus: stale ? "stale" : overBudget ? "unavailable" : verified ? "verified" : "unverified",
    stale,
    files: [...statuses].map(([path, hashStatus]) => ({ path, hashStatus })),
  };
}

export async function annotateQaStatus(
  workspaceRoot: string,
  rows: Record<string, unknown>[],
  signal?: AbortSignal,
  options: QaStatusOptions = {},
): Promise<Record<string, unknown>[]> {
  const listing: Listing = {
    workspaceRoot, signal, hash: options.hash ?? hashFile, remaining: options.maxBytes ?? MAX_LISTING_BYTES,
  };
  const annotated: Record<string, unknown>[] = [];
  // Sequential, so one listing never hashes many large files at once.
  for (const row of rows) {
    const path = typeof row.path === "string" ? row.path : "";
    if (path.slice(path.lastIndexOf("/") + 1) !== QA_REPORT_NAME) {
      annotated.push(row);
      continue;
    }
    signal?.throwIfAborted();
    annotated.push({ ...row, qa: await reportStatus(path, listing) });
  }
  return annotated;
}
