import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  CACHE_TTL_SECONDS,
  DEMO_API_KEY,
  DiskCache,
  HitNotFoundError,
  IMAGE_ENDPOINT,
  IMAGE_SIZE_FIELDS,
  PixabayClient,
  PixabayError,
  ResultExpiredError,
  SearchService,
  VIDEO_ENDPOINT,
  VIDEO_SIZES,
  attributionNotice,
  computeResultId,
  loadConfig,
  maskedKey,
  normalizeParams,
  scrubSecret,
  slimImage,
  slimVideo,
  stableSortedJson,
  type FetchLike,
  type PixabayImageHit,
  type PixabayVideoHit,
} from "../src/index";
import {
  cleanupTempDirs,
  imageHit,
  jsonResponse,
  mockFetch,
  tempDir,
  videoHit,
} from "./test-helpers";

afterEach(cleanupTempDirs);

describe("config", () => {
  it("resolves env, XDG config, default config file and demo fallback", () => {
    const home = tempDir();
    const fallback = loadConfig({}, home);
    expect(fallback).toMatchObject({
      apiKey: DEMO_API_KEY, usingDemoKey: true, dataDir: path.join(home, ".oc-pixabay"),
      cacheDir: path.join(home, ".oc-pixabay", "cache"), libraryDir: path.join(home, ".oc-pixabay", "library"),
      manifestPath: path.join(home, ".oc-pixabay", "library", "manifest.json"),
    });
    mkdirSync(path.join(home, ".config", "opencode"), { recursive: true });
    writeFileSync(path.join(home, ".config", "opencode", "oc-pixabay.json"), JSON.stringify({ apiKey: "config-key-123456" }));
    expect(loadConfig({}, home)).toMatchObject({ apiKey: "config-key-123456", usingDemoKey: false });
    const xdg = tempDir();
    mkdirSync(path.join(xdg, "opencode"), { recursive: true });
    writeFileSync(path.join(xdg, "opencode", "oc-pixabay.json"), JSON.stringify({ apiKey: "xdg-key-12345678" }));
    expect(loadConfig({ XDG_CONFIG_HOME: xdg }, home).apiKey).toBe("xdg-key-12345678");
    const fromEnv = loadConfig({ PIXABAY_API_KEY: "env-key-12345678", PIXABAY_DATA_DIR: "~/custom-data" }, home);
    expect(fromEnv).toMatchObject({ apiKey: "env-key-12345678", usingDemoKey: false, dataDir: path.join(home, "custom-data") });
  });

  it("masks and scrubs secrets", () => {
    expect(maskedKey("12345678")).toBe("****");
    expect(maskedKey("1234567890abcdef")).toBe("1234…cdef");
    const scrubbed = scrubSecret("failed key=1234567890abcdef or 1234567890abcdef", "1234567890abcdef");
    expect(scrubbed).not.toContain("1234567890abcdef");
    expect(scrubbed).toContain("1234…cdef");
    expect(scrubSecret("short abc12345", "abc12345")).not.toContain("abc12345");
  });
});

