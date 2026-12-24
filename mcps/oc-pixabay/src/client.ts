/** HTTP client for the Pixabay image and video APIs with retry, rate-limit and secret handling. */
import { API_PAGE_SIZE, MAX_API_BYTES, scrubSecret } from "./config.js";

export const IMAGE_ENDPOINT = "https://pixabay.com/api/";
export const VIDEO_ENDPOINT = "https://pixabay.com/api/videos/";

export interface PixabayImageHit {
  id: number;
  pageURL: string;
  type: string;
  tags: string;
  previewURL: string;
  previewWidth: number;
  previewHeight: number;
  webformatURL: string;
  webformatWidth: number;
  webformatHeight: number;
  largeImageURL: string;
  imageWidth: number;
  imageHeight: number;
  imageSize: number;
  fullHDURL?: string;
  imageURL?: string;
  vectorURL?: string;
  views?: number;
  downloads?: number;
  likes?: number;
  comments?: number;
  user_id?: number;
  user: string;
  userImageURL?: string;
  [key: string]: unknown;
}

export interface VideoRendition {
  url: string;
  width: number;
  height: number;
  size: number;
  thumbnail?: string;
  [key: string]: unknown;
}

export interface PixabayVideoHit {
  id: number;
  pageURL: string;
  type: string;
  tags: string;
  duration: number;
  picture_id?: string;
  videos: Partial<Record<"large" | "medium" | "small" | "tiny", VideoRendition>>;
  views?: number;
  downloads?: number;
  likes?: number;
  comments?: number;
  user_id?: number;
  user: string;
  userImageURL?: string;
  [key: string]: unknown;
}

export type PixabayHit = PixabayImageHit | PixabayVideoHit;

export interface PixabaySearchResponse<T> {
  total: number;
  totalHits: number;
  hits: T[];
}

export type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
export type SleepLike = (ms: number) => Promise<void>;

export interface RateLimitSnapshot {
  limit: number | null;
  remaining: number | null;
  reset_seconds: number | null;
}

export class PixabayError extends Error {
  readonly status: number | null;
  readonly statusCode: number | null;
  readonly retryable: boolean;

  constructor(message: string, status: number | null = null, retryable = false) {
    super(message);
    this.name = "PixabayError";
    this.status = status;
    this.statusCode = status;
    this.retryable = retryable;
  }
}

type HeaderSource = Headers | { get(name: string): string | null } | Record<string, string | undefined>;

function readHeader(headers: HeaderSource, name: string): string | null {
  const maybe = headers as { get?: (headerName: string) => string | null };
  if (typeof maybe.get === "function") return maybe.get(name);
  const record = headers as Record<string, string | undefined>;
  const key = Object.keys(record).find((entry) => entry.toLowerCase() === name.toLowerCase());
  return key === undefined ? null : (record[key] ?? null);
}

function parseHeaderNumber(headers: HeaderSource, name: string): number | null {
  const raw = readHeader(headers, name);
  if (raw === null || raw.trim() === "") return null;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : null;
}

/** Latest rate-limit headers observed from API responses. */
export class RateLimitState {
  limit: number | null = null;
  remaining: number | null = null;
  reset_seconds: number | null = null;

  update(headers: HeaderSource): void {
    this.limit = parseHeaderNumber(headers, "x-ratelimit-limit") ?? this.limit;
    this.remaining = parseHeaderNumber(headers, "x-ratelimit-remaining") ?? this.remaining;
    this.reset_seconds = parseHeaderNumber(headers, "x-ratelimit-reset") ?? this.reset_seconds;
  }

  reset(): void {
    this.limit = null;
    this.remaining = null;
    this.reset_seconds = null;
  }

  get snapshot(): RateLimitSnapshot {
    return { limit: this.limit, remaining: this.remaining, reset_seconds: this.reset_seconds };
  }

  get state(): RateLimitSnapshot {
    return this.snapshot;
  }

  toJSON(): RateLimitSnapshot {
    return this.snapshot;
  }
}

