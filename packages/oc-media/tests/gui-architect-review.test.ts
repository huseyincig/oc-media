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
    "badge", "row", "col", "button", "segmented", "divider", "field", "splitPane", "tabs", "loader",
    "image", "video", "embed", "dropZone", "box", "frame", "dragItem", "panelSidebar", "virtualList",
    "slider", "openInButton", "settingsRow", "markdown", "code", "canvas", "surface", "progressBar"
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

function attrsOf(svg: string, tag: string, guide: string): Record<string, number> {
  const match = new RegExp(`<${tag} data-guide="${guide}"([^>]*)>`).exec(svg);
  expect(match, `missing ${tag} ${guide}`).toBeTruthy();
  const attrs: Record<string, number> = {};
  for (const pair of match![1].matchAll(/(\w[\w-]*)="([^"]*)"/g)) {
    const value = Number(pair[2]);
    if (Number.isFinite(value)) attrs[pair[1]] = value;
  }
  return attrs;
}

describe("Architect review fixes — asset total scope", () => {
  it("tags totalCount with query scope and never lets kind filters undercount project KPIs", async () => {
    const load = (entry: string, ui: any = makeUi(), cache: Map<string, unknown> = new Map()) => loadGui(entry, { "@opencode/ui": ui }, cache);
    const refresh = load("shell/studio-refresh.js");
    const helpers = load("rpc-helpers.js");
    const state = helpers.createInitialState();
    state.sessionId = "s1";
    state.activeProject = "p1";
    state.assetKind = "all";
    const responses: any = {
      all: { workspaceRoot: "/ws", totalCount: 250, assets: [{ path: "projects/p1/a.png", kind: "image" }, { path: "projects/p1/b.png", kind: "image" }] },
      image: { workspaceRoot: "/ws", totalCount: 40, assets: [{ path: "projects/p1/a.png", kind: "image" }] }
    };
    const rpc = {
      getState: async () => ({}),
      listAssets: async (input: any) => responses[input && input.kind === "image" ? "image" : "all"]
    };
    const ctrl = refresh.createRefreshController({
      state, rpc, svc: () => ({ Now: () => 1000 }), t: (key: string) => key, fire: () => undefined, ensureSession: () => undefined
    });
    await ctrl.refreshAssets("s1");
    expect(state.assetsTotalCount).toBe(250);
    expect(state.assetsTotalScope).toEqual({ kind: "all", project: "p1" });
    const chrome = load("shell/studio-chrome-helpers.js");
    expect(chrome.scopedAssetCount(state)).toBe(250);

    state.assetKind = "image";
    await ctrl.refreshAssets("s1");
    expect(state.assetsTotalCount).toBe(40);
    expect(state.assetsTotalScope).toEqual({ kind: "image", project: "p1" });
    expect(chrome.scopedAssetCount(state)).toBe(250);
  });

  it("ignores filtered or other-project totals when no unfiltered project total is cached", () => {
    const chrome = loadGui("shell/studio-chrome-helpers.js", { "@opencode/ui": makeUi() });
    const filtered = {
      activeProject: "p1",
      assets: [{ path: "projects/p1/a.png", kind: "image" }],
      assetsTotalCount: 40,
      assetsTotalScope: { kind: "image", project: "p1" }
    };
    expect(chrome.scopedAssetCount(filtered)).toBe(1);
    const otherProject = {
      activeProject: "p1",
      assets: [{ path: "projects/p1/a.png", kind: "image" }],
      assetsTotalCount: 250,
      assetsTotalScope: { kind: "all", project: "p2" }
    };
    expect(chrome.scopedAssetCount(otherProject)).toBe(1);
    const taggedObject = {
      activeProject: "p1",
      assets: [{ path: "projects/p1/a.png", kind: "image" }],
      assetsTotalCount: { count: 250, kind: "all", project: "p1" }
    };
    expect(chrome.scopedAssetCount(taggedObject)).toBe(250);
  });
});

