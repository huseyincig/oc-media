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

const fakeEditor = (initial = ""): any => {
  let text = initial;
  return { Text: () => text, SetText: (v: unknown) => { text = String(v || ""); }, Version: () => 0 };
};

function makeUi(): any {
  const node = (kind: string) => (props: any, children?: any) => ({ kind, props: props || {}, children: children || [] });
  const icon = (a: any, props?: any) => ({ kind: "icon", props: typeof a === "string" ? { ...(props || {}), name: a } : (a || {}), children: [] });
  const ui: any = { text: (text: any, props?: any) => ({ kind: "text", props: { ...(props || {}), text }, children: [] }), icon, hex: (value: any) => ({ color: String(value) }) };
  const kinds = [
    "badge", "row", "col", "button", "segmented", "divider", "field", "splitPane", "tabs", "loader", "image",
    "video", "embed", "dropZone", "box", "frame", "dragItem", "panelSidebar", "virtualList", "slider",
    "openInButton", "settingsRow", "markdown", "code", "progressBar"
  ];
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
  return {
    Version: () => 0,
    Fire: () => { for (const fn of listeners) fn(); },
    Connect: (fn: any) => { listeners.push(fn); return { Disconnect: () => undefined }; },
    emit: (...args: any[]) => { for (const fn of listeners) fn(...args); }
  };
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
    ...overrides
  };
}

const makeHostCtx = (services: Record<string, any>): any => ({
  CreateSignal: () => makeSignal(),
  CreateEditor: (initial: string) => fakeEditor(initial),
  GetService: (name: string) => services[name] || {}
});
const envOverrides = (ui: any) => ({ "@opencode/ui": ui, "@opencode/plugin": { defineWindow: (factory: any) => factory } });

function makeHost(serviceOverrides: Record<string, any> = {}) {
  const ui = makeUi(), cache = new Map<string, unknown>(), load = (entry: string) => loadGui(entry, envOverrides(ui), cache), services = makeServices(serviceOverrides);
  return { host: load("studio-host.js").createHost(makeHostCtx(services)), services, ui, load, cache };
}

function makeChromeEnv(stateOverrides: Record<string, any> = {}) {
  const ui = makeUi(), cache = new Map<string, unknown>(), load = (entry: string) => loadGui(entry, envOverrides(ui), cache);
  const slots: any[] = [];
  const titlebarItems: any[] = [];
  const routed: { value: any } = { value: null };
  const openStudioCalls: any[] = [];
  const toggleStudioCalls: any[] = [];
  const toastInfos: string[] = [];
  let panelState = "closed";
  let fires = 0;
  const state: any = { activeWorkers: [], assets: [], brandSummary: null, activeProject: "all", effortMode: "auto", tab: "preview", ...stateOverrides };
  const ctx: any = {
    AddComposerPill: () => ({ Refresh: () => undefined }),
    AddSlot: (spec: any) => { slots.push(spec); return { Refresh: () => undefined }; },
    AddTitlebarItem: (spec: any) => { titlebarItems.push(spec); return { Refresh: () => undefined }; },
    AddCommand: () => undefined,
    AddSettingsPage: () => undefined,
    AddMcpTool: () => undefined,
    CreateSignal: () => makeSignal(),
    CreateEditor: (initial: string) => fakeEditor(initial),
    GetService: () => ({})
  };
  const host: any = {
    state, changed: makeSignal(),
    t: (key: string) => key,
    svc: (name: string) => name === "I18n"
      ? { Changed: makeSignal(), T: (key: string) => key }
      : name === "Layout"
        ? { PanelState: () => panelState }
        : {},
    fire: () => { fires += 1; },
    toastInfo: (msg: string) => { toastInfos.push(msg); },
    setEffortMode: async () => undefined,
    pasteClipboardImage: async () => undefined,
    requestOpen: async () => ({ ok: true })
  };
  const result = load("shell/init-chrome.js").registerChrome(ctx, host, {
    routedSession: () => routed.value,
    routedSessionId: () => routed.value && routed.value.id ? String(routed.value.id) : "",
    openStudio: (sessionId?: string) => openStudioCalls.push([sessionId]),
    toggleStudio: (sessionId?: string, directory?: string) => toggleStudioCalls.push([sessionId, directory])
  });
  return {
    ui, load, host, state, slots, titlebarItems, routed, openStudioCalls, toggleStudioCalls, toastInfos, result,
    setPanelState: (next: string) => { panelState = next; },
    get fires() { return fires; }
  };
}