/** Normalize API query parameters: drop empty/falsy noise, stringify booleans, force defaults. */
export function normalizeParams(
  params: Record<string, unknown>,
  apiKey?: string,
  pageSize: number = API_PAGE_SIZE,
): Record<string, string> {
  const normalized: Record<string, string> = {};
  for (const [name, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === "" || value === false || value === 0) continue;
    normalized[name] = value === true ? "true" : String(value);
  }
  normalized.key = apiKey !== undefined ? apiKey : (normalized.key ?? "");
  normalized.page = normalized.page ?? "1";
  normalized.per_page = normalized.per_page ?? String(pageSize);
  return normalized;
}

export interface PixabayClientOptions {
  apiKey: string;
  fetchImpl?: FetchLike;
  sleepImpl?: SleepLike;
  timeoutMs?: number;
  maxRetries?: number;
}

function createAbortError(reason?: unknown): Error {
  const message =
    reason instanceof Error ? reason.message : typeof reason === "string" && reason !== "" ? reason : "Request aborted.";
  const error = new Error(message);
  error.name = "AbortError";
  return error;
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw createAbortError(signal.reason);
}

function retryDelaySeconds(headers: HeaderSource, attempt: number): number {
  const retryAfter = readHeader(headers, "retry-after");
  if (retryAfter !== null && retryAfter.trim() !== "") {
    const numeric = Number(retryAfter);
    if (Number.isFinite(numeric) && numeric >= 0) return Math.min(60, numeric);
    const dateMs = Date.parse(retryAfter);
    if (Number.isFinite(dateMs)) return Math.min(60, Math.max(0, (dateMs - Date.now()) / 1000));
  }
  const reset = readHeader(headers, "x-ratelimit-reset");
  if (reset !== null && reset.trim() !== "") {
    const numeric = Number(reset);
    if (Number.isFinite(numeric) && numeric >= 0) return Math.min(60, numeric);
  }
  return Math.min(60, 2 ** attempt);
}

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

function validateApiUrl(raw: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error("Invalid Pixabay API URL.");
  }
  if (parsed.protocol !== "https:") throw new Error("Pixabay API URL must use HTTPS.");
  const hostname = parsed.hostname.toLowerCase();
  if (hostname !== "pixabay.com" && !hostname.endsWith(".pixabay.com")) {
    throw new Error(`Pixabay API URL host is not allowed: ${hostname || "(empty)"}.`);
  }
  if (parsed.username !== "" || parsed.password !== "") {
    throw new Error("Pixabay API URL must not contain credentials.");
  }
  if (parsed.port !== "") throw new Error("Pixabay API URL must use the standard HTTPS port.");
  return parsed;
}

export class PixabayClient {
  readonly rateLimit = new RateLimitState();
  readonly timeoutMs: number;
  readonly maxRetries: number;
  private readonly apiKey: string;
  private readonly fetchImpl: FetchLike;
  private readonly sleepImpl?: SleepLike;

  constructor(options: PixabayClientOptions) {
    this.apiKey = options.apiKey;
    this.fetchImpl = options.fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
    this.sleepImpl = options.sleepImpl;
    this.timeoutMs = options.timeoutMs ?? 30_000;
    this.maxRetries = Math.max(0, Math.floor(options.maxRetries ?? 3));
  }

  normalizeParams(params: Record<string, unknown>): Record<string, string> {
    return normalizeParams(params, this.apiKey, API_PAGE_SIZE);
  }

  get rateLimitState(): RateLimitState {
    return this.rateLimit;
  }

