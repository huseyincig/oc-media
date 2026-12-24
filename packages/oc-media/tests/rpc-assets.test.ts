import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { EffortStateManager, effortStorageKey, MAX_RECENT_PREVIEWS } from "../src/effort-state.js";
import { OcMediaRpc } from "../src/rpc.js";
import {
  MAX_ASSET_LIST_LIMIT,
  SKIP_DIRS,
  classifyAssetPath,
  isPathInsideWorkspace,
  listWorkspaceAssets,
  resolveWorkspacePath,
} from "../src/workspace-assets.js";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function writeFile(path: string, content = "x"): void {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, content, "utf8");
}

function writeFileAt(path: string, timestamp: string, content = "x"): void {
  writeFile(path, content);
  const when = new Date(timestamp);
  utimesSync(path, when, when);
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

interface SchemaLike {
  type?: unknown;
  required?: string[];
  properties?: Record<string, { enum?: unknown; maximum?: unknown }>;
}

function schemaOf(value: unknown): SchemaLike {
  return value as SchemaLike;
}

describe("OcMediaRpc contract", () => {
  it("defines the oc-media contract with four methods and two events", () => {
    expect(OcMediaRpc.id).toBe("oc-media");
    expect(Object.keys(OcMediaRpc.methods).sort()).toEqual([
      "getState",
      "listAssets",
      "requestPreview",
      "setEffort",
    ]);
    expect(Object.keys(OcMediaRpc.events).sort()).toEqual([
      "preview.requested",
      "state.updated",
    ]);
  });

  it("declares object schemas with the documented required fields", () => {
    const getState = OcMediaRpc.methods.getState;
    expect(schemaOf(getState.input).type).toBe("object");
    expect(schemaOf(getState.input).required).toEqual(["sessionID"]);
    expect(schemaOf(getState.output).required).toEqual(
      expect.arrayContaining([
        "effortMode",
        "directorId",
        "configPaths",
        "roles",
        "activeWorkers",
        "recentPreviews",
      ]),
    );

    const setEffort = OcMediaRpc.methods.setEffort;
    expect(schemaOf(setEffort.input).required).toEqual(
      expect.arrayContaining(["sessionID", "mode"]),
    );
    expect(schemaOf(setEffort.output).required).toEqual(["effortMode"]);

    const listAssets = OcMediaRpc.methods.listAssets;
    expect(schemaOf(listAssets.output).required).toEqual(["workspaceRoot", "assets"]);
    expect(schemaOf(listAssets.input).properties?.limit?.maximum).toBe(100);

    const requestPreview = OcMediaRpc.methods.requestPreview;
    expect(schemaOf(requestPreview.input).required).toEqual(
      expect.arrayContaining(["sessionID", "path", "mode"]),
    );
    expect(schemaOf(requestPreview.output).required).toEqual(["ok", "normalizedPath"]);
  });

  it("constrains effort modes and preview modes without persistent", () => {
    const setEffortInput = schemaOf(OcMediaRpc.methods.setEffort.input);
    expect(setEffortInput.properties?.mode?.enum).toEqual([
      "auto",
      "low",
      "balanced",
      "deep",
    ]);
    const previewInput = schemaOf(OcMediaRpc.methods.requestPreview.input);
    expect(previewInput.properties?.mode?.enum).toEqual([
      "preview",
      "compare",
      "browser",
      "studio",
    ]);
    const previewEvent = schemaOf(OcMediaRpc.events["preview.requested"].schema);
    expect(previewEvent.properties?.mode?.enum).toEqual([
      "preview",
      "compare",
      "browser",
      "studio",
    ]);
    const serialized = JSON.stringify(OcMediaRpc);
    expect(serialized).not.toContain("persistent");
  });

  it("declares object event payloads", () => {
    for (const event of Object.values(OcMediaRpc.events)) {
      expect(schemaOf(event.schema).type).toBe("object");
    }
    expect(schemaOf(OcMediaRpc.events["state.updated"].schema).required).toEqual(
      expect.arrayContaining(["sessionID", "effortMode"]),
    );
    expect(schemaOf(OcMediaRpc.events["preview.requested"].schema).required).toEqual(
      expect.arrayContaining(["sessionID", "path", "mode"]),
    );
  });
});

describe("resolveWorkspacePath", () => {
  it("handles backslashes and spaces on Windows-style paths", () => {
    const workspace = "C:\\Users\\Test User\\Proj";
    expect(resolveWorkspacePath(workspace, "assets\\hero banner.png")).toBe(
      "C:/Users/Test User/Proj/assets/hero banner.png",
    );
    expect(resolveWorkspacePath(workspace, "./outputs/../assets/clip.mp4")).toBe(
      "C:/Users/Test User/Proj/assets/clip.mp4",
    );
  });

  it("accepts absolute paths inside the workspace across drive-letter case", () => {
    const workspace = "C:\\Work\\Proj";
    expect(resolveWorkspacePath(workspace, "c:/work/proj/outputs/a.mp4")).toBe(
      "c:/work/proj/outputs/a.mp4",
    );
    expect(resolveWorkspacePath(workspace, "C:\\Work\\Proj\\assets\\x.png")).toBe(
      "C:/Work/Proj/assets/x.png",
    );
  });

  it("rejects traversal outside the workspace", () => {
    const workspace = "C:\\Work\\Proj";
    expect(resolveWorkspacePath(workspace, "..\\outside.png")).toBeUndefined();
    expect(resolveWorkspacePath(workspace, "assets\\..\\..\\secret.txt")).toBeUndefined();
    expect(resolveWorkspacePath(workspace, "D:\\Else\\x.png")).toBeUndefined();
    expect(resolveWorkspacePath(workspace, "C:\\Work\\Other\\x.png")).toBeUndefined();
    expect(resolveWorkspacePath("/tmp/ws", "a/../../etc/passwd")).toBeUndefined();
    expect(isPathInsideWorkspace(workspace, "../escape.png")).toBe(false);
  });

  it("handles POSIX workspaces and the workspace root itself", () => {
    expect(resolveWorkspacePath("/tmp/ws", "assets/../outputs/x.png")).toBe(
      "/tmp/ws/outputs/x.png",
    );
    expect(resolveWorkspacePath("/tmp/ws", ".")).toBe("/tmp/ws");
    expect(resolveWorkspacePath("/tmp/ws/", "/tmp/ws/assets/x.png")).toBe(
      "/tmp/ws/assets/x.png",
    );
    expect(resolveWorkspacePath("", "assets/x.png")).toBeUndefined();
  });
});

describe("asset classification and listing", () => {
  it("classifies by extension case-insensitively", () => {
    expect(classifyAssetPath("a/photo.PNG")).toBe("image");
    expect(classifyAssetPath("clip.webm")).toBe("video");
    expect(classifyAssetPath("song.MP3")).toBe("audio");
    expect(classifyAssetPath("page.html")).toBe("web");
    expect(classifyAssetPath("page.htm")).toBe("web");
    expect(classifyAssetPath("styles.css")).toBeUndefined();
    expect(classifyAssetPath("app.js")).toBeUndefined();
    expect(classifyAssetPath("app.mjs")).toBeUndefined();
    expect(classifyAssetPath("app.ts")).toBeUndefined();
    expect(classifyAssetPath("app.tsx")).toBeUndefined();
    expect(classifyAssetPath("app.jsx")).toBeUndefined();
    expect(classifyAssetPath("notes.md")).toBe("document");
    expect(classifyAssetPath("archive.tar.gz")).toBeUndefined();
    expect(classifyAssetPath("no-extension")).toBeUndefined();
  });

  it("lists, classifies, sorts, and de-duplicates workspace assets", () => {
    const workspace = makeTempDir("oc-media-assets-");
    writeFileAt(join(workspace, "assets", "cat.png"), "2024-01-01T00:00:00.000Z");
    writeFileAt(join(workspace, "assets", "nested", "dog.webp"), "2024-01-02T00:00:00.000Z");
    writeFileAt(join(workspace, "assets", "clip.mp4"), "2024-01-03T00:00:00.000Z");
    writeFileAt(join(workspace, "outputs", "song.mp3"), "2024-01-04T00:00:00.000Z");
    writeFileAt(join(workspace, "index.html"), "2024-01-05T00:00:00.000Z");
    writeFileAt(join(workspace, "notes.md"), "2024-01-06T00:00:00.000Z");
    writeFile(join(workspace, "data.unknownext"));

    const assets = listWorkspaceAssets(workspace, ["assets", "outputs", "."]);
    const kinds = new Map(assets.map((asset) => [asset.path, asset.kind]));
    expect(kinds.get("assets/cat.png")).toBe("image");
    expect(kinds.get("assets/nested/dog.webp")).toBe("image");
    expect(kinds.get("assets/clip.mp4")).toBe("video");
    expect(kinds.get("outputs/song.mp3")).toBe("audio");
    expect(kinds.get("index.html")).toBe("web");
    expect(kinds.get("notes.md")).toBe("document");
    expect([...kinds.keys()].some((path) => path.includes("unknownext"))).toBe(false);
    expect(new Set(assets.map((asset) => asset.absolutePath)).size).toBe(assets.length);
    expect(assets.map((asset) => asset.path)).toEqual([
      "notes.md",
      "index.html",
      "outputs/song.mp3",
      "assets/clip.mp4",
      "assets/nested/dog.webp",
      "assets/cat.png",
    ]);
    for (const asset of assets) {
      expect(asset.sizeBytes).toBeGreaterThanOrEqual(0);
      expect(existsSync(asset.absolutePath)).toBe(true);
    }
  });

  it("sorts newest first and uses the relative path as a tie-breaker", () => {
    const workspace = makeTempDir("oc-media-sort-");
    writeFileAt(join(workspace, "assets", "z-old.png"), "2024-01-01T00:00:00.000Z");
    writeFileAt(join(workspace, "assets", "b-new.png"), "2024-02-01T00:00:00.000Z");
    writeFileAt(join(workspace, "assets", "a-new.png"), "2024-02-01T00:00:00.000Z");
    const assets = listWorkspaceAssets(workspace, ["assets"]);
    expect(assets.map((asset) => asset.path)).toEqual([
      "assets/a-new.png",
      "assets/b-new.png",
      "assets/z-old.png",
    ]);
  });

  it("skips excluded directories at every depth and overlapping roots", () => {
    const workspace = makeTempDir("oc-media-skip-");
    writeFile(join(workspace, "assets", "keep.png"));
    writeFile(join(workspace, "assets", "nested", "keep2.png"));
    for (const dir of SKIP_DIRS) {
      writeFile(join(workspace, dir, "ignored.png"));
      writeFile(join(workspace, "assets", "nested", dir, "ignored.png"));
    }
    writeFile(join(workspace, "node_modules", "code.ts"));
    const assets = listWorkspaceAssets(workspace, ["assets", ".", "assets"]);
    expect(assets.map((asset) => asset.path).sort()).toEqual([
      "assets/keep.png",
      "assets/nested/keep2.png",
    ]);
    expect(listWorkspaceAssets(workspace, ["node_modules"])).toEqual([]);
  });

  it("defaults to and clamps at the 100 most recent assets", () => {
    const workspace = makeTempDir("oc-media-cap-");
    const base = Date.parse("2024-01-01T00:00:00.000Z");
    for (let index = 0; index < 105; index += 1) {
      const path = join(
        workspace,
        "assets",
        `asset-${String(index).padStart(3, "0")}.png`,
      );
      writeFile(path);
      const when = new Date(base + index * 60_000);
      utimesSync(path, when, when);
    }
    const defaults = listWorkspaceAssets(workspace, ["assets"]);
    expect(MAX_ASSET_LIST_LIMIT).toBe(100);
    expect(defaults).toHaveLength(100);
    expect(defaults[0]?.path).toBe("assets/asset-104.png");
    expect(defaults[99]?.path).toBe("assets/asset-005.png");
    expect(listWorkspaceAssets(workspace, ["assets"], undefined, 500)).toHaveLength(100);
    expect(listWorkspaceAssets(workspace, ["assets"], undefined, 5)[0]?.path).toBe(
      "assets/asset-104.png",
    );
  });

  it("filters by kind and honors the limit", () => {
    const workspace = makeTempDir("oc-media-filter-");
    writeFile(join(workspace, "assets", "a.png"));
    writeFile(join(workspace, "assets", "b.jpg"));
    writeFile(join(workspace, "assets", "movie.mp4"));
    expect(listWorkspaceAssets(workspace, ["assets"], "video").map((a) => a.path)).toEqual([
      "assets/movie.mp4",
    ]);
    expect(listWorkspaceAssets(workspace, ["assets"], "image")).toHaveLength(2);
    expect(listWorkspaceAssets(workspace, ["assets"], undefined, 1)).toHaveLength(1);
    expect(listWorkspaceAssets(workspace, ["assets"], undefined, 0)).toEqual([]);
  });

  it("ignores missing and escaping asset directories", () => {
    const root = makeTempDir("oc-media-root-");
    const workspace = join(root, "proj");
    writeFile(join(workspace, "assets", "ok.png"));
    writeFile(join(root, "outside.png"));
    const assets = listWorkspaceAssets(workspace, ["missing", "../", "assets"]);
    expect(assets.map((asset) => asset.path)).toEqual(["assets/ok.png"]);
  });
});

describe("EffortStateManager", () => {
  it("persists effort through storage keys and caches synchronously", async () => {
    const store = new Map<string, unknown>();
    const storage = {
      get: async (key: string) => store.get(key),
      set: async (key: string, value: unknown) => {
        store.set(key, value);
      },
      remove: async (key: string) => {
        store.delete(key);
      },
    };
    const manager = new EffortStateManager(storage);
    expect(effortStorageKey("s1")).toBe("effort:s1");
    expect(manager.getEffortSync("s1")).toBe("auto");
    await manager.setEffort("s1", "deep");
    expect(store.get("effort:s1")).toBe("deep");
    expect(manager.getEffortSync("s1")).toBe("deep");
    expect(manager.resolveTier("s1", "low")).toBe("deep");

    const fresh = new EffortStateManager(storage);
    await expect(fresh.getEffort("s1")).resolves.toBe("deep");
    expect(() => manager.setEffortSync("s1", "turbo" as never)).toThrow(TypeError);
  });

  it("resolves auto sessions to the role default tier", async () => {
    const manager = new EffortStateManager();
    await expect(manager.resolveTierAsync("s9", "deep")).resolves.toBe("deep");
    expect(manager.resolveTier("s9")).toBe("balanced");
  });

  it("distinguishes explicit locks from the configured fallback default", async () => {
    const store = new Map<string, unknown>();
    const storage = {
      get: async (key: string) => store.get(key),
      set: async (key: string, value: unknown) => {
        store.set(key, value);
      },
      remove: async (key: string) => {
        store.delete(key);
      },
    };
    const manager = new EffortStateManager(storage, "deep");
    expect(manager.getEffortSync("s3")).toBe("deep");
    await expect(manager.getExplicitEffort("s3")).resolves.toBeUndefined();
    await expect(manager.getEffort("s3")).resolves.toBe("deep");
    expect(manager.resolveTier("s3", "low")).toBe("low");

    await manager.setEffort("s3", "low");
    const restarted = new EffortStateManager(storage, "deep");
    await expect(restarted.getExplicitEffort("s3")).resolves.toBe("low");
    await expect(restarted.getEffort("s3")).resolves.toBe("low");
    expect(restarted.resolveTier("s3")).toBe("low");

    const fallbackOnly = new EffortStateManager(storage, "deep");
    await expect(fallbackOnly.getEffort("s4")).resolves.toBe("deep");
    await expect(fallbackOnly.getExplicitEffort("s4")).resolves.toBeUndefined();
  });

  it("tracks active workers and bounded recent previews", () => {
    const manager = new EffortStateManager();
    manager.addWorker("s1", "worker-b");
    manager.addWorker("s1", "worker-a");
    manager.addWorker("s1", "worker-a");
    expect(manager.getActiveWorkers("s1")).toEqual(["worker-a", "worker-b"]);
    expect(manager.activeWorkerCount()).toBe(2);
    manager.removeWorker("s1", "worker-a");
    expect(manager.getActiveWorkers("s1")).toEqual(["worker-b"]);

    for (let index = 0; index < MAX_RECENT_PREVIEWS + 5; index += 1) {
      manager.addRecentPreview("s1", `assets/p${index}.png`);
    }
    const previews = manager.getRecentPreviews("s1");
    expect(previews).toHaveLength(MAX_RECENT_PREVIEWS);
    expect(previews[0]?.path).toBe(`assets/p${MAX_RECENT_PREVIEWS + 4}.png`);
    manager.addRecentPreview("s1", { path: "assets/top.png", mode: "compare" });
    expect(manager.getRecentPreviews("s1")[0]).toMatchObject({
      path: "assets/top.png",
      mode: "compare",
    });
  });

  it("clears session state", async () => {
    const store = new Map<string, unknown>();
    const storage = {
      get: async (key: string) => store.get(key),
      set: async (key: string, value: unknown) => {
        store.set(key, value);
      },
      remove: async (key: string) => {
        store.delete(key);
      },
    };
    const manager = new EffortStateManager(storage);
    await manager.setEffort("s2", "low");
    manager.addWorker("s2", "w1");
    manager.addRecentPreview("s2", "a.png");
    await manager.clearSession("s2");
    expect(store.has("effort:s2")).toBe(false);
    expect(manager.getEffortSync("s2")).toBe("auto");
    expect(manager.snapshot("s2")).toEqual({
      effortMode: "auto",
      activeWorkers: [],
      recentPreviews: [],
    });
  });
});