describe("PixabayClient", () => {
  it("normalizes query parameters and tracks rate-limit headers", async () => {
    const raw = { q: "cat", page: 2, per_page: 20, empty: "", off: false, zero: 0, nope: null, missing: undefined, flag: true };
    expect(normalizeParams(raw, "test-key-123456", 50)).toEqual({
      q: "cat", flag: "true", key: "test-key-123456", page: "2", per_page: "20",
    });
    expect(normalizeParams({}, "k", 50)).toEqual({ key: "k", page: "1", per_page: "50" });

    const { fetchImpl, calls } = mockFetch(() =>
      jsonResponse(
        { total: 1, totalHits: 1, hits: [imageHit(1)] },
        { headers: { "X-RateLimit-Limit": "100", "X-RateLimit-Remaining": "97", "X-RateLimit-Reset": "45" } },
      ),
    );
    const client = new PixabayClient({ apiKey: "test-key-123456", fetchImpl });
    const response = await client.searchImages({ q: "cat", image_type: "photo" });
    expect(response.hits[0].id).toBe(1);
    expect(client.rateLimit.snapshot).toEqual({ limit: 100, remaining: 97, reset_seconds: 45 });
    const url = new URL(calls[0].url);
    expect(url.origin + url.pathname).toBe(IMAGE_ENDPOINT);
    expect(url.searchParams.get("key")).toBe("test-key-123456");
    expect(url.searchParams.get("page")).toBe("1");
    expect(url.searchParams.get("per_page")).toBe("50");
    expect(url.searchParams.get("q")).toBe("cat");
  });

  it("retries 429 using Retry-After, X-RateLimit-Reset and capped exponential fallback", async () => {
    const delays: number[] = [];
    const sleepImpl = async (ms: number): Promise<void> => {
      delays.push(ms);
    };
    const sequence = mockFetch((_url, _init, index) => {
      if (index === 0) return jsonResponse({}, { status: 429, headers: { "Retry-After": "7", "X-RateLimit-Reset": "20" } });
      if (index === 1) return jsonResponse({}, { status: 429, headers: { "X-RateLimit-Reset": "5" } });
      return jsonResponse({ total: 0, totalHits: 0, hits: [] });
    });
    const client = new PixabayClient({ apiKey: "key-12345678", fetchImpl: sequence.fetchImpl, sleepImpl });
    await client.searchImages({ q: "x" });
    expect(delays).toEqual([7000, 5000]);
    expect(sequence.calls).toHaveLength(3);

    delays.length = 0;
    const always = mockFetch(() => jsonResponse({}, { status: 429 }));
    const fallback = new PixabayClient({ apiKey: "key-12345678", fetchImpl: always.fetchImpl, sleepImpl, maxRetries: 2 });
    await expect(fallback.searchImages({ q: "x" })).rejects.toBeInstanceOf(PixabayError);
    expect(delays).toEqual([1000, 2000]);
    expect(always.calls).toHaveLength(3);

    delays.length = 0;
    const capped = mockFetch(() => jsonResponse({}, { status: 429, headers: { "Retry-After": "999" } }));
    const cappedClient = new PixabayClient({
      apiKey: "key-12345678",
      fetchImpl: capped.fetchImpl,
      sleepImpl,
      maxRetries: 1,
    });
    await expect(cappedClient.searchImages({ q: "x" })).rejects.toBeInstanceOf(PixabayError);
    expect(delays).toEqual([60000]);
  });

  it("retries network errors with linear backoff and scrubs secrets from errors", async () => {
    const delays: number[] = [];
    const secret = "secret-key-123456";
    let attempts = 0;
    const flaky: FetchLike = async () => {
      attempts += 1;
      if (attempts < 3) throw new Error(`network failure with ${secret}`);
      return jsonResponse({ total: 0, totalHits: 0, hits: [] });
    };
    const client = new PixabayClient({
      apiKey: secret,
      fetchImpl: flaky,
      sleepImpl: async (ms) => {
        delays.push(ms);
      },
    });
    await client.searchImages({ q: "x" });
    expect(delays).toEqual([1500, 3000]);
    expect(attempts).toBe(3);

    const networkError = new PixabayClient({
      apiKey: secret, maxRetries: 0, sleepImpl: async () => {},
      fetchImpl: async () => { throw new Error(`boom ${secret}`); },
    });
    const failed = await networkError.searchImages({ q: "x" }).catch((error: unknown) => error);
    expect(failed).toBeInstanceOf(PixabayError);
    expect((failed as Error).message).not.toContain(secret);
    expect((failed as Error).message).toContain(maskedKey(secret));

    const badBody = new PixabayClient({
      apiKey: secret,
      fetchImpl: async () => new Response(`Invalid API key ${secret}`, { status: 400 }),
    });
    const bodyError = await badBody.searchImages({ q: "x" }).catch((error: unknown) => error);
    expect(bodyError).toBeInstanceOf(PixabayError);
    expect((bodyError as Error).message).not.toContain(secret);
    expect((bodyError as Error).message).toContain(maskedKey(secret));
    expect((bodyError as PixabayError).status).toBe(400);
  });

  it("supports AbortSignal cancellation without retrying", async () => {
    const controller = new AbortController();
    let fetchCount = 0;
    let sleepCount = 0;
    const fetchImpl: FetchLike = async (_input, init) => {
      fetchCount += 1;
      return await new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new Error("aborted by test")));
      });
    };
    const client = new PixabayClient({
      apiKey: "abort-key-1234", fetchImpl, maxRetries: 3,
      sleepImpl: async () => { sleepCount += 1; },
    });
    const pending = client.searchImages({ q: "x" }, controller.signal);
    await Promise.resolve();
    controller.abort(new Error("cancelled by user"));
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(fetchCount).toBe(1);
    expect(sleepCount).toBe(0);
    const preAborted = new AbortController();
    preAborted.abort();
    await expect(client.searchImages({ q: "x" }, preAborted.signal)).rejects.toMatchObject({ name: "AbortError" });
    expect(fetchCount).toBe(1);
  });
});

