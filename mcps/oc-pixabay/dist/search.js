/** Search result windowing, pagination and detail lookup backed by the disk cache. */
import { API_PAGE_SIZE, SLICE_SIZE } from "./config.js";
import { IMAGE_ENDPOINT, normalizeParams, VIDEO_ENDPOINT, } from "./client.js";
import { computeResultId } from "./cache.js";
import { attribution, attributionNotice, slimImage, slimVideo } from "./projections.js";
export class ResultExpiredError extends Error {
    resultId;
    constructor(resultId) {
        super(`Cached result "${resultId}" is missing or expired. Run the search again.`);
        this.resultId = resultId;
        this.name = "ResultExpiredError";
    }
}
export class HitNotFoundError extends Error {
    resultId;
    hitId;
    constructor(resultId, hitId) {
        super(`Hit "${hitId}" was not found in cached result "${resultId}".`);
        this.resultId = resultId;
        this.hitId = hitId;
        this.name = "HitNotFoundError";
    }
}
function canonicalKind(kind) {
    const lower = kind.toLowerCase();
    if (lower === "image" || lower === "images")
        return "image";
    if (lower === "video" || lower === "videos")
        return "video";
    throw new Error(`Unsupported search kind: ${String(kind)}`);
}
function endpointFor(kind) {
    return kind === "image" ? IMAGE_ENDPOINT : VIDEO_ENDPOINT;
}
function cleanSearchParams(params) {
    const normalized = normalizeParams(params, "", API_PAGE_SIZE);
    const clean = {};
    for (const [name, value] of Object.entries(normalized)) {
        if (name === "key" || name === "page" || name === "per_page")
            continue;
        clean[name] = value;
    }
    return clean;
}
function isSearchCacheEntry(value) {
    if (typeof value !== "object" || value === null)
        return false;
    const entry = value;
    return (typeof entry.created === "number" &&
        typeof entry.result_id === "string" &&
        (entry.kind === "image" || entry.kind === "video") &&
        typeof entry.endpoint === "string" &&
        typeof entry.params === "object" &&
        entry.params !== null &&
        Array.isArray(entry.hits) &&
        typeof entry.total_hits === "number" &&
        typeof entry.pages_fetched === "number" &&
        typeof entry.page_size === "number" &&
        typeof entry.cursor === "number");
}
export class SearchService {
    client;
    cache;
    constructor(client, cache) {
        this.client = client;
        this.cache = cache;
    }
    readEntry(resultId) {
        if (!/^[a-f0-9]{16}$/.test(resultId))
            return null;
        const raw = this.cache.get(resultId);
        return isSearchCacheEntry(raw) ? raw : null;
    }
    requireEntry(resultId) {
        const entry = this.readEntry(resultId);
        if (!entry)
            throw new ResultExpiredError(resultId);
        return entry;
    }
    async fetchPage(entry, page, signal) {
        const params = { ...entry.params, page, per_page: entry.page_size };
        if (entry.kind === "image") {
            const response = await this.client.searchImages(params, signal);
            return {
                hits: Array.isArray(response.hits) ? response.hits : [],
                totalHits: typeof response.totalHits === "number" ? response.totalHits : undefined,
                total: typeof response.total === "number" ? response.total : undefined,
            };
        }
        const response = await this.client.searchVideos(params, signal);
        return {
            hits: Array.isArray(response.hits) ? response.hits : [],
            totalHits: typeof response.totalHits === "number" ? response.totalHits : undefined,
            total: typeof response.total === "number" ? response.total : undefined,
        };
    }
    buildResult(entry, offset, fullTags) {
        const rawHits = entry.hits.slice(offset, offset + SLICE_SIZE);
        const hits = entry.kind === "image"
            ? rawHits.map((hit) => slimImage(hit, fullTags))
            : rawHits.map((hit) => slimVideo(hit, fullTags));
        const available = Math.max(entry.total_hits, entry.hits.length);
        return {
            result_id: entry.result_id,
            kind: entry.kind,
            offset,
            returned: hits.length,
            total_hits: entry.total_hits,
            cached_hits: entry.hits.length,
            more: offset + hits.length < available,
            attribution_notice: rawHits.map((hit) => attributionNotice(hit)).join("\n"),
            hits,
        };
    }
    async search(kindInput, params, fullTags = false, signal) {
        const kind = canonicalKind(kindInput);
        const endpoint = endpointFor(kind);
        const cleanParams = cleanSearchParams(params);
        const resultId = computeResultId(endpoint, cleanParams);
        let entry = this.readEntry(resultId);
        if (!entry) {
            const first = await this.fetchPage({
                created: 0,
                result_id: resultId,
                kind,
                endpoint,
                params: cleanParams,
                hits: [],
                total_hits: 0,
                total: 0,
                pages_fetched: 0,
                page_size: API_PAGE_SIZE,
                cursor: 0,
            }, 1, signal);
            const totalHits = first.totalHits ?? first.total ?? first.hits.length;
            const stored = this.cache.set(resultId, {
                result_id: resultId,
                kind,
                endpoint,
                params: cleanParams,
                hits: first.hits,
                total_hits: totalHits,
                total: first.total ?? totalHits,
                pages_fetched: 1,
                page_size: API_PAGE_SIZE,
                cursor: 0,
            });
            if (!isSearchCacheEntry(stored))
                throw new Error("Failed to store search result in cache.");
            entry = stored;
        }
        else if (entry.cursor !== 0) {
            const stored = this.cache.set(resultId, { ...entry, cursor: 0 });
            entry = isSearchCacheEntry(stored) ? stored : { ...entry, cursor: 0 };
        }
        return this.buildResult(entry, 0, fullTags);
    }
    async paginate(resultId, fullTags = false, signal) {
        let entry = this.requireEntry(resultId);
        const offset = entry.cursor + SLICE_SIZE;
        const moreOnServer = entry.pages_fetched * entry.page_size < entry.total_hits;
        let refresh = false;
        if (offset + SLICE_SIZE > entry.hits.length && moreOnServer) {
            const page = entry.pages_fetched + 1;
            const next = await this.fetchPage(entry, page, signal);
            const hits = [...entry.hits, ...next.hits];
            const exhausted = next.hits.length === 0;
            refresh = !exhausted;
            entry = {
                ...entry,
                hits,
                total_hits: exhausted ? hits.length : (next.totalHits ?? entry.total_hits),
                total: exhausted ? hits.length : (next.total ?? entry.total),
                pages_fetched: page,
                cursor: offset,
            };
        }
        else {
            entry = { ...entry, cursor: offset };
        }
        const stored = this.cache.set(resultId, entry, { refresh });
        if (isSearchCacheEntry(stored))
            entry = stored;
        return this.buildResult(entry, offset, fullTags);
    }
    lookup(resultId, hitId) {
        const entry = this.requireEntry(resultId);
        const target = String(hitId);
        const hit = entry.hits.find((candidate) => String(candidate.id) === target);
        if (!hit)
            throw new HitNotFoundError(resultId, hitId);
        return { entry, hit };
    }
    getHit(resultId, hitId) {
        return this.lookup(resultId, hitId).hit;
    }
    detail(resultId, hitId) {
        const { entry, hit } = this.lookup(resultId, hitId);
        return {
            ...hit,
            result_id: entry.result_id,
            kind: entry.kind,
            attribution: attribution(hit),
            attribution_notice: attributionNotice(hit),
        };
    }
}
//# sourceMappingURL=search.js.map