describe("Architect review fixes — compare-curtain safe zones", () => {
  it("uses canonical 9:16 brand-kit ratios for top, static bottom, caption band and right rail", () => {
    const ui = makeUi();
    const curtain = loadGui("modules/compare-curtain.js", { "@opencode/ui": ui });
    const svg = curtain.buildSafeZoneSvg("9:16", 1080, 1920);
    expect(attrsOf(svg, "rect", "top-13")).toMatchObject({ y: 0, height: 250 });
    expect(attrsOf(svg, "rect", "static-bottom-20")).toMatchObject({ y: 1540, height: 380 });
    expect(attrsOf(svg, "rect", "caption-27")).toMatchObject({ y: 1400, height: 520 });
    expect(attrsOf(svg, "rect", "rail-13")).toMatchObject({ x: 940, width: 140 });
    expect(attrsOf(svg, "line", "static-bottom-20-line")).toMatchObject({ y1: 1540, y2: 1540 });
  });

  it("fits the safe-zone overlay to the rendered image aspect box when dimensions are known", async () => {
    const ui = makeUi();
    const load = (entry: string) => loadGui(entry, { "@opencode/ui": ui });
    const curtain = load("modules/compare-curtain.js");
    const svgs: string[] = [];
    const images = {
      FromSvg: (markup: string) => { svgs.push(markup); return { id: "svg-" + svgs.length }; },
      Release: () => undefined
    };
    const state: any = {
      sessionId: "s1", compareA: "projects/p1/a.png", compareB: "projects/p1/b.png",
      compareSafeZone: "9:16", compareZoom: "fit",
      assets: [
        { path: "projects/p1/a.png", kind: "image", width: 1080, height: 1920 },
        { path: "projects/p1/b.png", kind: "image", width: 1080, height: 1920 }
      ]
    };
    const host: any = {
      state, t: (key: string) => key, fire: () => undefined,
      progressiveImage: (path: string) => ({ id: path, path }),
      svc: (name: string) => name === "Images" ? images : {}
    };
    const tree = curtain.renderCurtainCompare({}, host, "s1", { width: 400 });
    const overlay = findKey(tree, "compare-curtain-safe-overlay");
    expect(overlay.props).toMatchObject({ w: 180, h: 320, pin: { left: 110, top: 0 } });
    expect(svgs).toHaveLength(0);
    await wait(0);
    expect(svgs).toHaveLength(1);
    expect(svgs[0]).toContain('width="180" height="320" viewBox="0 0 180 320"');
    expect(attrsOf(svgs[0], "rect", "top-13").height).toBeCloseTo(41.67, 1);
  });
});

describe("Architect review fixes — RPC options and browser embed race", () => {
  it("returns undefined for an explicit different session when Sessions.Get misses", () => {
    const helpers = loadGui("rpc-helpers.js");
    const state = helpers.createInitialState();
    state.sessionId = "s1";
    state.sessionDirectory = "/ws-s1";
    state.sessionServer = "srv-s1";
    let routed: any = { id: "s1", directory: "/ws-s1", serverId: "srv-s1" };
    let fetched: any = null;
    const svc = (name: string) => name === "Sessions" ? { Get: () => fetched, Routed: () => routed } : null;
    expect(helpers.resolveRpcOptions(svc, state, "s2")).toBeUndefined();
    expect(helpers.resolveRpcOptions(svc, state, "s1")).toEqual({ directory: "/ws-s1", server: "srv-s1" });
    fetched = { id: "s2", directory: "/ws-s2", serverId: "srv-s2" };
    expect(helpers.resolveRpcOptions(svc, state, "s2")).toEqual({ directory: "/ws-s2", server: "srv-s2" });
    routed = null;
    fetched = null;
    expect(helpers.resolveRpcOptions(svc, state, "s2")).toBeUndefined();
  });

  it("guards openInBrowser embeds with a monotonic generation and rejects stale/session-mismatched opens", async () => {
    const cache = new Map<string, unknown>();
    const helpers = loadGui("rpc-helpers.js", {}, cache);
    const state: any = { ...helpers.createInitialState(), sessionId: "s1", tab: "preview", embedId: null, embedUrl: "" };
    const pending: Array<{ url: string; resolve: (id: string) => void }> = [];
    const closed: string[] = [];
    const actions = loadGui("shell/media-actions.js", {}, cache).createMediaActions({
      svc: (name: string) => name === "Embeds" ? {
        Available: () => true,
        CreateAsync: (input: any) => new Promise<string>((resolve) => pending.push({ url: input.url, resolve })),
        Close: (id: string) => closed.push(id)
      } : name === "Browser" ? { Available: () => false, OpenAsync: async () => null } : {},
      t: (key: string) => key, state, editors: {}, fire: () => undefined,
      rpc: {}, ensureSession: () => undefined, setPreviewPath: () => undefined,
      toastInfo: () => undefined, toastError: () => undefined
    });
    const older = actions.openInBrowser("https://example.com/older", "s1");
    await wait(0);
    const newer = actions.openInBrowser("https://example.com/newer", "s1");
    await wait(0);
    expect(pending.map((entry) => entry.url)).toEqual(["https://example.com/older", "https://example.com/newer"]);
    pending[1].resolve("emb-newer");
    expect(await newer).toBe(true);
    expect(state.embedId).toBe("emb-newer");
    expect(state.embedUrl).toBe("https://example.com/newer");
    pending[0].resolve("emb-older");
    expect(await older).toBe(false);
    expect(closed).toContain("emb-older");
    expect(state.embedId).toBe("emb-newer");
    expect(state.embedUrl).toBe("https://example.com/newer");

    const mismatched = actions.openInBrowser("https://example.com/other-session", "s2");
    await wait(0);
    pending[2].resolve("emb-mismatch");
    expect(await mismatched).toBe(false);
    expect(closed).toContain("emb-mismatch");
    expect(state.embedId).toBe("emb-newer");
  });
});
