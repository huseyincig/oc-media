import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createDefaultConfig } from "../src/config.js";
import { EffortStateManager, effortStorageKey, MAX_RECENT_PREVIEWS } from "../src/effort-state.js";
import { OcStudioRpc } from "../src/rpc.js";
import { createServerHandlers } from "../src/server-handlers.js";
import { MAX_ACTIVITY_ENTRIES } from "../src/worker-activity.js";
import {
  MAX_ASSET_LIST_LIMIT, SKIP_DIRS, classifyAssetPath, isPathInsideWorkspace, listWorkspaceAssets,
  listWorkspaceAssetsListing, resolveWorkspacePath,
} from "../src/workspace-assets.js";

const scans = vi.hoisted(() => ({ count: 0 }));
vi.mock("../src/workspace-assets.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/workspace-assets.js")>();
  return {
    ...actual,
    listWorkspaceAssetsListing: (...args: Parameters<typeof actual.listWorkspaceAssetsListing>) => {
      scans.count += 1;
      return actual.listWorkspaceAssetsListing(...args);
    },
  };
});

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
function makeStorage(store = new Map<string, unknown>()) {
  const storage = {
    get: async (key: string) => store.get(key),
    set: async (key: string, value: unknown) => { store.set(key, value); },
    remove: async (key: string) => { store.delete(key); },
  };
  return { store, storage };
}
function makeHandlers(
  workspace: string,
  options: { ctx?: unknown; effortState?: EffortStateManager; onRegisterToolHealthInvalidator?: (invalidate: () => void) => void } = {},
) {
  const config = createDefaultConfig();
  const path = "/global/oc-studio.json";
  return createServerHandlers({
    ctx: (options.ctx ?? { session: { get: async () => ({}) } }) as never,
    config,
    loaded: {
      config, warnings: [], configPaths: { global: path, loaded: [path] }, globalPath: path, loadedPaths: [path],
    },
    effortState: options.effortState ?? new EffortStateManager(),
    getModelCatalog: async () => [],
    workspaceDir: workspace,
    emitState: async () => undefined,
    emitPreview: async () => undefined,
    ...(options.onRegisterToolHealthInvalidator ? { onRegisterToolHealthInvalidator: options.onRegisterToolHealthInvalidator } : {}),
  });
}
afterEach(() => {
  vi.restoreAllMocks();
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

describe("project-scoped scan cap", () => {
  it("never lets other projects hide the requested one and reports truncation", () => {
    const workspace = makeTempDir("oc-studio-cap-");
    const bulk = join(workspace, "projects", "aaa", "assets");
    mkdirSync(bulk, { recursive: true });
    for (let index = 0; index < 5_001; index += 1) writeFileSync(join(bulk, `${index}.png`), "x");
    writeFile(join(workspace, "projects", "zzz", "assets", "hero.png"));

    const scoped = listWorkspaceAssetsListing(workspace, ["projects"], undefined, undefined, "zzz");
    expect(scoped.assets.map((asset) => asset.path)).toEqual(["projects/zzz/assets/hero.png"]);
    expect(scoped.truncated).toBe(false);
    expect(listWorkspaceAssetsListing(workspace, ["projects"]).truncated).toBe(true);
  }, 30_000);
});

interface SchemaLike {
  type?: unknown;
  required?: string[];
  properties?: Record<string, { enum?: unknown; maximum?: unknown }>;
}
function schemaOf(value: unknown): SchemaLike {
  return value as SchemaLike;
}

describe("OcStudioRpc contract", () => {
  it("defines the oc-studio contract with eight methods and five events", () => {
    expect(OcStudioRpc.id).toBe("oc-studio");
    expect(Object.keys(OcStudioRpc.methods).sort()).toEqual([
      "getState",
      "launchToolSurface",
      "listAssets",
      "listToolSurfaces",
      "readToolContext",
      "requestPreview",
      "setEffort",
      "stopToolSurface",
    ]);
    expect(Object.keys(OcStudioRpc.events).sort()).toEqual([
      "assets.changed",
      "preview.requested",
      "state.updated",
      "toolSurface.updated",
      "worker.updated",
    ]);
  });

  it("declares object schemas with the documented required fields", () => {
    const getState = OcStudioRpc.methods.getState;
    expect(schemaOf(getState.input).type).toBe("object");
    expect(schemaOf(getState.input).required).toEqual(["sessionID"]);
    expect(schemaOf(getState.output).required).toEqual(expect.arrayContaining([
      "effortMode", "directorId", "configPaths", "roles", "activeWorkers", "recentPreviews",
    ]));
    const setEffort = OcStudioRpc.methods.setEffort;
    expect(schemaOf(setEffort.input).required).toEqual(expect.arrayContaining(["sessionID", "mode"]));
    expect(schemaOf(setEffort.output).required).toEqual(["effortMode"]);
    const listAssets = OcStudioRpc.methods.listAssets;
    expect(schemaOf(listAssets.output).required).toEqual(["workspaceRoot", "assets", "totalCount"]);
    expect(schemaOf(listAssets.input).properties?.limit?.maximum).toBe(100);
    const requestPreview = OcStudioRpc.methods.requestPreview;
    expect(schemaOf(requestPreview.input).required).toEqual(expect.arrayContaining(["sessionID", "path", "mode"]));
    expect(schemaOf(requestPreview.output).required).toEqual(["ok", "normalizedPath"]);
  });

  it("constrains effort modes and preview modes without persistent", () => {
    const setEffortInput = schemaOf(OcStudioRpc.methods.setEffort.input);
    expect(setEffortInput.properties?.mode?.enum).toEqual(["auto", "low", "balanced", "deep"]);
    const previewInput = schemaOf(OcStudioRpc.methods.requestPreview.input);
    expect(previewInput.properties?.mode?.enum).toEqual(["preview", "compare", "browser", "studio"]);
    const previewEvent = schemaOf(OcStudioRpc.events["preview.requested"].schema);
    expect(previewEvent.properties?.mode?.enum).toEqual(["preview", "compare", "browser", "studio"]);
    const serialized = JSON.stringify(OcStudioRpc);
    expect(serialized).not.toContain("persistent");
  });

  it("declares object event payloads", () => {
    for (const event of Object.values(OcStudioRpc.events)) {
      expect(schemaOf(event.schema).type).toBe("object");
    }
    expect(schemaOf(OcStudioRpc.events["state.updated"].schema).required).toEqual(
      expect.arrayContaining(["sessionID", "effortMode"]),
    );
    expect(schemaOf(OcStudioRpc.events["preview.requested"].schema).required).toEqual(
      expect.arrayContaining(["sessionID", "path", "mode"]),
    );
  });
});

describe("resolveWorkspacePath", () => {
  it("handles backslashes and spaces on Windows-style paths", () => {
    const workspace = "C:\\Users\\Test User\\Proj";
    expect(resolveWorkspacePath(workspace, "assets\\hero banner.png")).toBe("C:/Users/Test User/Proj/assets/hero banner.png");
    expect(resolveWorkspacePath(workspace, "./outputs/../assets/clip.mp4")).toBe("C:/Users/Test User/Proj/assets/clip.mp4");
  });

  it("accepts absolute paths inside the workspace across drive-letter case", () => {
    const workspace = "C:\\Work\\Proj";
    expect(resolveWorkspacePath(workspace, "c:/work/proj/outputs/a.mp4")).toBe("c:/work/proj/outputs/a.mp4");
    expect(resolveWorkspacePath(workspace, "C:\\Work\\Proj\\assets\\x.png")).toBe("C:/Work/Proj/assets/x.png");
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
    expect(resolveWorkspacePath("/tmp/ws", "assets/../outputs/x.png")).toBe("/tmp/ws/outputs/x.png");
    expect(resolveWorkspacePath("/tmp/ws", ".")).toBe("/tmp/ws");
    expect(resolveWorkspacePath("/tmp/ws/", "/tmp/ws/assets/x.png")).toBe("/tmp/ws/assets/x.png");
    expect(resolveWorkspacePath("", "assets/x.png")).toBeUndefined();
  });
});

describe("asset classification and listing", () => {
  it("classifies by extension case-insensitively", () => {
    const cases: Array<[string, string | undefined]> = [
      ["a/photo.PNG", "image"], ["clip.webm", "video"], ["song.MP3", "audio"], ["page.html", "web"],
      ["page.htm", "web"], ["styles.css", undefined], ["app.js", undefined], ["app.mjs", undefined],
      ["app.ts", undefined], ["app.tsx", undefined], ["app.jsx", undefined], ["notes.md", "document"],
      ["archive.tar.gz", undefined], ["no-extension", undefined], ["art.xcf", "image"],
      ["art.kra", "image"], ["subs.srt", "document"], ["subs.ass", "document"],
      ["subs.vtt", "document"], ["brand.json", "document"],
    ];
    for (const [file, kind] of cases) expect(classifyAssetPath(file)).toBe(kind);
  });

  it("lists, classifies, sorts, and de-duplicates workspace assets", () => {
    const workspace = makeTempDir("oc-studio-assets-");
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
      "notes.md", "index.html", "outputs/song.mp3", "assets/clip.mp4", "assets/nested/dog.webp", "assets/cat.png",
    ]);
    for (const asset of assets) {
      expect(asset.sizeBytes).toBeGreaterThanOrEqual(0);
      expect(existsSync(asset.absolutePath)).toBe(true);
    }
  });

  it("sorts newest first and uses the relative path as a tie-breaker", () => {
    const workspace = makeTempDir("oc-studio-sort-");
    writeFileAt(join(workspace, "assets", "z-old.png"), "2024-01-01T00:00:00.000Z");
    writeFileAt(join(workspace, "assets", "b-new.png"), "2024-02-01T00:00:00.000Z");
    writeFileAt(join(workspace, "assets", "a-new.png"), "2024-02-01T00:00:00.000Z");
    const assets = listWorkspaceAssets(workspace, ["assets"]);
    expect(assets.map((asset) => asset.path)).toEqual(["assets/a-new.png", "assets/b-new.png", "assets/z-old.png"]);
  });

  it("skips excluded directories at every depth and overlapping roots", () => {
    const workspace = makeTempDir("oc-studio-skip-");
    writeFile(join(workspace, "assets", "keep.png"));
    writeFile(join(workspace, "assets", "nested", "keep2.png"));
    for (const dir of SKIP_DIRS) {
      writeFile(join(workspace, dir, "ignored.png"));
      writeFile(join(workspace, "assets", "nested", dir, "ignored.png"));
    }
    writeFile(join(workspace, "node_modules", "code.ts"));
    const assets = listWorkspaceAssets(workspace, ["assets", ".", "assets"]);
    expect(assets.map((asset) => asset.path).sort()).toEqual(["assets/keep.png", "assets/nested/keep2.png"]);
    expect(listWorkspaceAssets(workspace, ["node_modules"])).toEqual([]);
  });

  it("defaults to and clamps at the 100 most recent assets", () => {
    const workspace = makeTempDir("oc-studio-cap-");
    const base = Date.parse("2024-01-01T00:00:00.000Z");
    for (let index = 0; index < 105; index += 1) {
      const path = join(workspace, "assets", `asset-${String(index).padStart(3, "0")}.png`);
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
    expect(listWorkspaceAssets(workspace, ["assets"], undefined, 5)[0]?.path).toBe("assets/asset-104.png");
  });

  it("filters by kind and honors the limit", () => {
    const workspace = makeTempDir("oc-studio-filter-");
    writeFile(join(workspace, "assets", "a.png"));
    writeFile(join(workspace, "assets", "b.jpg"));
    writeFile(join(workspace, "assets", "movie.mp4"));
    expect(listWorkspaceAssets(workspace, ["assets"], "video").map((a) => a.path)).toEqual(["assets/movie.mp4"]);
    expect(listWorkspaceAssets(workspace, ["assets"], "image")).toHaveLength(2);
    expect(listWorkspaceAssets(workspace, ["assets"], undefined, 1)).toHaveLength(1);
    expect(listWorkspaceAssets(workspace, ["assets"], undefined, 0)).toEqual([]);
  });

  it("pairs lineage against masters that an active kind filter hides", async () => {
    const workspace = makeTempDir("oc-studio-lineage-filter-");
    writeFileAt(join(workspace, "assets", "banner.svg"), "2026-04-05T11:00:00.000Z");
    writeFileAt(join(workspace, "exports", "banner-1080x1920.png"), "2026-04-05T10:00:00.000Z");
    writeFileAt(join(workspace, "assets", "cut.xml"), "2026-04-05T11:00:00.000Z");
    writeFileAt(join(workspace, "exports", "cut.mp4"), "2026-04-05T10:00:00.000Z");
    const handlers = makeHandlers(workspace);
    const rowsOf = async (kind: string) =>
      (await handlers.listAssets({ sessionID: "s1", kind })).assets as Array<Record<string, unknown>>;

    const images = await rowsOf("image");
    expect(images.find((row) => row.path === "exports/banner-1080x1920.png")).toMatchObject({
      sourceMaster: "assets/banner.svg", sourceNewer: true,
    });
    const videos = await rowsOf("video");
    expect(videos.map((row) => row.path)).toEqual(["exports/cut.mp4"]);
    expect(videos[0]).toMatchObject({ sourceMaster: "assets/cut.xml", sourceNewer: true });
    expect(videos[0]).not.toHaveProperty("companionPreview");
    expect(videos[0]).not.toHaveProperty("assetRole");
    expect(listWorkspaceAssetsListing(workspace, ["assets", "exports"], "video").totalCount).toBe(1);
  });

  it("declares the optional lineage fields on asset rows", () => {
    const output = OcStudioRpc.methods.listAssets.output as unknown as {
      properties: { assets: { items: { properties: Record<string, unknown>; required: string[] } } };
    };
    const items = output.properties.assets.items;
    expect(items.properties.sourceMaster).toEqual({ type: "string" });
    expect(items.properties.sourceNewer).toEqual({ type: "boolean" });
    expect(items.required).toEqual(["path", "kind"]);
  });

  it("ignores missing and escaping asset directories", () => {
    const root = makeTempDir("oc-studio-root-");
    const workspace = join(root, "proj");
    writeFile(join(workspace, "assets", "ok.png"));
    writeFile(join(root, "outside.png"));
    const assets = listWorkspaceAssets(workspace, ["missing", "../", "assets"]);
    expect(assets.map((asset) => asset.path)).toEqual(["assets/ok.png"]);
  });

  it("discovers design sources, captions, and JSON documents", () => {
    const workspace = makeTempDir("oc-studio-exts-");
    const names = ["art.xcf", "art.kra", "subs.srt", "subs.ass", "subs.vtt", "brand.json"];
    for (const name of names) writeFile(join(workspace, "assets", name));
    const kinds = Object.fromEntries(
      listWorkspaceAssets(workspace, ["assets"]).map((asset) => [asset.path, asset.kind]),
    );
    const expected = Object.fromEntries(
      names.map((name) => [
        `assets/${name}`,
        name.endsWith(".xcf") || name.endsWith(".kra") ? "image" : "document",
      ]),
    );
    expect(kinds).toEqual(expected);
  });

  it("pairs video and timeline masters with mp4/webm/mov exports without cross-kind pairing", () => {
    const workspace = makeTempDir("oc-studio-video-pairs-");
    const project = "2026-03-04-video";
    for (const file of [
      `projects/${project}/sources/edit.fcpxml`, `projects/${project}/exports/edit.mp4`,
      `projects/${project}/sources/motion.aep`, `projects/${project}/exports/motion.webm`,
      `projects/${project}/sources/cut.prproj`, `projects/${project}/deliverables/cut.mov`,
      `projects/${project}/sources/score.wav`, "assets/timeline.xml", "assets/timeline.mp4",
      "assets/still.svg", "assets/still.mp4",
    ]) writeFile(join(workspace, file));
    const byPath = new Map(
      listWorkspaceAssets(workspace, createDefaultConfig().global.assetDirs).map((asset) => [asset.path, asset]),
    );
    expect(byPath.get(`projects/${project}/sources/edit.fcpxml`)).toMatchObject({
      assetRole: "master", companionPreview: `projects/${project}/exports/edit.mp4`,
    });
    expect(byPath.get(`projects/${project}/exports/edit.mp4`)).toMatchObject({
      assetRole: "export", companionPreview: `projects/${project}/sources/edit.fcpxml`,
    });
    expect(byPath.get(`projects/${project}/sources/motion.aep`)?.companionPreview).toBe(`projects/${project}/exports/motion.webm`);
    expect(byPath.get(`projects/${project}/sources/cut.prproj`)?.companionPreview).toBe(`projects/${project}/deliverables/cut.mov`);
    expect(byPath.get("assets/timeline.xml")).toMatchObject({ assetRole: "master", companionPreview: "assets/timeline.mp4" });
    expect(byPath.get("assets/timeline.mp4")).toMatchObject({ assetRole: "export", companionPreview: "assets/timeline.xml" });
    expect(byPath.get("assets/still.svg")).toMatchObject({ assetRole: "master" });
    expect(byPath.get("assets/still.svg")?.companionPreview).toBeUndefined();
    expect(byPath.get("assets/still.mp4")?.assetRole).toBeUndefined();
  });

  it("enriches directories, brand roles, and master-export pairs", () => {
    const workspace = makeTempDir("oc-studio-pairs-");
    const files = [
      "assets/hero.svg", "assets/hero.png", "exports/hero.jpg", "assets/logo.kra",
      "assets/logo.webp", "assets/poster.xcf", "deliverables/poster.pdf", "brand/brand-kit.json",
    ];
    for (const file of files) writeFile(join(workspace, file));
    const byPath = new Map(
      listWorkspaceAssets(workspace, ["assets", "exports", "deliverables", "brand"]).map((asset) => [asset.path, asset]),
    );
    expect(byPath.get("assets/hero.svg")).toMatchObject({
      directory: "assets", assetRole: "master", companionPreview: "assets/hero.png",
    });
    expect(byPath.get("assets/hero.png")).toMatchObject({
      directory: "assets", assetRole: "export", companionPreview: "assets/hero.svg",
    });
    expect(byPath.get("exports/hero.jpg")?.assetRole).toBeUndefined();
    expect(byPath.get("assets/logo.kra")?.companionPreview).toBe("assets/logo.webp");
    expect(byPath.get("assets/logo.webp")?.companionPreview).toBe("assets/logo.kra");
    expect(byPath.get("assets/poster.xcf")?.companionPreview).toBe("deliverables/poster.pdf");
    expect(byPath.get("deliverables/poster.pdf")?.assetRole).toBe("export");
    expect(byPath.get("brand/brand-kit.json")).toMatchObject({ directory: "brand", assetRole: "brand" });
  });
});

describe("state enrichment and worker activity", () => {
  it("summarizes workspace brand kits and tolerates invalid JSON", async () => {
    const workspace = makeTempDir("oc-studio-brand-");
    const kitPath = join(workspace, "brand", "brand-kit.json");
    writeFile(kitPath, JSON.stringify({
      name: "Acme",
      palette: {
        primary: ["#111111", "#222222"], supporting: ["#333333"],
        accent: ["#444444"], text: ["#555555", "#666666", "#777777"],
      },
    }));
    writeFile(join(workspace, "brand", "brand-voice.md"), "Voice");
    const ok = await makeHandlers(workspace).getState({ sessionID: "s1" });
    expect(ok.brandSummary).toEqual({
      hasKit: true, hasVoice: true, kitPath: "brand/brand-kit.json", voicePath: "brand/brand-voice.md",
      brandName: "Acme", colors: ["#111111", "#222222", "#333333", "#444444", "#555555", "#666666"],
    });
    writeFile(kitPath, "{invalid json");
    const bad = await makeHandlers(workspace).getState({ sessionID: "s1" });
    expect(bad.brandSummary).toMatchObject({
      hasKit: true, hasVoice: true, kitPath: "brand/brand-kit.json", voicePath: "brand/brand-voice.md",
    });
    expect(bad.brandSummary?.brandName).toBeUndefined();
    expect(bad.brandSummary?.colors).toBeUndefined();
  });

  it("tracks worker details, bounds activity, and clears sessions", async () => {
    const manager = new EffortStateManager();
    manager.upsertWorkerDetail("s1", { id: "w1", roleId: "copywriter", label: "Copywriter", status: "running" });
    expect(manager.getWorkerDetails("s1")).toEqual([
      { id: "w1", roleId: "copywriter", label: "Copywriter", status: "running" },
    ]);
    manager.upsertWorkerDetail("s1", { id: "w1", status: "done" });
    expect(manager.getWorkerDetails("s1")[0]?.status).toBe("done");
    manager.removeWorkerDetail("s1", "w1");
    expect(manager.getWorkerDetails("s1")).toEqual([]);
    manager.setEffortSync("s1", "deep");
    manager.addRecentPreview("s1", "assets/a.png");
    expect(manager.getActivity("s1").slice(0, 2).map((entry) => entry.kind)).toEqual(["preview", "effort"]);
    for (let index = 0; index < MAX_ACTIVITY_ENTRIES + 10; index += 1) {
      manager.recordActivity("s1", { kind: "export", label: `Export ${index}`, path: `out-${index}.png` });
    }
    const activity = manager.getActivity("s1");
    expect(activity).toHaveLength(MAX_ACTIVITY_ENTRIES);
    expect(activity[0]).toMatchObject({
      kind: "export", label: `Export ${MAX_ACTIVITY_ENTRIES + 9}`, path: `out-${MAX_ACTIVITY_ENTRIES + 9}.png`,
    });
    manager.upsertWorkerDetail("s1", { id: "w2", roleId: "art-director", label: "AD", status: "running" });
    const state = await makeHandlers(makeTempDir("oc-studio-state-"), { effortState: manager }).getState({ sessionID: "s1" });
    expect(state.workerDetails?.[0]?.id).toBe("w2");
    expect(state.activity).toHaveLength(MAX_ACTIVITY_ENTRIES);
    await manager.clearSession("s1");
    expect(manager.getWorkerDetails("s1")).toEqual([]);
    expect(manager.getActivity("s1")).toEqual([]);
    expect(manager.getRecentPreviews("s1")).toEqual([]);
  });

  it("carries failureClass through normalizers and the RPC schemas", async () => {
    const manager = new EffortStateManager();
    manager.upsertWorkerDetail("s1", { id: "w1", roleId: "copywriter", failureClass: "quota" });
    manager.recordActivity("s1", { kind: "delegation", label: "failed", failureClass: "quota" });
    const state = await makeHandlers(makeTempDir("oc-studio-failure-"), { effortState: manager }).getState({ sessionID: "s1" });
    expect(state.workerDetails?.[0]).toMatchObject({ failureClass: "quota" });
    expect(state.activity?.[0]).toMatchObject({ failureClass: "quota" });
    const output = OcStudioRpc.methods.getState.output as unknown as {
      properties: Record<string, { items: { properties: Record<string, unknown> } }>;
    };
    for (const key of ["workerDetails", "activity"]) {
      expect(output.properties[key]!.items.properties).toHaveProperty("failureClass");
    }
  });

  it("carries seat fields through getState details, history, and the RPC schema", async () => {
    const manager = new EffortStateManager();
    const seat = { roleId: "creative-lab-seat", label: "Seat B", seatLabel: "Seat B", seatRound: "critique", seatLens: "risk" };
    manager.upsertWorkerDetail("s1", { id: "w1", ...seat });
    const handlers = makeHandlers(makeTempDir("oc-studio-seat-"), { effortState: manager });
    expect((await handlers.getState({ sessionID: "s1" })).workerDetails?.[0]).toMatchObject(seat);
    manager.removeWorkerDetail("s1", "w1");
    expect((await handlers.getState({ sessionID: "s1" })).workerHistory?.[0]).toMatchObject(seat);
    const output = OcStudioRpc.methods.getState.output as unknown as {
      properties: Record<string, { items: { properties: Record<string, unknown> } }>;
    };
    for (const key of ["workerDetails", "workerHistory"]) {
      for (const field of ["seatLabel", "seatRound", "seatLens"]) {
        expect(output.properties[key]!.items.properties).toHaveProperty(field);
      }
    }
  });

  it("caches tool health and tolerates MCP failures", async () => {
    const workspace = makeTempDir("oc-studio-health-");
    let now = 1_000_000;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    let listCalls = 0;
    const handlers = makeHandlers(workspace, {
      ctx: {
        session: { get: async () => ({}) },
        mcp: { list: async () => { listCalls += 1; return { data: [{ name: "oc-gimp", status: "connected" }] }; } },
      },
    });
    const first = await handlers.getState({ sessionID: "s1" });
    const second = await handlers.getState({ sessionID: "s1" });
    expect(first.toolHealth).toMatchObject({
      checkedAt: expect.any(String), configLoaded: 1, assetDirCount: 6,
      mcpServers: [{ name: "oc-gimp", status: "connected" }],
    });
    expect(second.toolHealth).toEqual(first.toolHealth);
    expect(listCalls).toBe(1);
    now += 300_001;
    await handlers.getState({ sessionID: "s1" });
    expect(listCalls).toBe(2);
    const failing = makeHandlers(workspace, {
      ctx: { session: { get: async () => ({}) }, mcp: { list: async () => { throw new Error("mcp down"); } } },
    });
    const degraded = await failing.getState({ sessionID: "s1" });
    expect(degraded.toolHealth).toMatchObject({ configLoaded: 1, assetDirCount: 6 });
    expect(degraded.toolHealth).not.toHaveProperty("mcpServers");
  }, 20_000);

  it("uses a short TTL for non-connected MCP snapshots, bypasses on refresh, and invalidates in-flight fetches", async () => {
    const workspace = makeTempDir("oc-studio-health-transient-");
    let now = 2_000_000;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    let listCalls = 0;
    let servers: Array<{ name: string; status: string }> = [
      { name: "oc-gimp", status: "connected" },
      { name: "browse", status: "pending" },
      { name: "makemyclip-editor", status: "starting" },
    ];
    let invalidate: (() => void) | undefined;
    let releaseFirst: ((value: unknown) => void) | undefined;
    let markInFlight: (() => void) | undefined;
    const inFlightStarted = new Promise<void>((resolve) => { markInFlight = resolve; });
    const handlers = makeHandlers(workspace, {
      onRegisterToolHealthInvalidator: (fn) => { invalidate = fn; },
      ctx: {
        session: { get: async () => ({}) },
        mcp: {
          list: async () => {
            listCalls += 1;
            if (listCalls === 4) {
              markInFlight?.();
              return await new Promise((resolve) => { releaseFirst = resolve; });
            }
            return { data: servers.map((s) => ({ ...s })) };
          },
        },
      },
    });

    // Startup snapshot with pending/starting servers uses the short 3s TTL.
    const startup = await handlers.getState({ sessionID: "s1" });
    expect(startup.toolHealth.mcpServers).toEqual(servers);
    expect(listCalls).toBe(1);
    now += 2_000;
    await handlers.getState({ sessionID: "s1" });
    expect(listCalls).toBe(1);

    // Once servers connect, expiry at >3s picks up all connected servers and switches to 5m TTL.
    servers = servers.map((s) => ({ ...s, status: "connected" }));
    now += 1_001;
    const recovered = await handlers.getState({ sessionID: "s1" });
    expect(listCalls).toBe(2);
    expect(recovered.toolHealth.mcpServers?.every((s: { status: string }) => s.status === "connected")).toBe(true);
    now += 60_000;
    await handlers.getState({ sessionID: "s1" });
    expect(listCalls).toBe(2);

    // Explicit refresh bypasses the 5m cache.
    await handlers.getState({ sessionID: "s1", refresh: true });
    expect(listCalls).toBe(3);

    // Invalidating while an older mcp.list() is in-flight prevents stale data from populating cache.
    invalidate?.();
    const stalePromise = handlers.getState({ sessionID: "s1" });
    await inFlightStarted;
    expect(listCalls).toBe(4);
    invalidate?.();
    const freshAfterInvalidate = await handlers.getState({ sessionID: "s1" });
    expect(listCalls).toBe(5);
    expect(freshAfterInvalidate.toolHealth.mcpServers?.every((s: { status: string }) => s.status === "connected")).toBe(true);
    releaseFirst?.({ data: [{ name: "browse", status: "pending" }] });
    await stalePromise;
    const afterStaleResolves = await handlers.getState({ sessionID: "s1" });
    expect(listCalls).toBe(5);
    expect(afterStaleResolves.toolHealth.mcpServers?.every((s: { status: string }) => s.status === "connected")).toBe(true);
  }, 20_000);

  it("caches workspace scans, bypasses on refresh, and reports totalCount", async () => {
    const workspace = makeTempDir("oc-studio-scan-cache-");
    for (let index = 0; index < 105; index += 1) {
      writeFile(join(workspace, "assets", `scan-${index}.png`));
    }
    let now = 5_000_000;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    const handlers = makeHandlers(workspace);
    const first = await handlers.listAssets({ sessionID: "s1" });
    expect(first.assets).toHaveLength(100);
    expect(first.totalCount).toBe(105);

    writeFile(join(workspace, "assets", "scan-new.png"));
    const cached = await handlers.listAssets({ sessionID: "s1" });
    expect(cached.totalCount).toBe(105);
    const refreshed = await handlers.listAssets({ sessionID: "s1", refresh: true });
    expect(refreshed.totalCount).toBe(106);
    expect((refreshed.assets as Array<{ path: string }>).some((asset) => asset.path === "assets/scan-new.png")).toBe(true);

    writeFile(join(workspace, "assets", "scan-next.png"));
    now += 1_501;
    const expired = await handlers.listAssets({ sessionID: "s1" });
    expect(expired.totalCount).toBe(107);

    mkdirSync(join(workspace, "projects", "2026-01-01-cached"), { recursive: true });
    writeFile(join(workspace, "projects", "2026-01-01-cached", "brief.md"));
    const cachedState = await handlers.getState({ sessionID: "s1" });
    expect((cachedState.projects as Array<{ id: string }>).map((project) => project.id)).toContain("2026-01-01-cached");
    mkdirSync(join(workspace, "projects", "2026-01-02-fresh"), { recursive: true });
    writeFile(join(workspace, "projects", "2026-01-02-fresh", "brief.md"));
    const staleState = await handlers.getState({ sessionID: "s1" });
    expect((staleState.projects as Array<{ id: string }>).map((project) => project.id)).not.toContain("2026-01-02-fresh");
    const freshState = await handlers.getState({ sessionID: "s1", refresh: true });
    expect((freshState.projects as Array<{ id: string }>).map((project) => project.id)).toContain("2026-01-02-fresh");
  });

  it("scans once for concurrent cache misses and keeps each project cached", async () => {
    const workspace = makeTempDir("oc-studio-scan-once-");
    writeFile(join(workspace, "assets", "a.png"));
    const handlers = makeHandlers(workspace);
    scans.count = 0;
    await Promise.all([handlers.listAssets({ sessionID: "s1" }), handlers.listAssets({ sessionID: "s1" })]);
    expect(scans.count).toBe(1);
    await handlers.listAssets({ sessionID: "s1", project: "__brand__" });
    await handlers.listAssets({ sessionID: "s1" });
    expect(scans.count).toBe(2);
  });

  it("resolves subagent child sessions up parentID so getState and setEffort share parent campaign state", async () => {
    const workspace = makeTempDir("oc-studio-subagent-");
    mkdirSync(join(workspace, "exports"), { recursive: true });
    writeFile(join(workspace, "exports", "poster.png"));
    const sessions: Record<string, Record<string, unknown>> = {
      "ses-root": { id: "ses-root", location: { directory: workspace } },
      "ses-child": { id: "ses-child", parentID: "ses-root" },
    };
    const effortState = new EffortStateManager();
    await effortState.setEffort("ses-root", "deep");
    effortState.addWorker("ses-root", "art-director:1");
    effortState.addRecentPreview("ses-root", "exports/poster.png");
    const emitted: string[] = [];
    const config = createDefaultConfig();
    const handlers = createServerHandlers({
      ctx: {
        session: {
          get: async ({ sessionID }: { sessionID: string }) => sessions[sessionID],
        },
      } as never,
      config,
      loaded: {
        config,
        configPaths: { global: "/tmp/global.json", loaded: [] },
        loadedPaths: [],
        warnings: [],
      } as never,
      effortState,
      getModelCatalog: async () => [],
      workspaceDir: workspace,
      emitState: async (sid) => { emitted.push(sid); },
      emitPreview: async () => undefined,
    });
    const childState = await handlers.getState({ sessionID: "ses-child" });
    expect(childState.effortMode).toBe("deep");
    expect(childState.activeWorkers).toEqual(["art-director:1"]);
    expect(childState.recentPreviews).toHaveLength(1);
    await handlers.setEffort({ sessionID: "ses-child", mode: "balanced" });
    expect(await effortState.getEffort("ses-root")).toBe("balanced");
    expect(emitted).toEqual(["ses-root"]);
  });
});

describe("EffortStateManager", () => {
  it("persists effort through storage keys and caches synchronously", async () => {
    const { store, storage } = makeStorage();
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
    const { storage } = makeStorage();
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
    expect(manager.getRecentPreviews("s1")[0]).toMatchObject({ path: "assets/top.png", mode: "compare" });
  });

  it("clears session state", async () => {
    const { store, storage } = makeStorage();
    const manager = new EffortStateManager(storage);
    await manager.setEffort("s2", "low");
    manager.addWorker("s2", "w1");
    manager.addRecentPreview("s2", "a.png");
    await manager.clearSession("s2");
    expect(store.has("effort:s2")).toBe(false);
    expect(manager.getEffortSync("s2")).toBe("auto");
    expect(manager.snapshot("s2")).toEqual({ effortMode: "auto", activeWorkers: [], recentPreviews: [] });
  });
});