  async searchImages(
    params: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<PixabaySearchResponse<PixabayImageHit>> {
    try {
      return await this.request<PixabaySearchResponse<PixabayImageHit>>(IMAGE_ENDPOINT, params, signal);
    } catch (error) {
      throw this.redactError(error);
    }
  }

  async searchVideos(
    params: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<PixabaySearchResponse<PixabayVideoHit>> {
    try {
      return await this.request<PixabaySearchResponse<PixabayVideoHit>>(VIDEO_ENDPOINT, params, signal);
    } catch (error) {
      throw this.redactError(error);
    }
  }

  private scrub(message: string): string {
    return scrubSecret(message, this.apiKey);
  }

  private redactError(error: unknown): Error {
    if (error instanceof Error) {
      error.message = this.scrub(error.message);
      return error;
    }
    return new PixabayError(this.scrub(String(error)));
  }

  private async wait(ms: number, signal?: AbortSignal): Promise<void> {
    if (ms <= 0) return;
    throwIfAborted(signal);
    await new Promise<void>((resolve, reject) => {
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const finish = (error?: unknown): void => {
        if (settled) return;
        settled = true;
        signal?.removeEventListener("abort", onAbort);
        if (timer !== undefined) clearTimeout(timer);
        if (error !== undefined) reject(error);
        else resolve();
      };
      const onAbort = (): void => finish(createAbortError(signal?.reason));
      signal?.addEventListener("abort", onAbort, { once: true });
      if (this.sleepImpl) {
        let pending: Promise<void>;
        try {
          pending = Promise.resolve(this.sleepImpl(ms));
        } catch (error) {
          finish(error);
          return;
        }
        pending.then(() => finish(), (error: unknown) => finish(error));
      } else {
        timer = setTimeout(() => finish(), ms);
      }
    });
  }

  private async readBody(response: Response, signal: AbortSignal): Promise<Buffer> {
    const headers: HeaderSource = response.headers ?? {};
    const contentLength = parseHeaderNumber(headers, "content-length");
    const tooLarge = (): PixabayError =>
      new PixabayError(`Pixabay API response exceeds the maximum size of ${MAX_API_BYTES} bytes.`, response.status ?? null, false);
    if (contentLength !== null && contentLength > MAX_API_BYTES) {
      try { await response.body?.cancel(); } catch { /* ignore cleanup errors */ }
      throw tooLarge();
    }
    if (!response.body) {
      let text = "";
      try {
        if (typeof response.text === "function") text = await response.text();
        else if (typeof response.json === "function") text = JSON.stringify(await response.json());
      } catch (error) {
        if (signal.aborted) throw createAbortError(signal.reason);
        throw error;
      }
      if (signal.aborted) throw createAbortError(signal.reason);
      if (Buffer.byteLength(text, "utf8") > MAX_API_BYTES) throw tooLarge();
      return Buffer.from(text, "utf8");
    }
    const reader = response.body.getReader();
    const chunks: Buffer[] = [];
    let total = 0;
    const onAbort = (): void => { void reader.cancel().catch(() => {}); };
    signal.addEventListener("abort", onAbort, { once: true });
    try {
      while (true) {
        if (signal.aborted) throw createAbortError(signal.reason);
        const { done, value } = await reader.read();
        if (done) break;
        if (!value || value.byteLength === 0) continue;
        total += value.byteLength;
        if (total > MAX_API_BYTES) {
          try { await reader.cancel(); } catch { /* ignore cleanup errors */ }
          throw tooLarge();
        }
        chunks.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength));
      }
      if (signal.aborted) throw createAbortError(signal.reason);
    } finally {
      signal.removeEventListener("abort", onAbort);
    }
    return Buffer.concat(chunks, total);
  }

