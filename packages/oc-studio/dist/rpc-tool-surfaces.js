/** Statuses reported for an embeddable Studio tool surface. */
export const TOOL_SURFACE_STATUS_VALUES = [
    "running",
    "stopped",
    "available",
    "unavailable",
];
export const HYPERFRAMES_TITLE = "HyperFrames Studio";
export const MAKEMYCLIP_TITLE = "MakeMyClip Timeline";
export const HYPERFRAMES_CAPABILITIES = ["embed", "browser", "selection"];
export const MAKEMYCLIP_CAPABILITIES = ["embed", "browser"];
export const TOOL_SURFACE_LAUNCH_TIMEOUT_MS = 15_000;
export const TOOL_SURFACE_LIST_TIMEOUT_MS = 6_000;
export const MAX_MANAGED_CLIP_PROCESSES = 4;
/** Tool identifiers accepted by the tool-surface RPC methods. */
export const TOOL_SURFACE_ID_VALUES = ["hyperframes", "makemyclip"];
const stringSchema = { type: "string" };
const toolSurfaceIdSchema = {
    type: "string",
    enum: [...TOOL_SURFACE_ID_VALUES],
};
const toolSurfaceInfoSchema = {
    type: "object",
    properties: {
        id: stringSchema,
        title: stringSchema,
        status: { type: "string", enum: [...TOOL_SURFACE_STATUS_VALUES] },
        url: stringSchema,
        projectDir: stringSchema,
        capabilities: { type: "array", items: stringSchema },
        detail: stringSchema,
        launchable: { type: "boolean" },
    },
    required: ["id", "title", "status"],
    additionalProperties: false,
};
/** JSON schemas and TypeScript interfaces for the additive tool-surface methods. */
export const TOOL_SURFACE_RPC_METHODS = {
    listToolSurfaces: {
        input: {
            type: "object",
            properties: {
                sessionID: { type: "string", minLength: 1 },
                project: stringSchema,
            },
            required: ["sessionID"],
            additionalProperties: false,
        },
        output: {
            type: "object",
            properties: {
                surfaces: { type: "array", items: toolSurfaceInfoSchema },
            },
            required: ["surfaces"],
            additionalProperties: false,
        },
    },
    launchToolSurface: {
        input: {
            type: "object",
            properties: {
                sessionID: { type: "string", minLength: 1 },
                toolId: toolSurfaceIdSchema,
                project: stringSchema,
                path: stringSchema,
            },
            required: ["sessionID", "toolId"],
            additionalProperties: false,
        },
        output: {
            type: "object",
            properties: {
                ok: { type: "boolean" },
                surface: toolSurfaceInfoSchema,
                error: stringSchema,
            },
            required: ["ok"],
            additionalProperties: false,
        },
    },
    stopToolSurface: {
        input: {
            type: "object",
            properties: {
                sessionID: { type: "string", minLength: 1 },
                toolId: toolSurfaceIdSchema,
                project: stringSchema,
            },
            required: ["sessionID", "toolId"],
            additionalProperties: false,
        },
        output: {
            type: "object",
            properties: {
                ok: { type: "boolean" },
                stopped: { type: "boolean" },
                error: stringSchema,
            },
            required: ["ok", "stopped"],
            additionalProperties: false,
        },
    },
    readToolContext: {
        input: {
            type: "object",
            properties: {
                sessionID: { type: "string", minLength: 1 },
                toolId: { type: "string", enum: ["hyperframes"] },
                project: stringSchema,
            },
            required: ["sessionID", "toolId"],
            additionalProperties: false,
        },
        output: {
            type: "object",
            properties: {
                ok: { type: "boolean" },
                selection: {},
                context: {},
                summary: stringSchema,
                error: stringSchema,
            },
            required: ["ok"],
            additionalProperties: false,
        },
    },
};
/** JSON schemas for the additive Phase 1 RPC events. */
export const TOOL_SURFACE_RPC_EVENTS = {
    "worker.updated": {
        schema: {
            type: "object",
            properties: {
                sessionID: stringSchema,
                workerId: stringSchema,
                roleId: stringSchema,
                status: stringSchema,
            },
            required: ["sessionID", "workerId", "roleId", "status"],
            additionalProperties: true,
        },
    },
    "assets.changed": {
        schema: {
            type: "object",
            properties: {
                sessionID: stringSchema,
                project: stringSchema,
            },
            required: ["sessionID"],
            additionalProperties: true,
        },
    },
    "toolSurface.updated": {
        schema: {
            type: "object",
            properties: {
                sessionID: stringSchema,
                toolId: stringSchema,
                status: stringSchema,
                url: stringSchema,
            },
            required: ["sessionID", "toolId", "status"],
            additionalProperties: true,
        },
    },
};
export { toolSurfaceInfoSchema };
/** Narrowing helper for plain JSON objects. */
export function isRecord(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}
/** Returns a trimmed non-empty string or undefined. */
export function nonEmpty(value) {
    return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}