describe("cache", () => {
  it("computes deterministic 16-char result IDs ignoring page and per_page", () => {
    const first = computeResultId(IMAGE_ENDPOINT, { q: "cat", page: 1, per_page: 50, image_type: "photo", flag: true });
    const second = computeResultId(IMAGE_ENDPOINT, { flag: true, image_type: "photo", q: "cat", page: 9, per_page: 12 });
    expect(first).toMatch(/^[a-f0-9]{16}$/);
    expect(first).toBe(second);
    expect(computeResultId(VIDEO_ENDPOINT, { q: "cat" })).not.toBe(computeResultId(IMAGE_ENDPOINT, { q: "cat" }));
    expect(stableSortedJson({ b: 1, a: { y: 2, x: [1, { d: 4, c: 3 }] } })).toBe(
      '{"a":{"x":[1,{"c":3,"d":4}],"y":2},"b":1}',
    );
  });

  it("preserves created timestamps across updates, enforces 24h TTL and purges expired entries", () => {
    const dir = tempDir();
    let now = 1_000_000;
    const cache = new DiskCache(dir, CACHE_TTL_SECONDS, () => now);
    const key = "0123456789abcdef";
    const first = cache.set(key, { value: 1 });
    expect(first.created).toBe(now);
    now += 60_000;
    cache.set(key, { value: 2, created: 123 });
    expect(cache.get(key)).toMatchObject({ created: first.created, value: 2 });
    expect(cache.set(key, { value: 3, created: first.created }, { refresh: true }).created).toBe(now);
    now = first.created;
    cache.delete(key);
    cache.set(key, { value: 2 });
    expect(readdirSync(dir).filter((name) => name.includes(".tmp."))).toEqual([]);
    now = first.created + CACHE_TTL_SECONDS * 1000 - 1;
    expect(cache.get(key)).not.toBeNull();
    now += 1;
    expect(cache.get(key)).toBeNull();
    expect(existsSync(path.join(dir, `${key}.json`))).toBe(false);
    const live = "fedcba9876543210";
    const expired = "abcdef0123456789";
    cache.set(live, { value: "live", created: now });
    cache.set(expired, { value: "old", created: now - CACHE_TTL_SECONDS * 1000 - 1 });
    expect(cache.keys()).toEqual([expired, live]);
    expect(cache.purgeExpired()).toBe(1);
    expect(cache.keys()).toEqual([live]);
  });

  it("rejects invalid cache keys before joining paths", () => {
    const dir = tempDir();
    const cache = new DiskCache(dir, CACHE_TTL_SECONDS, () => 10);
    for (const bad of ["../evil", "ABCDEF0123456789", "short", "0123456789abcdef0", "0123456789abcdeg"]) {
      expect(() => cache.get(bad)).toThrow(/Invalid cache key/);
      expect(() => cache.set(bad, { value: 1 })).toThrow(/Invalid cache key/);
      expect(() => cache.delete(bad)).toThrow(/Invalid cache key/);
    }
    expect(readdirSync(dir)).toEqual([]);
  });
});

