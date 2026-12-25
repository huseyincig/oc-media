/** MCP tool runtime construction, strict schemas and handlers for oc-pixabay. */
import path from "node:path";
import process from "node:process";
import { CACHE_TTL_SECONDS, MAX_IMAGE_BYTES, MAX_VIDEO_BYTES, loadConfig, maskedKey } from "./config.js";
import { PixabayClient } from "./client.js";
import { DiskCache } from "./cache.js";
import { IMAGE_SIZE_FIELDS, VIDEO_SIZES } from "./projections.js";
import { SearchService } from "./search.js";
import { Library } from "./library.js";
export function createPixabayRuntime(options = {}) {
    const config = loadConfig(options.env ?? process.env, options.homeDir);
    const client = new PixabayClient({
        apiKey: config.apiKey,
        fetchImpl: options.fetchImpl,
        sleepImpl: options.sleepImpl,
        timeoutMs: options.timeoutMs,
        maxRetries: options.maxRetries,
    });
    const cache = new DiskCache(config.cacheDir, CACHE_TTL_SECONDS, options.now);
    cache.purgeExpired();
    const search = new SearchService(client, cache);
    const library = new Library(config.libraryDir, config.manifestPath, options.fetchImpl, {
        timeoutMs: options.timeoutMs ?? 60_000,
    });
    return {
        config,
        client,
        cache,
        search,
        library,
        workspaceDir: path.resolve(options.workspaceDir ?? process.cwd()),
    };
}
const IMAGE_TYPES = ["all", "photo", "illustration", "vector"];
const ORIENTATIONS = ["all", "horizontal", "vertical"];
const VIDEO_TYPES = ["all", "film", "animation"];
const ORDERS = ["popular", "latest"];
const DOWNLOAD_SIZES = ["preview", "web", "large", "fullhd", "original", "vector", "medium", "small", "tiny"];
function textResult(value) {
    const text = typeof value === "string" ? value : JSON.stringify(value, null, 2);
    return { content: [{ type: "text", text }] };
}
function assertAllowed(args, allowed) {
    for (const key of Object.keys(args)) {
        if (!allowed.includes(key))
            throw new Error(`Unknown argument "${key}".`);
    }
}
function requiredString(args, name) {
    const value = args[name];
    if (typeof value !== "string" || value.trim() === "") {
        throw new Error(`Argument "${name}" is required and must be a non-empty string.`);
    }
    return value.trim();
}
function optionalString(args, name) {
    const value = args[name];
    if (value === undefined)
        return undefined;
    if (typeof value !== "string")
        throw new Error(`Argument "${name}" must be a string.`);
    const trimmed = value.trim();
    return trimmed === "" ? undefined : trimmed;
}
function optionalBoolean(args, name) {
    const value = args[name];
    if (value === undefined)
        return undefined;
    if (typeof value !== "boolean")
        throw new Error(`Argument "${name}" must be a boolean.`);
    return value;
}
function optionalInteger(args, name, minimum) {
    const value = args[name];
    if (value === undefined)
        return undefined;
    if (typeof value !== "number" || !Number.isInteger(value) || value < minimum) {
        throw new Error(`Argument "${name}" must be an integer >= ${minimum}.`);
    }
    return value;
}
function optionalEnum(args, name, allowed) {
    const value = optionalString(args, name);
    if (value === undefined)
        return undefined;
    if (!allowed.includes(value)) {
        throw new Error(`Argument "${name}" must be one of: ${allowed.join(", ")}.`);
    }
    return value;
}
function requiredHitId(args, name) {
    const value = args[name];
    if (typeof value === "number" && Number.isFinite(value))
        return value;
    if (typeof value === "string" && value.trim() !== "")
        return value.trim();
    throw new Error(`Argument "${name}" is required and must be a hit ID number or string.`);
}
function put(params, name, value) {
    if (value !== undefined)
        params[name] = value;
}
const stringProp = (description) => ({ type: "string", description });
const queryProp = (description) => ({
    type: "string",
    maxLength: 100,
    description,
});
const booleanProp = (description) => ({ type: "boolean", description });
function requiredQuery(args) {
    const value = requiredString(args, "query");
    if (value.length > 100) {
        throw new Error('Argument "query" must not exceed 100 characters (Pixabay API limit).');
    }
    return value;
}
const integerProp = (description) => ({
    type: "integer",
    minimum: 0,
    description,
});
const enumProp = (values, description) => ({
    type: "string",
    enum: [...values],
    description,
});
export function createPixabayTools(runtime) {
    return [
        {
            name: "pixabay_search_images",
            description: "Search Pixabay images and return up to 12 compact hits with attribution. Use pixabay_paginate for more results and pixabay_get_detail for full metadata.",
            inputSchema: {
                type: "object",
                properties: {
                    query: queryProp("Search query (required, max 100 characters)."),
                    image_type: enumProp(IMAGE_TYPES, "Filter by media type."),
                    orientation: enumProp(ORIENTATIONS, "Filter by image orientation."),
                    category: stringProp("Optional Pixabay category filter."),
                    colors: stringProp("Optional comma-separated color filter."),
                    editors_choice: booleanProp("Only return Editor's Choice images."),
                    order: enumProp(ORDERS, "Result ordering."),
                    min_width: integerProp("Minimum image width in pixels."),
                    min_height: integerProp("Minimum image height in pixels."),
                    safesearch: booleanProp("Enable safe search filtering."),
                    lang: stringProp("Language code for result tags."),
                    full_tags: booleanProp("Return all tags instead of the first 8."),
                },
                required: ["query"],
                additionalProperties: false,
            },
            async handler(args, context) {
                assertAllowed(args, [
                    "query",
                    "image_type",
                    "orientation",
                    "category",
                    "colors",
                    "editors_choice",
                    "order",
                    "min_width",
                    "min_height",
                    "safesearch",
                    "lang",
                    "full_tags",
                ]);
                const params = { q: requiredQuery(args) };
                put(params, "image_type", optionalEnum(args, "image_type", IMAGE_TYPES));
                put(params, "orientation", optionalEnum(args, "orientation", ORIENTATIONS));
                put(params, "category", optionalString(args, "category"));
                put(params, "colors", optionalString(args, "colors"));
                put(params, "editors_choice", optionalBoolean(args, "editors_choice"));
                put(params, "order", optionalEnum(args, "order", ORDERS));
                put(params, "min_width", optionalInteger(args, "min_width", 0));
                put(params, "min_height", optionalInteger(args, "min_height", 0));
                put(params, "safesearch", optionalBoolean(args, "safesearch"));
                put(params, "lang", optionalString(args, "lang"));
                const fullTags = optionalBoolean(args, "full_tags") ?? false;
                return textResult(await runtime.search.search("image", params, fullTags, context.signal));
            },
        },
        {
            name: "pixabay_search_videos",
            description: "Search Pixabay videos and return up to 12 compact hits with renditions and attribution. Use pixabay_paginate and pixabay_get_detail for more.",
            inputSchema: {
                type: "object",
                properties: {
                    query: queryProp("Search query (required, max 100 characters)."),
                    video_type: enumProp(VIDEO_TYPES, "Filter by video type."),
                    category: stringProp("Optional Pixabay category filter."),
                    editors_choice: booleanProp("Only return Editor's Choice videos."),
                    order: enumProp(ORDERS, "Result ordering."),
                    min_width: integerProp("Minimum video width in pixels."),
                    min_height: integerProp("Minimum video height in pixels."),
                    safesearch: booleanProp("Enable safe search filtering."),
                    lang: stringProp("Language code for result tags."),
                    full_tags: booleanProp("Return all tags instead of the first 8."),
                },
                required: ["query"],
                additionalProperties: false,
            },
            async handler(args, context) {
                assertAllowed(args, [
                    "query",
                    "video_type",
                    "category",
                    "editors_choice",
                    "order",
                    "min_width",
                    "min_height",
                    "safesearch",
                    "lang",
                    "full_tags",
                ]);
                const params = { q: requiredQuery(args) };
                put(params, "video_type", optionalEnum(args, "video_type", VIDEO_TYPES));
                put(params, "category", optionalString(args, "category"));
                put(params, "editors_choice", optionalBoolean(args, "editors_choice"));
                put(params, "order", optionalEnum(args, "order", ORDERS));
                put(params, "min_width", optionalInteger(args, "min_width", 0));
                put(params, "min_height", optionalInteger(args, "min_height", 0));
                put(params, "safesearch", optionalBoolean(args, "safesearch"));
                put(params, "lang", optionalString(args, "lang"));
                const fullTags = optionalBoolean(args, "full_tags") ?? false;
                return textResult(await runtime.search.search("video", params, fullTags, context.signal));
            },
        },
        {
            name: "pixabay_paginate",
            description: "Return the next 12 hits from a cached Pixabay search result, fetching another API page only when required.",
            inputSchema: {
                type: "object",
                properties: {
                    result_id: {
                        type: "string",
                        pattern: "^[a-f0-9]{16}$",
                        description: "Result ID returned by pixabay_search_images or pixabay_search_videos.",
                    },
                    full_tags: booleanProp("Return all tags instead of the first 8."),
                },
                required: ["result_id"],
                additionalProperties: false,
            },
            async handler(args, context) {
                assertAllowed(args, ["result_id", "full_tags"]);
                const resultId = requiredString(args, "result_id");
                const fullTags = optionalBoolean(args, "full_tags") ?? false;
                return textResult(await runtime.search.paginate(resultId, fullTags, context.signal));
            },
        },
        {
            name: "pixabay_get_detail",
            description: "Return full cached metadata and attribution for one hit from a cached search result, without API calls.",
            inputSchema: {
                type: "object",
                properties: {
                    result_id: {
                        type: "string",
                        pattern: "^[a-f0-9]{16}$",
                        description: "Result ID returned by a search tool.",
                    },
                    hit_id: {
                        type: ["integer", "string"],
                        description: "Hit ID from the cached search result.",
                    },
                },
                required: ["result_id", "hit_id"],
                additionalProperties: false,
            },
            handler(args) {
                assertAllowed(args, ["result_id", "hit_id"]);
                const resultId = requiredString(args, "result_id");
                const hitId = requiredHitId(args, "hit_id");
                return textResult(runtime.search.detail(resultId, hitId));
            },
        },
        {
            name: "pixabay_download_asset",
            description: "Download a cached hit to the local library, optionally exporting it into the workspace with attribution. Defaults to the web image size or medium video rendition.",
            inputSchema: {
                type: "object",
                properties: {
                    result_id: {
                        type: "string",
                        pattern: "^[a-f0-9]{16}$",
                        description: "Result ID returned by a search tool.",
                    },
                    hit_id: {
                        type: ["integer", "string"],
                        description: "Hit ID from the cached search result.",
                    },
                    size: enumProp(DOWNLOAD_SIZES, `Rendition size; defaults to web for images or medium for videos. Images support ${Object.keys(IMAGE_SIZE_FIELDS).join(", ")} (image hits only); videos support ${VIDEO_SIZES.join(", ")} (video hits only). "large" exists for both kinds; any other value from the other kind is rejected. Downloads are capped at ${MAX_IMAGE_BYTES / (1024 * 1024)} MiB for images and ${MAX_VIDEO_BYTES / (1024 * 1024)} MiB for videos.`),
                    save_to_workspace: booleanProp("Export the asset into the workspace (default true)."),
                    workspace_path: stringProp("Optional workspace-relative destination confined under assets/ or projects/<slug>/assets/ (updates that assets root's stock/ATTRIBUTION.md)."),
                },
                required: ["result_id", "hit_id"],
                additionalProperties: false,
            },
            async handler(args, context) {
                assertAllowed(args, ["result_id", "hit_id", "size", "save_to_workspace", "workspace_path"]);
                const resultId = requiredString(args, "result_id");
                const hitId = requiredHitId(args, "hit_id");
                const requestedSize = optionalString(args, "size");
                const saveToWorkspace = optionalBoolean(args, "save_to_workspace") ?? true;
                const workspacePath = optionalString(args, "workspace_path");
                const { entry, hit } = runtime.search.lookup(resultId, hitId);
                const kind = entry.kind;
                const size = requestedSize ?? (kind === "image" ? "web" : "medium");
                let url;
                if (kind === "image") {
                    const field = IMAGE_SIZE_FIELDS[size];
                    if (!field) {
                        throw new Error(`Invalid image size "${size}". Valid sizes: ${Object.keys(IMAGE_SIZE_FIELDS).join(", ")}.`);
                    }
                    url = hit[field];
                }
                else {
                    if (!VIDEO_SIZES.includes(size)) {
                        throw new Error(`Invalid video size "${size}". Valid sizes: ${VIDEO_SIZES.join(", ")}.`);
                    }
                    url = hit.videos?.[size]?.url;
                }
                if (typeof url !== "string" || url.trim() === "") {
                    throw new Error(`Size "${size}" is not available for this ${kind} hit.`);
                }
                const result = await runtime.library.download(hit, size, url, kind, {
                    saveToWorkspace,
                    workspaceDir: runtime.workspaceDir,
                    ...(workspacePath !== undefined ? { workspacePath } : {}),
                    ...(context.signal ? { signal: context.signal } : {}),
                });
                return textResult(result);
            },
        },
        {
            name: "pixabay_library_list",
            description: "List all media assets stored in the local Pixabay library with provenance metadata.",
            inputSchema: { type: "object", properties: {}, additionalProperties: false },
            handler(args) {
                assertAllowed(args, []);
                const entries = runtime.library.list();
                return textResult({ count: entries.length, entries });
            },
        },
        {
            name: "pixabay_library_remove",
            description: "Remove a stored asset from the local Pixabay library by its entry ID.",
            inputSchema: {
                type: "object",
                properties: {
                    entry_id: stringProp("Library entry ID, for example image-12345-web."),
                },
                required: ["entry_id"],
                additionalProperties: false,
            },
            handler(args) {
                assertAllowed(args, ["entry_id"]);
                const entryId = requiredString(args, "entry_id");
                if (!runtime.library.remove(entryId))
                    throw new Error(`Library entry not found: ${entryId}`);
                return textResult({ removed: true, entry_id: entryId });
            },
        },
        {
            name: "pixabay_status",
            description: "Report server configuration, masked API key status, storage paths, cached result count, library count and rate-limit state.",
            inputSchema: { type: "object", properties: {}, additionalProperties: false },
            handler(args) {
                assertAllowed(args, []);
                runtime.cache.purgeExpired();
                return textResult({
                    server: { name: "oc-pixabay", version: "0.1.0" },
                    api_key: maskedKey(runtime.config.apiKey),
                    using_demo_key: runtime.config.usingDemoKey,
                    data_dir: runtime.config.dataDir,
                    cache_dir: runtime.config.cacheDir,
                    cache_ttl_seconds: CACHE_TTL_SECONDS,
                    library_dir: runtime.config.libraryDir,
                    manifest_path: runtime.config.manifestPath,
                    cache_entries: runtime.cache.keys().length,
                    library_entries: runtime.library.count(),
                    rate_limit: runtime.client.rateLimit.snapshot,
                });
            },
        },
    ];
}
//# sourceMappingURL=tools.js.map