/** Validates a URL and returns it only when it is http loopback on an explicit port. */
export function normalizeLoopbackUrl(raw) {
    const trimmed = raw.trim().replace(/[),.;]+$/, "");
    const match = /^http:\/\/(127\.0\.0\.1|localhost):(\d{1,5})(?:[/?#]|$)/i.exec(trimmed);
    if (!match)
        return undefined;
    const port = Number(match[2]);
    if (!Number.isInteger(port) || port < 1 || port > 65535)
        return undefined;
    return trimmed;
}
/** Returns true only for `http:` loopback URLs on `127.0.0.1` or `localhost`. */
export function isLoopbackUrl(raw) {
    return normalizeLoopbackUrl(raw) !== undefined;
}
/** Extracts raw URLs from CLI text output. */
export function extractUrls(text) {
    return (text.match(/https?:\/\/[^\s"'<>]+/gi) ?? [])
        .map((url) => url.trim().replace(/[),.;]+$/, ""))
        .filter(Boolean);
}
/** Parses JSON from raw output, tolerating log lines around the payload. */
export function parseJsonOutput(text) {
    const trimmed = text.trim();
    if (!trimmed)
        return undefined;
    const candidates = [trimmed];
    for (const line of trimmed.split(/\r?\n/)) {
        const candidate = line.trim();
        if (candidate.startsWith("{") || candidate.startsWith("["))
            candidates.push(candidate);
    }
    for (const [open, close] of [["{", "}"], ["[", "]"]]) {
        const start = trimmed.indexOf(open);
        const end = trimmed.lastIndexOf(close);
        if (start >= 0 && end > start)
            candidates.push(trimmed.slice(start, end + 1));
    }
    for (const candidate of candidates) {
        try {
            return JSON.parse(candidate);
        }
        catch {
            // Try next candidate.
        }
    }
    return undefined;
}
const PREFERRED_URL_KEYS = ["studiourl", "studio_url", "previewurl", "preview_url", "url", "address", "href", "endpoint", "serverurl", "server_url"];
const DIR_KEYS = ["dir", "directory", "path", "projectDir", "project_dir", "root", "cwd"];
/** Finds the preferred URL-like string in a structured JSON payload (studioUrl before serverUrl). */
export function structuredUrl(value, depth = 0) {
    if (depth > 4)
        return undefined;
    if (typeof value === "string")
        return /^https?:\/\//i.test(value.trim()) ? value.trim() : undefined;
    if (Array.isArray(value)) {
        for (const item of value) {
            const found = structuredUrl(item, depth + 1);
            if (found)
                return found;
        }
        return undefined;
    }
    if (!isRecord(value))
        return undefined;
    const lowered = new Map();
    for (const [key, entry] of Object.entries(value))
        lowered.set(key.toLowerCase(), entry);
    for (const preferred of PREFERRED_URL_KEYS) {
        const entry = lowered.get(preferred);
        if (typeof entry === "string" && entry.trim())
            return entry.trim();
    }
    for (const entry of Object.values(value)) {
        const found = structuredUrl(entry, depth + 1);
        if (found)
            return found;
    }
    return undefined;
}
/** Extracts a structured error message from a JSON tool payload when `ok === false`. */
export function structuredError(value) {
    if (!isRecord(value))
        return undefined;
    if (value.ok !== false && value.error === undefined)
        return undefined;
    if (typeof value.error === "string" && value.error.trim())
        return value.error.trim();
    if (isRecord(value.error)) {
        const msg = nonEmpty(value.error.message) ?? nonEmpty(value.error.detail) ?? nonEmpty(value.error.code);
        if (msg)
            return msg;
    }
    return nonEmpty(value.message);
}
/** Rejects if a subprocess promise does not settle before the timeout. */
export function withToolTimeout(promise, ms) {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("Tool command timed out.")), ms);
        timer.unref?.();
        promise.then((value) => { clearTimeout(timer); resolve(value); }, (error) => { clearTimeout(timer); reject(error); });
    });
}
/** Parses one stdout line for a loopback URL, rejecting any non-loopback URL. */
export function parseUrlLine(line) {
    for (const candidate of extractUrls(line)) {
        const url = normalizeLoopbackUrl(candidate);
        return url ? { kind: "valid", url } : { kind: "invalid" };
    }
    return { kind: "none" };
}
/** Resolves a loopback preview URL from command stdout/stderr, rejecting external URLs. */
export function selectedUrlFromOutput(stdout, stderr) {
    const parsedOut = parseJsonOutput(stdout);
    const parsedErr = parseJsonOutput(stderr);
    const structuredErr = structuredError(parsedOut) ?? structuredError(parsedErr);
    const structured = structuredUrl(parsedOut) ?? structuredUrl(parsedErr);
    if (structured) {
        const url = normalizeLoopbackUrl(structured);
        return url ? { url } : { error: "Non-loopback preview URL rejected." };
    }
    if (structuredErr)
        return { error: structuredErr };
    for (const text of [stdout, stderr]) {
        for (const candidate of extractUrls(text)) {
            const url = normalizeLoopbackUrl(candidate);
            return url ? { url } : { error: "Non-loopback preview URL rejected." };
        }
    }
    return { error: "No loopback preview URL was reported." };
}
/** Parses HyperFrames `preview --list --json` output into loopback preview items. */
export function parsePreviewItems(text) {
    const parsed = parseJsonOutput(text);
    let items = Array.isArray(parsed) ? parsed : [];
    if (isRecord(parsed) && items.length === 0) {
        const containers = [parsed];
        if (isRecord(parsed.result))
            containers.unshift(parsed.result);
        for (const container of containers) {
            for (const key of ["sessions", "previews", "servers", "items", "instances"]) {
                if (Array.isArray(container[key])) {
                    items = container[key];
                    break;
                }
            }
            if (items.length > 0)
                break;
        }
        if (items.length === 0) {
            const target = isRecord(parsed.result) ? parsed.result : parsed;
            if (structuredUrl(target))
                items = [target];
        }
    }
    const result = [];
    for (const item of items) {
        if (!isRecord(item))
            continue;
        if (typeof item.state === "string" && item.state.toLowerCase() === "stopped")
            continue;
        const rawUrl = structuredUrl(item);
        const url = rawUrl ? normalizeLoopbackUrl(rawUrl) : undefined;
        if (rawUrl && !url)
            continue;
        let dir;
        for (const key of DIR_KEYS) {
            const candidate = nonEmpty(item[key]);
            if (candidate) {
                dir = candidate;
                break;
            }
        }
        result.push({ ...(url ? { url } : {}), ...(dir ? { dir } : {}) });
    }
    return result;
}
//# sourceMappingURL=rpc-tool-surfaces.js.map