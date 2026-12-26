import { readFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";

const guiDir = join(dirname(fileURLToPath(import.meta.url)), "..", "gui-experimental");

function loadGui(entry: string, overrides: Record<string, unknown> = {}, cache: Map<string, unknown> = new Map(), fromDir: string = guiDir): any {
  const resolved = isAbsolute(entry) ? entry : resolve(fromDir, entry);
  if (cache.has(resolved)) return cache.get(resolved);
  const mod = { exports: {} as any };
  const sandbox: Record<string, unknown> = {
    module: mod, exports: mod.exports, console, setTimeout, clearTimeout,
    require: (id: string) => {
      if (Object.prototype.hasOwnProperty.call(overrides, id)) return overrides[id];
      if (id.startsWith("./") || id.startsWith("../")) return loadGui(id, overrides, cache, dirname(resolved));
      throw new Error(`Unexpected GUI require: ${id}`);
    }
  };
  runInNewContext(readFileSync(resolved, "utf8"), sandbox, { filename: resolved });
  cache.set(resolved, mod.exports);
  return mod.exports;
}

function makeUi(): any {
  const node = (kind: string) => (props: any, children?: any) => ({ kind, props: props || {}, children: children || [] });
  const ui: any = {
    text: (text: any, props?: any) => ({ kind: "text", props: { ...(props || {}), text }, children: [] }),
    icon: (a: any, props?: any) => ({ kind: "icon", props: typeof a === "string" ? { ...(props || {}), name: a } : (a || {}), children: [] }),
    hex: (value: any) => ({ color: String(value) })
  };
  for (const kind of [
    "badge", "row", "col", "button", "segmented", "divider", "field", "splitPane", "tabs", "loader", "image",
    "video", "embed", "dropZone", "box", "frame", "dragItem", "panelSidebar", "virtualList", "slider",
    "openInButton", "settingsRow", "markdown", "code", "canvas", "surface", "progressBar"
  ]) ui[kind] = node(kind);
  return ui;
}

function findAll(root: any, predicate: (node: any) => boolean, out: any[] = []): any[] {
  if (!root) return out;
  if (Array.isArray(root)) { root.forEach((entry) => findAll(entry, predicate, out)); return out; }
  if (typeof root !== "object") return out;
  if (predicate(root)) out.push(root);
  findAll(root.children, predicate, out);
  return out;
}
const findNode = (root: any, predicate: (node: any) => boolean): any => findAll(root, predicate)[0];
const findKey = (root: any, key: string): any => findNode(root, (node: any) => node.props && node.props.key === key);
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe("GUI audit fixes — throttling, bounded previews, totals, and team views", () => {
  it("throttles curtain slider fires and renders taskgraph toolbar controls without a detached surface", async () => {
    const ui = makeUi(), cache = new Map<string, unknown>();
    const load = (entry: string) => loadGui(entry, { "@opencode/ui": ui }, cache);
    const curtainState: any = {
      sessionId: "s1", compareA: "assets/before.png", compareB: "assets/after.png",
      compareCurtainRatio: 0.5, compareZoom: "fit", compareSafeZone: "off"
    };
    let curtainFires = 0;
    const curtainHost: any = {
      state: curtainState, t: (key: string) => key, fire: () => { curtainFires += 1; },
      progressiveImage: (path: string) => ({ id: path, path }),
      svc: function () { return {}; }
    };
    const curtain = load("modules/compare-curtain.js");
    const curtainTree = curtain.renderCurtainCompare({}, curtainHost, "s1", { width: 500, height: 500 });
    const slider = findKey(curtainTree, "compare-curtain-slider");
    for (let i = 1; i <= 8; i += 1) slider.props.onChange({ numberValue: 10 * i });
    expect(curtainState.compareCurtainRatio).toBeCloseTo(0.8, 5);
    expect(curtainFires).toBe(1);
    await wait(45);
    expect(curtainFires).toBe(2);

    const graphState: any = {
      sessionId: "s1", workerDetails: [{ id: "w1", label: "Copy Bot", roleId: "copywriter", status: "running" }],
      activeWorkers: [], roles: [], activity: []
    };
    let graphFires = 0;
    const graphHost: any = { state: graphState, t: (key: string) => key, fire: () => { graphFires += 1; } };
    const taskgraph = load("modules/team-taskgraph.js");
    const graphTree = taskgraph.renderTaskGraph(graphHost, "s1", { width: 420 });
    expect(findKey(graphTree, "team-graph-surface")).toBeUndefined();
    const canvas = findKey(graphTree, "team-graph-canvas");
    expect(canvas.kind).toBe("canvas");
    expect(canvas.props.shapes.filter((shape: any) => shape.kind === "path" && shape.stroke === "accent")).toHaveLength(1);
    findKey(graphTree, "team-graph-zoom-in").props.onPress();
    const zoomed = taskgraph.renderTaskGraph(graphHost, "s1", { width: 420 });
    expect(findKey(zoomed, "team-graph-node-director").props.w).toBeGreaterThan(findKey(graphTree, "team-graph-node-director").props.w);
    expect(graphState.teamGraphCamera.scale).toBeGreaterThan(0);
    expect(graphFires).toBe(1);
    findKey(zoomed, "team-graph-fit").props.onPress();
    expect(graphState.teamGraphCamera).toBeNull();
    expect(graphFires).toBe(2);
  });

  it("bounds text preview reads, caps the cache to 24 LRU entries, and uses totalCount for totals", async () => {
    const cache = new Map<string, unknown>();
    const state: any = loadGui("rpc-helpers.js", {}, cache).createInitialState();
    state.sessionId = "s1";
    const huge = "a".repeat(300 * 1024);
    const actions = loadGui("shell/media-actions.js", {}, cache).createMediaActions({
      svc: (name: string) => name === "Workspace" ? {
        ReadFileAsync: async (path: string, opts: any) => {
          if (path === "notes/huge.txt") return { text: huge };
          return { text: "content:" + path, maxBytes: opts && opts.maxBytes };
        }
      } : {},
      t: (key: string) => key, state, editors: {}, fire: () => undefined, rpc: {},
      ensureSession: () => undefined, setPreviewPath: () => undefined,
      toastInfo: () => undefined, toastError: () => undefined
    });
    expect(await actions.readTextPreview("notes/huge.txt")).toMatchObject({ ok: false, error: "File too large for text preview" });
    for (let i = 0; i < 30; i += 1) await actions.readTextPreview("notes/file-" + i + ".txt");
    const keys = Object.keys(state.textPreviews);
    expect(keys.length).toBeLessThanOrEqual(24);
    expect(keys).toContain("notes/file-29.txt");
    expect(keys).not.toContain("notes/file-0.txt");
    await actions.readTextPreview("notes/file-29.txt");
    expect(Object.keys(state.textPreviews).length).toBeLessThanOrEqual(24);

    const refresh = loadGui("shell/studio-refresh.js", {}, cache);
    const refreshState = loadGui("shell/rpc-helpers.js", {}, cache).createInitialState();
    refreshState.sessionId = "s1";
    const ctrl = refresh.createRefreshController({
      state: refreshState,
      rpc: {
        getState: async () => ({}),
        listAssets: async () => ({
          workspaceRoot: "/ws", totalCount: 250,
          assets: [{ path: "assets/a.png", kind: "image" }, { path: "assets/b.png", kind: "image" }]
        })
      },
      svc: () => ({ Now: () => 1000 }), t: (key: string) => key, fire: () => undefined, ensureSession: () => undefined
    });
    await ctrl.refreshAssets("s1");
    expect(refreshState.assetsTotalCount).toBe(250);
    const chrome = loadGui("shell/studio-chrome-helpers.js", { "@opencode/ui": makeUi() }, cache);
    expect(chrome.scopedAssetCount(refreshState)).toBe(250);
    const ui = makeUi(), assetCache = new Map<string, unknown>();
    const assets = loadGui("modules/assets-module.js", { "@opencode/ui": ui }, assetCache);
    const assetHost: any = {
      state: { ...refreshState, sessionId: "s1", assetView: "list" },
      t: (key: string) => key, fire: () => undefined, thumbFor: (path: string) => ({ id: path, path })
    };
    const assetTree = assets.renderAssets({}, assetHost, "s1", { width: 700, height: 500, isWide: true });
    expect(findKey(assetTree, "assets-count").props.text).toContain("250");
  });

  it("deduplicates worker/activity rows, keeps trajectory selection, and marks failed Director state", async () => {
    const ui = makeUi(), cache = new Map<string, unknown>();
    const load = (entry: string) => loadGui(entry, { "@opencode/ui": ui }, cache);
    const queue = load("modules/team-queue.js");
    const trajectory = load("modules/team-trajectory.js");
    const state: any = {
      sessionId: "s1",
      workerDetails: [{
        id: "w-copy", label: "Copy Bot", roleId: "copywriter", status: "completed",
        startedAt: "2026-12-25T09:00:00Z", endedAt: "2026-12-25T09:00:20Z", durationMs: 20000
      }],
      activity: [
        { id: "a-dup", kind: "worker", workerId: "w-copy", label: "Copy Bot", timestamp: "2026-12-25T09:00:00Z" },
        { id: "a-dup2", kind: "delegation", workerId: "w-copy", label: "Copy Bot delegated", timestamp: "2026-12-25T09:00:01Z" },
        { id: "a-export", kind: "export", workerId: "w-copy", label: "Exported hero", path: "assets/hero.png", timestamp: "2026-12-25T09:00:30Z" }
      ]
    };
    const collected = queue.collectQueue(state);
    const laneTotal = Object.keys(collected).reduce((sum: number, key: string) => sum + collected[key].length, 0);
    expect(laneTotal).toBe(2);
    const events = trajectory.collectEvents(state);
    expect(events).toHaveLength(2);
    const calls = { open: [] as any[], inspect: [] as any[], fires: 0 };
    const host: any = {
      state, t: (key: string) => key, fire: () => { calls.fires += 1; },
      requestOpen: async (request: any) => { calls.open.push(request); return { ok: true }; },
      openInspect: (target: any) => { calls.inspect.push(target); return target; }
    };
    const tree = trajectory.renderTrajectory(host, "s1");
    const exportPill = findKey(tree, "team-trajectory-event-activity-a-export");
    await exportPill.props.onPress();
    expect(state.teamSelection).toEqual({ kind: "event", id: "activity-a-export" });
    expect(calls.open).toHaveLength(0);
    const detailTree = trajectory.renderTrajectory(host, "s1");
    await findKey(detailTree, "team-trajectory-detail-open").props.onPress();
    expect(calls.open).toEqual([{ sessionId: "s1", path: "assets/hero.png", mode: "studio" }]);

    const taskgraph = load("modules/team-taskgraph.js");
    const failedState: any = {
      workerDetails: [{ id: "w-fail", label: "Art Lead", roleId: "art-director", status: "failed" }],
      activeWorkers: [], activity: []
    };
    const graphTree = taskgraph.renderTaskGraph({ t: (key: string) => key, state: failedState }, "s1", { width: 640 });
    const director = findKey(graphTree, "team-graph-node-director");
    expect(director.props).toMatchObject({ fill: "status-danger-bg", border: "status-danger" });
    expect(findKey(director, "team-graph-node-director-dot").props.fill).toBe("status-danger");
  });

  it("scopes chrome pill/settings effort controls to the routed session", () => {
    const ui = makeUi(), cache = new Map<string, unknown>();
    const chrome = loadGui("shell/init-chrome.js", { "@opencode/ui": ui }, cache);
    const captured: any = { pill: null, slots: [] as any[], settings: null };
    const ctx: any = {
      AddComposerPill: (spec: any) => { captured.pill = spec; return { Refresh: () => undefined }; },
      AddSlot: (spec: any) => { captured.slots.push(spec); return { Refresh: () => undefined }; },
      AddCommand: () => undefined,
      AddSettingsPage: (spec: any) => { captured.settings = spec; },
      AddMcpTool: () => undefined,
      Disposing: { Connect: () => undefined }
    };
    const state: any = {
      sessionId: "s1", effortMode: "balanced", activeProject: "all", assets: [],
      assetsTotalCount: 250, activeWorkers: [], brandSummary: null, projects: []
    };
    const host: any = {
      state, changed: { Version: () => 0, Connect: () => undefined },
      t: (key: string) => key,
      svc: () => ({}),
      fire: () => undefined,
      setEffortMode: async () => undefined
    };
    chrome.registerChrome(ctx, host, {
      routedSession: () => ({ id: "s1", directory: "/ws", serverId: "srv" }),
      openStudio: () => undefined
    });
    expect(captured.pill.show({ sessionId: "s1", directory: "/ws", server: "srv" })).toBeTruthy();
    expect(captured.pill.show({ sessionId: "s2", directory: "/ws", server: "srv" })).toBeNull();
    expect(captured.slots.filter((slot: any) => slot.at === "composer.toolbar")).toEqual([]);
    const matchedSettings = captured.settings.render({}, { sessionId: "s1", directory: "/ws", server: "srv" });
    expect(findKey(matchedSettings, "studio-settings-effort")).toBeTruthy();
    const mismatchedSettings = captured.settings.render({}, { sessionId: "s2", directory: "/ws", server: "srv" });
    expect(findKey(mismatchedSettings, "studio-settings-effort")).toBeUndefined();
    expect(findKey(mismatchedSettings, "studio-settings-no-session")).toBeTruthy();
    expect(findKey(mismatchedSettings, "studio-settings-open").props.disabled).toBe(true);
    host.state.sessionId = "s2";
    expect(captured.pill.show({ sessionId: "s1", directory: "/ws", server: "srv" })).toBeNull();
    host.state.sessionId = "s1";
    expect(captured.pill.show({ sessionId: "s1", directory: "/ws", server: "srv" })).toBeTruthy();
  });

  it("tags assetsTotalCount with its query scope and keeps project KPIs stable under kind filters", async () => {
    const ui = makeUi(), cache = new Map<string, unknown>();
    const load = (entry: string) => loadGui(entry, { "@opencode/ui": ui }, cache);
    const refresh = load("shell/studio-refresh.js");
    const chrome = load("shell/studio-chrome-helpers.js");
    const state = load("rpc-helpers.js").createInitialState();
    state.sessionId = "s1";
    state.activeProject = "p1";
    state.assetKind = "all";
    const rpc = {
      getState: async () => ({}),
      listAssets: async (input: any) => input && input.kind === "image"
        ? { workspaceRoot: "/ws", totalCount: 40, assets: [{ path: "projects/p1/a.png", kind: "image" }] }
        : { workspaceRoot: "/ws", totalCount: 250, assets: [{ path: "projects/p1/a.png", kind: "image" }, { path: "projects/p1/b.png", kind: "image" }] }
    };
    const ctrl = refresh.createRefreshController({
      state, rpc, svc: () => ({ Now: () => 1000 }), t: (key: string) => key, fire: () => undefined, ensureSession: () => undefined
    });
    await ctrl.refreshAssets("s1");
    expect(state.assetsTotalCount).toBe(250);
    expect(state.assetsTotalScope).toEqual({ kind: "all", project: "p1" });
    expect(chrome.scopedAssetCount(state)).toBe(250);

    state.assetKind = "image";
    await ctrl.refreshAssets("s1");
    expect(state.assetsTotalCount).toBe(40);
    expect(state.assetsTotalScope).toEqual({ kind: "image", project: "p1" });
    expect(chrome.scopedAssetCount(state)).toBe(250);

    const filtered = {
      activeProject: "p1", assets: [{ path: "projects/p1/a.png", kind: "image" }],
      assetsTotalCount: 40, assetsTotalScope: { kind: "image", project: "p1" }
    };
    expect(chrome.scopedAssetCount(filtered)).toBe(1);
    expect(chrome.scopedAssetCount({
      activeProject: "p1", assets: [{ path: "projects/p1/a.png", kind: "image" }],
      assetsTotalCount: 250, assetsTotalScope: { kind: "all", project: "p2" }
    })).toBe(1);
    expect(chrome.scopedAssetCount({
      activeProject: "p1", assets: [{ path: "projects/p1/a.png", kind: "image" }],
      assetsTotalCount: { count: 250, kind: "all", project: "p1" }
    })).toBe(250);
  });
});