describe("projections", () => {
  it("projects slim images with tag limits, available sizes and attribution", () => {
    const hit = imageHit(7, {
      fullHDURL: "https://cdn.pixabay.com/photo/7-fullhd.jpg",
      imageURL: "https://cdn.pixabay.com/photo/7-original.jpg",
    });
    const slim = slimImage(hit);
    expect(slim.id).toBe(7);
    expect(slim.tags).toHaveLength(8);
    expect(slim.tags[0]).toBe("alpha");
    expect(slim.tags).not.toContain("iota");
    expect(slim).toMatchObject({
      width: 4000,
      height: 2667,
      preview_url: hit.previewURL,
      web_url: hit.webformatURL,
      by: "Tester",
      page_url: hit.pageURL,
      attribution: "Tester on Pixabay",
    });
    expect(slim.available_sizes).toEqual(["preview", "web", "large", "fullhd", "original"]);
    expect(slimImage(hit, true).tags).toHaveLength(10);
    expect(attributionNotice(hit)).toBe(`Media by Tester from Pixabay — ${hit.pageURL}`);
    expect(IMAGE_SIZE_FIELDS.vector).toBe("vectorURL");
  });

  it("projects slim videos with renditions, thumbnails and attribution", () => {
    const hit = videoHit(9);
    const slim = slimVideo(hit);
    expect(slim).toMatchObject({
      id: 9,
      duration_seconds: 42,
      thumbnail_url: "https://cdn.pixabay.com/video/9-medium.jpg",
      by: "Filmer",
      page_url: hit.pageURL,
      attribution: "Filmer on Pixabay",
    });
    expect(slim.tags).toHaveLength(8);
    expect(slimVideo(hit, true).tags).toHaveLength(10);
    expect(slim.renditions.large).toEqual({ width: 1920, height: 1080, size_bytes: 5000 });
    expect(Object.keys(slim.renditions)).toEqual([...VIDEO_SIZES]);
    const partial = slimVideo(
      videoHit(10, {
        videos: { medium: { url: "https://cdn.pixabay.com/v/10.mp4", width: 640, height: 360, size: 100 } },
      }),
    );
    expect(partial.renditions).toEqual({ medium: { width: 640, height: 360, size_bytes: 100 } });
    expect(partial.thumbnail_url).toBeNull();
  });
});