  private async request<T>(
    endpoint: string,
    params: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<T> {
    const url = validateApiUrl(endpoint);
    const normalized = this.normalizeParams(params);
    for (const [name, value] of Object.entries(normalized)) url.searchParams.set(name, value);

    let lastError: PixabayError | null = null;
    for (let attempt = 0; attempt <= this.maxRetries; attempt += 1) {
      throwIfAborted(signal);
      const controller = new AbortController();
      let timedOut = false;
      let waitMs: number | null = null;
      const timer = setTimeout(() => {
        timedOut = true;
        controller.abort(new Error(`Pixabay request timed out (timeout ${this.timeoutMs}ms).`));
      }, this.timeoutMs);
      const onAbort = (): void => controller.abort(signal?.reason ?? createAbortError());
      signal?.addEventListener("abort", onAbort, { once: true });
      if (signal?.aborted) onAbort();
      try {
        let current = url;
        let redirects = 0;
        let response: Response | null = null;
        while (true) {
          let candidate: Response;
          try {
            candidate = await this.fetchImpl(current.href, {
              method: "GET",
              headers: { Accept: "application/json" },
              redirect: "manual",
              signal: controller.signal,
            });
          } catch (error) {
            if (signal?.aborted) throw createAbortError(signal.reason);
            if (timedOut) throw new Error(`Pixabay request timed out (timeout ${this.timeoutMs}ms).`);
            throw new Error(`Pixabay request failed: ${error instanceof Error ? error.message : String(error)}`);
          }
          const headers: HeaderSource = candidate.headers ?? {};
          this.rateLimit.update(headers);
          if (REDIRECT_STATUSES.has(candidate.status)) {
            const location = readHeader(headers, "location");
            try { await candidate.body?.cancel(); } catch { /* ignore cleanup errors */ }
            if (!location) {
              throw new PixabayError(
                `Pixabay API redirect (HTTP ${candidate.status}) is missing a Location header.`,
                candidate.status,
                false,
              );
            }
            if (redirects >= 3) {
              throw new PixabayError("Pixabay API request exceeded the maximum of 3 redirects.", candidate.status, false);
            }
            let next: URL;
            try {
              next = new URL(location, current);
            } catch {
              throw new PixabayError("Pixabay API redirect Location is not a valid URL.", candidate.status, false);
            }
            try {
              current = validateApiUrl(next.href);
            } catch (error) {
              throw new PixabayError(
                this.scrub(error instanceof Error ? error.message : String(error)),
                candidate.status,
                false,
              );
            }
            redirects += 1;
            continue;
          }
          response = candidate;
          break;
        }
        if (response === null) throw new PixabayError("Pixabay API returned no response.", null, false);
        if (response.status === 429) {
          try { await response.body?.cancel(); } catch { /* ignore cleanup errors */ }
          lastError = new PixabayError("Pixabay API rate limit exceeded (HTTP 429).", 429, true);
          waitMs = retryDelaySeconds(response.headers ?? {}, attempt) * 1000;
        } else if (response.status < 200 || response.status >= 300) {
          let bodyText = "";
          try {
            bodyText = (await this.readBody(response, controller.signal)).toString("utf8");
          } catch (bodyError) {
            if (signal?.aborted) throw createAbortError(signal.reason);
            if (timedOut) throw new Error(`Pixabay request timed out (timeout ${this.timeoutMs}ms).`);
            if (bodyError instanceof PixabayError && /maximum size/.test(bodyError.message)) throw bodyError;
            bodyText = "";
          }
          const reason = bodyText.trim().slice(0, 400) || response.statusText || "Request failed.";
          throw new PixabayError(
            this.scrub(`Pixabay API request failed (HTTP ${response.status}): ${reason}`),
            response.status,
            false,
          );
        } else {
          const raw = await this.readBody(response, controller.signal);
          try {
            return JSON.parse(raw.toString("utf8")) as T;
          } catch (error) {
            if (signal?.aborted) throw createAbortError(signal.reason);
            if (timedOut) throw new Error(`Pixabay request timed out (timeout ${this.timeoutMs}ms).`);
            throw new PixabayError(
              this.scrub(
                `Pixabay API returned invalid JSON: ${error instanceof Error ? error.message : String(error)}`,
              ),
              response.status,
              false,
            );
          }
        }
      } catch (error) {
        if (signal?.aborted) throw createAbortError(signal.reason);
        if (timedOut) {
          lastError = new PixabayError(this.scrub(`Pixabay request timed out (timeout ${this.timeoutMs}ms).`), null, true);
        } else if (error instanceof PixabayError) {
          if (!error.retryable) throw error;
          lastError = error;
        } else {
          const message = error instanceof Error ? error.message : String(error);
          const detail = message.startsWith("Pixabay request") ? message : `Pixabay request failed: ${message}`;
          lastError = new PixabayError(this.scrub(detail), null, true);
        }
      } finally {
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
      }
      if (lastError !== null) {
        if (attempt >= this.maxRetries) throw lastError;
        await this.wait(waitMs ?? 1.5 * (attempt + 1) * 1000, signal);
      }
    }
    throw this.redactError(lastError ?? new PixabayError("Pixabay request failed.", null, true));
  }
}