describe("OC-Media Studio visual upgrade", () => {
  it("keeps sidebar.section studio-nav always visible across Side-Tabs/draft/sidecar aliases and registers alwaysInTitlebar toggle", () => {
    const env = makeChromeEnv({
      activeWorkers: ["w1", "w2"], brandSummary: { brandName: "Acme" },
      assets: [{ path: "assets/a.png" }, { path: "assets/b.png" }], effortMode: "balanced"
    });
    expect(env.result.sidebarContribution).toBeTruthy();
    expect(env.result.titlebarContribution).toBeTruthy();
    expect(typeof env.result.refresh).toBe("function");
    const spec = env.slots.find((slot) => slot.id === "studio-nav");
    expect(spec).toMatchObject({ id: "studio-nav", at: "sidebar.section", order: 20 });

    // On Home/Draft (no routed session), the sidebar card stays visible with disabled buttons and no leaked data.
    const idleDraft = spec.render({}, {});
    expect(idleDraft.props).toMatchObject({ key: "studio-nav-card" });
    expect(findNode(idleDraft, (n) => n.props.key === "studio-nav-subtitle").props.text).toBe("Select or start a session to open Studio");
    expect(findNode(idleDraft, (n) => n.props.key === "studio-nav-workers")).toBeUndefined();
    expect(findNode(idleDraft, (n) => n.props.key === "studio-nav-open").props.disabled).toBe(true);

    // Mismatched server or directory stays visible in idle state without leaking active session details.
    env.routed.value = { id: "s1", directory: "/ws", serverId: "srv" };
    const wrongServer = spec.render({}, { server: "other", directory: "/ws" });
    expect(findNode(wrongServer, (n) => n.props.key === "studio-nav-open").props.disabled).toBe(true);
    expect(findNode(wrongServer, (n) => n.props.key === "studio-nav-workers")).toBeUndefined();
    const wrongDir = spec.render({}, { server: "srv", directory: "/other" });
    expect(findNode(wrongDir, (n) => n.props.key === "studio-nav-open").props.disabled).toBe(true);

    // Local/sidecar server aliases and Windows/POSIX path separators match cleanly.
    env.routed.value = { id: "s1", directory: "C:\\Users\\hhc\\proj", serverId: "local" };
    const sidecarTree = spec.render({}, { server: "sidecar", directory: "c:/users/hhc/proj/" });
    expect(findNode(sidecarTree, (n) => n.props.key === "studio-nav-open").props.disabled).toBe(false);
    expect(findNode(sidecarTree, (n) => n.props.key === "studio-nav-workers").props.variant).toBe("success");

    // Standard matched route assertions + quick jumps.
    env.routed.value = { id: "s1", directory: "/ws", serverId: "srv" };
    const tree = spec.render({}, { server: "srv", directory: "/ws" });
    expect(tree.props).toMatchObject({ key: "studio-nav-card", fill: "surface-1", border: "border-weak", radius: 8, pad: 8, gap: 6 });

    // Titlebar toggle stays pinned in titlebar even in Side-Tabs layout.
    const titlebar = env.titlebarItems.find((item) => item.id === "studio-toggle");
    expect(titlebar).toMatchObject({ id: "studio-toggle", alwaysInTitlebar: true });
    expect(titlebar.show()).toMatchObject({ label: "Studio · 2", icon: "photo", pressed: false });
    env.setPanelState("visible");
    expect(titlebar.show()).toMatchObject({ label: "Studio · 2", pressed: true });
    titlebar.run();
    expect(env.toggleStudioCalls).toEqual([["s1", "/ws"]]);
    env.routed.value = null;
    titlebar.run();
    expect(env.toastInfos).toEqual(["Select or start a session to open Studio"]);
    env.routed.value = { id: "s1", directory: "/ws", serverId: "srv" };
    expect(findNode(tree, (n) => n.props.key === "studio-nav-icon").props.name).toBe("photo");
    expect(findNode(tree, (n) => n.props.key === "studio-nav-title").props).toMatchObject({
      text: "OC-Media Studio", size: 12, weight: "semibold", color: "text-strong"
    });
    expect(findNode(tree, (n) => n.props.key === "studio-nav-subtitle").props).toMatchObject({
      text: "Acme · 2 assets", size: 11, color: "text-weak", truncate: true
    });
    expect(findNode(tree, (n) => n.props.key === "studio-nav-workers").props.variant).toBe("success");
    const assetsButton = findNode(tree, (n) => n.kind === "button" && n.props.key === "studio-nav-assets");
    expect(assetsButton.props).toMatchObject({ text: "Assets", icon: "folder", size: "small", variant: "ghost" });
    assetsButton.props.onPress();
    expect(env.state.tab).toBe("assets");
    expect(env.openStudioCalls).toEqual([["s1"]]);
    const openButton = findNode(tree, (n) => n.kind === "button" && n.props.key === "studio-nav-open");
    expect(openButton.props).toMatchObject({ text: "Open Studio", icon: "photo", variant: "primary" });
    const teamButton = findNode(tree, (n) => n.kind === "button" && n.props.key === "studio-nav-team");
    teamButton.props.onPress();
    expect(env.state.tab).toBe("team");
    expect(env.openStudioCalls).toHaveLength(2);
    env.state.activeWorkers = [];
    env.state.assets = [];
    env.state.brandSummary = null;
    env.state.activeProject = "all";
    const fallback = spec.render({}, { server: "srv", directory: "/ws" });
    expect(findNode(fallback, (n) => n.props.key === "studio-nav-effort").props).toMatchObject({ text: "Balanced", variant: "accent" });
    expect(findNode(fallback, (n) => n.props.key === "studio-nav-subtitle").props.text).toBe("Studio ready");
  });

  it("renders the elevated Studio header card, progress bar and scoped KPI strip", () => {
    const env = makeHost(), { host } = env;
    Object.assign(host.state, {
      sessionId: "s1", activeProject: "p1", effortMode: "balanced",
      brandSummary: { brandName: "Acme" },
      projects: [{ id: "p1", path: "projects/p1", assetCount: 2 }, { id: "p2", path: "projects/p2", assetCount: 1 }],
      assets: [
        { path: "projects/p1/exports/hero.png", kind: "image", project: "p1" },
        { path: "projects/p1/exports/alt.png", kind: "image", project: "p1" },
        { path: "projects/p2/exports/other.png", kind: "image", project: "p2" }
      ],
      activeWorkers: [{ id: "w1", label: "Director" }, { id: "w2", label: "Copywriter" }]
    });
    const panel = env.load("studio-panel.js");
    const tree = panel.renderStudioPanel({}, host, { sessionId: "s1", directory: "/ws", width: 620, height: 400, locale: "en" }, host.registry);
    const header = findNode(tree, (n) => n.props.key === "studio-header-card");
    expect(header.props).toMatchObject({ fill: "surface-1", border: "border-weak", radius: 10, pad: 8, gap: 4 });
    expect(findNode(tree, (n) => n.props.key === "studio-subtitle")).toBeUndefined();
    expect(findNode(tree, (n) => n.props.key === "studio-brand-badge").props).toMatchObject({ text: "Acme", variant: "accent" });
    expect(findNode(tree, (n) => n.props.key === "studio-header-progress").props.indeterminate).toBe(true);
    const kpis = findNode(tree, (n) => n.props.key === "studio-kpi-strip");
    expect(kpis.props).toMatchObject({ cols: 4, gap: 4, pad: 4 });
    expect(findNode(tree, (n) => n.props.key === "studio-kpi-assets").props).toMatchObject({ pad: 4, gap: 4 });
    expect(findNode(tree, (n) => n.props.key === "studio-kpi-assets-value").props.text).toBe("2");
    expect(findNode(tree, (n) => n.props.key === "studio-kpi-projects-value").props.text).toBe("2");
    expect(findNode(tree, (n) => n.props.key === "studio-kpi-specialists-value").props.text).toBe("2");
    expect(findNode(tree, (n) => n.props.key === "studio-kpi-specialists").props.fill).toBe("status-success-bg");
    expect(findNode(tree, (n) => n.props.key === "studio-kpi-effort-value").props.text).toBe("Balanced");
    expect(findNode(tree, (n) => n.props.key === "studio-project-scope").props).toMatchObject({
      fill: "surface-1", border: "border-weak", radius: 10, pad: 8
    });
    expect(findNode(tree, (n) => n.props.key === "studio-project-scope-label").props.color).toBe("text-weak");
    const compactTree = panel.renderStudioPanel({}, host, { sessionId: "s1", directory: "/ws", width: 320, height: 400, locale: "en" }, host.registry);
    expect(findNode(compactTree, (n) => n.props.key === "studio-kpi-strip").props.cols).toBe(2);
    expect(findNode(compactTree, (n) => n.props.key === "studio-subtitle")).toBeUndefined();
  });

  it("renders validated Brand Kit hex, rgb(), hsl() and named swatches and filters malformed colors", () => {
    const env = makeHost(), { host } = env;
    Object.assign(host.state, {
      sessionId: "s1", assetView: "list",
      brandSummary: {
        brandName: "Acme", hasKit: true,
        colors: ["#fff", "#123456", "#12345678", "#12345", "red", "rgb(10, 20, 30)", "hsl(120 50% 40%)", "rgb(1;2)", "url(javascript:1)"]
      },
      assets: []
    });
    const tree = env.load("modules/assets-module.js").renderAssets({}, host, "s1", { width: 700, height: 500, isWide: true });
    expect(findNode(tree, (n) => n.props.key === "assets-brand-card").props).toMatchObject({
      fill: "surface-1", border: "border-weak", radius: 10, pad: 10
    });
    const swatchBoxes = findAll(tree, (n) => n.kind === "box" && String(n.props.key || "").startsWith("brand-color-box-"));
    expect(swatchBoxes.map((node) => node.props.fill)).toEqual(["#fff", "#123456", "#12345678", "red", "rgb(10, 20, 30)", "hsl(120 50% 40%)"]);
    for (const box of swatchBoxes) expect(box.props).toMatchObject({ w: 12, h: 12, radius: 3, border: "border-weak" });
    const chips = findAll(tree, (n) => n.kind === "row" && /^brand-color-chip-\d+$/.test(String(n.props.key || "")));
    expect(chips).toHaveLength(6);
    for (const chip of chips) expect(chip.props).toMatchObject({ fill: "surface-2", border: "border-weak", radius: 6, px: 6, py: 3, gap: 5, align: "center" });
    const badges = findAll(tree, (n) => n.kind === "badge" && ["#fff", "#123456", "#12345678", "red"].includes(String(n.props.text || "")));
    expect(badges.map((node) => [node.props.text, node.props.mono])).toEqual([["#fff", true], ["#123456", true], ["#12345678", true], ["red", true]]);
  });

  it("switches Assets between the default thumbnail Grid and framed virtual List views", async () => {
    const loads: any[] = [], opens: any[] = [];
    const env = makeHost({
      Images: {
        LoadWorkspace: (path: string, opts: any) => { loads.push([path, opts]); return { id: path, path, maxSize: opts && opts.maxSize }; },
        Load: () => ({ id: 2 }), Release: () => undefined, State: () => ({ status: "loaded" })
      }
    });
    const { host } = env;
    host.requestOpen = async (request: any) => { opens.push(request); return { ok: true, normalizedPath: request.path }; };
    Object.assign(host.state, {
      sessionId: "s1", workspaceRoot: "/ws", activeProject: "all",
      assets: [
        { path: "designs/hero.xcf", kind: "master", assetRole: "master", companionPreview: "exports/hero.png", label: "Hero" },
        { path: "assets/photo.png", kind: "image", label: "Photo" },
        { path: "clips/intro.mp4", kind: "video", label: "Intro" }
      ]
    });
    const assets = env.load("modules/assets-module.js"), render = (layout: any = { width: 960, height: 500, isWide: true }) => assets.renderAssets({}, host, "s1", layout);
    const tree = render();
    const toggle = findNode(tree, (n) => n.kind === "segmented" && n.props.key === "assets-view");
    expect(toggle.props).toMatchObject({ value: "grid", showLabels: true });
    expect(toggle.props.items.map((item: any) => item.id)).toEqual(["grid", "list"]);
    expect(findNode(tree, (n) => n.kind === "virtualList")).toBeUndefined();
    expect(findNode(tree, (n) => n.props.key === "assets-grid").props).toMatchObject({ cols: 3, gap: 8 });
    const midTree = render({ width: 680, height: 500, isWide: true });
    expect(findNode(midTree, (n) => n.props.key === "assets-grid").props).toMatchObject({ cols: 2, gap: 8 });
    expect(findNode(midTree, (n) => n.kind === "panelSidebar")).toBeUndefined();
    const masterCard = findNode(tree, (n) => n.props.key === "asset-card-designs/hero.xcf");
    expect(masterCard.props).toMatchObject({
      fill: "surface-1", border: "border-weak", radius: 10, pad: 8, gap: 6, hover: "surface-hover", clip: true
    });
    const cardImage = findNode(masterCard, (n) => n.kind === "image");
    expect(cardImage.props).toMatchObject({ w: "full", h: 108, fit: "cover", radius: 6 });
    expect(cardImage.props.image.path).toBe("exports/hero.png");
    expect(loads.some((call) => call[0] === "designs/hero.xcf")).toBe(false);
    expect(findNode(masterCard, (n) => n.kind === "badge" && n.props.text === "Master")).toBeTruthy();
    for (const key of ["asset-preview", "asset-compare-a", "asset-compare-b", "asset-pin"]) {
      expect(findNode(masterCard, (n) => n.kind === "button" && n.props.key === key)).toBeTruthy();
    }
    const videoCard = findNode(tree, (n) => n.props.key === "asset-card-clips/intro.mp4");
    const fallbackTile = findNode(videoCard, (n) => n.props.key === "asset-card-thumb-fallback");
    expect(fallbackTile.props).toMatchObject({ fill: "surface-2", border: "border-weak", h: 72 });
    expect(findNode(fallbackTile, (n) => n.kind === "badge").props.text).toBe("MP4");
    await findNode(masterCard, (n) => n.kind === "button" && n.props.key === "asset-preview").props.onPress();
    expect(opens[0]).toMatchObject({ sessionId: "s1", path: "designs/hero.xcf", mode: "studio" });
    toggle.props.onChange({ value: "list" });
    expect(host.state.assetView).toBe("list");
    const listTree = render();
    expect(findNode(listTree, (n) => n.kind === "segmented" && n.props.key === "assets-view").props.value).toBe("list");
    const list = findNode(listTree, (n) => n.kind === "virtualList");
    expect(list.props.count).toBe(3);
    expect(findNode(list.props.renderRow(0), (n) => n.props.key === "asset-row").props).toMatchObject({
      fill: "surface-1", border: "border-weak", radius: 8, pad: 8, hover: "surface-hover"
    });
    delete host.state.assetView;
    const compactTree = render({ width: 320, height: 500, isCompact: true });
    expect(findNode(compactTree, (n) => n.kind === "segmented" && n.props.key === "assets-view").props.value).toBe("list");
    expect(findNode(compactTree, (n) => n.kind === "virtualList").props.count).toBe(3);
    host.state.assetView = "grid";
    host.state.assets = Array.from({ length: 30 }, (_, index) => ({ path: "exports/img-" + index + ".png", kind: "image", label: "Img " + index }));
    const bounded = render();
    expect(findNode(bounded, (n) => n.props.key === "assets-grid").children).toHaveLength(24);
    const showAll = findNode(bounded, (n) => n.kind === "button" && n.props.key === "assets-grid-show-all");
    showAll.props.onPress();
    expect(host.state.assetShowAll).toBe(true);
    const virtualGrid = render();
    expect(findNode(virtualGrid, (n) => n.props.key === "assets-grid")).toBeUndefined();
    const gridList = findNode(virtualGrid, (n) => n.props.key === "assets-grid-vlist");
    expect(gridList.kind).toBe("virtualList");
    expect(gridList.props.count).toBe(10);
    expect(findNode(gridList.props.renderRow(0), (n) => n.props.key === "assets-grid-row-0").children).toHaveLength(3);
  });

  it("renders Preview quick-pick cards in the empty state and a framed stage when active", async () => {
    const env = makeHost(), { host, services } = env;
    const opens: any[] = [];
    host.requestOpen = async (request: any) => { opens.push(request); return { ok: true, normalizedPath: request.path }; };
    Object.assign(host.state, {
      sessionId: "s1", workspaceRoot: "/ws", activeProject: "p1", previewPath: "",
      assets: [
        { path: "projects/p1/exports/newest.png", kind: "image", label: "Newest", modifiedAt: "2026-03-01T00:00:00Z" },
        { path: "projects/p1/exports/another.png", kind: "image", label: "Another", modifiedAt: "2026-02-15T00:00:00Z" },
        { path: "projects/p1/exports/middle.png", kind: "image", label: "Middle", modifiedAt: "2026-02-01T00:00:00Z" },
        { path: "projects/p1/exports/old.png", kind: "image", label: "Old", modifiedAt: "2026-01-01T00:00:00Z" },
        { path: "projects/p1/exports/oldest.png", kind: "image", label: "Oldest", modifiedAt: "2025-12-01T00:00:00Z" }
      ]
    });
    const preview = env.load("modules/preview-module.js");
    const tree = preview.renderPreview({}, host, "s1", { width: 640, height: 500 });
    const gallery = findNode(tree, (n) => n.props.key === "preview-quick-picks");
    expect(gallery.props).toMatchObject({ cols: 2, gap: 6 });
    const cards = findAll(gallery, (n) => /^preview-quick-pick-\d+$/.test(String(n.props.key || "")));
    expect(cards).toHaveLength(4);
    expect(cards.map((card) => findNode(card, (n) => n.kind === "text").props.text)).toEqual(["Newest", "Another", "Middle", "Old"]);
    for (const card of cards) {
      expect(card.props).toMatchObject({ fill: "surface-2", border: "border-weak", radius: 8, pad: 6, hover: "surface-hover", role: "button" });
    }
    const firstImage = findNode(cards[0], (n) => n.kind === "image");
    expect(firstImage.props).toMatchObject({ w: "full", h: 64, fit: "cover", radius: 4 });
    await cards[0].props.onPress();
    expect(opens[0]).toMatchObject({ sessionId: "s1", path: "projects/p1/exports/newest.png", mode: "studio" });
    const stage = findNode(tree, (n) => n.props.key === "preview-stage");
    expect(stage.props).toMatchObject({ fill: "surface-1", border: "border-weak", radius: 10, pad: 10 });
    expect(findNode(tree, (n) => n.props.key === "preview-path-field")).toBeTruthy();
    host.state.previewPath = "projects/p1/exports/newest.png";
    const active = preview.renderPreview({}, host, "s1", { width: 640, height: 500 });
    expect(findNode(active, (n) => n.props.key === "preview-quick-picks")).toBeUndefined();
    expect(findNode(active, (n) => n.props.key === "preview-stage")).toBeTruthy();
    const activeContent = findNode(active, (n) => n.props.key === "preview-content");
    const activeOrder = activeContent.children.map((child: any) => child.props.key);
    expect(activeOrder.slice(0, 4)).toEqual(["preview-header", "preview-dropzone", "preview-path-row", "preview-import-row"]);
    expect(findNode(findNode(active, (n) => n.props.key === "preview-dropzone"), (n) => n.props.key === "preview-stage")).toBeTruthy();
    const emptyTree = preview.renderPreview({}, host, "s1", { width: 720 });
    expect(findNode(findNode(emptyTree, (n) => n.props.key === "preview-dropzone"), (n) => n.props.key === "preview-stage")).toBeTruthy();
    const backBtn = findNode(active, (n) => n.kind === "button" && n.props.key === "preview-back");
    expect(backBtn).toBeTruthy();
    const nextBtn = findNode(active, (n) => n.kind === "button" && n.props.key === "preview-next");
    expect(nextBtn).toBeTruthy();
    await nextBtn.props.onPress();
    expect(opens[opens.length - 1]).toMatchObject({ sessionId: "s1", mode: "studio" });
    backBtn.props.onPress();
    expect(host.state.previewPath).toBe("");
    const returned = preview.renderPreview({}, host, "s1", { width: 640, height: 500 });
    expect(findNode(returned, (n) => n.props.key === "preview-quick-picks")).toBeTruthy();
    host.state.clipboardImage = { image: { id: 9 } };
    const clipboard = preview.renderPreview({}, host, "s1", { width: 640, height: 500 });
    expect(findNode(clipboard, (n) => n.props.key === "preview-quick-picks")).toBeUndefined();
    expect(services.Images).toBeTruthy();
  });

  it("frames the Compare panes and Team command-center sections", () => {
    const env = makeHost(), { host } = env;
    Object.assign(host.state, {
      sessionId: "s1", workspaceRoot: "/ws", activeProject: "all",
      compareA: "exports/a.png", compareB: "exports/b.png",
      roles: [{ id: "creative-director", label: "Creative Director", custom: false }],
      workerDetails: [{ id: "w1", label: "Director", role: "creative-director", status: "active" }],
      activeWorkers: [{ id: "w1", label: "Director" }],
      brandSummary: { brandName: "Acme", hasProfile: true, profilePath: "brand/profile.md" },
      toolHealth: [{ id: "mcp-1", label: "MCP One", status: "ok", detail: "ready" }],
      activity: [{ id: "a1", kind: "info", text: "Rendered hero" }]
    });
    const compare = env.load("modules/compare-module.js").renderCompare({}, host, "s1", { width: 640, height: 500 });
    expect(findNode(compare, (n) => n.props.key === "compare-controls-card").props).toMatchObject({
      fill: "surface-1", border: "border-weak", radius: 10, pad: 10
    });
    expect(findNode(compare, (n) => n.props.key === "compare-hint").props.color).toBe("text-weak");
    for (const slot of ["A", "B"]) {
      expect(findNode(compare, (n) => n.props.key === "compare-pane-" + slot).props).toMatchObject({
        fill: "surface-1", border: "border-weak", radius: 10, pad: 10
      });
      expect(findNode(compare, (n) => n.props.key === "compare-badge-" + slot).props).toMatchObject({
        text: slot === "A" ? "Compare A" : "Compare B",
        variant: slot === "A" ? "accent" : "success"
      });
    }
    const team = env.load("modules/team-module.js").renderTeam({}, host, "s1", { width: 640, height: 500 });
    for (const key of ["team-effort-col", "team-health-card", "team-workers-col", "team-activity-col", "team-roles-col"]) {
      expect(findNode(team, (n) => n.props.key === key).props).toMatchObject({
        fill: "surface-1", border: "border-weak", radius: 10, pad: 10, gap: 8
      });
    }
    expect(findNode(team, (n) => n.props.key === "team-roles-grid").props).toMatchObject({ cols: 2, gap: 6 });
    expect(findNode(team, (n) => n.props.key === "role-row-0").props).toMatchObject({
      fill: "surface-2", border: "border-weak", radius: 8, pad: 8
    });
    expect(findNode(team, (n) => n.props.key === "worker-0").props).toMatchObject({
      fill: "surface-2", border: "border-weak", radius: 8, pad: 8
    });
    const compactTeam = env.load("modules/team-module.js").renderTeam({}, host, "s1", { width: 320, height: 500, isCompact: true });
    expect(findNode(compactTeam, (n) => n.props.key === "team-roles-grid").props.cols).toBe(1);
  });

  it("keeps EN and TR locale key sets identical including the new visual keys", () => {
    const en = JSON.parse(readFileSync(join(guiDir, "locales", "en.json"), "utf8"));
    const tr = JSON.parse(readFileSync(join(guiDir, "locales", "tr.json"), "utf8"));
    expect(Object.keys(en).sort()).toEqual(Object.keys(tr).sort());
    const required = [
      "sidebar.ready", "sidebar.assetsCount", "sidebar.openStudio",
      "kpi.assets", "kpi.projects", "kpi.specialists", "kpi.effort",
      "assets.view.grid", "assets.view.list", "assets.showAll", "assets.showingFirst", "assets.switchToList",
      "preview.latestDeliverables", "compare.hint"
    ];
    for (const key of required) {
      expect(typeof en[key]).toBe("string");
      expect(typeof tr[key]).toBe("string");
      expect(en[key]).not.toBe("");
      expect(tr[key]).not.toBe("");
    }
    expect(en["sidebar.ready"]).not.toBe(tr["sidebar.ready"]);
    expect(en["kpi.assets"]).not.toBe(tr["kpi.assets"]);
  });

  it("preserves parent campaign Studio panel and sidebar content while viewing a subagent session", () => {
    const sessionsById: Record<string, any> = {
      "ses-root": { id: "ses-root", directory: "/ws", serverId: "local" },
      "ses-child": { id: "ses-child", parentId: "ses-root", directory: "/ws", serverId: "local" }
    };
    const env = makeHost({
      Sessions: {
        Get: (id: string) => sessionsById[id] || null,
        Routed: () => sessionsById["ses-child"]
      }
    });
    const { host } = env;
    Object.assign(host.state, {
      sessionId: "ses-root", sessionDirectory: "/ws", sessionServer: "local",
      effortMode: "deep", activeProject: "all",
      brandSummary: { brandName: "Acme" },
      assets: [{ path: "exports/hero.png", kind: "image" }],
      activeWorkers: [{ id: "w1", label: "Art Director" }]
    });
    const panel = env.load("studio-panel.js");
    const tree = panel.renderStudioPanel({}, host, { sessionId: "ses-child", directory: "/ws", width: 620, height: 500, locale: "en" }, host.registry);
    expect(findNode(tree, (n) => n.props.key === "studio-pending")).toBeUndefined();
    expect(findNode(tree, (n) => n.props.key === "studio-root")).toBeTruthy();
    expect(findNode(tree, (n) => n.props.key === "studio-brand-badge").props.text).toBe("Acme");

    const chromeEnv = makeChromeEnv({
      sessionId: "ses-root", effortMode: "deep",
      brandSummary: { brandName: "Acme" },
      assets: [{ path: "exports/hero.png" }],
      activeWorkers: ["w1"]
    });
    chromeEnv.routed.value = { id: "ses-child", parentId: "ses-root", directory: "/ws", serverId: "local" };
    const nav = chromeEnv.slots.find((slot) => slot.id === "studio-nav");
    const navTree = nav.render({}, { server: "sidecar", directory: "/ws" });
    expect(findNode(navTree, (n) => n.props.key === "studio-nav-open").props.disabled).toBe(false);
    expect(findNode(navTree, (n) => n.props.key === "studio-nav-subtitle").props.text).toBe("Acme · 1 assets");
    expect(findNode(navTree, (n) => n.props.key === "studio-nav-workers")).toBeTruthy();
  });
});