describe("SearchService", () => {
  function makeService() {
    const cacheDir = tempDir("oc-pixabay-search-");
    let now = 2_000_000;
    const cache = new DiskCache(cacheDir, CACHE_TTL_SECONDS, () => now);
    const images: PixabayImageHit[] = Array.from({ length: 75 }, (_, index) => imageHit(index + 1));
    const { fetchImpl, calls } = mockFetch((url) => {
      expect(url.origin + url.pathname).toBe(IMAGE_ENDPOINT);
      const page = Number(url.searchParams.get("page"));
      const start = (page - 1) * 50;
      return jsonResponse({ total: 75, totalHits: 75, hits: images.slice(start, start + 50) });
    });
    const client = new PixabayClient({ apiKey: "search-key-123456", fetchImpl });
    return {
      cache,
      service: new SearchService(client, cache),
      calls,
      getNow: () => now,
      setNow: (value: number) => {
        now = value;
      },
    };
  }

  it("caches a 50-hit window, paginates without extra API calls and fetches page 2 on demand", async () => {
    const env = makeService();
    const first = await env.service.search("image", { q: "cat", image_type: "photo", page: 9, per_page: 12 }, false);
    expect(env.calls).toHaveLength(1);
    const firstUrl = new URL(env.calls[0].url);
    expect(firstUrl.searchParams.get("page")).toBe("1");
    expect(firstUrl.searchParams.get("per_page")).toBe("50");
    expect(firstUrl.searchParams.get("image_type")).toBe("photo");
    expect(first.result_id).toMatch(/^[a-f0-9]{16}$/);
    expect(first).toMatchObject({
      kind: "image",
      offset: 0,
      returned: 12,
      total_hits: 75,
      cached_hits: 50,
      more: true,
    });
    expect(first.hits[0]).toMatchObject({ id: 1, by: "Tester", attribution: "Tester on Pixabay" });
    expect(first.attribution_notice).toContain("Media by Tester from Pixabay —");
    const cached = await env.service.search("image", { image_type: "photo", q: "cat" }, false);
    expect(env.calls).toHaveLength(1);
    expect(cached.offset).toBe(0);
    const originalCreated = env.cache.get(first.result_id)?.created;

    env.setNow(env.getNow() + 60 * 60 * 1000);
    const p1 = await env.service.paginate(first.result_id, false);
    expect(env.calls).toHaveLength(1);
    expect(p1).toMatchObject({ offset: 12, returned: 12, cached_hits: 50, more: true });
    expect(env.cache.get(first.result_id)?.created).toBe(originalCreated);
    const p2 = await env.service.paginate(first.result_id, false);
    expect(p2.offset).toBe(24);
    expect(env.calls).toHaveLength(1);
    const p3 = await env.service.paginate(first.result_id, true);
    expect(p3.offset).toBe(36);
    expect(p3.hits[0]).toMatchObject({ id: 37 });
    expect((p3.hits[0] as { tags: string[] }).tags).toHaveLength(10);
    expect(env.calls).toHaveLength(1);

    const p4 = await env.service.paginate(first.result_id, false);
    expect(env.calls).toHaveLength(2);
    expect(new URL(env.calls[1].url).searchParams.get("page")).toBe("2");
    const refreshedCreated = env.cache.get(first.result_id)?.created;
    expect(refreshedCreated).toBe(env.getNow());
    expect(p4).toMatchObject({ offset: 48, returned: 12, cached_hits: 75, more: true });
    expect(p4.hits[0]).toMatchObject({ id: 49 });
    expect(p4.hits[11]).toMatchObject({ id: 60 });
    const p5 = await env.service.paginate(first.result_id, false);
    expect(p5).toMatchObject({ offset: 60, returned: 12, cached_hits: 75, more: true });
    expect(env.calls).toHaveLength(2);
    const p6 = await env.service.paginate(first.result_id, false);
    expect(p6).toMatchObject({ offset: 72, returned: 3, cached_hits: 75, more: false });
    const p7 = await env.service.paginate(first.result_id, false);
    expect(p7).toMatchObject({ offset: 84, returned: 0, more: false });
    expect(env.calls).toHaveLength(2);
    expect(env.cache.get(first.result_id)?.created).toBe(refreshedCreated);
    env.setNow(env.getNow() + CACHE_TTL_SECONDS * 1000);
    await expect(env.service.paginate(first.result_id)).rejects.toBeInstanceOf(ResultExpiredError);
    expect(() => env.service.detail(first.result_id, 1)).toThrow(ResultExpiredError);
  });

  it("serves detail and raw hits from cache and supports video searches", async () => {
    const cacheDir = tempDir("oc-pixabay-detail-");
    const cache = new DiskCache(cacheDir, CACHE_TTL_SECONDS, () => 5_000);
    const video: PixabayVideoHit = videoHit(55);
    const { fetchImpl, calls } = mockFetch((url) => {
      if (url.pathname === "/api/videos/") return jsonResponse({ total: 1, totalHits: 1, hits: [video] });
      return jsonResponse({ total: 2, totalHits: 2, hits: [imageHit(11), imageHit(12)] });
    });
    const client = new PixabayClient({ apiKey: "detail-key-12345", fetchImpl });
    const service = new SearchService(client, cache);
    const imageSearch = await service.search("image", { q: "detail" });
    expect(calls).toHaveLength(1);
    const detail = service.detail(imageSearch.result_id, 12);
    expect(detail).toMatchObject({
      id: 12,
      result_id: imageSearch.result_id,
      kind: "image",
      attribution: "Tester on Pixabay",
    });
    expect(detail.attribution_notice).toBe(`Media by Tester from Pixabay — ${imageHit(12).pageURL}`);
    expect(service.getHit(imageSearch.result_id, "11")).toMatchObject({
      id: 11,
      webformatURL: imageHit(11).webformatURL,
    });
    expect(calls).toHaveLength(1);
    expect(() => service.getHit(imageSearch.result_id, 999)).toThrow(HitNotFoundError);
    const videoSearch = await service.search("videos", { q: "ocean" });
    const videoUrl = new URL(calls[1].url);
    expect(videoUrl.origin + videoUrl.pathname).toBe(VIDEO_ENDPOINT);
    expect(videoSearch.kind).toBe("video");
    expect(videoSearch.hits[0]).toMatchObject({
      id: 55,
      duration_seconds: 42,
      thumbnail_url: "https://cdn.pixabay.com/video/55-medium.jpg",
    });
    expect(calls).toHaveLength(2);
    await expect(service.paginate("0000000000000000")).rejects.toBeInstanceOf(ResultExpiredError);
    await expect(service.paginate("not-a-valid-id")).rejects.toBeInstanceOf(ResultExpiredError);
  });
});
