/** Deterministic result hashing and a TTL-aware on-disk cache with atomic writes. */
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { CACHE_TTL_SECONDS } from "./config.js";
import { sweepStaleTempFiles } from "./workspace.js";
export const CACHE_KEY_PATTERN = /^[a-f0-9]{16}$/;
export const MAX_CACHE_FILE_BYTES = 10 * 1024 * 1024;
function canonicalize(value) {
    if (Array.isArray(value))
        return value.map(canonicalize);
    if (value !== null && typeof value === "object") {
        const source = value;
        const ordered = {};
        for (const key of Object.keys(source).sort()) {
            const child = source[key];
            if (child !== undefined)
                ordered[key] = canonicalize(child);
        }
        return ordered;
    }
    return value;
}
/** Stable JSON representation with recursively sorted object keys. */
export function stableSortedJson(value) {
    return JSON.stringify(canonicalize(value)) ?? "null";
}
/** Hash an endpoint and query parameters (ignoring page/per_page) into a 16-char result ID. */
export function computeResultId(endpoint, params) {
    const filtered = {};
    for (const [key, value] of Object.entries(params)) {
        if (key === "page" || key === "per_page")
            continue;
        filtered[key] = value;
    }
    const payload = `${endpoint}|${stableSortedJson(filtered)}`;
    return createHash("sha256").update(payload).digest("hex").slice(0, 16);
}
function isCacheEntry(value) {
    if (typeof value !== "object" || value === null || Array.isArray(value))
        return false;
    const created = value.created;
    return typeof created === "number" && Number.isFinite(created);
}
function readBoundedFile(file, maxBytes) {
    try {
        const stats = statSync(file);
        if (!stats.isFile())
            return { text: null, regular: false };
        if (stats.size > maxBytes)
            return { text: null, regular: true };
        return { text: readFileSync(file, "utf8"), regular: true };
    }
    catch {
        return { text: null, regular: false };
    }
}
export class DiskCache {
    cacheDir;
    ttlSeconds;
    now;
    constructor(cacheDir, ttlSeconds = CACHE_TTL_SECONDS, nowMs = Date.now) {
        this.cacheDir = path.resolve(cacheDir);
        this.ttlSeconds = ttlSeconds;
        this.now = typeof nowMs === "function" ? nowMs : () => nowMs;
        sweepStaleTempFiles(this.cacheDir);
    }
    fileFor(key) {
        if (!CACHE_KEY_PATTERN.test(key)) {
            throw new Error(`Invalid cache key: expected 16 lowercase hex characters.`);
        }
        return path.join(this.cacheDir, `${key}.json`);
    }
    isExpired(entry) {
        const age = this.now() - entry.created;
        return !Number.isFinite(age) || age >= this.ttlSeconds * 1000;
    }
    safeUnlink(file) {
        try {
            unlinkSync(file);
        }
        catch {
            // Missing or already removed files are fine.
        }
    }
    readExistingCreated(file) {
        const read = readBoundedFile(file, MAX_CACHE_FILE_BYTES);
        if (read.text === null)
            return null;
        try {
            const parsed = JSON.parse(read.text);
            if (isCacheEntry(parsed))
                return parsed.created;
        }
        catch {
            // Missing or corrupt existing files do not constrain a new timestamp.
        }
        return null;
    }
    get(key) {
        const file = this.fileFor(key);
        const read = readBoundedFile(file, MAX_CACHE_FILE_BYTES);
        if (read.text === null) {
            if (read.regular)
                this.safeUnlink(file);
            return null;
        }
        let parsed;
        try {
            parsed = JSON.parse(read.text);
        }
        catch {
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
    set(key, entry, options = {}) {
        const file = this.fileFor(key);
        mkdirSync(this.cacheDir, { recursive: true });
        const created = options.refresh
            ? this.now()
            : this.readExistingCreated(file) ??
                (typeof entry.created === "number" && Number.isFinite(entry.created) ? entry.created : this.now());
        const record = { ...entry, created };
        const temp = `${file}.tmp.${randomBytes(6).toString("hex")}`;
        try {
            writeFileSync(temp, JSON.stringify(record), "utf8");
            renameSync(temp, file);
        }
        catch (error) {
            this.safeUnlink(temp);
            throw error;
        }
        return record;
    }
    keys() {
        let names;
        try {
            names = readdirSync(this.cacheDir);
        }
        catch {
            return [];
        }
        const keys = [];
        for (const name of names) {
            const match = /^([a-f0-9]{16})\.json$/.exec(name);
            if (match)
                keys.push(match[1]);
        }
        return keys.sort();
    }
    delete(key) {
        const file = this.fileFor(key);
        try {
            unlinkSync(file);
            return true;
        }
        catch {
            return false;
        }
    }
    /** Remove expired and corrupt cache files, returning the number deleted. */
    purgeExpired() {
        sweepStaleTempFiles(this.cacheDir);
        let removed = 0;
        for (const key of this.keys()) {
            if (this.get(key) === null)
                removed += 1;
        }
        return removed;
    }
}
//# sourceMappingURL=cache.js.map