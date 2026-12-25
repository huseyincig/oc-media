/** Deterministic result hashing and a TTL-aware on-disk cache with atomic writes. */
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { CACHE_TTL_SECONDS } from "./config.js";
import { sweepStaleTempFiles } from "./workspace.js";

export const CACHE_KEY_PATTERN = /^[a-f0-9]{16}$/;
export const MAX_CACHE_FILE_BYTES = 10 * 1024 * 1024;

export interface CacheEntry {
  created: number;
  [key: string]: unknown;
}

export type CacheEntryInput = Record<string, unknown> & { created?: number };

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value !== null && typeof value === "object") {
    const source = value as Record<string, unknown>;
    const ordered: Record<string, unknown> = {};
    for (const key of Object.keys(source).sort()) {
      const child = source[key];
      if (child !== undefined) ordered[key] = canonicalize(child);
    }
    return ordered;
  }
  return value;
}

/** Stable JSON representation with recursively sorted object keys. */
export function stableSortedJson(value: unknown): string {
  return JSON.stringify(canonicalize(value)) ?? "null";
}

/** Hash an endpoint and query parameters (ignoring page/per_page) into a 16-char result ID. */
export function computeResultId(endpoint: string, params: Record<string, unknown>): string {
  const filtered: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(params)) {
    if (key === "page" || key === "per_page") continue;
    filtered[key] = value;
  }
  const payload = `${endpoint}|${stableSortedJson(filtered)}`;
  return createHash("sha256").update(payload).digest("hex").slice(0, 16);
}

function isCacheEntry(value: unknown): value is CacheEntry {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const created = (value as Record<string, unknown>).created;
  return typeof created === "number" && Number.isFinite(created);
}

function readBoundedFile(file: string, maxBytes: number): { text: string | null; regular: boolean } {
  try {
    const stats = statSync(file);
    if (!stats.isFile()) return { text: null, regular: false };
    if (stats.size > maxBytes) return { text: null, regular: true };
    return { text: readFileSync(file, "utf8"), regular: true };
  } catch {
    return { text: null, regular: false };
  }
}

export class DiskCache {
  readonly cacheDir: string;
  readonly ttlSeconds: number;
  private readonly now: () => number;

  constructor(
    cacheDir: string,
    ttlSeconds: number = CACHE_TTL_SECONDS,
    nowMs: (() => number) | number = Date.now,
  ) {
    this.cacheDir = path.resolve(cacheDir);
    this.ttlSeconds = ttlSeconds;
    this.now = typeof nowMs === "function" ? nowMs : () => nowMs;
    sweepStaleTempFiles(this.cacheDir);
  }

  private fileFor(key: string): string {
    if (!CACHE_KEY_PATTERN.test(key)) {
      throw new Error(`Invalid cache key: expected 16 lowercase hex characters.`);
    }
    return path.join(this.cacheDir, `${key}.json`);
  }

  private isExpired(entry: CacheEntry): boolean {
    const age = this.now() - entry.created;
    return !Number.isFinite(age) || age >= this.ttlSeconds * 1000;
  }

  private safeUnlink(file: string): void {
    try {
      unlinkSync(file);
    } catch {
      // Missing or already removed files are fine.
    }
  }

  private readExistingCreated(file: string): number | null {
    const read = readBoundedFile(file, MAX_CACHE_FILE_BYTES);
    if (read.text === null) return null;
    try {
      const parsed: unknown = JSON.parse(read.text);
      if (isCacheEntry(parsed)) return parsed.created;
    } catch {
      // Missing or corrupt existing files do not constrain a new timestamp.
    }
    return null;
  }

  get(key: string): CacheEntry | null {
    const file = this.fileFor(key);
    const read = readBoundedFile(file, MAX_CACHE_FILE_BYTES);
    if (read.text === null) {
      if (read.regular) this.safeUnlink(file);
      return null;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(read.text);
    } catch {
      this.safeUnlink(file);
      return null;
    }
    if (!isCacheEntry(parsed) || this.isExpired(parsed)) {
      this.safeUnlink(file);
      return null;
    }
    return parsed;
  }

  /** Pass `refresh` when `entry` holds newly fetched data so its TTL restarts. */
  set(key: string, entry: CacheEntryInput, options: { refresh?: boolean } = {}): CacheEntry {
    const file = this.fileFor(key);
    mkdirSync(this.cacheDir, { recursive: true });
    const created = options.refresh
      ? this.now()
      : this.readExistingCreated(file) ??
        (typeof entry.created === "number" && Number.isFinite(entry.created) ? entry.created : this.now());
    const record: CacheEntry = { ...entry, created };
    const temp = `${file}.tmp.${randomBytes(6).toString("hex")}`;
    try {
      writeFileSync(temp, JSON.stringify(record), "utf8");
      renameSync(temp, file);
    } catch (error) {
      this.safeUnlink(temp);
      throw error;
    }
    return record;
  }

  keys(): string[] {
    let names: string[];
    try {
      names = readdirSync(this.cacheDir);
    } catch {
      return [];
    }
    const keys: string[] = [];
    for (const name of names) {
      const match = /^([a-f0-9]{16})\.json$/.exec(name);
      if (match) keys.push(match[1]);
    }
    return keys.sort();
  }

  delete(key: string): boolean {
    const file = this.fileFor(key);
    try {
      unlinkSync(file);
      return true;
    } catch {
      return false;
    }
  }

  /** Remove expired and corrupt cache files, returning the number deleted. */
  purgeExpired(): number {
    sweepStaleTempFiles(this.cacheDir);
    let removed = 0;
    for (const key of this.keys()) {
      if (this.get(key) === null) removed += 1;
    }
    return removed;
  }
}
