import { readFileSync, readdirSync } from "node:fs";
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
  runInNewContext(readFileSync(resolved, "utf8"), sandbox, { filename: resolved }); cache.set(resolved, mod.exports); return mod.exports;
}
const fakeEditor = (initial = ""): any => { let text = initial; return { Text: () => text, SetText: (v: unknown) => { text = String(v || ""); }, Version: () => 0 }; };
function makeUi(): any {
  const node = (kind: string) => (props: any, children?: any) => ({ kind, props: props || {}, children: children || [] });
  const icon = (a: any, props?: any) => ({ kind: "icon", props: typeof a === "string" ? { ...(props || {}), name: a } : (a || {}), children: [] });
  const ui: any = { text: (text: any, props?: any) => ({ kind: "text", props: { ...(props || {}), text }, children: [] }), icon, hex: (value: any) => ({ color: String(value) }) };
  const kinds = ["badge", "row", "col", "button", "segmented", "divider", "field", "splitPane", "tabs", "loader", "image", "video", "embed", "dropZone", "box", "frame", "dragItem", "panelSidebar", "virtualList", "slider", "openInButton", "settingsRow", "markdown", "code"];
  for (const kind of kinds) ui[kind] = node(kind);
  return ui;
}
function findAll(root: any, predicate: (node: any) => boolean, out: any[] = []): any[] {
  if (!root) return out;
  if (Array.isArray(root)) { root.forEach((entry) => findAll(entry, predicate, out)); return out; }
  if (typeof root !== "object") return out; if (predicate(root)) out.push(root);
  findAll(root.children, predicate, out); return out;
}
const findNode = (root: any, predicate: (node: any) => boolean): any => findAll(root, predicate)[0];
function makeSignal(): any {
  const listeners: Array<(...args: any[]) => any> = [];
  return { Version: () => 0, Fire: () => { for (const fn of listeners) fn(); }, Connect: (fn: any) => { listeners.push(fn); return { Disconnect: () => undefined }; }, emit: (...args: any[]) => { for (const fn of listeners) fn(...args); } };
}
function makeServices(overrides: Record<string, any> = {}): Record<string, any> {
  return {
    Server: { Connected: makeSignal(), OnEvent: () => makeSignal(), IsLive: () => false, RpcAsync: async () => ({ ok: false, json: { error: "offline" } }) },
    Sessions: { Routed: () => null, RoutedChanged: makeSignal(), Get: () => null }, I18n: { T: (key: string) => key, Changed: makeSignal() },
    Console: { Error: () => undefined }, Toast: { Info: () => undefined, Error: () => undefined }, System: { Now: () => 1000, OpenPath: () => true, Reveal: () => undefined },
    Audio: { Stop: () => undefined, PlayFileAsync: async () => undefined, Position: () => null, Seek: () => undefined, SetRate: () => undefined, Pause: () => undefined, Resume: () => undefined },
    Video: { Open: () => "vid-1", Release: () => undefined, State: () => null, Play: () => undefined, Pause: () => undefined, Seek: () => undefined, SetRate: () => undefined, SetMuted: () => undefined },
    Images: { LoadWorkspace: () => ({ id: 1 }), Load: () => ({ id: 2 }), Release: () => undefined, State: () => ({ status: "loaded" }) },
    Embeds: { Close: () => undefined, CreateAsync: async () => null, Available: () => false },
    Browser: { Available: () => false, OpenAsync: async () => null, Open: () => undefined, NormalizeUrl: (x: string) => x },
    Layout: { OpenPanel: () => undefined, PanelSidebar: () => ({ opened: true, side: "start" }) },
    Menu: { OpenAsync: async () => null }, App: { Platform: "linux" }, Tabs: { Open: () => "tab-1" },
    Workspace: { FileChanged: makeSignal(), ReadFileAsync: async () => ({ text: "" }), PickFileAsync: async () => [] },
    Contracts: { Provide: () => null, Use: () => { throw new Error("none"); } }, ...overrides,
  };
}
const makeHostCtx = (services: Record<string, any>): any => ({ CreateSignal: () => makeSignal(), CreateEditor: (initial: string) => fakeEditor(initial), GetService: (name: string) => services[name] || {} });
const envOverrides = (ui: any) => ({ "@opencode/ui": ui, "@opencode/plugin": { defineWindow: (factory: any) => factory } });
function makeHost(serviceOverrides: Record<string, any> = {}) {
  const ui = makeUi(), cache = new Map<string, unknown>(), load = (entry: string) => loadGui(entry, envOverrides(ui), cache), services = makeServices(serviceOverrides);
  return { host: load("studio-host.js").createHost(makeHostCtx(services)), services, ui, load, cache };
}
function makeInitEnv(options: { services?: Record<string, any>; rpc?: any } = {}) {
  const ui = makeUi(), cache = new Map<string, unknown>(), load = (entry: string) => loadGui(entry, envOverrides(ui), cache);
  const calls: any = { panels: [], commands: [], provided: [], withdrawn: 0, openPanels: [], videoReleases: [], contract: null, settings: null, mcp: null, refreshCount: 0, hot: null, signals: [] };
  const disposing = makeSignal(), services = makeServices(options.services);
  if (options.rpc) services.Server.RpcAsync = options.rpc;
  services.Contracts = { Provide: (id: string, api: any) => { calls.provided.push(id); if (id === "oc-studio.studio.v1") { calls.contract = api; return { Withdraw: () => { calls.withdrawn += 1; } }; } throw new Error("unexpected contract id " + id); } };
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
describe("OC-Studio modular Studio bootstrap", () => {
  it("registers studio + inspect panels, built-in tabs, contract and disposes cleanly", () => {
    const env = makeInitEnv(), studio = env.calls.panels[0], inspect = env.calls.panels[1];
    expect(env.calls.panels.map((panel: any) => panel.id)).toEqual(["studio", "inspect"]);
    expect(studio.mobile).toEqual({ title: "studio.title", kind: "drawer", order: 40, icon: "photo" });
    expect(typeof studio.onClose).toBe("function"); expect(typeof inspect.list).toBe("function");
    expect(env.calls.provided).toEqual(["oc-studio.studio.v1"]);
    expect(env.calls.commands.map((cmd: any) => cmd.id).sort()).toEqual(["effort-auto", "effort-balanced", "effort-deep", "effort-low", "open-studio", "paste-clipboard-image"]);
    expect(env.calls.settings.id).toBe("studio"); expect(env.calls.mcp.name).toBe("oc_studio_preview");
    expect(typeof env.calls.contract.registerTab).toBe("function");
    studio.onFocus({ sessionId: "s1", directory: "/ws" });
    const view = { dark: false, Memo: (_key: string, _version: string, build: () => any) => build() };
    const tree = studio.render(view, { sessionId: "s1", directory: "/ws", width: 600, height: 400, locale: "en" });
    expect(findNode(tree, (node: any) => node.kind === "tabs").props.items.map((item: any) => item.id)).toEqual(["preview", "compare", "assets", "team"]);
    env.services.I18n.Changed.emit(); expect(env.calls.refreshCount).toBeGreaterThan(0);
    const beforeChanged = env.calls.refreshCount; env.calls.signals[0].emit(); expect(env.calls.refreshCount).toBeGreaterThan(beforeChanged);
    expect(env.calls.hot.get()).toMatchObject({ compareRatio: 0.5, assetFolder: "all", assetKind: "all", tab: "preview" });
    studio.onClose({}); env.disposing.emit(); expect(env.calls.withdrawn).toBe(1);
  });
  it("pauses video when leaving Preview and reloads cached media after a workspace file change", async () => {
    const paused: any[] = [], released: any[] = [], env = makeInitEnv();
    env.services.Video.Pause = (id: any) => { paused.push(id); };
    env.services.Images.Release = (handle: any) => { released.push(handle); };
    const studio = env.calls.panels[0];
    studio.onFocus({ sessionId: "s1", directory: "/ws" });
    const host = env.load("studio-panel.js"), state: any = { sessionId: "s1", tab: "preview", videoId: "vid-1", assets: [] };
    const fake: any = { state, t: (key: string) => key, fire: () => undefined, svc: (name: string) => env.services[name] || {}, editors: {} };
    const tree = host.renderStudioPanel(null, fake, { sessionId: "s1", width: 600 }, null);
    findNode(tree, (node: any) => node.kind === "tabs").props.onChange({ value: "compare" });
    expect(paused).toEqual(["vid-1"]);

    studio.render({ Memo: (_k: string, _v: string, build: () => any) => build() }, { sessionId: "s1", directory: "/ws", width: 600 });
    env.load("shell/media-cache.js").imageFor((name: string) => env.services[name], "out/hero.png", "full", "/ws");
    env.services.Workspace.FileChanged.emit("out/hero.png");
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(released).toHaveLength(1);
  });
  it("subscribes to Sessions.Changed filtered to the routed campaign, debounces redraws and refreshes server snapshots", async () => {
    const sessionsChanged = makeSignal();
    const routed = { id: "root-1", parentId: "", busy: false };
    const sessions: Record<string, any> = {
      "root-1": routed,
      "child-1": { id: "child-1", parentId: "root-1", busy: true },
      "other-child": { id: "other-child", parentId: "root-other", busy: true }
    };
    const rpcCalls: any[] = [];
    const env = makeInitEnv({
      rpc: async (rpcId: string, method: string, input: any) => {
        rpcCalls.push([rpcId, method, input]);
        return { ok: true, json: {} };
      },
      services: {
        Sessions: {
          Routed: () => routed,
          RoutedChanged: makeSignal(),
          Get: (id: string) => sessions[id] || null,
          Open: () => Object.values(sessions),
          Changed: sessionsChanged
        }
      }
    });
    const before = env.calls.refreshCount;
    sessionsChanged.emit({ id: "other-child", parentId: "root-other" });
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(env.calls.refreshCount).toBe(before);
    expect(rpcCalls).toHaveLength(0);
    const beforeRpc = rpcCalls.length;
    sessionsChanged.emit({ id: "root-1" });
    sessionsChanged.emit({ id: "child-1" });
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(env.calls.refreshCount).toBeGreaterThanOrEqual(before + 2);
    expect(rpcCalls.length).toBeGreaterThan(beforeRpc);
    expect(rpcCalls.some((call) => call[1] === "getState")).toBe(true);
    sessions["child-1"].busy = false;
    routed.busy = false;
    const beforeFlipRefresh = rpcCalls.length;
    sessionsChanged.emit({ id: "child-1" });
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(rpcCalls.length).toBeGreaterThan(beforeFlipRefresh);
    env.disposing.emit();
  });
  it("extends Studio through oc-studio.studio.v1 with isolation and teardown", () => {
    let api: any = null, withdrawn = 0;
    const env = makeHost({ Contracts: { Provide: (id: string, def: any) => { expect(id).toBe("oc-studio.studio.v1"); api = def; return { Withdraw: () => { withdrawn += 1; } }; } } });
    const { host, ui } = env; let ran = "";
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
    again.dispose(); expect(host.registry.tabsSorted(host).some((tab: any) => tab.id === "ext")).toBe(false);
    host.dispose(); expect(withdrawn).toBe(1);
  });
});
describe("OC-Studio modular Assets, Previewers, Compare and Team", () => {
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
    Object.assign(host.state, { sessionId: "s1", workspaceRoot: "/ws", assetView: "list",
      brandSummary: { brandName: "Acme", colors: ["#fff", "#000"], hasKit: true, hasVoice: true, kitPath: "brand/brand-kit.json", voicePath: "brand/brand-voice.md" },
      assets: [{ path: "designs/hero.xcf", kind: "master", assetRole: "master", companionPreview: "exports/hero.png", label: "Hero" }, { path: "assets/photo.png", kind: "image", label: "Photo" }] });
    const tree = env.load("modules/assets-module.js").renderAssets({}, host, "s1", { width: 960, height: 500, isWide: true });
    const rows = findAll(tree, (node: any) => node.kind === "frame" && node.props.onContextMenu);
    expect(rows).toHaveLength(2);
    expect(findNode(tree, (node: any) => node.kind === "virtualList")).toBeUndefined();
    expect(findNode(tree, (node: any) => node.props.key === "assets-root-col").props).toMatchObject({ w: "full", minW: 0 });
    expect(findNode(tree, (node: any) => node.props.key === "assets-root-col").props.align).toBeUndefined();
    expect(findNode(tree, (node: any) => node.kind === "panelSidebar")).toBeUndefined();
    expect(findNode(tree, (node: any) => node.props.key === "assets-folder-pills")).toBeTruthy();
    expect(findNode(tree, (node: any) => node.props.key === "assets-brand-card")).toBeTruthy();
    expect(findAll(tree, (node: any) => node.kind === "badge" && (node.props.text === "#fff" || node.props.text === "#000"))).toHaveLength(2);
    const row = rows[0];
    expect(loads.some((call) => call[0] === "designs/hero.xcf")).toBe(false); expect(loads.some((call) => call[0] === "exports/hero.png")).toBe(true);
    expect(findNode(row, (node: any) => node.kind === "image" && node.props.image && node.props.image.path === "exports/hero.png")).toBeTruthy();
    expect(findNode(row, (node: any) => node.kind === "badge" && node.props.text === "Master")).toBeTruthy(); expect(rows[1]).toBeTruthy();
    await findNode(tree, (node: any) => node.kind === "button" && node.props.key === "brand-open-kit").props.onPress();
    await findNode(tree, (node: any) => node.kind === "button" && node.props.key === "brand-open-voice").props.onPress();
    expect(openReqs.map((request) => request.path)).toEqual(["brand/brand-kit.json", "brand/brand-voice.md"]);
    await findNode(row, (node: any) => node.kind === "frame" && node.props.onContextMenu).props.onContextMenu({ x: 12, y: 18 });
    expect(menuSpec).toMatchObject({ x: 12, y: 18 }); expect(menuSpec.items.map((item: any) => item.title)).toEqual(expect.arrayContaining(["Preview", "Custom Action"])); expect(ran).toEqual(["designs/hero.xcf"]);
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
    host.progressiveImage = (path: string) => { prog.push(path); return { id: "img", path }; }; host.imageFor = () => { throw new Error("fallback not expected"); };
    host.requestOpen = async (request: any) => { opens.push(request); return { ok: true, normalizedPath: request.path }; };
    Object.assign(host.state, { sessionId: "s1", videoId: "vid-1", videoSrc: "clips/demo.mp4" });
    const media = env.load("modules/previewers-media.js"), imageTree = media.renderImagePreview({ path: "out/hero.png", kind: "image" }, host, {}, "s1");
    expect(prog).toEqual(["out/hero.png"]); expect(findNode(imageTree, (node: any) => node.kind === "image").props.image).toMatchObject({ path: "out/hero.png" });
    const rejected = media.renderImagePreview({ path: "designs/hero.xcf", kind: "master" }, host, {}, "s1");
    expect(prog).toEqual(["out/hero.png"]); expect(findNode(rejected, (node: any) => node.props.key === "preview-image-missing")).toBeTruthy();
    const videoTree = media.renderVideoPreview({ path: "clips/demo.mp4", kind: "video" }, host, {}, "s1"), slider = findNode(videoTree, (node: any) => node.kind === "slider" && node.props.key === "video-seek");
    expect(slider.props).toMatchObject({ value: 5, min: 0, max: 20 });
    slider.props.onChange({ numberValue: 12 }); expect(seeks).toContainEqual(["vseek", "vid-1", 12]);
    await findNode(videoTree, (node: any) => node.props.key === "video-rate").props.onPress();
    expect(menuSpec.items.map((item: any) => item.id)).toEqual(["0.5", "1", "1.5", "2"]);
    expect(rates).toContainEqual(["vrate", "vid-1", 2]); expect(host.state.videoRate).toBe(2);
    await findNode(videoTree, (node: any) => node.props.key === "video-play").props.onPress(); expect(seeks).toContainEqual(["pause", "vid-1"]);
    position = { time: 4, duration: 16, rate: 1 };
    const audioTree = media.renderAudioPreview({ path: "audio/cue.mp3", kind: "audio" }, host, {}, "s1");
    expect(findNode(audioTree, (node: any) => node.kind === "slider")).toBeUndefined(); expect(findNode(audioTree, (node: any) => node.props.key === "audio-rate")).toBeUndefined(); expect(seeks.some((entry) => entry[0] === "seek")).toBe(false);
    for (const os of ["darwin", "win32"]) {
      platform = os;
      const rich = media.renderAudioPreview({ path: "audio/cue.mp3", kind: "audio" }, host, {}, "s1"), audioSlider = findNode(rich, (node: any) => node.kind === "slider" && node.props.key === "audio-seek");
      expect(audioSlider.props).toMatchObject({ value: 4, max: 16 }); audioSlider.props.onChange({ numberValue: 9 });
      await findNode(rich, (node: any) => node.props.key === "audio-rate").props.onPress();
    }
    expect(seeks.filter((entry) => entry[0] === "seek").map((entry) => entry[1])).toEqual([9, 9]); expect(rates.filter((rate) => typeof rate === "number")).toEqual([2, 2]);
    prog.length = 0;
    const docs = env.load("modules/previewers-docs.js"), master = docs.renderMasterPreview({ path: "designs/hero.xcf", kind: "master", assetRole: "master", companionPreview: "exports/hero.png" }, host, {}, "s1");
    expect(prog).toEqual(["exports/hero.png"]); expect(findNode(master, (node: any) => node.props.key === "master-companion-image").props.image).toMatchObject({ path: "exports/hero.png" });
    await findNode(master, (node: any) => node.props.key === "master-open-companion").props.onPress(); expect(opens).toEqual([{ sessionId: "s1", path: "exports/hero.png", mode: "studio" }]);
    prog.length = 0;
    const noComp = docs.renderMasterPreview({ path: "designs/sole.kra", kind: "master", assetRole: "master" }, host, {}, "s1");
    expect(findNode(noComp, (node: any) => node.props.key === "master-info-card")).toBeTruthy(); expect(prog).toEqual([]);
  });
  it("renders cached markdown, srt and brand-kit text previews without reloading", () => {
    const env = makeHost(), { host } = env; let reads = 0;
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
    expect(findNode(kit, (node: any) => node.props.key === "brand-kit-header")).toBeTruthy(); expect(findNode(kit, (node: any) => node.kind === "code").props.language).toBe("json"); expect(reads).toBe(0);
  });
  it("keeps fcpxml/xml/master extension parity and never plays project files as video", () => {
    const env = makeHost(), { host } = env, media = env.load("modules/previewers-media.js"), docs = env.load("modules/previewers-docs.js"), helpers = env.load("rpc-helpers.js"), reg = env.load("shell/studio-registry.js").createStudioRegistry(() => undefined);
    media.registerMediaPreviewers(reg); docs.registerDocPreviewers(reg);
    host.state.textPreviews = { "sources/timeline.fcpxml": { status: "loaded", ok: true, text: "<fcpxml/>", truncated: false }, "sources/edit.xml": { status: "loaded", ok: true, text: "<x/>", truncated: false }, "captions/script.csv": { status: "loaded", ok: true, text: "a,b", truncated: false } };
    expect(helpers.classifyPath("timeline.fcpxml")).toBe("video"); expect(helpers.classifyPath("edit.xml")).toBe("document"); expect(helpers.isMasterFile("art.psd")).toBe(true); expect(helpers.isMasterFile("vector.ai")).toBe(true); expect(helpers.isPlayableVideoPath("clip.ogv")).toBe(true); expect(helpers.isPlayableVideoPath("timeline.fcpxml")).toBe(false);
    for (const path of ["timeline.fcpxml", "edit.xml", "motion.aep", "cut.prproj"]) { const asset = { path: path, kind: helpers.classifyPath(path) }; expect((reg.previewerFor(asset, host) || {}).id).not.toBe("video"); expect(findNode(media.renderVideoPreview(asset, host, {}, "s1"), (n: any) => n.kind === "video")).toBeUndefined(); }
    expect(reg.previewerFor({ path: "clips/demo.mp4", kind: "video" }, host).id).toBe("video");
    expect(findNode(docs.renderTextPreview({ path: "sources/timeline.fcpxml" }, host, {}, "s1"), (n: any) => n.kind === "code").props.language).toBe("fcpxml"); expect(findNode(docs.renderTextPreview({ path: "sources/edit.xml" }, host, {}, "s1"), (n: any) => n.kind === "code").props.language).toBe("xml"); expect(findNode(docs.renderTextPreview({ path: "captions/script.csv" }, host, {}, "s1"), (n: any) => n.kind === "code").props.language).toBe("csv");
    Object.assign(host.state, { sessionId: "s1", previewPath: "sources/timeline.fcpxml" });
    expect(findNode(env.load("modules/preview-module.js").renderPreview({}, host, "s1"), (n: any) => n.kind === "video")).toBeUndefined();
  });
  it("renders ratio-preserving compare panes, metadata, quick pairs and muted videos", () => {
    const env = makeHost(), { host } = env;
    host.progressiveImage = (path: string) => ({ id: "img", path }); host.requestOpen = async (request: any) => ({ ok: true, normalizedPath: request.path });
    Object.assign(host.state, { sessionId: "s1", compareA: "assets/a.png", compareB: "clips/b.mp4", compareRatio: 0.6, assets: [
      { path: "assets/a.png", kind: "image", assetRole: "export", sizeBytes: 2 * 1024 * 1024, modifiedAt: "2026-12-01", companionPreview: "masters/a.xcf" },
      { path: "clips/b.mp4", kind: "video" }, { path: "out/hero-v1.png", kind: "image" }, { path: "out/hero-v2.png", kind: "image" },
      { path: "out/cover-raw.png", kind: "image" }, { path: "out/cover-clean.png", kind: "image" },
    ] });
    const compare = env.load("modules/compare-module.js"), tree = compare.renderCompare({}, host, "s1", { width: 600 }), split = findNode(tree, (node: any) => node.kind === "splitPane");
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
    const revision = pairs.find((button: any) => String(button.props.help || "").includes("hero-v1.png")); expect(revision).toBeTruthy();
    revision.props.onPress(); expect(host.state).toMatchObject({ compareA: "out/hero-v1.png", compareB: "out/hero-v2.png" });
    host.state.compareA = "clips/a.mp4"; host.state.compareB = "clips/b.mp4";
    const bothVideo = compare.renderCompare({}, host, "s1", { width: 600 });
    expect(findAll(bothVideo, (node: any) => node.kind === "video")).toHaveLength(2);
    expect(findAll(bothVideo, (node: any) => node.kind === "video").every((node: any) => node.props.muted === true && node.props.playing === false)).toBe(true);
  });
  it("renders Team worker details, subagent tabs, activity feed and tool health", async () => {
    const opens: any[] = [], inspections: any[] = [], tabs: any[] = [];
    const env = makeHost({ Tabs: { Open: (request: any) => { tabs.push(request); return "tab-1"; } } }), { host } = env;
    host.openInspect = (target: any) => { inspections.push(target); return target; }; host.requestOpen = async (request: any) => { opens.push(request); return { ok: true, normalizedPath: request.path }; };
    Object.assign(host.state, { sessionId: "s1",
      workerDetails: [{ id: "w1", label: "Copy Bot", role: "copywriter", status: "running", task: "Write hero copy", childSessionId: "child-1", updatedAt: "t1" }],
      activity: [{ id: "a1", kind: "export", label: "Exported hero", path: "assets/hero.png", timestamp: "t2" }, { id: "a2", kind: "delegation", text: "Delegated copy" }],
      toolHealth: { stale: true, configLoaded: 2, mcpServers: [{ name: "oc-studio", status: "connected" }, { name: "oc-bad", status: "error" }] } });
    const team = env.load("modules/team-module.js"), tree = team.renderTeam({}, host, "s1");
    expect(findNode(tree, (node: any) => node.props.key === "worker-label-0").props.text).toBe("Copy Bot");
    findNode(tree, (node: any) => node.props.key === "worker-inspect-0").props.onPress(); expect(inspections).toEqual([{ kind: "worker", workerId: "w1", label: "Copy Bot" }]);
    findNode(tree, (node: any) => node.props.key === "worker-subagent-0").props.onPress(); expect(tabs).toEqual([{ sessionId: "child-1", focus: true }]);
    const feed = findNode(tree, (node: any) => node.kind === "virtualList" && node.props.key === "team-activity-list"); expect(feed.props.count).toBe(2);
    const first = feed.props.renderRow(0);
    await findNode(first, (node: any) => node.props.key === "activity-0").props.onPress(); expect(opens).toEqual([{ sessionId: "s1", path: "assets/hero.png", mode: "studio" }]);
    expect(findNode(tree, (node: any) => node.props.key === "team-tool-health-mcp").props).toMatchObject({ text: "1 connected", help: "oc-studio" });
    expect(findNode(tree, (node: any) => node.props.key === "team-mcp-name-1").props.text).toBe("oc-bad");
    expect(findNode(tree, (node: any) => node.props.key === "team-mcp-status-1").props).toMatchObject({ text: "Error", variant: "danger" });
    expect(findNode(tree, (node: any) => node.props.key === "team-tool-health-config").props.text).toBe("Config: 2 loaded");
    expect(findNode(tree, (node: any) => node.props.key === "team-tool-health-stale").props.text).toBe("Stale");
    team.registerTeamModule(host.registry, host);
    const stripIds = host.registry.statusStrip(host).map((item: any) => item.id);
    expect(stripIds).toEqual(expect.arrayContaining(["team-workers", "team-stale"]));
    expect(stripIds).not.toContain("team-mcp");
  });
});
describe("OC-Studio hot reload and subagent identity", () => {
  it("disconnects every window signal it connected once disposed", () => {
    const connected: string[] = [], dropped: string[] = [];
    const tracked = (name: string): any => {
      const signal = makeSignal(), connect = signal.Connect;
      signal.Connect = (fn: any) => { connected.push(name); connect(fn); return { Disconnect: () => { dropped.push(name); } }; };
      return signal;
    };
    const base = makeServices();
    const env = makeInitEnv({ services: {
      Server: { ...base.Server, Connected: tracked("connected") },
      Sessions: { ...base.Sessions, RoutedChanged: tracked("routed") },
      I18n: { ...base.I18n, Changed: tracked("i18n") },
      Video: { ...base.Video, Changed: tracked("video") },
    } });
    expect(connected.sort()).toEqual(["connected", "i18n", "i18n", "routed", "video"]);
    env.disposing.emit();
    expect(dropped.sort()).toEqual(connected);
  });
  it("keeps the root campaign selections when a child session id reaches ensureSession", () => {
    const sessions: Record<string, any> = { root: { id: "root", directory: "/ws" }, child: { id: "child", parentId: "root", directory: "/ws/sub" } };
    const { host } = makeHost({ Sessions: { Routed: () => null, Get: (id: string) => sessions[id] || null } });
    host.ensureSession("root", "/ws");
    host.state.compareA = "assets/a.png";
    host.ensureSession("child", "/ws/sub");
    expect(host.state).toMatchObject({ sessionId: "root", sessionDirectory: "/ws", compareA: "assets/a.png" });
  });
});
describe("OC-Studio instance tabs and localization", () => {
  it("opens asset and worker inspect tabs via Layout.OpenPanel and cleans up on close", async () => {
    const env = makeInitEnv({ rpc: async (_id: string, _method: string, input: any) => ({ ok: true, json: { output: { ok: true, normalizedPath: input && input.path ? input.path : "" } } }) });
    const { calls } = env, inspect = calls.panels.find((panel: any) => panel.id === "inspect");
    await calls.contract.openAsset("clips/demo.mp4", { mode: "studio", sessionId: "s1" });
    calls.contract.openInspect({ kind: "asset", path: "clips/demo.mp4" }); calls.contract.openInspect({ kind: "worker", workerId: "w1", label: "Writer" });
    expect(calls.openPanels.filter((entry: any[]) => entry[0] === "inspect").map((entry: any[]) => entry[1].instance)).toEqual(["asset:clips/demo.mp4", "worker:w1"]);
    expect(inspect.list("s1").map((tab: any) => tab.instance)).toEqual(["asset:clips/demo.mp4", "worker:w1"]);
    inspect.onClose({ instance: "asset:clips/demo.mp4" }); expect(calls.videoReleases).toEqual(["vid-1"]); expect(inspect.list("s1").map((tab: any) => tab.instance)).toEqual(["worker:w1"]);
    env.disposing.emit();
    const itabs = env.load("modules/instance-tabs.js"), state: any = { sessionId: "s1", inspectTabs: {} }, fires: number[] = [];
    expect(itabs.openInspectInstance({ state, fire: () => fires.push(1), svc: () => ({}) }, { kind: "asset", path: "assets/x.png" })).toBe("asset:assets/x.png");
    expect(state.inspectTabs["asset:assets/x.png"]).toMatchObject({ path: "assets/x.png" }); expect(fires).toEqual([1]);
  });
  it("keeps every gui-experimental JavaScript module within the 500-line budget", () => {
    const walk = (dir: string): string[] => {
      const out: string[] = [];
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) out.push(...walk(full));
        else if (entry.name.endsWith(".js")) out.push(full);
      }
      return out;
    };
    for (const file of walk(guiDir)) {
      const lines = readFileSync(file, "utf8").trimEnd().split(/\r?\n/).length;
      expect(lines, file).toBeLessThanOrEqual(500);
    }
  });
  it("keeps EN/TR locale key parity and covers every GUI translation key", () => {
    const en = JSON.parse(readFileSync(join(guiDir, "locales", "en.json"), "utf8")), tr = JSON.parse(readFileSync(join(guiDir, "locales", "tr.json"), "utf8"));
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
    expect([en["assets.folder.research"], tr["assets.folder.research"], en["project.openBrief"], tr["project.openBrief"]].every(Boolean)).toBe(true);
    expect(keys.size).toBeGreaterThan(100);
    for (const key of Object.keys(en)) { expect(typeof en[key]).toBe("string"); expect(typeof tr[key]).toBe("string"); expect(en[key]).not.toBe(""); expect(tr[key]).not.toBe(""); }
  });
});
describe("OC-Studio active project scope and 3-layer workspace UX", () => {
  it("normalizes project scope state and resets activeProject on session changes", () => {
    const mod = loadGui("shell/studio-state.js"), helpers = loadGui("rpc-helpers.js"), state = helpers.createInitialState();
    expect(state).toMatchObject({ projects: [], activeProject: "all", sharedLibraryDir: "" });
    state.activeProject = "2026-12-25-alpha";
    mod.applyServerState(state, { projects: [
      { id: "2026-12-25-alpha", path: "projects\\2026-12-25-alpha\\", hasBrief: true, assetCount: 4.9, modifiedAt: "2026-12-25T10:00:00Z" },
      { id: "2026-12-25-alpha", assetCount: 1 }, { id: "" }, "2026-12-25-beta",
    ], sharedLibraryDir: "/shared/lib", brandSummary: { brandName: "Acme", hasProfile: true } }, 42, (key: string) => key);
    expect(state.projects).toEqual([
      { id: "2026-12-25-alpha", path: "projects/2026-12-25-alpha", hasBrief: true, assetCount: 4, modifiedAt: "2026-12-25T10:00:00Z" },
      { id: "2026-12-25-beta", path: "projects/2026-12-25-beta", hasBrief: false, assetCount: 0, modifiedAt: "" },
    ]);
    expect(state).toMatchObject({ activeProject: "2026-12-25-alpha", sharedLibraryDir: "/shared/lib", brandSummary: { hasProfile: true, profilePath: "brand/profile.md" } });
    expect(mod.normalizeAssetRows([{ path: "projects/2026-12-25-alpha/exports/hero.png", kind: "image", project: "2026-12-25-alpha" }])[0].project).toBe("2026-12-25-alpha");
    mod.applyServerState(state, { projects: [{ id: "2026-12-25-beta" }], brandSummary: {} }, 43, (key: string) => key);
    expect(state.activeProject).toBe("all");
    state.activeProject = "__brand__";
    mod.applyServerState(state, { projects: [] }, 44, (key: string) => key);
    expect(state.activeProject).toBe("__brand__");
    const env = makeHost();
    env.host.ensureSession("s1", "/ws"); env.host.state.activeProject = "2026-12-25-beta"; env.host.state.projects = [{ id: "p1" }];
    env.host.ensureSession("s2", "/ws");
    expect(env.host.state).toMatchObject({ activeProject: "all", projects: [] });
  });
  it("renders the project selector strip with counts and memoizes activeProject and project count", () => {
    const env = makeHost(), { host } = env, calls: any[] = [];
    Object.assign(host.state, {
      sessionId: "s1", activeProject: "2026-12-25-alpha",
      projects: [
        { id: "2026-12-25-alpha", path: "projects/2026-12-25-alpha", hasBrief: true, assetCount: 7, modifiedAt: "" },
        { id: "2026-12-25-beta", path: "projects/2026-12-25-beta", hasBrief: false, assetCount: 2, modifiedAt: "" },
      ],
    });
    host.setActiveProject = async (id: string, sid: string, dir: string) => { calls.push([id, sid, dir]); };
    const panel = env.load("studio-panel.js"), memo: any[] = [];
    const view = { Memo: (_key: string, version: string, build: () => any) => { memo.push(version); return build(); } };
    const props = { sessionId: "s1", directory: "/ws", width: 620, height: 400, locale: "en" };
    const tree = panel.renderStudioPanel(view, host, props, host.registry);
    const bar = findNode(tree, (n: any) => n.props.key === "studio-project-tabs");
    expect(bar.props.value).toBe("2026-12-25-alpha");
    expect(bar.props.items.map((i: any) => [i.id, i.label, i.badge])).toEqual([
      ["all", "All", undefined], ["__brand__", "Brand & Shared", undefined],
      ["2026-12-25-alpha", "2026-12-25-alpha", "7"], ["2026-12-25-beta", "2026-12-25-beta", "2"],
    ]);
    expect(findNode(tree, (n: any) => n.props.key === "studio-project-active-badge").props.text).toBe("2026-12-25-alpha");
    expect(memo).toHaveLength(0);
    bar.props.onChange({ value: "__brand__" });
    expect(calls).toEqual([["__brand__", "s1", "/ws"]]);
    host.state.projects = []; host.state.activeProject = "all";
    expect(findNode(panel.renderStudioPanel({}, host, props, host.registry), (n: any) => n.props.key === "studio-project-scope")).toBeUndefined();
  });
  it("setActiveProject clears out-of-scope Preview/Compare selections and scopes listAssets", async () => {
    const env = makeHost(), { host } = env, calls: any[] = [], p1 = "2026-12-25-alpha", p2 = "2026-12-25-beta";
    env.services.Server.RpcAsync = async (_id: string, method: string, input: any) => {
      calls.push([method, input]);
      return method === "listAssets" ? { ok: true, json: { output: { workspaceRoot: "/ws", assets: [] } } } : { ok: true, json: { output: {} } };
    };
    const p1Hero = "projects/" + p1 + "/exports/hero.png", p2Other = "projects/" + p2 + "/exports/other.png";
    Object.assign(host.state, {
      sessionId: "s1", sessionDirectory: "/ws", activeProject: "all",
      projects: [{ id: p1, path: "projects/" + p1 }, { id: p2, path: "projects/" + p2 }],
      assets: [{ path: p1Hero, kind: "image", project: p1 }, { path: p2Other, kind: "image", project: p2 }],
      previewPath: p2Other, compareA: p1Hero, compareB: p2Other, selectedAssetPath: p2Other,
    });
    host.editors.path.SetText(p2Other); host.editors.compareB.SetText(p2Other);
    let fires = 0; host.changed.Connect(() => { fires += 1; });
    await host.setActiveProject(p1, "s1", "/ws");
    expect(host.state).toMatchObject({ activeProject: p1, previewPath: "", compareA: p1Hero, compareB: "", selectedAssetPath: "" });
    expect(host.editors.compareB.Text()).toBe(""); expect(host.editors.path.Text()).toBe("");
    const listCalls = () => calls.filter((c: any) => c[0] === "listAssets").map((c: any) => c[1]);
    expect(listCalls().map((input: any) => input.project)).toEqual([p1]);
    await host.setActiveProject("all", "s1", "/ws");
    expect(listCalls().map((input: any) => input.project)).toEqual([p1, undefined]);
    expect(listCalls()[1]).not.toHaveProperty("project");
    expect(fires).toBeGreaterThan(0);
  });
  it("scopes Assets folder filters, project badges and the brand profile action", async () => {
    const env = makeHost(), { host } = env, opens: any[] = [], p1 = "2026-12-25-alpha", p2 = "2026-12-25-beta";
    host.requestOpen = async (request: any) => { opens.push(request); return { ok: true, normalizedPath: request.path }; };
    const path = (id: string, folder: string, file: string) => "projects/" + id + "/" + folder + "/" + file;
    Object.assign(host.state, {
      sessionId: "s1", activeProject: "all", assetView: "list", brandSummary: { brandName: "Acme", hasProfile: true, profilePath: "brand/profile.md" },
      assets: [
        { path: path(p1, "sources", "raw.png"), kind: "image", label: "Raw", project: p1 },
        { path: path(p1, "deliverables", "hero.png"), kind: "image", label: "Hero", project: p1 },
        { path: path(p1, "exports", "hero-out.png"), kind: "image", label: "Out", project: p1 },
        { path: path(p1, "assets", "logo.png"), kind: "image", label: "Logo", project: p1 },
        { path: path(p1, "brand", "gold.png"), kind: "image", label: "Gold", project: p1 },
        { path: path(p2, "sources", "other.png"), kind: "image", label: "Other", project: p2 },
      ],
    });
    const assets = env.load("modules/assets-module.js"), render = () => assets.renderAssets({}, host, "s1", { width: 700, isWide: true });
    for (const [folder, count] of [["sources", 2], ["deliverables", 1], ["exports", 1], ["assets", 1], ["brand", 1]] as const) {
      host.state.assetFolder = folder;
      const rows = findAll(render(), (n: any) => n.props.key === "asset-row");
      expect([folder, rows.length]).toEqual([folder, count]);
      expect(findNode(rows[0], (n: any) => n.props.key === "asset-project-badge").props.text).toContain(p1);
    }
    Object.assign(host.state, { activeProject: p1, assetFolder: "sources" });
    const scoped = render();
    expect(findAll(scoped, (n: any) => n.props.key === "asset-row")).toHaveLength(1);
    expect(findNode(scoped, (n: any) => n.props.key === "assets-project-scope-badge").props.text).toBe(p1);
    Object.assign(host.state, { activeProject: "all", assetFolder: "all" });
    const allTree = render(), brandButton = findNode(allTree, (n: any) => n.kind === "button" && n.props.key === "brand-open-profile");
    expect(findNode(allTree, (n: any) => n.props.key === "assets-brand-card")).toBeTruthy();
    await brandButton.props.onPress();
    expect(opens).toEqual([{ sessionId: "s1", path: "brand/profile.md", mode: "studio" }]);
  });
  it("filters research assets and quick-opens the active project brief", async () => {
    const env = makeHost(), { host } = env, opens: any[] = [], p1 = "2026-12-25-alpha", p2 = "2026-12-25-beta";
    host.requestOpen = async (request: any) => { opens.push(request); return { ok: true, normalizedPath: request.path }; };
    Object.assign(host.state, { sessionId: "s1", activeProject: "all", assetFolder: "research", assetView: "list", projects: [{ id: p1, path: "projects/" + p1, hasBrief: true, assetCount: 2, modifiedAt: "" }, { id: p2, path: "projects/" + p2, hasBrief: false, assetCount: 1, modifiedAt: "" }], assets: [{ path: "projects/" + p1 + "/research/scenes/01.jpg", kind: "image", label: "Scene 1", project: p1 }, { path: "research/notes.md", kind: "document", label: "Notes" }, { path: "projects/" + p1 + "/assets/hero.png", kind: "image", label: "Hero", project: p1 }] });
    const assets = env.load("modules/assets-module.js"), tree = assets.renderAssets({}, host, "s1", { width: 700, isWide: true });
    expect(findNode(tree, (n: any) => n.kind === "button" && n.props.key === "assets-folder-research")).toBeTruthy(); expect(findAll(tree, (n: any) => n.props.key === "asset-row")).toHaveLength(2);
    host.state.activeProject = p1; const panel = env.load("studio-panel.js"), props = { sessionId: "s1", directory: "/ws", width: 620, height: 400, locale: "en" };
    const brief = findNode(panel.renderStudioPanel({}, host, props, host.registry), (n: any) => n.kind === "button" && n.props.key === "studio-project-open-brief");
    expect(brief.props.text).toBe("Brief"); await brief.props.onPress(); expect(opens).toEqual([{ sessionId: "s1", path: "projects/" + p1 + "/brief.md", mode: "studio" }]);
    host.state.activeProject = p2; expect(findNode(panel.renderStudioPanel({}, host, props, host.registry), (n: any) => n.props.key === "studio-project-open-brief")).toBeUndefined();
  });
  it("focuses Preview hints on the active project and quick-opens its latest asset", async () => {
    const env = makeHost(), { host } = env, opens: any[] = [], p1 = "2026-12-25-alpha", p2 = "2026-12-25-beta";
    host.requestOpen = async (request: any) => { opens.push(request); return { ok: true, normalizedPath: request.path }; };
    const hero = "projects/" + p1 + "/exports/hero.png", newer = "projects/" + p1 + "/exports/newer.png", other = "projects/" + p2 + "/exports/other.png";
    Object.assign(host.state, {
      sessionId: "s1", activeProject: p1,
      assets: [
        { path: hero, kind: "image", label: "Hero", project: p1, modifiedAt: "2026-12-25T09:00:00Z" },
        { path: newer, kind: "image", label: "Newer", project: p1, modifiedAt: "2026-12-25T11:00:00Z" },
        { path: other, kind: "image", label: "Other", project: p2, modifiedAt: "2026-12-25T12:00:00Z" },
      ],
      recentPreviews: [{ path: hero, mode: "studio" }, { path: other, mode: "studio" }],
    });
    const preview = env.load("modules/preview-module.js"), view = {};
    const tree = preview.renderPreview(view, host, "s1");
    expect(findNode(tree, (n: any) => n.props.key === "preview-project-badge").props.text).toBe(p1);
    const quick = findNode(tree, (n: any) => n.kind === "button" && n.props.key === "preview-quick-open");
    expect(quick.props.help).toBe(newer);
    expect(findAll(tree, (n: any) => n.kind === "button" && String(n.props.key || "").startsWith("preview-recent-")).map((b: any) => b.props.help)).toEqual([hero]);
    await quick.props.onPress();
    expect(opens).toEqual([{ sessionId: "s1", path: newer, mode: "studio" }]);
    host.state.previewPath = other;
    const outTree = preview.renderPreview(view, host, "s1");
    expect(findNode(outTree, (n: any) => n.props.key === "preview-out-of-scope-badge")).toBeTruthy();
    expect(findNode(outTree, (n: any) => n.kind === "button" && n.props.key === "preview-quick-open")).toBeTruthy();
    host.state.previewPath = hero;
    expect(findNode(preview.renderPreview(view, host, "s1"), (n: any) => n.kind === "button" && n.props.key === "preview-quick-open")).toBeUndefined();
  });
  it("filters Compare quick pairs to the active project and shows its scope badge", () => {
    const env = makeHost(), { host } = env, p1 = "2026-12-25-alpha", p2 = "2026-12-25-beta";
    const pairSet = (id: string): any[] => [
      { path: "projects/" + id + "/designs/hero.xcf", kind: "master", assetRole: "master", companionPreview: "projects/" + id + "/exports/hero.png", project: id },
      { path: "projects/" + id + "/exports/hero.png", kind: "image", assetRole: "export", companionPreview: "projects/" + id + "/designs/hero.xcf", project: id },
      { path: "projects/" + id + "/designs/copy-v1.png", kind: "image", project: id },
      { path: "projects/" + id + "/designs/copy-v2.png", kind: "image", project: id },
    ];
    Object.assign(host.state, { sessionId: "s1", activeProject: p1, assets: pairSet(p1).concat(pairSet(p2)) });
    const compare = env.load("modules/compare-module.js"), view = {}, scoped = compare.renderCompare(view, host, "s1", { width: 600 });
    expect(findNode(scoped, (n: any) => n.props.key === "compare-project-badge").props.text).toBe(p1);
    const pairs = findAll(scoped, (n: any) => n.kind === "button" && String(n.props.key || "").startsWith("compare-pair-"));
    expect(pairs).toHaveLength(2);
    for (const button of pairs) {
      button.props.onPress();
      expect([String(host.state.compareA).includes(p1), String(host.state.compareB).includes(p1)]).toEqual([true, true]);
    }
    host.state.activeProject = "all";
    const all = compare.renderCompare(view, host, "s1", { width: 600 });
    expect(findNode(all, (n: any) => n.props.key === "compare-project-badge").props.text).toBe("All projects");
    expect(findAll(all, (n: any) => n.kind === "button" && String(n.props.key || "").startsWith("compare-pair-")).length).toBeGreaterThan(pairs.length);
  });
  it("shows brand/profile.md status and sharedLibraryDir in Team", () => {
    const env = makeHost(), { host } = env, team = env.load("modules/team-module.js"), view = {};
    Object.assign(host.state, { sessionId: "s1", brandSummary: { brandName: "Acme", hasProfile: true, profilePath: "brand/profile.md" }, sharedLibraryDir: "/shared/lib", teamSections: { environment: true } });
    const tree = team.renderTeam(view, host, "s1");
    expect(findNode(tree, (n: any) => n.props.key === "team-brand-profile-status").props).toMatchObject({ text: "Ready", variant: "success" });
    expect(findNode(tree, (n: any) => n.props.key === "team-brand-profile-path").props).toMatchObject({ text: "brand/profile.md", truncate: true });
    expect(findNode(tree, (n: any) => n.props.key === "team-config-shared-library-value").props.text).toBe("/shared/lib");
    host.state.brandSummary = { hasProfile: false, profilePath: "brand/profile.md" }; host.state.sharedLibraryDir = "";
    const missing = team.renderTeam(view, host, "s1");
    expect(findNode(missing, (n: any) => n.props.key === "team-brand-profile-status").props.text).toBe("Missing");
    expect(findNode(missing, (n: any) => n.props.key === "team-config-shared-library-value")).toBeUndefined();
  });
});
