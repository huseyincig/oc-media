import { spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import process from "node:process";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import {
  CACHE_TTL_SECONDS,
  Library,
  MAX_IMAGE_BYTES,
  MAX_VIDEO_BYTES,
  createPixabayServer,
  validateDownloadUrl,
  type FetchLike,
  type ToolResult,
} from "../src/index";
import { cleanupTempDirs, imageHit, jsonResponse, tempDir, toolJson, videoHit } from "./test-helpers";

afterEach(cleanupTempDirs);

function makeLibrary(fetchImpl: FetchLike): Library {
  const dataDir = tempDir("oc-pixabay-lib-");
  return new Library(path.join(dataDir, "library"), path.join(dataDir, "library", "manifest.json"), fetchImpl);
}

function makeToolServer(fetchImpl: FetchLike) {
  const dataDir = tempDir("oc-pixabay-tools-data-");
  const workspaceDir = tempDir("oc-pixabay-tools-ws-");
  const server = createPixabayServer({
    env: { PIXABAY_API_KEY: "tool-key-12345678", PIXABAY_DATA_DIR: dataDir },
    homeDir: tempDir("oc-pixabay-tools-home-"),
    workspaceDir,
    fetchImpl,
    sleepImpl: async () => {},
  });
  const tools = new Map(server.tools.map((tool) => [tool.name, tool]));
  const call = async (name: string, args: Record<string, unknown> = {}): Promise<ToolResult> => {
    const tool = tools.get(name);
    if (!tool) throw new Error(`Missing tool: ${name}`);
    return await tool.handler(args, { requestId: 1 });
  };
  return { server, dataDir, workspaceDir, tools, call };
}

describe("Library", () => {
  it("validates Pixabay HTTPS URLs strictly and rejects unsafe redirects", async () => {
    expect(validateDownloadUrl("https://pixabay.com/photo.jpg").hostname).toBe("pixabay.com");
    expect(validateDownloadUrl("https://cdn.pixabay.com/photo.jpg").hostname).toBe("cdn.pixabay.com");
    const badUrls = ["http://pixabay.com/photo.jpg", "https://evil.example/photo.jpg", "https://pixabay.com.evil.example/x.jpg",
      "https://user:pass@pixabay.com/x.jpg", "https://pixabay.com:8443/x.jpg", "not a url"];
    for (const bad of badUrls) expect(() => validateDownloadUrl(bad)).toThrow();
    const calls: string[] = [];
    const library = makeLibrary(async (input) => {
      calls.push(String(input));
      return new Response(null, { status: 302, headers: { Location: "https://evil.example/pic.jpg" } });
    });
    const hit = { id: 1, user: "Alice", pageURL: "https://pixabay.com/photos/1/" };
    await expect(library.download(hit, "web", "https://pixabay.com/redirect.jpg", "image")).rejects.toThrow(/not allowed/);
    expect(calls).toEqual(["https://pixabay.com/redirect.jpg"]);
    expect(library.count()).toBe(0);
  });

  it("follows up to 3 validated Pixabay redirects and rejects more", async () => {
    const hopCalls: string[] = [];
    const redirecting = makeLibrary(async (input) => {
      hopCalls.push(String(input));
      if (hopCalls.length <= 3) {
        return new Response(null, { status: 302, headers: { Location: `/hop${hopCalls.length}.jpg` } });
      }
      return new Response(new Uint8Array([9, 8, 7]), { status: 200, headers: { "content-type": "image/png" } });
    });
    const hit = { id: 2, user: "Alice", pageURL: "https://pixabay.com/photos/2/" };
    const ok = await redirecting.download(hit, "web", "https://pixabay.com/start.jpg", "image");
    expect(hopCalls).toHaveLength(4);
    expect(ok.path.endsWith(".png")).toBe(true);
    expect(ok.bytes).toBe(3);
    expect(ok.source_url).toBe("https://pixabay.com/hop3.jpg");

    let loopCalls = 0;
    const looping = makeLibrary(async () => {
      loopCalls += 1;
      return new Response(null, { status: 302, headers: { Location: "https://pixabay.com/loop.jpg" } });
    });
    const loopHit = { id: 3, user: "Alice", pageURL: "https://pixabay.com/photos/3/" };
    await expect(looping.download(loopHit, "web", "https://pixabay.com/loop.jpg", "image")).rejects.toThrow(
      /maximum of 3 redirects/,
    );
    expect(loopCalls).toBe(4);
  });

  it("writes atomic provenance, dedupes entries and confines removal to the library", async () => {
    let assetCalls = 0;
    const library = makeLibrary(async () => {
      assetCalls += 1;
      return new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { "content-type": "image/jpeg" } });
    });
    const hit = { id: 10, user: "Bob", pageURL: "https://pixabay.com/photos/10/" };
    const first = await library.download(hit, "web", "https://cdn.pixabay.com/p/10.jpg", "image");
    expect(first).toMatchObject({
      entry_id: "image-10-web", hit_id: 10, kind: "image", size: "web", bytes: 3, content_type: "image/jpeg",
      source_url: "https://cdn.pixabay.com/p/10.jpg", by: "Bob", page_url: "https://pixabay.com/photos/10/",
      attribution: "Bob on Pixabay", deduped: false,
      attribution_notice: "Media by Bob from Pixabay — https://pixabay.com/photos/10/",
    });
    expect(existsSync(first.path)).toBe(true);
    expect(first.path.startsWith(library.libraryDir)).toBe(true);
    expect(readdirSync(path.dirname(first.path)).filter((name) => name.includes(".tmp."))).toEqual([]);

    const second = await library.download(hit, "web", "https://cdn.pixabay.com/p/10.jpg", "image");
    expect(second.deduped).toBe(true);
    expect(second.downloaded_at).toBe(first.downloaded_at);
    expect(assetCalls).toBe(1);
    expect(library.count()).toBe(1);
    const manifest = JSON.parse(readFileSync(library.manifestPath, "utf8"));
    expect(manifest.entries).toHaveLength(1);
    expect(manifest.entries[0]).toMatchObject({
      entry_id: "image-10-web", hit_id: 10, kind: "image", size: "web", bytes: 3, content_type: "image/jpeg",
      attribution_notice: "Media by Bob from Pixabay — https://pixabay.com/photos/10/",
    });
    expect(library.list()[0].entry_id).toBe("image-10-web");
    expect(library.remove("image-10-web")).toBe(true);
    expect(library.remove("image-10-web")).toBe(false);
    expect(library.count()).toBe(0);
    expect(existsSync(first.path)).toBe(false);
    expect(() => library.remove("../bad")).toThrow(/Invalid/);

    const outsideDir = tempDir("oc-pixabay-outside-");
    const outsideFile = path.join(outsideDir, "keep.txt");
    writeFileSync(outsideFile, "keep");
    writeFileSync(
      library.manifestPath,
      JSON.stringify({ version: 1, entries: [{ ...first, entry_id: "image-99-web", path: outsideFile }] }),
    );
    expect(() => library.remove("image-99-web")).toThrow(/escapes/);
    expect(existsSync(outsideFile)).toBe(true);
  });

  it("rejects oversized downloads by Content-Length, chunk accumulation and abort signal", async () => {
    expect(MAX_IMAGE_BYTES).toBe(30 * 1024 * 1024);
    expect(MAX_VIDEO_BYTES).toBe(150 * 1024 * 1024);
    const headerLibrary = makeLibrary(async () => {
      return {
        status: 200,
        headers: new Headers({ "content-type": "image/jpeg", "content-length": String(MAX_IMAGE_BYTES + 1) }),
      } as unknown as Response;
    });
    const hit = { id: 20, user: "Cara", pageURL: "https://pixabay.com/photos/20/" };
    await expect(headerLibrary.download(hit, "web", "https://cdn.pixabay.com/20.jpg", "image")).rejects.toThrow(
      /exceeds/,
    );
    expect(headerLibrary.count()).toBe(0);

    const chunk = new Uint8Array(1024 * 1024);
    const streamLibrary = makeLibrary(async () => {
      let sent = 0;
      const stream = new ReadableStream<Uint8Array>({
        pull(controller) {
          if (sent++ > 40) controller.close();
          else controller.enqueue(chunk);
        },
      });
      return new Response(stream, { status: 200, headers: { "content-type": "image/jpeg" } });
    });
    await expect(streamLibrary.download(hit, "web", "https://cdn.pixabay.com/20.jpg", "image")).rejects.toThrow(
      /exceeds/,
    );
    expect(streamLibrary.count()).toBe(0);
    const filesDir = path.join(streamLibrary.libraryDir, "files");
    expect(existsSync(filesDir) ? readdirSync(filesDir) : []).toEqual([]);

    let abortedCalls = 0;
    const abortLibrary = makeLibrary(async () => {
      abortedCalls += 1;
      return new Response("x");
    });
    const controller = new AbortController();
    controller.abort();
    await expect(abortLibrary.download(hit, "web", "https://cdn.pixabay.com/20.jpg", "image", {
      signal: controller.signal,
    })).rejects.toMatchObject({ name: "AbortError" });
    expect(abortedCalls).toBe(0);
  });
});

