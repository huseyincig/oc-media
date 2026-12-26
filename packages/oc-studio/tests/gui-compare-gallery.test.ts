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
    },
  };
  runInNewContext(readFileSync(resolved, "utf8"), sandbox, { filename: resolved });
  cache.set(resolved, mod.exports);
  return mod.exports;
}
function fakeEditor(initial = ""): any {
  let text = initial;
  return { Text: () => text, SetText: (value: unknown) => { text = String(value || ""); }, Version: () => 0 };
}
function makeUi(options: { shimmer?: boolean } = {}): any {
  const node = (kind: string) => (props: any, children?: any) => ({ kind, props: props || {}, children: children || [] });
  const icon = (a: any, props?: any) => ({ kind: "icon", props: typeof a === "string" ? { ...(props || {}), name: a } : (a || {}), children: [] });
  const ui: any = { text: (text: any, props?: any) => ({ kind: "text", props: { ...(props || {}), text }, children: [] }), icon, hex: (value: any) => ({ color: String(value) }) };
  const kinds = ["badge", "row", "col", "button", "segmented", "divider", "field", "splitPane", "tabs", "loader", "image", "video", "embed", "dropZone", "box", "frame", "dragItem", "panelSidebar", "virtualList", "slider", "openInButton", "settingsRow", "markdown", "code"];
  for (const kind of kinds) ui[kind] = node(kind);
  if (options.shimmer) ui.shimmer = (content: string, props?: any) => ({ kind: "shimmer", props: { ...(props || {}), text: content }, children: [] });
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
function makeHost(options: { state?: any; shimmer?: boolean; images?: any; registry?: any; ui?: any; host?: any; services?: any } = {}) {
  const ui = options.ui || makeUi({ shimmer: options.shimmer });
  const images = options.images || { LoadWorkspace: () => null, Load: () => null, Release: () => undefined, State: () => ({ status: "loaded" }) };
  const services: Record<string, any> = {
    Layout: { PanelSidebar: () => ({ opened: true, side: "start" }) },
    Menu: { OpenAsync: async () => null },
    Images: images,
    System: { Reveal: () => undefined },
    ...(options.services || {}),
  };
  const calls: any = { fires: 0, opens: [], inspects: [], logs: [] };
  const state: any = { sessionId: "s1", assets: [], workerDetails: [], activeWorkers: [], ...(options.state || {}) };
  const host: any = {
    state, registry: options.registry || null,
    editors: { path: fakeEditor(), compareA: fakeEditor(), compareB: fakeEditor() },
    t: (key: string) => key,
    fire: () => { calls.fires += 1; },
    requestOpen: async (request: any) => { calls.opens.push(request); return { ok: true, normalizedPath: request.path }; },
    openInspect: (target: any) => { calls.inspects.push(target); return target; },
    logError: (message: string, error: any) => { calls.logs.push([message, String(error && error.message ? error.message : error)]); },
    progressiveImage: (path: string) => ({ id: path, path }),
    thumbFor: (path: string) => ({ id: path, path }),
    svc: (name: string) => services[name] || {},
    revealInExplorer: () => undefined,
    ...(options.host || {}),
  };
  const cache = new Map<string, unknown>();
  const load = (entry: string) => loadGui(entry, { "@opencode/ui": ui, "@opencode/plugin": { defineWindow: (factory: any) => factory } }, cache);
  return { ui, host, state, calls, images, services, load, cache };
}
function makeSafeZoneImages() {
  const images: any = {
    svgs: [] as string[], handles: [] as any[], released: [] as any[],
    FromSvg(svg: string) { images.svgs.push(svg); const handle = { id: images.handles.length + 1 }; images.handles.push(handle); return handle; },
    Release(handle: any) { images.released.push(handle); },
    LoadWorkspace: () => null, Load: () => null, State: () => ({ status: "loaded" }),
  };
  return images;
}

describe("Pro Creative Review — compare-curtain.js", () => {
  it("renders a clipped Before layer, After base, divider, drag, slider and presets", () => {
    const env = makeHost({ state: { compareA: "assets/before.png", compareB: "assets/after.png", compareCurtainRatio: 0.5, compareZoom: "fit", compareSafeZone: "off" } });
    const { host, state, calls } = env;
    const mod = env.load("modules/compare-curtain.js");
    const tree = mod.renderCurtainCompare({}, host, "s1", { width: 400 });
    const stage = findNode(tree, (n) => n.props.key === "compare-curtain-stage");
    // The stage leaves room for the surrounding padding so nothing clips off the right edge.
    expect(stage.props).toMatchObject({ w: 336, h: 320, cursor: "ew-resize", clip: true });
    expect(typeof stage.props.onDrag).toBe("function");
    expect(findNode(tree, (n) => n.props.key === "compare-curtain-after-image").props).toMatchObject({ w: 336, h: 320, fit: "contain" });
    const clip = findNode(tree, (n) => n.props.key === "compare-curtain-before-clip");
    expect(clip.props).toMatchObject({ clip: true, w: 168, h: 320, pin: { left: 0, top: 0 } });
    expect(findNode(clip, (n) => n.kind === "image").props).toMatchObject({ w: 336, h: 320, fit: "contain" });
    expect(findNode(tree, (n) => n.props.key === "compare-curtain-divider").props).toMatchObject({ w: 1, h: 320, pin: { left: 168, top: 0 } });
    for (const [width, stageWidth] of [[960, 888], [320, 256], [100, 160]]) {
      expect(findNode(mod.renderCurtainCompare({}, host, "s1", { width }), (n) => n.props.key === "compare-curtain-stage").props.w).toBe(stageWidth);
    }
    expect(findNode(tree, (n) => n.props.key === "compare-curtain-handle").props.cursor).toBe("ew-resize");

    const slider = findNode(tree, (n) => n.kind === "slider" && n.props.key === "compare-curtain-slider");
    expect(slider.props).toMatchObject({ value: 50, min: 0, max: 100 });
    slider.props.onChange({ numberValue: 25 });
    expect(state.compareCurtainRatio).toBe(0.25);
    expect(calls.fires).toBeGreaterThan(0);
    const quarter = mod.renderCurtainCompare({}, host, "s1", { width: 400 });
    expect(findNode(quarter, (n) => n.props.key === "compare-curtain-before-clip").props.w).toBe(84);

    const preset = (key: string) => findNode(quarter, (n) => n.kind === "button" && n.props.key === key);
    // Before shows only A (the clipped Before layer covers the stage); After shows only B.
    preset("compare-curtain-preset-before").props.onPress();
    expect(state.compareCurtainRatio).toBe(1);
    expect(findNode(mod.renderCurtainCompare({}, host, "s1", { width: 400 }), (n) => n.props.key === "compare-curtain-before-clip").props.w).toBe(336);
    preset("compare-curtain-preset-after").props.onPress();
    expect(state.compareCurtainRatio).toBe(0);
    expect(findNode(mod.renderCurtainCompare({}, host, "s1", { width: 400 }), (n) => n.props.key === "compare-curtain-before-clip").props.w).toBe(0);
    preset("compare-curtain-preset-split").props.onPress();
    expect(state.compareCurtainRatio).toBe(0.5);

    stage.props.onDrag({ phase: "move", fx: 0.75 });
    expect(state.compareCurtainRatio).toBe(0.75);
    const dragged = mod.renderCurtainCompare({}, host, "s1", { width: 400 });
    expect(findNode(dragged, (n) => n.props.key === "compare-curtain-before-clip").props.w).toBe(252);
    stage.props.onDrag({ phase: "move", fx: 0.1, cancelled: true });
    expect(state.compareCurtainRatio).toBe(0.75);
  });

  it("switches zoom presets and re-renders larger image frames", () => {
    const env = makeHost({ state: { compareA: "assets/a.png", compareB: "assets/b.png", compareCurtainRatio: 0.5 } });
    const mod = env.load("modules/compare-curtain.js");
    const { host, state } = env;
    const initial = mod.renderCurtainCompare({}, host, "s1", { width: 320 });
    expect(findNode(initial, (n) => n.props.key === "compare-curtain-after-image").props.h).toBe(320);
    const zoom = findNode(initial, (n) => n.kind === "segmented" && n.props.key === "compare-curtain-zoom");
    expect(zoom.props.items.map((item: any) => item.id)).toEqual(["fit", "100%", "150%"]);
    zoom.props.onChange({ value: "150%" });
    expect(state.compareZoom).toBe("150%");
    const large = mod.renderCurtainCompare({}, host, "s1", { width: 320 });
    expect(findNode(large, (n) => n.props.key === "compare-curtain-after-image").props.h).toBe(Math.round(320 * 1.85));
    findNode(large, (n) => n.props.key === "compare-curtain-zoom").props.onChange({ value: "not-a-zoom" });
    expect(state.compareZoom).toBe("150%");
  });

  it("generates transparent safe-zone SVGs for every social preset", () => {
    const env = makeHost();
    const { buildSafeZoneSvg } = env.load("modules/compare-curtain.js");
    const reels = buildSafeZoneSvg("9:16", 360, 640);
    expect(reels).toContain('fill="none"');
    expect(reels).toContain('data-guide="top-13"');
    expect(reels).toContain('data-guide="static-bottom-20"');
    expect(reels).toContain('data-guide="caption-27"');
    expect(reels).toContain('data-guide="rail-13"');
    expect(reels).toContain("<line ");
    const ig = buildSafeZoneSvg("4:5", 400, 500);
    expect(ig).toContain("margin-4x5");
    expect(buildSafeZoneSvg("1:1", 400, 400)).toContain("margin-1x1");
    expect(buildSafeZoneSvg("16:9", 640, 360)).toContain("title-safe-10");
    expect(reels).not.toBe(ig);
  });

  it("render never allocates safe-zone SVG handles", () => {
    const images = makeSafeZoneImages();
    const env = makeHost({ images, state: { compareA: "assets/a.png", compareB: "assets/b.png", compareSafeZone: "16:9" } });
    const mod = env.load("modules/compare-curtain.js");
    const tree = mod.renderCurtainCompare({}, env.host, "s1", { width: 400 });
    expect(images.svgs).toHaveLength(0);
    const overlay = findNode(tree, (n) => n.props.key === "compare-curtain-safe-overlay");
    expect(overlay).toBeTruthy();
    expect(findNode(overlay, (n) => n.props.key === "compare-curtain-safe-image")).toBeUndefined();
    expect(findNode(overlay, (n) => n.props.key === "compare-curtain-safe-badge").props.text).toBe("16:9");
  });

  it("caches safe-zone SVG handles from interactions, reuses them in render, bounds LRU and releases explicitly", () => {
    const images = makeSafeZoneImages();
    const env = makeHost({ images, state: { compareA: "assets/a.png", compareB: "assets/b.png", compareCurtainRatio: 0.5 } });
    const mod = env.load("modules/compare-curtain.js");
    const { host, state } = env;
    const initial = mod.renderCurtainCompare({}, host, "s1", { width: 400 });
    expect(findNode(initial, (n) => n.props.key === "compare-curtain-safe-overlay")).toBeUndefined();
    const safe = findNode(initial, (n) => n.kind === "segmented" && n.props.key === "compare-curtain-safe-zone");
    expect(safe.props.items.map((item: any) => item.id)).toEqual(["off", "9:16", "4:5", "1:1", "16:9"]);
    safe.props.onChange({ value: "9:16" });
    expect(state.compareSafeZone).toBe("9:16");
    const zoned = mod.renderCurtainCompare({}, host, "s1", { width: 400 });
    const overlay = findNode(zoned, (n) => n.props.key === "compare-curtain-safe-overlay");
    expect(overlay).toBeTruthy();
    expect(findNode(overlay, (n) => n.props.key === "compare-curtain-safe-image").props.image).toBe(images.handles[0]);
    expect(findNode(overlay, (n) => n.props.key === "compare-curtain-safe-badge").props).toMatchObject({ text: "9:16", pin: { right: 12, top: 8 } });
    expect(findNode(zoned, (n) => n.props.key === "compare-curtain-stage").props.clip).toBe(true);
    expect(images.svgs).toHaveLength(1);
    expect(images.svgs[0]).toContain("rail-13");
    expect(findAll(overlay, (n) => n.kind === "badge").map((n) => n.props.text)).toEqual(expect.arrayContaining(["Top 13%", "Static bottom 20%", "Caption 27%", "Right icon rail 13%"]));
    mod.renderCurtainCompare({}, host, "s1", { width: 400 });
    expect(images.svgs).toHaveLength(1);

    findNode(zoned, (n) => n.props.key === "compare-curtain-safe-zone").props.onChange({ value: "4:5" });
    mod.renderCurtainCompare({}, host, "s1", { width: 400 });
    expect(images.svgs).toHaveLength(2);
    expect(images.svgs[1]).toContain("margin-4x5");

    const resized = mod.renderCurtainCompare({}, host, "s1", { width: 401 });
    expect(images.svgs).toHaveLength(2);
    expect(findNode(resized, (n) => n.props.key === "compare-curtain-safe-image")).toBeUndefined();
    const resizedZoom = findNode(resized, (n) => n.kind === "segmented" && n.props.key === "compare-curtain-zoom");
    resizedZoom.props.onChange({ value: "100%" });
    expect(state.compareZoom).toBe("100%");
    expect(images.svgs).toHaveLength(3);
    expect(images.svgs[2]).toContain("margin-4x5");
    const afterZoom = mod.renderCurtainCompare({}, host, "s1", { width: 401 });
    expect(findNode(afterZoom, (n) => n.props.key === "compare-curtain-safe-image").props.image).toBe(images.handles[2]);

    expect(mod.releaseSafeZoneCache(host.svc)).toBe(3);
    expect(images.released).toHaveLength(3);
    mod.renderCurtainCompare({}, host, "s1", { width: 401 });
    expect(images.svgs).toHaveLength(3);
    expect(mod.getSafeZoneImage(host.svc, "off", 100, 100)).toBeNull();

    mod.getSafeZoneImage(host.svc, "4:5", 400, 320);
    expect(images.svgs).toHaveLength(4);
    const safeOff = findNode(mod.renderCurtainCompare({}, host, "s1", { width: 400 }), (n) => n.kind === "segmented" && n.props.key === "compare-curtain-safe-zone");
    safeOff.props.onChange({ value: "off" });
    expect(state.compareSafeZone).toBe("off");
    expect(images.released).toHaveLength(4);
    expect(findNode(mod.renderCurtainCompare({}, host, "s1", { width: 400 }), (n) => n.props.key === "compare-curtain-safe-overlay")).toBeUndefined();

    const beforeLoop = images.released.length;
    for (let index = 0; index < mod.SAFE_ZONE_CACHE_LIMIT + 1; index += 1) {
      mod.getSafeZoneImage(host.svc, "9:16", 200 + index, 300);
    }
    expect(images.released.length).toBe(beforeLoop + 1);
    expect(mod.releaseSafeZoneCache()).toBe(mod.SAFE_ZONE_CACHE_LIMIT);
    expect(images.released.length).toBe(beforeLoop + 1 + mod.SAFE_ZONE_CACHE_LIMIT);
  });

  it("falls back clearly when either side is not an image", () => {
    const env = makeHost({ state: { compareA: "clips/demo.mp4", compareB: "assets/b.png" } });
    const mod = env.load("modules/compare-curtain.js");
    const tree = mod.renderCurtainCompare({}, env.host, "s1", { width: 400 });
    expect(findNode(tree, (n) => n.props.key === "compare-curtain-fallback")).toBeTruthy();
    expect(findNode(tree, (n) => n.props.key === "compare-curtain-stage")).toBeUndefined();
    expect(findNode(tree, (n) => n.props.key === "compare-curtain-fallback-title").props.text).toContain("Curtain");
    findNode(tree, (n) => n.props.key === "compare-curtain-switch-split").props.onPress();
    expect(env.state.compareMode).toBe("split");
    const empty = mod.renderCurtainCompare({}, { ...env.host, state: { compareA: "", compareB: "" } }, "s1");
    expect(findNode(empty, (n) => n.props.key === "compare-curtain-fallback")).toBeTruthy();
  });
});

describe("Pro Creative Review — compare-module.js modes", () => {
  it("switches between Split and Curtain while preserving splitPane", () => {
    const env = makeHost({ state: { compareA: "assets/a.png", compareB: "assets/b.png", compareRatio: 0.6 } });
    const mod = env.load("modules/compare-module.js");
    const { host, state } = env;
    const split = mod.renderCompare({}, host, "s1", { width: 600 });
    expect(findNode(split, (n) => n.kind === "splitPane").props.size).toBe(360);
    expect(findNode(split, (n) => n.props.key === "compare-curtain-root")).toBeUndefined();
    const mode = findNode(split, (n) => n.kind === "segmented" && n.props.key === "compare-mode");
    expect(mode.props.items.map((item: any) => item.id)).toEqual(["split", "curtain"]);
    expect(mode.props.value).toBe("split");
    mode.props.onChange({ value: "curtain" });
    expect(state.compareMode).toBe("curtain");
    const curtain = mod.renderCompare({}, host, "s1", { width: 600 });
    expect(findNode(curtain, (n) => n.props.key === "compare-curtain-root")).toBeTruthy();
    expect(findNode(curtain, (n) => n.kind === "splitPane")).toBeUndefined();
    findNode(curtain, (n) => n.props.key === "compare-mode").props.onChange({ value: "split" });
    expect(state.compareMode).toBe("split");
    expect(findNode(mod.renderCompare({}, host, "s1", { width: 600 }), (n) => n.kind === "splitPane")).toBeTruthy();
  });

  it("ports custom compare modes with ctx/props and isolates failures", () => {
    const env = makeHost({ state: { compareA: "assets/a.png", compareB: "assets/b.png" } });
    const registry = env.load("shell/studio-registry.js").createStudioRegistry(() => undefined);
    env.host.registry = registry;
    let received: any = null;
    registry.registerCompareMode({
      id: "wipe", label: (ctx: any) => "Wipe " + ctx.state.sessionId, order: 30,
      render: (view: any, ctx: any, props: any) => { received = { view, ctx, props }; return env.ui.text("wipe-body", { key: "custom-wipe" }); },
    });
    registry.registerCompareMode({ id: "boom", label: "Boom", render: () => { throw new Error("bad mode"); } });
    registry.registerCompareMode({ id: "blank", label: "Blank", render: () => null });
    const mod = env.load("modules/compare-module.js");
    const { host, state, calls } = env;
    state.compareMode = "wipe";
    const wipeTree = mod.renderCompare({ session: 1 }, host, "s1", { width: 700 });
    expect(findNode(wipeTree, (n) => n.props.key === "custom-wipe").props.text).toBe("wipe-body");
    expect(received.ctx).toBe(host);
    expect(received.props).toMatchObject({ sessionId: "s1", compareA: "assets/a.png", compareB: "assets/b.png", layout: { width: 700 } });
    const modes = findNode(wipeTree, (n) => n.props.key === "compare-mode");
    expect(modes.props.items).toEqual(expect.arrayContaining([{ id: "wipe", label: "Wipe s1" }, { id: "boom", label: "Boom" }]));
    modes.props.onChange({ value: "boom" });
    expect(state.compareMode).toBe("boom");
    const broken = mod.renderCompare({}, host, "s1", { width: 700 });
    expect(findNode(broken, (n) => n.props.key === "compare-custom-error")).toBeTruthy();
    expect(calls.logs.some((entry: any[]) => String(entry[0]).includes("boom") && entry[1].includes("bad mode"))).toBe(true);
    state.compareMode = "blank";
    expect(findNode(mod.renderCompare({}, host, "s1"), (n) => n.props.key === "compare-custom-empty")).toBeTruthy();
    state.compareMode = "ghost";
    const fallback = mod.renderCompare({}, host, "s1", { width: 700 });
    expect(findNode(fallback, (n) => n.kind === "splitPane")).toBeTruthy();
    expect(findNode(fallback, (n) => n.props.key === "compare-mode").props.value).toBe("split");
  });
});

describe("Pro Creative Review — Nyx-grade Assets gallery", () => {
  const sampleAssets = () => [
    { path: "projects/p1/exports/hero.png", kind: "image", assetRole: "export", label: "Hero", project: "p1", width: 1600, height: 800 },
    { path: "projects/p1/designs/hero.xcf", kind: "master", assetRole: "master", companionPreview: "projects/p1/exports/hero.png", label: "Hero Master", project: "p1" },
  ];

  it("renders Cards | Grid | List with responsive columns and rich visual cards", async () => {
    const env = makeHost({ state: { assetView: "cards", assets: sampleAssets(), activeProject: "all", assetFolder: "all", assetKind: "all" } });
    const mod = env.load("modules/assets-module.js");
    const { host, state, calls } = env;
    const tree = mod.renderAssets({}, host, "s1", { width: 960, isWide: true });
    expect(findNode(tree, (n) => n.props.key === "assets-cards-grid").props).toMatchObject({ cols: 2, gap: 8 });
    const exportCard = findNode(tree, (n) => n.props.key === "asset-card-projects/p1/exports/hero.png");
    const visual = findNode(exportCard, (n) => n.kind === "image");
    expect(visual.props).toMatchObject({ key: "asset-card-image", fit: "contain", h: 148 });
    expect(findNode(exportCard, (n) => n.props.key === "asset-card-path").props.text).toBe("projects/p1/exports/hero.png");
    expect(findNode(exportCard, (n) => n.props.key === "asset-role-badge").props.text).toBe("Export");
    expect(findNode(exportCard, (n) => n.props.key === "asset-project-badge").props.text).toBe("p1");
    for (const key of ["asset-preview", "asset-compare-a", "asset-compare-b", "asset-pin"]) {
      expect(findNode(exportCard, (n) => n.kind === "button" && n.props.key === key)).toBeTruthy();
    }
    findNode(exportCard, (n) => n.kind === "button" && n.props.key === "asset-compare-a").props.onPress();
    expect(state.compareA).toBe("projects/p1/exports/hero.png");
    findNode(exportCard, (n) => n.kind === "button" && n.props.key === "asset-pin").props.onPress();
    expect(calls.inspects[0]).toMatchObject({ kind: "asset", path: "projects/p1/exports/hero.png" });
    const masterCard = findNode(tree, (n) => n.props.key === "asset-card-projects/p1/designs/hero.xcf");
    const companion = findNode(masterCard, (n) => n.kind === "button" && n.props.key === "asset-companion");
    expect(companion).toBeTruthy();
    await companion.props.onPress();
    expect(calls.opens).toContainEqual({ sessionId: "s1", path: "projects/p1/exports/hero.png", mode: "studio" });

    expect(findNode(mod.renderAssets({}, host, "s1", { width: 680, isWide: true }), (n) => n.props.key === "assets-cards-grid").props.cols).toBe(1);
    expect(findNode(mod.renderAssets({}, host, "s1", { width: 960, isCompact: true }), (n) => n.props.key === "assets-cards-grid").props.cols).toBe(1);

    delete state.assetView;
    const gridWide = mod.renderAssets({}, host, "s1", { width: 960, isWide: true });
    expect(findNode(gridWide, (n) => n.props.key === "assets-grid").props).toMatchObject({ cols: 3, w: "full", minW: 0 });
    expect(findNode(gridWide, (n) => n.kind === "panelSidebar")).toBeUndefined();
    expect(findNode(gridWide, (n) => n.props.key === "assets-folder-pills")).toBeTruthy();
    expect(findNode(mod.renderAssets({}, host, "s1", { width: 700, isWide: true }), (n) => n.props.key === "assets-grid").props.cols).toBe(2);
    expect(findNode(mod.renderAssets({}, host, "s1", { width: 440, isWide: false }), (n) => n.props.key === "assets-grid").props.cols).toBe(1);
    const compactTree = mod.renderAssets({}, host, "s1", { width: 960, isCompact: true });
    expect(findNode(compactTree, (n) => n.kind === "virtualList")).toBeUndefined();
    expect(findAll(compactTree, (n) => n.props.key === "asset-row")).toHaveLength(2);
    const segmented = findNode(gridWide, (n) => n.kind === "segmented" && n.props.key === "assets-view");
    expect(segmented.props.items.map((item: any) => item.id)).toEqual(["grid", "cards", "list"]);
    segmented.props.onChange({ value: "cards" });
    expect(state.assetView).toBe("cards");
    expect(findNode(gridWide, (n) => n.props.key === "assets-view-cards")).toBeUndefined();
    const kinds = findNode(compactTree, (n) => n.kind === "segmented" && n.props.key === "assets-filter");
    expect(kinds.props.showLabels).toBe(false);
    expect(kinds.props.items.every((item: any) => Boolean(item.icon))).toBe(true);
  });

  it("paginates Cards past 12 items and List directly in render() without virtualList around ui.image", () => {
    const assets = Array.from({ length: 13 }, (_, index) => ({
      path: `assets/shot-${index}.png`, kind: "image", label: `Shot ${index}`,
    }));
    const env = makeHost({ state: { assetView: "cards", assets, activeProject: "all", assetFolder: "all", assetKind: "all" } });
    const mod = env.load("modules/assets-module.js");
    const tree = mod.renderAssets({}, env.host, "s1", { width: 960, isWide: true });
    expect(findNode(tree, (n) => n.kind === "virtualList")).toBeUndefined();
    const cardsGrid = findNode(tree, (n) => n.props.key === "assets-cards-grid");
    expect(cardsGrid.children).toHaveLength(12);
    expect(findNode(cardsGrid.children[5], (n) => n.kind === "image").props).toMatchObject({ fit: "contain", h: 148 });
    findNode(tree, (n) => n.props.key === "assets-page-next").props.onPress();
    expect(findNode(mod.renderAssets({}, env.host, "s1", { width: 960, isWide: true }), (n) => n.props.key === "assets-cards-grid").children).toHaveLength(1);
    env.state.assetView = "list";
    const listTree = mod.renderAssets({}, env.host, "s1", { width: 960, isWide: true });
    expect(findNode(listTree, (n) => n.kind === "virtualList")).toBeUndefined();
    expect(findAll(listTree, (n) => n.props.key === "asset-row")).toHaveLength(13);
  });

  it("shows honest active-worker shimmer unless reducedMotion is enabled", () => {
    const state: any = {
      assets: [{ path: "assets/hero.png", kind: "image", label: "Hero" }],
      activeProject: "all", assetFolder: "all", assetKind: "all",
      workerDetails: [{ id: "w1", role: "copywriter", status: "running", taskSummary: "Write hero copy" }],
    };
    const env = makeHost({ state, shimmer: true });
    const mod = env.load("modules/assets-module.js");
    const liveState = env.state;
    const tree = mod.renderAssets({ reducedMotion: false }, env.host, "s1", { width: 960, isWide: true });
    expect(findNode(tree, (n) => n.props.key === "assets-producing-strip")).toBeTruthy();
    const shimmer = findNode(tree, (n) => n.kind === "shimmer" && n.props.key === "assets-producing-task-0");
    expect(shimmer.props.text).toBe("Write hero copy");
    expect(findNode(tree, (n) => n.props.key === "assets-producing-role-0").props.text).toBe("copywriter");

    const still = mod.renderAssets({ reducedMotion: true }, env.host, "s1", { width: 960, isWide: true });
    expect(findNode(still, (n) => n.props.key === "assets-producing-strip")).toBeTruthy();
    expect(findAll(still, (n) => n.kind === "shimmer")).toHaveLength(0);
    expect(findNode(still, (n) => n.kind === "text" && n.props.key === "assets-producing-task-0").props.text).toBe("Write hero copy");

    const noShimmerEnv = makeHost({ state });
    const noShimmer = noShimmerEnv.load("modules/assets-module.js").renderAssets({}, noShimmerEnv.host, "s1", { width: 960, isWide: true });
    expect(findNode(noShimmer, (n) => n.kind === "shimmer")).toBeUndefined();
    expect(findNode(noShimmer, (n) => n.kind === "text" && n.props.key === "assets-producing-task-0")).toBeTruthy();

    liveState.workerDetails = [];
    liveState.activeWorkers = [{ id: "w2", role: "art-director", status: "active", taskSummary: "Retouch hero" }];
    const activeWorkers = mod.renderAssets({}, env.host, "s1", { width: 960, isWide: true });
    expect(findNode(activeWorkers, (n) => n.kind === "shimmer" && n.props.key === "assets-producing-task-0").props.text).toBe("Retouch hero");

    liveState.workerDetails = [{ id: "w3", role: "copywriter", status: "completed", taskSummary: "Done" }];
    liveState.activeWorkers = [];
    const idle = mod.renderAssets({}, env.host, "s1", { width: 960, isWide: true });
    expect(findNode(idle, (n) => n.props.key === "assets-producing-strip")).toBeUndefined();
  });

  it("uses canonical 9:16 safe-zone ratios and fits the overlay to known image dimensions", async () => {
    const env = makeHost();
    const mod = env.load("modules/compare-curtain.js");
    const rectAttrs = (svg: string, guide: string) => {
      const match = new RegExp(`<rect data-guide="${guide}"[^>]*>`).exec(svg);
      expect(match).toBeTruthy();
      const attrs: Record<string, number> = {};
      for (const pair of match![0].matchAll(/(\w+)="([^"]*)"/g)) {
        const value = Number(pair[2]);
        if (Number.isFinite(value)) attrs[pair[1]] = value;
      }
      return attrs;
    };
    const reels = mod.buildSafeZoneSvg("9:16", 1080, 1920);
    expect(rectAttrs(reels, "top-13")).toMatchObject({ y: 0, height: 250 });
    expect(rectAttrs(reels, "static-bottom-20")).toMatchObject({ y: 1540, height: 380 });
    expect(rectAttrs(reels, "caption-27")).toMatchObject({ y: 1400, height: 520 });
    expect(rectAttrs(reels, "rail-13")).toMatchObject({ x: 940, width: 140 });

    const images = makeSafeZoneImages();
    const fitted = makeHost({
      images,
      state: {
        compareA: "projects/p1/a.png", compareB: "projects/p1/b.png",
        compareSafeZone: "9:16", compareZoom: "fit",
        assets: [
          { path: "projects/p1/a.png", kind: "image", width: 1080, height: 1920 },
          { path: "projects/p1/b.png", kind: "image", width: 1080, height: 1920 }
        ]
      }
    });
    const fittedMod = fitted.load("modules/compare-curtain.js");
    const tree = fittedMod.renderCurtainCompare({}, fitted.host, "s1", { width: 400 });
    const overlay = findNode(tree, (n) => n.props.key === "compare-curtain-safe-overlay");
    expect(overlay.props).toMatchObject({ w: 180, h: 320, pin: { left: 78, top: 0 } });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(images.svgs).toHaveLength(1);
    expect(images.svgs[0]).toContain('width="180" height="320" viewBox="0 0 180 320"');
    expect(rectAttrs(images.svgs[0], "top-13").height).toBeCloseTo(41.67, 1);
  });
});
