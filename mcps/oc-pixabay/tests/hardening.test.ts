import { spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  truncateSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import process from "node:process";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import {
  CACHE_TTL_SECONDS,
  DEMO_API_KEY,
  DiskCache,
  Library,
  MAX_API_BYTES,
  MAX_CACHE_FILE_BYTES,
  PixabayClient,
  createPixabayServer,
  loadConfig,
  type FetchLike,
  type ToolResult,
} from "../src/index";
import { cleanupTempDirs, imageHit, jsonResponse, mockFetch, tempDir, toolJson, videoHit } from "./test-helpers";

afterEach(cleanupTempDirs);

function makeLibrary(fetchImpl: FetchLike, timeoutMs?: number): Library {
  const dataDir = tempDir("oc-pixabay-hard-");
  return new Library(
    path.join(dataDir, "library"),
    path.join(dataDir, "library", "manifest.json"),
    fetchImpl,
    timeoutMs !== undefined ? { timeoutMs } : {},
  );
}

function makeServer(
  fetchImpl: FetchLike,
  extra: { now?: (() => number) | number; timeoutMs?: number; dataDir?: string } = {},
) {
  const dataDir = extra.dataDir ?? tempDir("oc-pixabay-hard-data-");
  const workspaceDir = tempDir("oc-pixabay-hard-ws-");
  const server = createPixabayServer({
    env: { PIXABAY_API_KEY: "hard-key-12345678", PIXABAY_DATA_DIR: dataDir },
    homeDir: tempDir("oc-pixabay-hard-home-"),
    workspaceDir,
    fetchImpl,
    sleepImpl: async () => {},
    ...(extra.now !== undefined ? { now: extra.now } : {}),
    ...(extra.timeoutMs !== undefined ? { timeoutMs: extra.timeoutMs } : {}),
  });
  const tools = new Map(server.tools.map((tool) => [tool.name, tool]));
  const call = async (name: string, args: Record<string, unknown> = {}): Promise<ToolResult> => {
    const tool = tools.get(name);
    if (!tool) throw new Error(`Missing tool: ${name}`);
    return await tool.handler(args, { requestId: 1 });
  };
  return { server, dataDir, workspaceDir, tools, call };
}

describe("review hardening regressions", () => {
  it("keeps image and video entries with the same hit id and size distinct", async () => {
    const fetchImpl: FetchLike = async (input) => {
      const url = String(input);
      if (url.includes("image-500")) {
        return new Response(new Uint8Array([1, 2]), { status: 200, headers: { "content-type": "image/jpeg" } });
      }
      return new Response(new Uint8Array([3, 4]), { status: 200, headers: { "content-type": "video/mp4" } });
    };
    const library = makeLibrary(fetchImpl);
    const workspaceDir = tempDir("oc-pixabay-kind-ws-");
    const image = await library.download(
      { id: 500, user: "Img", pageURL: "https://pixabay.com/photos/500/" },
      "large",
      "https://cdn.pixabay.com/image-500.jpg",
      "image",
      { saveToWorkspace: true, workspaceDir },
    );
    const video = await library.download(
      { id: 500, user: "Vid", pageURL: "https://pixabay.com/videos/500/" },
      "large",
      "https://cdn.pixabay.com/video-500.mp4",
      "video",
      { saveToWorkspace: true, workspaceDir },
    );
    expect(image.entry_id).toBe("image-500-large");
    expect(video.entry_id).toBe("video-500-large");
    expect(image.path).not.toBe(video.path);
    expect(image.workspace_path).toBe("assets/stock/pixabay-image-500-large.jpg");
    expect(video.workspace_path).toBe("assets/stock/pixabay-video-500-large.mp4");
    expect(existsSync(image.path)).toBe(true);
    expect(existsSync(video.path)).toBe(true);
    expect(library.list().map((entry) => entry.entry_id).sort()).toEqual(["image-500-large", "video-500-large"]);
    expect(library.count()).toBe(2);
    const deduped = await library.download(
      { id: 500, user: "Img", pageURL: "https://pixabay.com/photos/500/" },
      "large",
      "https://cdn.pixabay.com/image-500.jpg",
      "image",
    );
    expect(deduped).toMatchObject({ deduped: true, entry_id: "image-500-large" });
  });

  it("enforces per-kind MIME allowlists and derives extensions only from MIME", async () => {
    const hit = { id: 600, user: "Mime", pageURL: "https://pixabay.com/photos/600/" };
    const badCases: Array<[string | null, "image" | "video"]> = [
      ["text/html", "image"],
      ["application/javascript", "image"],
      ["video/mp4", "image"],
      ["image/png", "video"],
      [null, "image"],
    ];
    for (const [contentType, kind] of badCases) {
      const library = makeLibrary(async () => {
        const response = new Response(new Uint8Array([1, 2, 3]), { status: 200 });
        if (contentType === null) response.headers.delete("content-type");
        else response.headers.set("content-type", contentType);
        return response;
      });
      await expect(
        library.download(hit, "web", "https://cdn.pixabay.com/600.jpg", kind),
      ).rejects.toThrow(/Content-Type/);
      expect(library.count()).toBe(0);
    }
    const mismatchedUrl = makeLibrary(
      async () =>
        new Response(new Uint8Array([4, 5]), {
          status: 200,
          headers: { "content-type": "image/jpeg; charset=binary" },
        }),
    );
    const result = await mismatchedUrl.download(hit, "web", "https://cdn.pixabay.com/600.png", "image");
    expect(result.entry_id).toBe("image-600-web");
    expect(result.content_type).toBe("image/jpeg");
    expect(result.path.endsWith(".jpg")).toBe(true);
    expect(result.path.endsWith(".png")).toBe(false);

    const allowed: Array<[string, "image" | "video", string]> = [
      ["image/webp", "image", ".webp"],
      ["image/gif", "image", ".gif"],
      ["image/svg+xml", "image", ".svg"],
      ["image/avif", "image", ".avif"],
      ["video/webm", "video", ".webm"],
      ["video/quicktime", "video", ".mov"],
      ["video/x-matroska", "video", ".mkv"],
    ];
    for (const [mime, kind, ext] of allowed) {
      const library = makeLibrary(
        async () => new Response(new Uint8Array([6]), { status: 200, headers: { "content-type": mime } }),
      );
      const entry = await library.download(hit, "web", "https://cdn.pixabay.com/asset.bin", kind);
      expect(entry.path.endsWith(ext)).toBe(true);
    }
  });

  it("applies download timeouts across headers and streaming bodies", async () => {
    const hangingBody: FetchLike = async () =>
      new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new Uint8Array([1]));
          },
        }),
        { status: 200, headers: { "content-type": "image/jpeg" } },
      );
    const bodyLibrary = makeLibrary(hangingBody, 25);
    const started = Date.now();
    await expect(
      bodyLibrary.download(
        { id: 700, user: "Time", pageURL: "https://pixabay.com/photos/700/" },
        "web",
        "https://cdn.pixabay.com/700.jpg",
        "image",
      ),
    ).rejects.toThrow(/timed out/);
    expect(Date.now() - started).toBeLessThan(2000);
    expect(bodyLibrary.count()).toBe(0);
    expect(readdirSync(path.join(bodyLibrary.libraryDir, "files"))).toEqual([]);

    const blockedFetch: FetchLike = async (_input, init) =>
      await new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
      });
    const headerLibrary = makeLibrary(blockedFetch, 20);
    await expect(
      headerLibrary.download(
        { id: 701, user: "Time", pageURL: "https://pixabay.com/photos/701/" },
        "web",
        "https://cdn.pixabay.com/701.jpg",
        "image",
      ),
    ).rejects.toThrow(/timed out/);

    const ctx = makeServer(async (input) => {
      const url = String(input);
      if (url.startsWith("https://pixabay.com/api/")) {
        return jsonResponse({ total: 1, totalHits: 1, hits: [imageHit(702, { user: "Time" })] });
      }
      return new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new Uint8Array([2]));
          },
        }),
        { status: 200, headers: { "content-type": "image/jpeg" } },
      );
    }, { timeoutMs: 200 });
    const search = toolJson(await ctx.call("pixabay_search_images", { query: "timeout" }));
    await expect(
      ctx.call("pixabay_download_asset", { result_id: search.result_id, hit_id: 702 }),
    ).rejects.toThrow(/timed out/);
  });

  it("rejects workspace paths outside assets, dot-segments and ATTRIBUTION.md before download", async () => {
    let assetCalls = 0;
    const ctx = makeServer(async (input) => {
      const url = String(input);
      if (url.startsWith("https://pixabay.com/api/")) {
        return jsonResponse({ total: 1, totalHits: 1, hits: [imageHit(800, { user: "Path" })] });
      }
      assetCalls += 1;
      return new Response(new Uint8Array([1]), { status: 200, headers: { "content-type": "image/jpeg" } });
    });
    const search = toolJson(await ctx.call("pixabay_search_images", { query: "paths" }));
    const rejected = [
      ".opencode/opencode.json",
      ".git/hooks/pre-commit",
      "src/hack.js",
      "assets/stock/ATTRIBUTION.md",
      "assets/stock/attribution.MD",
      "assets/stock/ATTRIBUTION.md.",
      "assets/stock/ATTRIBUTION.md ",
      "assets/stock/ATTRIBUTION.md:hidden",
      "assets/stock/ATTRIB~1.MD",
      "assets/.hidden/pic.jpg",
    ];
    for (const workspacePath of rejected) {
      await expect(
        ctx.call("pixabay_download_asset", {
          result_id: search.result_id,
          hit_id: 800,
          workspace_path: workspacePath,
        }),
      ).rejects.toThrow(/Workspace path/);
    }
    expect(assetCalls).toBe(0);
    expect(existsSync(path.join(ctx.workspaceDir, "assets", "stock", "ATTRIBUTION.md"))).toBe(false);
    expect(existsSync(path.join(ctx.workspaceDir, ".opencode"))).toBe(false);
  });

  it("exports to project-scoped assets with per-root attribution and rejects invalid project paths", async () => {
    let assetCalls = 0;
    const ctx = makeServer(async (input) => {
      const url = String(input);
      if (url.startsWith("https://pixabay.com/api/")) {
        return jsonResponse({ total: 1, totalHits: 1, hits: [imageHit(810, { user: "Project" })] });
      }
      assetCalls += 1;
      return new Response(new Uint8Array([1, 2]), { status: 200, headers: { "content-type": "image/jpeg" } });
    });
    const search = toolJson(await ctx.call("pixabay_search_images", { query: "project" }));
    for (const workspacePath of [
      "projects/2026-12-25-launch/assets/stock/ATTRIBUTION.md",
      "projects/.hidden/assets/x.jpg",
      "projects/2026-12-25-launch/sources/x.jpg",
    ]) {
      await expect(
        ctx.call("pixabay_download_asset", { result_id: search.result_id, hit_id: 810, workspace_path: workspacePath }),
      ).rejects.toThrow(/Workspace path/);
    }
    expect(assetCalls).toBe(0);
    const workspacePath = "projects/2026-12-25-launch/assets/stock/hero.jpg";
    const exported = toolJson(
      await ctx.call("pixabay_download_asset", { result_id: search.result_id, hit_id: 810, workspace_path: workspacePath }),
    );
    expect(exported.workspace_path).toBe(workspacePath);
    expect(assetCalls).toBe(1);
    const projectDir = path.join(ctx.workspaceDir, "projects", "2026-12-25-launch", "assets", "stock");
    expect(existsSync(path.join(projectDir, "hero.jpg"))).toBe(true);
    expect(readFileSync(path.join(projectDir, "ATTRIBUTION.md"), "utf8")).toContain("image-810-web");
    expect(existsSync(path.join(ctx.workspaceDir, "assets", "stock", "ATTRIBUTION.md"))).toBe(false);
  });

  it("cancels a queued request before its tool handler runs", async () => {
    const dist = fileURLToPath(new URL("../dist/index.js", import.meta.url));
    const dataDir = tempDir("oc-pixabay-cancel-data-");
    const child = spawn(process.execPath, [dist], {
      env: {
        ...process.env,
        HOME: tempDir("oc-pixabay-cancel-home-"),
        PIXABAY_DATA_DIR: dataDir,
        PIXABAY_API_KEY: "cancel-key-123456",
      },
      stdio: ["pipe", "pipe", "pipe"],
    });
    const rl = createInterface({ input: child.stdout });
    let responseCount = 0;
    const done = new Promise<Record<string, any>>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("cancellation timeout")), 10_000);
      rl.on("line", (line) => {
        const message = JSON.parse(line) as Record<string, any>;
        responseCount += 1;
        if (message.id === 2) {
          clearTimeout(timer);
          resolve(message);
        }
      });
    });
    child.stdin.write(
      `${JSON.stringify({ jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: 2, reason: "queued" } })}\n`,
    );
    child.stdin.write(
      `${JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "pixabay_library_remove", arguments: { entry_id: "image-99999-web" } } })}\n`,
    );
    try {
      const response = await done;
      expect(response.result).toMatchObject({ isError: true });
      expect(response.result.content[0].text).toMatch(/cancelled/i);
      expect(response.result.content[0].text).not.toMatch(/not found/);
      expect(responseCount).toBe(1);
    } finally {
      rl.close();
      child.stdin.end();
    }
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        child.kill();
        resolve();
      }, 3000);
      child.once("exit", () => {
        clearTimeout(timer);
        resolve();
      });
      if (child.exitCode !== null) {
        clearTimeout(timer);
        resolve();
      }
    });
  }, 15_000);

  it("purges expired cache entries on runtime creation and status", async () => {
    const dataDir = tempDir("oc-pixabay-purge-data-");
    const cacheDir = path.join(dataDir, "cache");
    const started = 1_000_000;
    let clock = started + CACHE_TTL_SECONDS * 1000 + 1000;
    const seed = new DiskCache(cacheDir, CACHE_TTL_SECONDS, () => started);
    const expiredKey = "aaaaaaaaaaaaaaaa";
    const liveKey = "bbbbbbbbbbbbbbbb";
    seed.set(expiredKey, { created: started, value: "old" });
    seed.set(liveKey, { created: clock, value: "live" });
    const ctx = makeServer(async () => { throw new Error("no network"); }, { dataDir, now: () => clock });
    expect(existsSync(path.join(cacheDir, `${expiredKey}.json`))).toBe(false);
    expect(existsSync(path.join(cacheDir, `${liveKey}.json`))).toBe(true);
    const first = toolJson(await ctx.call("pixabay_status"));
    expect(first.cache_entries).toBe(1);
    clock += CACHE_TTL_SECONDS * 1000 + 1;
    const second = toolJson(await ctx.call("pixabay_status"));
    expect(second.cache_entries).toBe(0);
    expect(existsSync(path.join(cacheDir, `${liveKey}.json`))).toBe(false);
  });

  it("bounds config, cache and manifest reads to regular files within size caps", () => {
    const home = tempDir("oc-pixabay-bounds-home-");
    const configDir = path.join(home, ".config", "opencode");
    mkdirSync(configDir, { recursive: true });
    const configPath = path.join(configDir, "oc-pixabay.json");
    writeFileSync(configPath, JSON.stringify({ apiKey: "too-big-key-123456", pad: "x".repeat(64 * 1024) }));
    expect(loadConfig({}, home)).toMatchObject({ apiKey: DEMO_API_KEY, usingDemoKey: true });
    rmSync(configPath);
    mkdirSync(configPath);
    expect(loadConfig({}, home)).toMatchObject({ apiKey: DEMO_API_KEY, usingDemoKey: true });

    const cacheDir = tempDir("oc-pixabay-bounds-cache-");
    const cache = new DiskCache(cacheDir, CACHE_TTL_SECONDS, () => 1000);
    const key = "0123456789abcdef";
    const cacheFile = path.join(cacheDir, `${key}.json`);
    writeFileSync(cacheFile, JSON.stringify({ created: 1000, value: "x" }));
    truncateSync(cacheFile, MAX_CACHE_FILE_BYTES + 1);
    expect(cache.get(key)).toBeNull();
    expect(existsSync(cacheFile)).toBe(false);
    mkdirSync(cacheFile);
    expect(cache.get(key)).toBeNull();

    const library = makeLibrary(async () => new Response("x"));
    mkdirSync(path.dirname(library.manifestPath), { recursive: true });
    writeFileSync(library.manifestPath, JSON.stringify({ version: 1, entries: [] }));
    truncateSync(library.manifestPath, 10 * 1024 * 1024 + 1);
    expect(() => library.list()).toThrow(/Invalid library manifest/);
  });

  it("manually follows at most 3 validated Pixabay API redirects", async () => {
    const bad = mockFetch(() => new Response(null, { status: 302, headers: { Location: "https://evil.example/api" } }));
    const client = new PixabayClient({ apiKey: "redirect-key-1234", fetchImpl: bad.fetchImpl });
    await expect(client.searchImages({ q: "x" })).rejects.toThrow(/not allowed/);
    expect(bad.calls).toHaveLength(1);
    expect(bad.calls[0].init?.redirect).toBe("manual");

    let hops = 0;
    const good = mockFetch(() => {
      hops += 1;
      if (hops === 1) {
        return new Response(null, { status: 302, headers: { Location: "https://api.pixabay.com/v2" } });
      }
      return jsonResponse({ total: 0, totalHits: 0, hits: [] });
    });
    const redirected = new PixabayClient({ apiKey: "redirect-key-1234", fetchImpl: good.fetchImpl });
    await expect(redirected.searchImages({ q: "x" })).resolves.toMatchObject({ hits: [] });
    expect(good.calls).toHaveLength(2);
    expect(good.calls.every((call) => call.init?.redirect === "manual")).toBe(true);
    expect(new URL(good.calls[1].url).hostname).toBe("api.pixabay.com");

    for (const location of [
      "http://pixabay.com/api",
      "https://pixabay.com.evil.example/api",
      "https://user:pass@pixabay.com/api",
      "https://pixabay.com:8443/api",
    ]) {
      const rejected = mockFetch(() => new Response(null, { status: 302, headers: { Location: location } }));
      const rejectedClient = new PixabayClient({ apiKey: "redirect-key-1234", fetchImpl: rejected.fetchImpl });
      await expect(rejectedClient.searchImages({ q: "x" })).rejects.toThrow();
      expect(rejected.calls).toHaveLength(1);
    }
    const loop = mockFetch(() => new Response(null, { status: 302, headers: { Location: "https://pixabay.com/api/" } }));
    const looping = new PixabayClient({ apiKey: "redirect-key-1234", fetchImpl: loop.fetchImpl });
    await expect(looping.searchImages({ q: "x" })).rejects.toThrow(/maximum of 3 redirects/);
    expect(loop.calls).toHaveLength(4);
  });

  it("keeps the API timeout active during body reads and enforces the 10 MiB cap", async () => {
    const hanging: FetchLike = async () =>
      new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new Uint8Array([123]));
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    const timed = new PixabayClient({ apiKey: "timeout-key-1234", fetchImpl: hanging, timeoutMs: 25, maxRetries: 0 });
    await expect(timed.searchImages({ q: "x" })).rejects.toThrow(/timed out/);

    const declared = new PixabayClient({
      apiKey: "cap-key-123456",
      maxRetries: 0,
      fetchImpl: async () =>
        ({
          status: 200,
          headers: new Headers({
            "content-type": "application/json",
            "content-length": String(MAX_API_BYTES + 1),
          }),
          body: null,
        }) as unknown as Response,
    });
    await expect(declared.searchImages({ q: "x" })).rejects.toThrow(/maximum size/);

    const chunk = new Uint8Array(1024 * 1024);
    const streaming: FetchLike = async () =>
      new Response(
        new ReadableStream<Uint8Array>({
          pull(controller) {
            controller.enqueue(chunk);
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    const capped = new PixabayClient({ apiKey: "cap-key-123456", maxRetries: 0, fetchImpl: streaming });
    await expect(capped.searchImages({ q: "x" })).rejects.toThrow(/maximum size/);
  });

  it("quarantines corrupt manifest JSON and recovers library and status operations", async () => {
    const dataDir = tempDir("oc-pixabay-corrupt-");
    const libraryDir = path.join(dataDir, "library");
    const manifestPath = path.join(libraryDir, "manifest.json");
    mkdirSync(libraryDir, { recursive: true });
    writeFileSync(manifestPath, "{not-json");
    const library = new Library(libraryDir, manifestPath, async () =>
      new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { "content-type": "image/jpeg" } }));
    expect(library.list()).toEqual([]);
    expect(library.count()).toBe(0);
    const backups = readdirSync(libraryDir).filter((name) => name.endsWith(".corrupt"));
    expect(backups).toHaveLength(1);
    expect(readFileSync(path.join(libraryDir, backups[0]!), "utf8")).toBe("{not-json");
    const downloaded = await library.download(
      { id: 901, user: "Recover", pageURL: "https://pixabay.com/photos/901/" },
      "web",
      "https://cdn.pixabay.com/901.jpg",
      "image",
    );
    expect(downloaded.entry_id).toBe("image-901-web");
    expect(JSON.parse(readFileSync(manifestPath, "utf8")).entries).toHaveLength(1);

    const ctx = makeServer(async () => new Response("x"));
    mkdirSync(path.dirname(ctx.server.runtime.config.manifestPath), { recursive: true });
    writeFileSync(ctx.server.runtime.config.manifestPath, "{broken");
    const status = toolJson(await ctx.call("pixabay_status"));
    expect(status).toMatchObject({ library_entries: 0 });
    expect(readdirSync(path.dirname(ctx.server.runtime.config.manifestPath)).filter((name) => name.endsWith(".corrupt"))).toHaveLength(1);
  });

  it("sweeps only stale .tmp.* files from library/files and cache", () => {
    const dataDir = tempDir("oc-pixabay-tmp-sweep-");
    const libraryDir = path.join(dataDir, "library");
    const filesDir = path.join(libraryDir, "files");
    const cacheDir = path.join(dataDir, "cache");
    mkdirSync(filesDir, { recursive: true });
    mkdirSync(cacheDir, { recursive: true });
    const stale = [
      path.join(filesDir, ".tmp.old"),
      path.join(cacheDir, "abcdef.json.tmp.old"),
    ];
    const fresh = [
      path.join(filesDir, ".tmp.live"),
      path.join(cacheDir, "abcdef.json.tmp.live"),
    ];
    for (const file of [...stale, ...fresh]) writeFileSync(file, "partial");
    const old = new Date(Date.now() - 10 * 60_000);
    for (const file of stale) utimesSync(file, old, old);
    const library = new Library(libraryDir, path.join(libraryDir, "manifest.json"), async () => new Response("x"));
    const cache = new DiskCache(cacheDir, CACHE_TTL_SECONDS, () => 1000);
    for (const file of stale) expect(existsSync(file)).toBe(false);
    for (const file of fresh) expect(existsSync(file)).toBe(true);

    const lateStale = path.join(filesDir, ".tmp.late");
    writeFileSync(lateStale, "late");
    utimesSync(lateStale, old, old);
    expect(library.count()).toBe(0);
    expect(existsSync(lateStale)).toBe(false);
    const lateCacheStale = path.join(cacheDir, "123456.json.tmp.late");
    writeFileSync(lateCacheStale, "late");
    utimesSync(lateCacheStale, old, old);
    cache.purgeExpired();
    expect(existsSync(lateCacheStale)).toBe(false);
  });

  it("describes per-kind download size constraints in the tool schema", () => {
    const ctx = makeServer(async () => new Response("x"));
    const sizeSchema = ctx.tools.get("pixabay_download_asset")?.inputSchema as { properties?: { size?: { description?: string } } };
    const description = sizeSchema.properties?.size?.description ?? "";
    expect(description).toContain("Images support preview, web, large, fullhd, original, vector");
    expect(description).toContain("videos support large, medium, small, tiny");
    expect(description).toContain("30 MiB");
    expect(description).toContain("150 MiB");
  });

  it("enforces Pixabay 100-char query limit and forwards editors_choice on video search", async () => {
    const urls: string[] = [];
    const ctx = makeServer(async (input) => {
      urls.push(String(input));
      return jsonResponse({ total: 1, totalHits: 1, hits: [videoHit(303)] });
    });
    await expect(ctx.call("pixabay_search_images", { query: "a".repeat(101) })).rejects.toThrow(/100 characters/);
    await expect(ctx.call("pixabay_search_videos", { query: "b".repeat(101) })).rejects.toThrow(/100 characters/);
    await ctx.call("pixabay_search_videos", { query: "alpine lake", editors_choice: true });
    expect(urls).toHaveLength(1);
    expect(new URL(urls[0]).searchParams.get("editors_choice")).toBe("true");
  });
});