describe("MCP tools", () => {
  it("searches, downloads into library and workspace, dedupes, lists and removes", async () => {
    const assetUrl = "https://cdn.pixabay.com/photo/101-web.jpg";
    const calls: string[] = [];
    const fetchImpl: FetchLike = async (input) => {
      const url = String(input);
      calls.push(url);
      if (url.startsWith("https://pixabay.com/api/")) {
        return jsonResponse({ total: 1, totalHits: 1, hits: [imageHit(101, { user: "Alice" })] });
      }
      if (url === assetUrl) {
        return new Response(new Uint8Array([10, 20, 30, 40]), {
          status: 200,
          headers: { "content-type": "image/jpeg" },
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    };
    const ctx = makeToolServer(fetchImpl);
    expect(ctx.server.tools).toHaveLength(8);
    const search = toolJson(await ctx.call("pixabay_search_images", { query: "mountain" }));
    expect(calls.filter((url) => url.includes("/api/"))).toHaveLength(1);
    const resultId = search.result_id as string;
    const detail = toolJson(await ctx.call("pixabay_get_detail", { result_id: resultId, hit_id: 101 }));
    expect(detail).toMatchObject({ id: 101, kind: "image", attribution: "Alice on Pixabay" });

    const downloaded = toolJson(await ctx.call("pixabay_download_asset", { result_id: resultId, hit_id: 101 }));
    expect(downloaded).toMatchObject({
      deduped: false, entry_id: "image-101-web", workspace_path: "assets/stock/pixabay-image-101-web.jpg",
    });
    expect(calls.filter((url) => url === assetUrl)).toHaveLength(1);
    const workspaceFile = path.join(ctx.workspaceDir, downloaded.workspace_path as string);
    expect(readFileSync(workspaceFile)).toEqual(Buffer.from([10, 20, 30, 40]));
    const attributionFile = path.join(ctx.workspaceDir, "assets", "stock", "ATTRIBUTION.md");
    const attribution = readFileSync(attributionFile, "utf8");
    expect(attribution).toContain("image-101-web");
    expect(attribution).toContain("Media by Alice from Pixabay — https://pixabay.com/photos/item-101/");
    expect(attribution.split("image-101-web").length - 1).toBe(1);

    const again = toolJson(await ctx.call("pixabay_download_asset", { result_id: resultId, hit_id: 101 }));
    expect(again.deduped).toBe(true);
    expect(calls.filter((url) => url === assetUrl)).toHaveLength(1);
    expect(readFileSync(attributionFile, "utf8").split("image-101-web").length - 1).toBe(1);

    const listed = toolJson(await ctx.call("pixabay_library_list"));
    expect(listed.count).toBe(1);
    expect(listed.entries[0].entry_id).toBe("image-101-web");
    expect(toolJson(await ctx.call("pixabay_library_remove", { entry_id: "image-101-web" }))).toEqual({
      removed: true,
      entry_id: "image-101-web",
    });
    expect(toolJson(await ctx.call("pixabay_library_list")).count).toBe(0);
    await expect(ctx.call("pixabay_library_remove", { entry_id: "image-101-web" })).rejects.toThrow(/not found/);
    await expect(ctx.call("pixabay_search_images", {})).rejects.toThrow(/query/);
    await expect(ctx.call("pixabay_search_images", { query: "x", extra: 1 })).rejects.toThrow(/Unknown argument/);
  });

  it("exports to custom workspace paths and rejects traversal and symlink escapes", async () => {
    let assetCalls = 0;
    const fetchImpl: FetchLike = async (input) => {
      const url = String(input);
      if (url.startsWith("https://pixabay.com/api/")) {
        return jsonResponse({ total: 2, totalHits: 2, hits: [imageHit(101), imageHit(102)] });
      }
      if (url.startsWith("https://cdn.pixabay.com/")) {
        assetCalls += 1;
        return new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { "content-type": "image/png" } });
      }
      throw new Error("unexpected");
    };
    const ctx = makeToolServer(fetchImpl);
    const search = toolJson(await ctx.call("pixabay_search_images", { query: "test" }));
    const resultId = search.result_id as string;
    const custom = toolJson(await ctx.call("pixabay_download_asset", {
      result_id: resultId, hit_id: 102, size: "large", workspace_path: "assets/custom/pic.png",
    }));
    expect(custom.workspace_path).toBe("assets/custom/pic.png");
    expect(existsSync(path.join(ctx.workspaceDir, "assets/custom/pic.png"))).toBe(true);

    const outsideDir = tempDir("oc-pixabay-outside-");
    const outsideTarget = path.join(outsideDir, "escape.png");
    const callsBefore = assetCalls;
    await expect(
      ctx.call("pixabay_download_asset", { result_id: resultId, hit_id: 101, workspace_path: "../escape.png" }),
    ).rejects.toThrow(/escapes the workspace/);
    await expect(
      ctx.call("pixabay_download_asset", { result_id: resultId, hit_id: 101, workspace_path: outsideTarget }),
    ).rejects.toThrow(/escapes the workspace/);
    expect(existsSync(outsideTarget)).toBe(false);
    symlinkSync(outsideDir, path.join(ctx.workspaceDir, "assets", "link"));
    await expect(
      ctx.call("pixabay_download_asset", { result_id: resultId, hit_id: 101, workspace_path: "assets/link/escape.png" }),
    ).rejects.toThrow(/escapes|allowed/);
    expect(existsSync(path.join(outsideDir, "escape.png"))).toBe(false);
    expect(assetCalls).toBe(callsBefore);
  });

  it("downloads videos at their default medium rendition and reports masked status", async () => {
    const assetUrl = "https://cdn.pixabay.com/video/202-medium.mp4";
    const ctx = makeToolServer(async (input) => {
      const url = String(input);
      if (url.startsWith("https://pixabay.com/api/videos/")) {
        return jsonResponse({ total: 1, totalHits: 1, hits: [videoHit(202)] });
      }
      if (url === assetUrl) {
        return new Response(new Uint8Array([7, 7]), { status: 200, headers: { "content-type": "video/mp4" } });
      }
      throw new Error(`Unexpected URL: ${url}`);
    });
    const search = toolJson(await ctx.call("pixabay_search_videos", { query: "waves" }));
    const videoResult = toolJson(
      await ctx.call("pixabay_download_asset", {
        result_id: search.result_id,
        hit_id: 202,
        save_to_workspace: false,
      }),
    );
    expect(videoResult).toMatchObject({ entry_id: "video-202-medium", kind: "video", size: "medium", deduped: false });
    expect(videoResult.workspace_path).toBeUndefined();
    expect(existsSync(videoResult.path as string)).toBe(true);

    const raw = await ctx.call("pixabay_status");
    expect(raw.content[0].text).not.toContain("tool-key-12345678");
    const status = JSON.parse(raw.content[0].text);
    expect(status).toMatchObject({
      api_key: "tool…5678", using_demo_key: false, data_dir: ctx.dataDir,
      cache_ttl_seconds: CACHE_TTL_SECONDS, library_entries: 1,
    });
    expect(status.server).toEqual({ name: "oc-pixabay", version: "0.1.0" });
  });
});

describe("stdio MCP transport", () => {
  it("serves initialize, tools/list and tools/call from built dist/index.js", async () => {
    const dist = fileURLToPath(new URL("../dist/index.js", import.meta.url));
    expect(existsSync(dist)).toBe(true);
    const dataDir = tempDir("oc-pixabay-stdio-data-");
    const child = spawn(process.execPath, [dist], {
      env: {
        ...process.env,
        HOME: tempDir("oc-pixabay-stdio-home-"),
        XDG_CONFIG_HOME: path.join(dataDir, "xdg"),
        PIXABAY_DATA_DIR: dataDir,
        PIXABAY_API_KEY: "smoke-key-1234567890",
      },
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stderr = "";
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk: string) => {
      stderr += chunk;
    });
    const pending = new Map<number, (message: Record<string, any>) => void>();
    const rl = createInterface({ input: child.stdout });
    rl.on("line", (line) => {
      const message = JSON.parse(line) as Record<string, any>;
      if (typeof message.id === "number") pending.get(message.id)?.(message);
    });
    const request = (id: number, method: string, params?: unknown) =>
      new Promise<Record<string, any>>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`timeout for ${method}; stderr=${stderr}`)), 10_000);
        pending.set(id, (message) => {
          clearTimeout(timer);
          pending.delete(id);
          resolve(message);
        });
        const payload: Record<string, unknown> = { jsonrpc: "2.0", id, method };
        if (params !== undefined) payload.params = params;
        child.stdin.write(`${JSON.stringify(payload)}\n`);
      });
    let exitCode: number | null = null;
    const exited = new Promise<void>((resolve) => {
      child.once("exit", (code) => {
        exitCode = code;
        resolve();
      });
    });
    try {
      const init = await request(1, "initialize", {
        protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "smoke", version: "1.0.0" },
      });
      expect(init.result).toMatchObject({
        protocolVersion: "2025-06-18",
        serverInfo: { name: "oc-pixabay", version: "0.1.0" },
      });
      const list = await request(2, "tools/list");
      const tools = list.result.tools as Array<{ name: string; inputSchema: { additionalProperties?: boolean } }>;
      expect(tools.map((tool) => tool.name).sort()).toEqual([
        "pixabay_download_asset",
        "pixabay_get_detail",
        "pixabay_library_list",
        "pixabay_library_remove",
        "pixabay_paginate",
        "pixabay_search_images",
        "pixabay_search_videos",
        "pixabay_status",
      ]);
      for (const tool of tools) expect(tool.inputSchema.additionalProperties).toBe(false);
      const status = await request(3, "tools/call", { name: "pixabay_status", arguments: {} });
      expect(status.result.isError).toBeUndefined();
      const text = status.result.content[0].text as string;
      expect(text).not.toContain("smoke-key-1234567890");
      expect(JSON.parse(text)).toMatchObject({
        api_key: "smok…7890",
        using_demo_key: false,
        data_dir: dataDir,
        library_entries: 0,
      });
    } finally {
      rl.close();
      child.stdin.end();
    }
    await Promise.race([
      exited,
      new Promise<void>((resolve) =>
        setTimeout(() => {
          child.kill();
          resolve();
        }, 5000),
      ),
    ]);
    expect(exitCode).toBe(0);
  }, 15_000);
});
