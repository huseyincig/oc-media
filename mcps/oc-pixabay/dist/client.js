/** HTTP client for the Pixabay image and video APIs with retry, rate-limit and secret handling. */
import { API_PAGE_SIZE, MAX_API_BYTES, scrubSecret } from "./config.js";
export const IMAGE_ENDPOINT = "https://pixabay.com/api/";
export const VIDEO_ENDPOINT = "https://pixabay.com/api/videos/";
export class PixabayError extends Error {
    status;
    statusCode;
    retryable;
    constructor(message, status = null, retryable = false) {
        super(message);
        this.name = "PixabayError";
        this.status = status;
        this.statusCode = status;
        this.retryable = retryable;
    }
}
function readHeader(headers, name) {
    const maybe = headers;
    if (typeof maybe.get === "function")
        return maybe.get(name);
    const record = headers;
    const key = Object.keys(record).find((entry) => entry.toLowerCase() === name.toLowerCase());
    return key === undefined ? null : (record[key] ?? null);
}
function parseHeaderNumber(headers, name) {
    const raw = readHeader(headers, name);
    if (raw === null || raw.trim() === "")
        return null;
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? parsed : null;
}
/** Latest rate-limit headers observed from API responses. */
export class RateLimitState {
    limit = null;
    remaining = null;
    reset_seconds = null;
    update(headers) {
        this.limit = parseHeaderNumber(headers, "x-ratelimit-limit") ?? this.limit;
        this.remaining = parseHeaderNumber(headers, "x-ratelimit-remaining") ?? this.remaining;
        this.reset_seconds = parseHeaderNumber(headers, "x-ratelimit-reset") ?? this.reset_seconds;
    }
    reset() {
        this.limit = null;
        this.remaining = null;
        this.reset_seconds = null;
    }
    get snapshot() {
        return { limit: this.limit, remaining: this.remaining, reset_seconds: this.reset_seconds };
    }
    get state() {
        return this.snapshot;
    }
    toJSON() {
        return this.snapshot;
    }
}
/** Normalize API query parameters: drop empty/falsy noise, stringify booleans, force defaults. */
export function normalizeParams(params, apiKey, pageSize = API_PAGE_SIZE) {
    const normalized = {};
    for (const [name, value] of Object.entries(params)) {
        if (value === undefined || value === null || value === "" || value === false || value === 0)
            continue;
        normalized[name] = value === true ? "true" : String(value);
    }
    normalized.key = apiKey !== undefined ? apiKey : (normalized.key ?? "");
    normalized.page = normalized.page ?? "1";
    normalized.per_page = normalized.per_page ?? String(pageSize);
    return normalized;
}
function createAbortError(reason) {
    const message = reason instanceof Error ? reason.message : typeof reason === "string" && reason !== "" ? reason : "Request aborted.";
    const error = new Error(message);
    error.name = "AbortError";
    return error;
}
function throwIfAborted(signal) {
    if (signal?.aborted)
        throw createAbortError(signal.reason);
}
function retryDelaySeconds(headers, attempt) {
    const retryAfter = readHeader(headers, "retry-after");
    if (retryAfter !== null && retryAfter.trim() !== "") {
        const numeric = Number(retryAfter);
        if (Number.isFinite(numeric) && numeric >= 0)
            return Math.min(60, numeric);
        const dateMs = Date.parse(retryAfter);
        if (Number.isFinite(dateMs))
            return Math.min(60, Math.max(0, (dateMs - Date.now()) / 1000));
    }
    const reset = readHeader(headers, "x-ratelimit-reset");
    if (reset !== null && reset.trim() !== "") {
        const numeric = Number(reset);
        if (Number.isFinite(numeric) && numeric >= 0)
            return Math.min(60, numeric);
    }
    return Math.min(60, 2 ** attempt);
}
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
function validateApiUrl(raw) {
    let parsed;
    try {
        parsed = new URL(raw);
    }
    catch {
        throw new Error("Invalid Pixabay API URL.");
    }
    if (parsed.protocol !== "https:")
        throw new Error("Pixabay API URL must use HTTPS.");
    const hostname = parsed.hostname.toLowerCase();
    if (hostname !== "pixabay.com" && !hostname.endsWith(".pixabay.com")) {
        throw new Error(`Pixabay API URL host is not allowed: ${hostname || "(empty)"}.`);
    }
    if (parsed.username !== "" || parsed.password !== "") {
        throw new Error("Pixabay API URL must not contain credentials.");
    }
    if (parsed.port !== "")
        throw new Error("Pixabay API URL must use the standard HTTPS port.");
    return parsed;
}
export class PixabayClient {
    rateLimit = new RateLimitState();
    timeoutMs;
    maxRetries;
    apiKey;
    fetchImpl;
    sleepImpl;
    constructor(options) {
        this.apiKey = options.apiKey;
        this.fetchImpl = options.fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
        this.sleepImpl = options.sleepImpl;
        this.timeoutMs = options.timeoutMs ?? 30_000;
        this.maxRetries = Math.max(0, Math.floor(options.maxRetries ?? 3));
    }
    normalizeParams(params) {
        return normalizeParams(params, this.apiKey, API_PAGE_SIZE);
    }
    get rateLimitState() {
        return this.rateLimit;
    }
    async searchImages(params, signal) {
        try {
            return await this.request(IMAGE_ENDPOINT, params, signal);
        }
        catch (error) {
            throw this.redactError(error);
        }
    }
    async searchVideos(params, signal) {
        try {
            return await this.request(VIDEO_ENDPOINT, params, signal);
        }
        catch (error) {
            throw this.redactError(error);
        }
    }
    scrub(message) {
        return scrubSecret(message, this.apiKey);
    }
    redactError(error) {
        if (error instanceof Error) {
            error.message = this.scrub(error.message);
            return error;
        }
        return new PixabayError(this.scrub(String(error)));
    }
    async wait(ms, signal) {
        if (ms <= 0)
            return;
        throwIfAborted(signal);
        await new Promise((resolve, reject) => {
            let settled = false;
            let timer;
            const finish = (error) => {
                if (settled)
                    return;
                settled = true;
                signal?.removeEventListener("abort", onAbort);
                if (timer !== undefined)
                    clearTimeout(timer);
                if (error !== undefined)
                    reject(error);
                else
                    resolve();
            };
            const onAbort = () => finish(createAbortError(signal?.reason));
            signal?.addEventListener("abort", onAbort, { once: true });
            if (this.sleepImpl) {
                let pending;
                try {
                    pending = Promise.resolve(this.sleepImpl(ms));
                }
                catch (error) {
                    finish(error);
                    return;
                }
                pending.then(() => finish(), (error) => finish(error));
            }
            else {
                timer = setTimeout(() => finish(), ms);
            }
        });
    }
    async readBody(response, signal) {
        const headers = response.headers ?? {};
        const contentLength = parseHeaderNumber(headers, "content-length");
        const tooLarge = () => new PixabayError(`Pixabay API response exceeds the maximum size of ${MAX_API_BYTES} bytes.`, response.status ?? null, false);
        if (contentLength !== null && contentLength > MAX_API_BYTES) {
            try {
                await response.body?.cancel();
            }
            catch { /* ignore cleanup errors */ }
            throw tooLarge();
        }
        if (!response.body) {
            let text = "";
            try {
                if (typeof response.text === "function")
                    text = await response.text();
                else if (typeof response.json === "function")
                    text = JSON.stringify(await response.json());
            }
            catch (error) {
                if (signal.aborted)
                    throw createAbortError(signal.reason);
                throw error;
            }
            if (signal.aborted)
                throw createAbortError(signal.reason);
            if (Buffer.byteLength(text, "utf8") > MAX_API_BYTES)
                throw tooLarge();
            return Buffer.from(text, "utf8");
        }
        const reader = response.body.getReader();
        const chunks = [];
        let total = 0;
        const onAbort = () => { void reader.cancel().catch(() => { }); };
        signal.addEventListener("abort", onAbort, { once: true });
        try {
            while (true) {
                if (signal.aborted)
                    throw createAbortError(signal.reason);
                const { done, value } = await reader.read();
                if (done)
                    break;
                if (!value || value.byteLength === 0)
                    continue;
                total += value.byteLength;
                if (total > MAX_API_BYTES) {
                    try {
                        await reader.cancel();
                    }
                    catch { /* ignore cleanup errors */ }
                    throw tooLarge();
                }
                chunks.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength));
            }
            if (signal.aborted)
                throw createAbortError(signal.reason);
        }
        finally {
            signal.removeEventListener("abort", onAbort);
        }
        return Buffer.concat(chunks, total);
    }
    async request(endpoint, params, signal) {
        const url = validateApiUrl(endpoint);
        const normalized = this.normalizeParams(params);
        for (const [name, value] of Object.entries(normalized))
            url.searchParams.set(name, value);
        let lastError = null;
        for (let attempt = 0; attempt <= this.maxRetries; attempt += 1) {
            throwIfAborted(signal);
            const controller = new AbortController();
            let timedOut = false;
            let waitMs = null;
            const timer = setTimeout(() => {
                timedOut = true;
                controller.abort(new Error(`Pixabay request timed out (timeout ${this.timeoutMs}ms).`));
            }, this.timeoutMs);
            const onAbort = () => controller.abort(signal?.reason ?? createAbortError());
            signal?.addEventListener("abort", onAbort, { once: true });
            if (signal?.aborted)
                onAbort();
            try {
                let current = url;
                let redirects = 0;
                let response = null;
                while (true) {
                    let candidate;
                    try {
                        candidate = await this.fetchImpl(current.href, {
                            method: "GET",
                            headers: { Accept: "application/json" },
                            redirect: "manual",
                            signal: controller.signal,
                        });
                    }
                    catch (error) {
                        if (signal?.aborted)
                            throw createAbortError(signal.reason);
                        if (timedOut)
                            throw new Error(`Pixabay request timed out (timeout ${this.timeoutMs}ms).`);
                        throw new Error(`Pixabay request failed: ${error instanceof Error ? error.message : String(error)}`);
                    }
                    const headers = candidate.headers ?? {};
                    this.rateLimit.update(headers);
                    if (REDIRECT_STATUSES.has(candidate.status)) {
                        const location = readHeader(headers, "location");
                        try {
                            await candidate.body?.cancel();
                        }
                        catch { /* ignore cleanup errors */ }
                        if (!location) {
                            throw new PixabayError(`Pixabay API redirect (HTTP ${candidate.status}) is missing a Location header.`, candidate.status, false);
                        }
                        if (redirects >= 3) {
                            throw new PixabayError("Pixabay API request exceeded the maximum of 3 redirects.", candidate.status, false);
                        }
                        let next;
                        try {
                            next = new URL(location, current);
                        }
                        catch {
                            throw new PixabayError("Pixabay API redirect Location is not a valid URL.", candidate.status, false);
                        }
                        try {
                            current = validateApiUrl(next.href);
                        }
                        catch (error) {
                            throw new PixabayError(this.scrub(error instanceof Error ? error.message : String(error)), candidate.status, false);
                        }
                        redirects += 1;
                        continue;
                    }
                    response = candidate;
                    break;
                }
                if (response === null)
                    throw new PixabayError("Pixabay API returned no response.", null, false);
                if (response.status === 429) {
                    try {
                        await response.body?.cancel();
                    }
                    catch { /* ignore cleanup errors */ }
                    lastError = new PixabayError("Pixabay API rate limit exceeded (HTTP 429).", 429, true);
                    waitMs = retryDelaySeconds(response.headers ?? {}, attempt) * 1000;
                }
                else if (response.status < 200 || response.status >= 300) {
                    let bodyText = "";
                    try {
                        bodyText = (await this.readBody(response, controller.signal)).toString("utf8");
                    }
                    catch (bodyError) {
                        if (signal?.aborted)
                            throw createAbortError(signal.reason);
                        if (timedOut)
                            throw new Error(`Pixabay request timed out (timeout ${this.timeoutMs}ms).`);
                        if (bodyError instanceof PixabayError && /maximum size/.test(bodyError.message))
                            throw bodyError;
                        bodyText = "";
                    }
                    const reason = bodyText.trim().slice(0, 400) || response.statusText || "Request failed.";
                    throw new PixabayError(this.scrub(`Pixabay API request failed (HTTP ${response.status}): ${reason}`), response.status, false);
                }
                else {
                    const raw = await this.readBody(response, controller.signal);
                    try {
                        return JSON.parse(raw.toString("utf8"));
                    }
                    catch (error) {
                        if (signal?.aborted)
                            throw createAbortError(signal.reason);
                        if (timedOut)
                            throw new Error(`Pixabay request timed out (timeout ${this.timeoutMs}ms).`);
                        throw new PixabayError(this.scrub(`Pixabay API returned invalid JSON: ${error instanceof Error ? error.message : String(error)}`), response.status, false);
                    }
                }
            }
            catch (error) {
                if (signal?.aborted)
                    throw createAbortError(signal.reason);
                if (timedOut) {
                    lastError = new PixabayError(this.scrub(`Pixabay request timed out (timeout ${this.timeoutMs}ms).`), null, true);
                }
                else if (error instanceof PixabayError) {
                    if (!error.retryable)
                        throw error;
                    lastError = error;
                }
                else {
                    const message = error instanceof Error ? error.message : String(error);
                    const detail = message.startsWith("Pixabay request") ? message : `Pixabay request failed: ${message}`;
                    lastError = new PixabayError(this.scrub(detail), null, true);
                }
            }
            finally {
                clearTimeout(timer);
                signal?.removeEventListener("abort", onAbort);
            }
            if (lastError !== null) {
                if (attempt >= this.maxRetries)
                    throw lastError;
                await this.wait(waitMs ?? 1.5 * (attempt + 1) * 1000, signal);
            }
        }
        throw this.redactError(lastError ?? new PixabayError("Pixabay request failed.", null, true));
    }
}
//# sourceMappingURL=client.js.map