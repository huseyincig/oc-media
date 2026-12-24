import { readFileSync, readdirSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";

const guiDir = join(dirname(fileURLToPath(import.meta.url)), "..", "gui-experimental");

function loadGui(
  entry: string,
  overrides: Record<string, unknown> = {},
  cache: Map<string, unknown> = new Map(),
  fromDir: string = guiDir,
): any {
  const resolved = isAbsolute(entry) ? entry : resolve(fromDir, entry);
  if (cache.has(resolved)) return cache.get(resolved);
  const mod = { exports: {} as any };
  const sandbox: Record<string, unknown> = { module: mod, exports: mod.exports, console, setTimeout, clearTimeout,
    require: (id: string) => {
      if (Object.prototype.hasOwnProperty.call(overrides, id)) return overrides[id];
      if (id.startsWith("./") || id.startsWith("../")) return loadGui(id, overrides, cache, dirname(resolved));
      throw new Error(`Unexpected GUI require: ${id}`);
    } };
  runInNewContext(readFileSync(resolved, "utf8"), sandbox, { filename: resolved });
  cache.set(resolved, mod.exports);
  return mod.exports;
}
const fakeEditor = (initial = ""): any => {
  let text = initial;
  return { Text: () => text, SetText: (v: unknown) => { text = String(v || ""); }, Version: () => 0 };
};
function makeUi(): any {
  const node = (kind: string) => (props: any, children?: any) => ({ kind, props: props || {}, children: children || [] });
  const icon = (a: any, props?: any) => ({ kind: "icon", props: typeof a === "string" ? { ...(props || {}), name: a } : (a || {}), children: [] });
  const ui: any = { text: (text: any, props?: any) => ({ kind: "text", props: { ...(props || {}), text }, children: [] }), icon, hex: (value: any) => ({ color: String(value) }) };
  const kinds = ["badge", "row", "col", "button", "segmented", "divider", "field", "splitPane", "tabs", "loader", "image", "video",
    "embed", "dropZone", "box", "frame", "dragItem", "panelSidebar", "virtualList", "slider", "openInButton", "settingsRow", "markdown", "code"];
  for (const kind of kinds) ui[kind] = node(kind);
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
function makeSignal(): any {
  const listeners: Array<(...args: any[]) => any> = [];
  return { Version: () => 0, Fire: () => { for (const fn of listeners) fn(); },
    Connect: (fn: any) => { listeners.push(fn); return { Disconnect: () => undefined }; },
    emit: (...args: any[]) => { for (const fn of listeners) fn(...args); } };
}
function makeServices(overrides: Record<string, any> = {}): Record<string, any> {
  return {
    Server: { Connected: makeSignal(), OnEvent: () => makeSignal(), IsLive: () => false, RpcAsync: async () => ({ ok: false, json: { error: "offline" } }) },
    Sessions: { Routed: () => null, RoutedChanged: makeSignal(), Get: () => null },
    I18n: { T: (key: string) => key, Changed: makeSignal() },
    Console: { Error: () => undefined }, Toast: { Info: () => undefined, Error: () => undefined },
    System: { Now: () => 1000, OpenPath: () => true, Reveal: () => undefined },
    Audio: { Stop: () => undefined, PlayFileAsync: async () => undefined, Position: () => null, Seek: () => undefined, SetRate: () => undefined, Pause: () => undefined, Resume: () => undefined },
    Video: { Open: () => "vid-1", Release: () => undefined, State: () => null, Play: () => undefined, Pause: () => undefined, Seek: () => undefined, SetRate: () => undefined, SetMuted: () => undefined },
    Images: { LoadWorkspace: () => ({ id: 1 }), Load: () => ({ id: 2 }), Release: () => undefined, State: () => ({ status: "loaded" }) },
    Embeds: { Close: () => undefined, CreateAsync: async () => null, Available: () => false },
    Browser: { Available: () => false, OpenAsync: async () => null, Open: () => undefined, NormalizeUrl: (x: string) => x },
    Layout: { OpenPanel: () => undefined, PanelSidebar: () => ({ opened: true, side: "start" }) },
    Menu: { OpenAsync: async () => null }, App: { Platform: "linux" }, Tabs: { Open: () => "tab-1" },
    Workspace: { FileChanged: makeSignal(), ReadFileAsync: async () => ({ text: "" }), PickFileAsync: async () => [] },
    Contracts: { Provide: () => null, Use: () => { throw new Error("none"); } },
    ...overrides,
  };
}
const makeHostCtx = (services: Record<string, any>): any => ({
  CreateSignal: () => makeSignal(), CreateEditor: (initial: string) => fakeEditor(initial),
  GetService: (name: string) => services[name] || {},
});
const envOverrides = (ui: any) => ({ "@opencode/ui": ui, "@opencode/plugin": { defineWindow: (factory: any) => factory } });
function makeHost(serviceOverrides: Record<string, any> = {}) {
  const ui = makeUi(), cache = new Map<string, unknown>();
  const load = (entry: string) => loadGui(entry, envOverrides(ui), cache);
  const services = makeServices(serviceOverrides);
  return { host: load("studio-host.js").createHost(makeHostCtx(services)), services, ui, load, cache };
}
function makeInitEnv(options: { services?: Record<string, any>; rpc?: any } = {}) {
  const ui = makeUi(), cache = new Map<string, unknown>();
  const load = (entry: string) => loadGui(entry, envOverrides(ui), cache);
  const calls: any = { panels: [], commands: [], provided: [], withdrawn: 0, openPanels: [], videoReleases: [], contract: null, settings: null, mcp: null, refreshCount: 0, hot: null, signals: [] };
  const disposing = makeSignal(), services = makeServices(options.services);
  if (options.rpc) services.Server.RpcAsync = options.rpc;
  services.Contracts = { Provide: (id: string, api: any) => {
    calls.provided.push(id);
    if (id === "oc-media.studio.v1") { calls.contract = api; return { Withdraw: () => { calls.withdrawn += 1; } }; }
    throw new Error("unexpected contract id " + id);
  } };
  services.Layout.OpenPanel = (...args: any[]) => { calls.openPanels.push(args); };
  services.Video.Release = (id: any) => { calls.videoReleases.push(id); };
  const ctx: any = {
    BindHotState: (get: any, restore: any) => { calls.hot = { get, restore }; },
    AddPanel: (spec: any) => { calls.panels.push(spec); return { Refresh: () => { calls.refreshCount += 1; } }; },
    AddComposerPill: () => ({ Refresh: () => undefined }), AddSlot: () => ({ Refresh: () => undefined }),
    AddCommand: (cmd: any) => { calls.commands.push(cmd); }, AddSettingsPage: (page: any) => { calls.settings = page; },
    AddMcpTool: (tool: any) => { calls.mcp = tool; }, Disposing: disposing,
    CreateSignal: () => { const signal = makeSignal(); calls.signals.push(signal); return signal; },
    CreateEditor: (initial: string) => fakeEditor(initial), GetService: (name: string) => services[name] || {},
  };
  load("init.js")(ctx);
  return { ui, load, services, ctx, calls, disposing };
}

describe("OC-Media modular Studio bootstrap", () => {
  it("registers studio + inspect panels, built-in tabs, contract and disposes cleanly", () => {
    const env = makeInitEnv(), studio = env.calls.panels[0], inspect = env.calls.panels[1];
    expect(env.calls.panels.map((panel: any) => panel.id)).toEqual(["studio", "inspect"]);
    expect(studio.mobile).toEqual({ title: "studio.title", kind: "drawer", order: 40, icon: "photo" });
    expect(typeof studio.onClose).toBe("function"); expect(typeof inspect.list).toBe("function");
    expect(env.calls.provided).toEqual(["oc-media.studio.v1"]);
    expect(env.calls.commands.map((cmd: any) => cmd.id).sort()).toEqual(["effort-auto", "effort-balanced", "effort-deep", "effort-low", "open-studio", "paste-clipboard-image"]);
    expect(env.calls.settings.id).toBe("studio"); expect(env.calls.mcp.name).toBe("oc_media_preview");
    expect(typeof env.calls.contract.registerTab).toBe("function");
    studio.onFocus({ sessionId: "s1", directory: "/ws" });
    const view = { dark: false, Memo: (_key: string, _version: string, build: () => any) => build() };
    const tree = studio.render(view, { sessionId: "s1", directory: "/ws", width: 600, height: 400, locale: "en" });
    expect(findNode(tree, (node: any) => node.kind === "tabs").props.items.map((item: any) => item.id)).toEqual(["preview", "compare", "assets", "team"]);
    env.services.I18n.Changed.emit();
    expect(env.calls.refreshCount).toBeGreaterThan(0);
    const beforeChanged = env.calls.refreshCount;
    env.calls.signals[0].emit();
    expect(env.calls.refreshCount).toBeGreaterThan(beforeChanged);
    expect(env.calls.hot.get()).toMatchObject({ compareRatio: 0.5, assetFolder: "all", assetKind: "all", tab: "preview" });
    studio.onClose({}); env.disposing.emit();
    expect(env.calls.withdrawn).toBe(1);
  });

  it("extends Studio through oc-media.studio.v1 with isolation and teardown", () => {
    let api: any = null, withdrawn = 0;
    const env = makeHost({ Contracts: { Provide: (id: string, def: any) => {
      expect(id).toBe("oc-media.studio.v1"); api = def; return { Withdraw: () => { withdrawn += 1; } };
    } } });
    const { host, ui } = env;
    let ran = "";
    api.registerTab({ id: "ext", title: "Ext", render: () => ui.text("ext", { key: "ext" }) });
    const again = api.registerTab({ id: "ext", title: "Ext2", render: () => ui.text("ext2", { key: "ext2" }) });
    api.registerPreviewer({ id: "ext-prev", priority: 1, matches: (asset: any) => asset.path === "notes/x.custom", render: (asset: any) => ui.text("prev:" + asset.path, { key: "ext-prev" }) });
    api.registerAssetAction({ id: "ext-act", priority: 1, title: "Ext Action", run: (asset: any) => { ran = asset.path; } });
    api.registerInspector({ id: "ext-ins", priority: 1, matches: () => true, render: () => ui.text("insp", { key: "ext-ins" }) });
    api.registerStatusProvider({ id: "ext-status", priority: 1, provide: () => ({ id: "ok", text: "ext-ready", variant: "success" }) });
    api.registerStatusProvider({ id: "ext-bad", priority: 2, provide: () => { throw new Error("boom"); } });
    const tabs = host.registry.tabsSorted(host).filter((tab: any) => tab.id === "ext");
    expect(tabs).toHaveLength(1); expect(tabs[0].title).toBe("Ext2");
    expect(host.registry.previewerFor({ path: "notes/x.custom" }, host).id).toBe("ext-prev");
    const actions = host.registry.actionsFor({ path: "assets/a.png" }, host);
    expect(actions.map((action: any) => action.id)).toEqual(["ext-act"]);
    actions[0].run({ path: "assets/a.png" }); expect(ran).toBe("assets/a.png");
    expect(host.registry.inspectorsFor({ kind: "asset", path: "x" }, host).map((item: any) => item.id)).toEqual(["ext-ins"]);
    expect(host.registry.statusStrip(host)).toEqual([{ id: "ok", text: "ext-ready", variant: "success" }]);
    host.state.sessionId = "s1"; host.state.previewPath = "notes/x.custom";
    const preview = env.load("modules/preview-module.js");
    host.registry.registerTab({ id: "preview", order: 10, render: (_view: any, _ctx: any, sid: any) => preview.renderPreview({}, host, sid) });
    const tree = env.load("studio-panel.js").renderStudioPanel({}, host, { sessionId: "s1", directory: "/ws", width: 640, height: 400 }, host.registry);
    expect(findNode(tree, (node: any) => node.props.key === "ext-prev")).toBeTruthy();
    expect(findNode(tree, (node: any) => node.props.key === "ext-ins")).toBeTruthy();
    expect(findNode(tree, (node: any) => node.kind === "badge" && node.props.text === "ext-ready")).toBeTruthy();
    expect(findNode(tree, (node: any) => node.kind === "tabs").props.items.map((item: any) => item.id)).toContain("ext");
    again.dispose();
    expect(host.registry.tabsSorted(host).some((tab: any) => tab.id === "ext")).toBe(false);
    host.dispose(); expect(withdrawn).toBe(1);
  });
});

describe("OC-Media modular Assets, Previewers, Compare and Team", () => {
  it("renders Assets virtualList, end sidebar padding, brand kit, companion master thumbs and context actions", async () => {
    const loads: any[] = [], openReqs: any[] = [], ran: any[] = [];
    let menuSpec: any = null;
    const env = makeHost({
      Layout: { OpenPanel: () => undefined, PanelSidebar: () => ({ opened: true, side: "end" }) },
      Menu: { OpenAsync: async (spec: any) => { menuSpec = spec; return "custom-1"; } },
      Images: { LoadWorkspace: (path: string, opts: any) => { loads.push([path, opts]); return { id: path, path, maxSize: opts && opts.maxSize }; }, Load: () => ({ id: 2 }), Release: () => undefined, State: () => ({ status: "loaded" }) },
    });
    const { host } = env;
    host.requestOpen = async (request: any) => { openReqs.push(request); return { ok: true, normalizedPath: request.path }; };
    host.registry.registerAssetAction({ id: "custom-1", title: "Custom Action", icon: "star", run: (asset: any) => { ran.push(asset.path); } });
    Object.assign(host.state, { sessionId: "s1", workspaceRoot: "/ws",
      brandSummary: { brandName: "Acme", colors: ["#fff", "#000"], hasKit: true, hasVoice: true, kitPath: "brand/brand-kit.json", voicePath: "brand/brand-voice.md" },
      assets: [{ path: "designs/hero.xcf", kind: "master", assetRole: "master", companionPreview: "exports/hero.png", label: "Hero" }, { path: "assets/photo.png", kind: "image", label: "Photo" }] });
    const tree = env.load("modules/assets-module.js").renderAssets({}, host, "s1", { width: 700, height: 500, isWide: true });
    const list = findNode(tree, (node: any) => node.kind === "virtualList");
    expect(list.props.count).toBe(2);
    expect(findNode(tree, (node: any) => node.props.key === "assets-root-col").props.pr).toBe(32);
    expect(findNode(tree, (node: any) => node.kind === "panelSidebar").props.id).toBe("oc-media-assets");
    expect(findNode(tree, (node: any) => node.props.key === "assets-brand-card")).toBeTruthy();
    expect(findAll(tree, (node: any) => node.kind === "badge" && (node.props.text === "#fff" || node.props.text === "#000"))).toHaveLength(2);
    const row = list.props.renderRow(0);
    expect(loads.some((call) => call[0] === "designs/hero.xcf")).toBe(false);
    expect(loads.some((call) => call[0] === "exports/hero.png")).toBe(true);
    expect(findNode(row, (node: any) => node.kind === "image" && node.props.image && node.props.image.path === "exports/hero.png")).toBeTruthy();
    expect(findNode(row, (node: any) => node.kind === "badge" && node.props.text === "Master")).toBeTruthy();
    expect(list.props.renderRow(1)).toBeTruthy();
    await findNode(tree, (node: any) => node.kind === "button" && node.props.key === "brand-open-kit").props.onPress();
    await findNode(tree, (node: any) => node.kind === "button" && node.props.key === "brand-open-voice").props.onPress();
    expect(openReqs.map((request) => request.path)).toEqual(["brand/brand-kit.json", "brand/brand-voice.md"]);
    await findNode(row, (node: any) => node.kind === "frame" && node.props.onContextMenu).props.onContextMenu({ x: 12, y: 18 });
    expect(menuSpec).toMatchObject({ x: 12, y: 18 });
    expect(menuSpec.items.map((item: any) => item.title)).toEqual(expect.arrayContaining(["Preview", "Custom Action"]));
    expect(ran).toEqual(["designs/hero.xcf"]);
  });

  it("renders progressive images, video controls, audio OS gate and master companion previews", async () => {
    const prog: string[] = [], seeks: any[] = [], rates: any[] = [], opens: any[] = [];
    let menuSpec: any = null, platform = "linux", position: any = null;
    const videoState = { playing: true, muted: false, time: 5, duration: 20, rate: 1 };
    const env = makeHost({
      App: { get Platform() { return platform; } },
      Audio: { Stop: () => undefined, PlayFileAsync: async () => undefined, Position: () => position, Seek: (seconds: any) => { seeks.push(["seek", seconds]); }, SetRate: (rate: any) => { rates.push(rate); }, Pause: () => undefined, Resume: () => undefined },
      Video: { Open: () => "vid-1", Release: () => undefined, State: () => videoState, Play: (id: any) => seeks.push(["play", id]), Pause: (id: any) => seeks.push(["pause", id]), Seek: (id: any, seconds: any) => seeks.push(["vseek", id, seconds]), SetRate: (id: any, rate: any) => rates.push(["vrate", id, rate]), SetMuted: () => undefined },
      Menu: { OpenAsync: async (spec: any) => { menuSpec = spec; return "2"; } },
    });
    const { host } = env;
    host.progressiveImage = (path: string) => { prog.push(path); return { id: "img", path }; };
    host.imageFor = () => { throw new Error("fallback not expected"); };
    host.requestOpen = async (request: any) => { opens.push(request); return { ok: true, normalizedPath: request.path }; };
    Object.assign(host.state, { sessionId: "s1", videoId: "vid-1", videoSrc: "clips/demo.mp4" });
    const media = env.load("modules/previewers-media.js");
    const imageTree = media.renderImagePreview({ path: "out/hero.png", kind: "image" }, host, {}, "s1");
    expect(prog).toEqual(["out/hero.png"]);
    expect(findNode(imageTree, (node: any) => node.kind === "image").props.image).toMatchObject({ path: "out/hero.png" });
    const rejected = media.renderImagePreview({ path: "designs/hero.xcf", kind: "master" }, host, {}, "s1");
    expect(prog).toEqual(["out/hero.png"]);
    expect(findNode(rejected, (node: any) => node.props.key === "preview-image-missing")).toBeTruthy();
    const videoTree = media.renderVideoPreview({ path: "clips/demo.mp4", kind: "video" }, host, {}, "s1");
    const slider = findNode(videoTree, (node: any) => node.kind === "slider" && node.props.key === "video-seek");
    expect(slider.props).toMatchObject({ value: 5, min: 0, max: 20 });
    slider.props.onChange({ numberValue: 12 }); expect(seeks).toContainEqual(["vseek", "vid-1", 12]);
    await findNode(videoTree, (node: any) => node.props.key === "video-rate").props.onPress();
    expect(menuSpec.items.map((item: any) => item.id)).toEqual(["0.5", "1", "1.5", "2"]);
    expect(rates).toContainEqual(["vrate", "vid-1", 2]); expect(host.state.videoRate).toBe(2);
    await findNode(videoTree, (node: any) => node.props.key === "video-play").props.onPress();
    expect(seeks).toContainEqual(["pause", "vid-1"]);
    position = { time: 4, duration: 16, rate: 1 };
    const audioTree = media.renderAudioPreview({ path: "audio/cue.mp3", kind: "audio" }, host, {}, "s1");
    expect(findNode(audioTree, (node: any) => node.kind === "slider")).toBeUndefined();
    expect(findNode(audioTree, (node: any) => node.props.key === "audio-rate")).toBeUndefined();
    expect(seeks.some((entry) => entry[0] === "seek")).toBe(false);
    for (const os of ["darwin", "win32"]) {
      platform = os;
      const rich = media.renderAudioPreview({ path: "audio/cue.mp3", kind: "audio" }, host, {}, "s1");
      const audioSlider = findNode(rich, (node: any) => node.kind === "slider" && node.props.key === "audio-seek");
      expect(audioSlider.props).toMatchObject({ value: 4, max: 16 });
      audioSlider.props.onChange({ numberValue: 9 });
      await findNode(rich, (node: any) => node.props.key === "audio-rate").props.onPress();
    }
    expect(seeks.filter((entry) => entry[0] === "seek").map((entry) => entry[1])).toEqual([9, 9]);
    expect(rates.filter((rate) => typeof rate === "number")).toEqual([2, 2]);
    prog.length = 0;
    const docs = env.load("modules/previewers-docs.js");
    const master = docs.renderMasterPreview({ path: "designs/hero.xcf", kind: "master", assetRole: "master", companionPreview: "exports/hero.png" }, host, {}, "s1");
    expect(prog).toEqual(["exports/hero.png"]);
    expect(findNode(master, (node: any) => node.props.key === "master-companion-image").props.image).toMatchObject({ path: "exports/hero.png" });
    await findNode(master, (node: any) => node.props.key === "master-open-companion").props.onPress();
    expect(opens).toEqual([{ sessionId: "s1", path: "exports/hero.png", mode: "studio" }]);
    prog.length = 0;
    const noComp = docs.renderMasterPreview({ path: "designs/sole.kra", kind: "master", assetRole: "master" }, host, {}, "s1");
    expect(findNode(noComp, (node: any) => node.props.key === "master-info-card")).toBeTruthy();
    expect(prog).toEqual([]);
  });

  it("renders cached markdown, srt and brand-kit text previews without reloading", () => {
    const env = makeHost(), { host } = env;
    let reads = 0;
    host.readTextPreview = async () => { reads += 1; return null; };
    Object.assign(host.state, { sessionId: "s1", brandSummary: { brandName: "Acme", colors: ["#ff0000"] }, textPreviews: {
      "docs/brief.md": { status: "loaded", ok: true, text: "# Brief", truncated: false },
      "captions/script.srt": { status: "loaded", ok: true, text: "1\n00:00 --> 00:01\nHi", truncated: false },
      "brand/brand-kit.json": { status: "loaded", ok: true, text: '{"brand":"Acme"}', truncated: false },
    } });
    const docs = env.load("modules/previewers-docs.js");
    expect(findNode(docs.renderTextPreview({ path: "docs/brief.md" }, host, {}, "s1"), (node: any) => node.kind === "markdown").props.source).toBe("# Brief");
    expect(findNode(docs.renderTextPreview({ path: "captions/script.srt" }, host, {}, "s1"), (node: any) => node.kind === "code").props.language).toBe("srt");
    const kit = docs.renderTextPreview({ path: "brand/brand-kit.json" }, host, {}, "s1");
    expect(findNode(kit, (node: any) => node.props.key === "brand-kit-header")).toBeTruthy();
    expect(findNode(kit, (node: any) => node.kind === "code").props.language).toBe("json");
    expect(reads).toBe(0);
  });

  it("renders ratio-preserving compare panes, metadata, quick pairs and muted videos", () => {
    const env = makeHost(), { host } = env;
    host.progressiveImage = (path: string) => ({ id: "img", path });
    host.requestOpen = async (request: any) => ({ ok: true, normalizedPath: request.path });
    Object.assign(host.state, { sessionId: "s1", compareA: "assets/a.png", compareB: "clips/b.mp4", compareRatio: 0.6, assets: [
      { path: "assets/a.png", kind: "image", assetRole: "export", sizeBytes: 2 * 1024 * 1024, modifiedAt: "2026-12-01", companionPreview: "masters/a.xcf" },
      { path: "clips/b.mp4", kind: "video" }, { path: "out/hero-v1.png", kind: "image" }, { path: "out/hero-v2.png", kind: "image" },
      { path: "out/cover-raw.png", kind: "image" }, { path: "out/cover-clean.png", kind: "image" },
    ] });
    const compare = env.load("modules/compare-module.js");
    const tree = compare.renderCompare({}, host, "s1", { width: 600 });
    const split = findNode(tree, (node: any) => node.kind === "splitPane");
    expect(split.props).toMatchObject({ dir: "horizontal", minSize: 140, maxSize: 460, size: 360 });
    split.props.onResize({ size: 420 }); expect(host.state.compareRatio).toBeCloseTo(0.7, 5);
    expect(findNode(tree, (node: any) => node.props.key === "compare-meta-kind-A").props.text).toBe("image");
    expect(findNode(tree, (node: any) => node.props.key === "compare-meta-role-A").props.text).toBe("export");
    expect(findNode(tree, (node: any) => node.props.key === "compare-meta-size-A").props.text).toBe("2 MB");
    expect(findNode(tree, (node: any) => node.props.key === "compare-meta-modified-A").props.text).toContain("2026-12-01");
    expect(findNode(tree, (node: any) => node.props.key === "compare-meta-companion-A").props.text).toContain("masters/a.xcf");
    expect(findNode(tree, (node: any) => node.kind === "video" && node.props.key === "compare-video-B").props).toMatchObject({ muted: true, playing: false, controls: true, src: "clips/b.mp4" });
    const pairs = findAll(tree, (node: any) => node.kind === "button" && String(node.props.key || "").startsWith("compare-pair-"));
    expect(pairs.length).toBeGreaterThanOrEqual(2);
    const revision = pairs.find((button: any) => String(button.props.help || "").includes("hero-v1.png"));
    expect(revision).toBeTruthy();
    revision.props.onPress();
    expect(host.state).toMatchObject({ compareA: "out/hero-v1.png", compareB: "out/hero-v2.png" });
    host.state.compareA = "clips/a.mp4"; host.state.compareB = "clips/b.mp4";
    const bothVideo = compare.renderCompare({}, host, "s1", { width: 600 });
    expect(findAll(bothVideo, (node: any) => node.kind === "video")).toHaveLength(2);
    expect(findAll(bothVideo, (node: any) => node.kind === "video").every((node: any) => node.props.muted === true && node.props.playing === false)).toBe(true);
  });

  it("renders Team worker details, subagent tabs, activity feed and tool health", async () => {
    const opens: any[] = [], inspections: any[] = [], tabs: any[] = [];
    const env = makeHost({ Tabs: { Open: (request: any) => { tabs.push(request); return "tab-1"; } } }), { host } = env;
    host.openInspect = (target: any) => { inspections.push(target); return target; };
    host.requestOpen = async (request: any) => { opens.push(request); return { ok: true, normalizedPath: request.path }; };
    Object.assign(host.state, { sessionId: "s1",
      workerDetails: [{ id: "w1", label: "Copy Bot", role: "copywriter", status: "running", task: "Write hero copy", childSessionId: "child-1", updatedAt: "t1" }],
      activity: [{ id: "a1", kind: "export", label: "Exported hero", path: "assets/hero.png", timestamp: "t2" }, { id: "a2", kind: "delegation", text: "Delegated copy" }],
      toolHealth: { stale: true, configLoaded: 2, mcpServers: [{ name: "oc-media", status: "connected" }, { name: "oc-bad", status: "error" }] } });
    const team = env.load("modules/team-module.js"), tree = team.renderTeam({}, host, "s1");
    expect(findNode(tree, (node: any) => node.props.key === "worker-label-0").props.text).toBe("Copy Bot");
    findNode(tree, (node: any) => node.props.key === "worker-inspect-0").props.onPress();
    expect(inspections).toEqual([{ kind: "worker", workerId: "w1", label: "Copy Bot" }]);
    findNode(tree, (node: any) => node.props.key === "worker-subagent-0").props.onPress();
    expect(tabs).toEqual([{ sessionId: "child-1", focus: true }]);
    const feed = findNode(tree, (node: any) => node.kind === "virtualList" && node.props.key === "team-activity-list");
    expect(feed.props.count).toBe(2);
    const first = feed.props.renderRow(0);
    await findNode(first, (node: any) => node.props.key === "activity-0").props.onPress();
    expect(opens).toEqual([{ sessionId: "s1", path: "assets/hero.png", mode: "studio" }]);
    expect(findNode(tree, (node: any) => node.props.key === "team-tool-health-mcp").props.text).toContain("oc-media");
    expect(findNode(tree, (node: any) => node.props.key === "team-tool-health-config").props.text).toBe("Config: 2 loaded");
    expect(findNode(tree, (node: any) => node.props.key === "team-tool-health-stale").props.text).toBe("Stale");
    team.registerTeamModule(host.registry, host);
    expect(host.registry.statusStrip(host).map((item: any) => item.id)).toEqual(expect.arrayContaining(["team-workers", "team-mcp", "team-stale"]));
  });
});

describe("OC-Media instance tabs and localization", () => {
  it("opens asset and worker inspect tabs via Layout.OpenPanel and cleans up on close", async () => {
    const env = makeInitEnv({ rpc: async (_id: string, _method: string, input: any) => ({
      ok: true, json: { output: { ok: true, normalizedPath: input && input.path ? input.path : "" } },
    }) });
    const { calls } = env, inspect = calls.panels.find((panel: any) => panel.id === "inspect");
    await calls.contract.openAsset("clips/demo.mp4", { mode: "studio", sessionId: "s1" });
    calls.contract.openInspect({ kind: "asset", path: "clips/demo.mp4" });
    calls.contract.openInspect({ kind: "worker", workerId: "w1", label: "Writer" });
    expect(calls.openPanels.filter((entry: any[]) => entry[0] === "inspect").map((entry: any[]) => entry[1].instance)).toEqual(["asset:clips/demo.mp4", "worker:w1"]);
    expect(inspect.list("s1").map((tab: any) => tab.instance)).toEqual(["asset:clips/demo.mp4", "worker:w1"]);
    inspect.onClose({ instance: "asset:clips/demo.mp4" });
    expect(calls.videoReleases).toEqual(["vid-1"]);
    expect(inspect.list("s1").map((tab: any) => tab.instance)).toEqual(["worker:w1"]);
    env.disposing.emit();
    const itabs = env.load("modules/instance-tabs.js"), state: any = { sessionId: "s1", inspectTabs: {} }, fires: number[] = [];
    expect(itabs.openInspectInstance({ state, fire: () => fires.push(1), svc: () => ({}) }, { kind: "asset", path: "assets/x.png" })).toBe("asset:assets/x.png");
    expect(state.inspectTabs["asset:assets/x.png"]).toMatchObject({ path: "assets/x.png" });
    expect(fires).toEqual([1]);
  });

  it("keeps EN/TR locale key parity and covers every GUI translation key", () => {
    const en = JSON.parse(readFileSync(join(guiDir, "locales", "en.json"), "utf8"));
    const tr = JSON.parse(readFileSync(join(guiDir, "locales", "tr.json"), "utf8"));
    expect(Object.keys(tr).sort()).toEqual(Object.keys(en).sort());
    const keys = new Set<string>();
    const walk = (dir: string): void => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) { if (entry.name !== "locales") walk(full); continue; }
        if (!entry.name.endsWith(".js")) continue;
        const source = readFileSync(full, "utf8");
        for (const regex of [/\.t\(\s*"([^"]+)"\s*[,)]/g, /\b(?:safeT|tr|label)\(\s*[^,\n]+,\s*"([^"]+)"\s*[,)]/g,
          /\b(?:t|translate)\(\s*"([^"]+)"\s*[,)]/g, /(?:titleKey|labelKey)\s*:\s*"([^"]+)"/g, /(?:^|[\s,{])key:\s*"(assets\.[a-zA-Z0-9_.]+)"/g]) {
          for (const match of source.matchAll(regex)) keys.add(match[1]);
        }
      }
    };
    walk(guiDir);
    const helpers = loadGui("rpc-helpers.js", {}, new Map());
    for (const roleKey of Object.values(helpers.ROLE_I18N_KEYS)) keys.add(String(roleKey));
    expect([...keys].filter((key) => !(key in en) || !(key in tr)).sort()).toEqual([]);
    expect(keys.size).toBeGreaterThan(100);
    for (const key of Object.keys(en)) {
      expect(typeof en[key]).toBe("string"); expect(typeof tr[key]).toBe("string");
      expect(en[key]).not.toBe(""); expect(tr[key]).not.toBe("");
    }
  });
});
