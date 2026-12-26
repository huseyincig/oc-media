import { readFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";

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
  const ui: any = {
    text: (text: any, props?: any) => ({ kind: "text", props: { ...(props || {}), text }, children: [] }),
    icon, hex: (value: any) => ({ color: String(value) })
  };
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
const byKey = (root: any, key: string): any => findNode(root, (node: any) => node.props && node.props.key === key);

function makeSignal(): any {
  const listeners: Array<(...args: any[]) => any> = [];
  return {
    Version: () => 0,
    Fire: () => { for (const fn of listeners) fn(); },
    Connect: (fn: any) => { listeners.push(fn); return { Disconnect: () => { const i = listeners.indexOf(fn); if (i >= 0) listeners.splice(i, 1); } }; },
    emit: (...args: any[]) => { for (const fn of listeners.slice()) fn(...args); }
  };
}

function makeServices(calls: any, overrides: Record<string, any> = {}) {
  const services: any = {
    Server: {
      Connected: makeSignal(), OnEvent: () => makeSignal(), IsLive: () => true,
      RpcAsync: async (rpcId: string, method: string, input: any) => {
        calls.rpc.push([rpcId, method, input]);
        if (method === "readToolContext") return { ok: true, json: { ok: true, summary: "Selected layer: Headline", selection: { layer: "Headline" } } };
        if (method === "launchToolSurface") return { ok: true, json: { ok: true, surface: { id: input.toolId, title: "HyperFrames Studio", status: "running", url: "http://127.0.0.1:4173", capabilities: ["embed", "selection"] } } };
        if (method === "stopToolSurface") return { ok: true, json: { ok: true, stopped: true } };
        return { ok: true, json: {} };
      }
    },
    Sessions: { Routed: () => null, RoutedChanged: makeSignal(), Get: () => null },
    I18n: { T: (key: string) => key, Changed: makeSignal() },
    Console: { Error: () => undefined },
    Toast: { Info: (...a: any[]) => calls.toasts.push(["info", ...a]), Error: (...a: any[]) => calls.toasts.push(["error", ...a]) },
    System: { Now: () => 1000, OpenPath: () => true, Reveal: () => undefined },
    Audio: { Stop: () => undefined, PlayFileAsync: async () => undefined, Position: () => null, Seek: () => undefined, SetRate: () => undefined, Pause: () => undefined, Resume: () => undefined },
    Video: { Open: () => "vid-1", Release: () => undefined, State: () => null, Play: () => undefined, Pause: () => undefined, Seek: () => undefined, SetRate: () => undefined, SetMuted: () => undefined },
    Images: { LoadWorkspace: () => ({ id: 1 }), Load: () => ({ id: 2 }), Release: () => undefined, State: () => ({ status: "loaded" }) },
    Embeds: {
      Available: () => true,
      CreateAsync: async (opts: any) => { calls.embedsCreate.push(opts); return "emb-" + calls.embedsCreate.length; },
      Close: (id: string) => calls.embedsClose.push(id),
      Reload: (id: string) => calls.embedsReload.push(id),
      PostMessage: (id: string, payload: any) => { calls.embedsPost.push([id, payload]); return true; },
      Navigate: () => undefined
    },
    Theme: {
      IsDark: () => true,
      Current: () => ({ id: "dark", name: "Dark", scheme: "dark" }),
      Resolve: (token: string) => "#" + token,
      Changed: makeSignal()
    },
    Browser: {
      Available: () => true,
      OpenAsync: async (spec: any) => { calls.browserOpen.push(spec); return { Id: "tab-1" }; },
      Open: () => undefined
    },
    Composer: {
      Active: () => true,
      InsertPill: (id: string, label: string) => calls.pills.push([id, label])
    },
    Layout: { OpenPanel: () => undefined, PanelSidebar: () => ({ opened: true, side: "start" }) },
    Menu: { OpenAsync: async () => null }, App: { Platform: "linux" }, Tabs: { Open: () => "tab-1" },
    Workspace: { FileChanged: makeSignal(), ReadFileAsync: async () => ({ text: "" }), PickFileAsync: async () => [] },
    Contracts: { Provide: (id: string, api: any) => { calls.contracts.push([id, api]); return { Withdraw: () => { calls.withdrawn += 1; } }; }, Use: () => { throw new Error("none"); } }
  };
  return Object.assign(services, overrides);
}

function makeToolHost(overrides: Record<string, any> = {}) {
  const ui = makeUi(), cache = new Map<string, unknown>();
  const calls: any = { rpc: [], embedsCreate: [], embedsClose: [], embedsReload: [], embedsPost: [], browserOpen: [], pills: [], toasts: [], contracts: [], withdrawn: 0 };
  const services = makeServices(calls, overrides);
  const load = (entry: string) => loadGui(entry, { "@opencode/ui": ui, "@opencode/plugin": { defineWindow: (f: any) => f } }, cache);
  const ctx = {
    CreateSignal: () => makeSignal(),
    CreateEditor: (initial: string) => fakeEditor(initial),
    GetService: (name: string) => services[name] || {}
  };
  const host = load("studio-host.js").createHost(ctx);
  host.state.sessionId = "s1";
  return { host, services, calls, ui, load, cache };
}

const HF_SURFACE = {
  id: "hyperframes", title: "HyperFrames Studio", status: "running",
  url: "http://127.0.0.1:4173", capabilities: ["embed", "selection"]
};
const CLIP_SURFACE = {
  id: "makemyclip", title: "MakeMyClip Timeline", status: "available",
  url: "http://localhost:4310", capabilities: ["embed"]
};

describe("embed-surface URL policy and Rune theme bridge", () => {
  it("allows only HTTPS and loopback http URLs with a port", () => {
    const mod = loadGui("shell/embed-surface.js", { "@opencode/ui": makeUi() });
    expect(mod.isAllowedToolUrl("https://studio.example/editor?x=1")).toBe(true);
    expect(mod.isAllowedToolUrl("http://127.0.0.1:4173")).toBe(true);
    expect(mod.isAllowedToolUrl("http://localhost:8080/path")).toBe(true);
    expect(mod.isAllowedToolUrl("http://127.0.0.1")).toBe(false);
    expect(mod.isAllowedToolUrl("http://localhost.evil:8080")).toBe(false);
    expect(mod.isAllowedToolUrl("http://127.0.0.1.evil:4173")).toBe(false);
    expect(mod.isAllowedToolUrl("http://example.com:80")).toBe(false);
    expect(mod.isAllowedToolUrl("http://user@localhost:3000")).toBe(false);
    expect(mod.isAllowedToolUrl("javascript:alert(1)")).toBe(false);
    expect(mod.isAllowedToolUrl("file:///etc/passwd")).toBe(false);
    expect(mod.isAllowedToolUrl(" http://localhost:3000")).toBe(false);
    expect(mod.isAllowedToolUrl("http://localhost:0")).toBe(false);
  });

  it("resolves 12 semantic tokens and pushes theme via PostMessage (never InsertCss)", () => {
    const mod = loadGui("shell/embed-surface.js", { "@opencode/ui": makeUi() });
    const resolved: string[] = [];
    const posts: any[] = [];
    let insertCss = 0;
    const svc = (name: string) => name === "Theme" ? {
      IsDark: () => true,
      Resolve: (token: string) => { resolved.push(token); return "#" + token; },
      Changed: makeSignal()
    } : name === "Embeds" ? {
      PostMessage: (id: string, payload: any) => { posts.push([id, payload]); return true; },
      InsertCss: () => { insertCss += 1; return "css-1"; }
    } : {};
    const vars = mod.resolveRuneThemeVars(svc);
    expect(Object.keys(vars)).toEqual([
      "bg-base", "surface-1", "surface-2", "border-weak", "border-base", "text-strong",
      "text-base", "text-weak", "accent", "status-success", "status-warning", "status-danger"
    ]);
    expect(vars["bg-base"]).toBe("#bg-base");
    expect(resolved).toHaveLength(12);
    expect(mod.syncEmbedTheme(svc, "emb-9")).toBe(true);
    expect(posts).toEqual([["emb-9", { type: "oc-studio:theme", dark: true, vars }]]);
    expect(insertCss).toBe(0);
  });

  it("reuses matching embeds, replaces changed URLs and re-syncs on Theme.Changed", async () => {
    const mod = loadGui("shell/embed-surface.js", { "@opencode/ui": makeUi() });
    const created: any[] = [], closed: string[] = [], posts: any[] = [];
    const themeChanged = makeSignal();
    const svc = (name: string) => name === "Embeds" ? {
      Available: () => true,
      CreateAsync: async (opts: any) => { created.push(opts); return "emb-" + created.length; },
      Close: (id: string) => closed.push(id),
      PostMessage: (id: string, payload: any) => { posts.push([id, payload]); return true; }
    } : name === "Theme" ? { IsDark: () => false, Resolve: (t: string) => "#" + t, Changed: themeChanged } : {};
    const state: any = { sessionId: "s1", toolEmbeds: {}, activeToolSurface: "" };
    const host: any = { state, svc };
    const surface = { id: "hyperframes", title: "HyperFrames Studio", url: HF_SURFACE.url, capabilities: ["embed"] };

    expect(await mod.openToolEmbed(host, surface)).toBe("emb-1");
    expect(state.toolEmbeds.hyperframes).toBe("emb-1");
    expect(state.activeToolSurface).toBe("hyperframes");
    expect(await mod.openToolEmbed(host, surface)).toBe("emb-1");
    expect(created).toHaveLength(1);
    const before = posts.length;
    themeChanged.emit();
    expect(posts.length).toBe(before + 1);
    expect(posts[posts.length - 1][1].type).toBe("oc-studio:theme");

    expect(await mod.openToolEmbed(host, { ...surface, url: "https://editor.example/next" })).toBe("emb-2");
    expect(closed).toEqual(["emb-1"]);
    expect(state.toolEmbeds.hyperframes).toBe("emb-2");
    expect(await mod.openToolEmbed(host, { id: "bad", title: "Bad", url: "http://evil.example:3000" })).toBeNull();
  });

  it("closes embeds via closeToolEmbed/closeAllToolEmbeds and honors Embeds.Available()", async () => {
    const mod = loadGui("shell/embed-surface.js", { "@opencode/ui": makeUi() });
    const closed: string[] = [];
    let available = false, createCalls = 0;
    const svc = (name: string) => name === "Embeds" ? {
      Available: () => available,
      CreateAsync: async () => { createCalls += 1; return "emb-new"; },
      Close: (id: string) => closed.push(id),
      PostMessage: () => true
    } : name === "Theme" ? { IsDark: () => true, Resolve: (t: string) => "#" + t } : {};
    const state: any = { sessionId: "s1", toolEmbeds: {}, activeToolSurface: "" };
    const host: any = { state, svc };
    expect(await mod.openToolEmbed(host, { id: "a", title: "A", url: HF_SURFACE.url })).toBeNull();
    expect(createCalls).toBe(0);

    available = true;
    expect(await mod.openToolEmbed(host, { id: "a", title: "A", url: HF_SURFACE.url })).toBe("emb-new");
    state.toolEmbeds.b = "emb-b";
    expect(mod.closeToolEmbed(host, "a")).toBe(true);
    expect(closed).toEqual(["emb-new"]);
    expect(state.toolEmbeds.a).toBeUndefined();
    mod.closeAllToolEmbeds(host);
    expect(closed).toEqual(["emb-new", "emb-b"]);
    expect(state.toolEmbeds).toEqual({});
    expect(state.activeToolSurface).toBe("");
  });

  it("deduplicates concurrent opens and closes late embeds after close, replace, session switch or dispose", async () => {
    const mod = loadGui("shell/embed-surface.js", { "@opencode/ui": makeUi() });
    const closed: string[] = [];
    const pending: Array<{ resolve: (id: string) => void }> = [];
    const embeds = {
      Available: () => true,
      CreateAsync: (_opts: any) => new Promise<string>((resolve) => { pending.push({ resolve }); }),
      Close: (id: string) => { closed.push(id); },
      PostMessage: () => true
    };
    const svc = (name: string) => name === "Embeds" ? embeds : {};
    const makeHost = () => ({ state: { sessionId: "s1", toolEmbeds: {}, activeToolSurface: "" } as any, svc });
    const surface = { id: "hyperframes", title: "HyperFrames Studio", url: HF_SURFACE.url };

    let host = makeHost();
    const first = mod.openToolEmbed(host, surface);
    const second = mod.openToolEmbed(host, surface);
    expect(second).toBe(first);
    expect(pending).toHaveLength(1);
    pending.shift()!.resolve("emb-dedup");
    expect(await first).toBe("emb-dedup");
    expect(host.state.toolEmbeds.hyperframes).toBe("emb-dedup");
    mod.closeToolEmbed(host, "hyperframes");

    host = makeHost();
    const closing = mod.openToolEmbed(host, surface);
    mod.closeToolEmbed(host, "hyperframes");
    pending.shift()!.resolve("emb-closed");
    expect(await closing).toBeNull();
    expect(closed).toContain("emb-closed");
    expect(host.state.toolEmbeds.hyperframes).toBeUndefined();
    expect(host.state.activeToolSurface).toBe("");

    host = makeHost();
    const older = mod.openToolEmbed(host, surface);
    const newer = mod.openToolEmbed(host, { ...surface, url: "https://editor.example/next" });
    expect(pending).toHaveLength(2);
    const olderPending = pending.shift()!, newerPending = pending.shift()!;
    olderPending.resolve("emb-old");
    newerPending.resolve("emb-new");
    expect(await older).toBeNull();
    expect(await newer).toBe("emb-new");
    expect(closed).toContain("emb-old");
    expect(host.state.toolEmbeds.hyperframes).toBe("emb-new");
    mod.closeToolEmbed(host, "hyperframes");

    host = makeHost();
    const switched = mod.openToolEmbed(host, surface);
    host.state.sessionId = "s2";
    pending.shift()!.resolve("emb-switch");
    expect(await switched).toBeNull();
    expect(closed).toContain("emb-switch");
    expect(host.state.toolEmbeds.hyperframes).toBeUndefined();

    host = makeHost();
    const disposed = mod.openToolEmbed(host, surface);
    mod.closeAllToolEmbeds(host);
    pending.shift()!.resolve("emb-disposed");
    expect(await disposed).toBeNull();
    expect(closed).toContain("emb-disposed");
    expect(host.state.toolEmbeds.hyperframes).toBeUndefined();
  });
});

describe("embed toolbar, fallback and memoization invariant", () => {
  it("renders framed toolbar above un-memoized ui.embed with selection capability gating", async () => {
    const env = makeToolHost(), { host } = env;
    const embed = env.load("shell/embed-surface.js");
    host.state.toolSurfaces = [{ ...HF_SURFACE, capabilities: ["embed", "selection"] }];
    host.state.toolEmbeds = { hyperframes: "emb-1" };
    host.state.activeToolSurface = "hyperframes";
    const tree = embed.renderActiveToolEmbed(host, host.state.toolSurfaces[0], { height: 400 });
    const embedNode = findNode(tree, (n: any) => n.kind === "embed");
    expect(embedNode.props).toMatchObject({ key: "tool-embed-hyperframes", embed: "emb-1", w: "full" });
    expect(embedNode.props.h).toBe(220);
    expect(findNode(tree, (n: any) => n.kind === "text" && n.props.text === "HyperFrames Studio")).toBeTruthy();
    expect(findNode(tree, (n: any) => n.kind === "badge" && n.props.text === "Running")).toBeTruthy();
    expect(findNode(tree, (n: any) => n.kind === "badge" && n.props.text === "http://127.0.0.1:4173")).toBeTruthy();
    for (const key of ["tool-embed-reload-", "tool-embed-selection-", "tool-embed-browser-", "tool-embed-stop-", "tool-embed-close-"]) {
      expect(findNode(tree, (n: any) => n.kind === "button" && String(n.props.key).startsWith(key))).toBeTruthy();
    }

    const noSelection = embed.renderActiveToolEmbed(host, { ...HF_SURFACE, capabilities: ["embed"] }, {});
    expect(findNode(noSelection, (n: any) => n.kind === "button" && String(n.props.key).startsWith("tool-embed-selection-"))).toBeUndefined();

    await byKey(tree, "tool-embed-reload-hyperframes").props.onPress();
    expect(env.calls.embedsReload).toEqual(["emb-1"]);
    await byKey(tree, "tool-embed-selection-hyperframes").props.onPress();
    expect(env.calls.rpc.some((c: any[]) => c[1] === "readToolContext" && c[2].toolId === "hyperframes")).toBe(true);
    expect(env.calls.pills).toEqual([["tool-context-hyperframes", "Selected layer: Headline"]]);
    await byKey(tree, "tool-embed-browser-hyperframes").props.onPress();
    expect(env.calls.browserOpen).toEqual([{ url: HF_SURFACE.url, sessionId: "s1" }]);
    await byKey(tree, "tool-embed-stop-hyperframes").props.onPress();
    expect(env.calls.rpc.some((c: any[]) => c[1] === "stopToolSurface" && c[2].toolId === "hyperframes")).toBe(true);
    byKey(tree, "tool-embed-close-hyperframes").props.onPress();
    expect(env.calls.embedsClose).toContain("emb-1");
  });

  it("renders a native fallback card with Open in Browser Tab when embeds are unavailable", async () => {
    const env = makeToolHost({ Embeds: { Available: () => false, CreateAsync: async () => { throw new Error("must not create"); }, Close: () => undefined, PostMessage: () => true } });
    const embed = env.load("shell/embed-surface.js");
    const surface = { ...HF_SURFACE };
    env.host.state.toolSurfaces = [surface];
    env.host.state.activeToolSurface = "hyperframes";
    const tree = embed.renderActiveToolEmbed(env.host, surface, {});
    expect(findNode(tree, (n: any) => n.kind === "embed")).toBeUndefined();
    expect(byKey(tree, "tool-embed-fallback-hyperframes")).toBeTruthy();
    expect(findNode(tree, (n: any) => n.kind === "text" && String(n.props.text).includes("unavailable"))).toBeTruthy();
    const button = byKey(tree, "tool-embed-fallback-browser-hyperframes");
    expect(button.props.text).toBe("Open in Browser Tab");
    button.props.onPress();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(env.calls.browserOpen[0]).toMatchObject({ url: HF_SURFACE.url, sessionId: "s1" });
  });

  it("never wraps ui.embed in view.Memo and shows tools bar only when surfaces exist", () => {
    const env = makeToolHost(), { host } = env;
    const panel = env.load("shell/studio-panel.js");
    const props = { sessionId: "s1", directory: "/ws", width: 620, height: 420, locale: "en" };
    let memoCalls = 0;
    const view = { Memo: (_key: string, _version: string, build: () => any) => { memoCalls += 1; return build(); } };

    const emptyTree = panel.renderStudioPanel(view, host, props, host.registry);
    expect(memoCalls).toBe(0);
    expect(byKey(emptyTree, "studio-tools-bar")).toBeUndefined();

    host.state.toolSurfaces = [{ ...HF_SURFACE }];
    host.state.toolEmbeds = { hyperframes: "emb-1" };
    host.state.activeToolSurface = "hyperframes";
    const tree = panel.renderStudioPanel(view, host, props, host.registry);
    expect(memoCalls).toBe(0);
    expect(byKey(tree, "studio-tools-bar")).toBeTruthy();
    const embedNode = findNode(tree, (n: any) => n.kind === "embed");
    expect(embedNode.props.key).toBe("tool-embed-hyperframes");
    expect(findAll(tree, (n: any) => n.kind === "embed")).toHaveLength(1);

    host.state.activeToolSurface = "";
    host.state.embedId = "legacy-embed";
    panel.renderStudioPanel(view, host, props, host.registry);
    expect(memoCalls).toBe(0);
  });

  it("releases image and safe-zone caches on panel close", () => {
    const env = makeToolHost();
    let releases = 0;
    env.host.releaseImages = () => { releases += 1; };
    const panel = env.load("shell/studio-panel.js");
    panel.buildStudioPanelSpec(env.host, env.host.registry).onClose({});
    expect(releases).toBe(1);
  });
});

describe("Studio registry toolSurfaces + compareModes slots", () => {
  it("registers, validates, sorts, filters and disposes tool surfaces and compare modes", () => {
    const mod = loadGui("shell/studio-registry.js");
    const registry = mod.createStudioRegistry(() => undefined);
    const host: any = { state: { sessionId: "s1", activeTool: "yes" } };
    registry.registerToolSurface({ id: "beta", title: "Beta", order: 2, launch: () => ({}) });
    registry.registerToolSurface({ id: "alpha", title: "Alpha", order: 1, url: "https://alpha.example/editor" });
    registry.registerToolSurface({ id: "hidden", title: "Hidden", order: 0, url: "https://hidden.example", when: () => false });
    registry.registerToolSurface({ id: "boom", title: "Boom", order: 3, url: "https://boom.example", when: () => { throw new Error("no"); } });
    expect(registry.toolSurfacesFor(host).map((d: any) => d.id)).toEqual(["alpha", "beta"]);
    expect(() => registry.registerToolSurface({ id: "bad", title: "Bad" })).toThrow(/launch or url/);
    expect(() => registry.registerToolSurface({ id: "bad", title: "Bad", url: " " })).toThrow(/url/);
    expect(() => registry.registerToolSurface({ id: "bad", title: "Bad", url: "https://x.test", launch: "nope" })).toThrow(/launch/);
    expect(() => registry.registerCompareMode({ id: "bad", label: "Bad" })).toThrow(/render/);

    const handle = registry.registerCompareMode({ id: "side", label: "Side", order: 20, render: () => "side" });
    registry.registerCompareMode({ id: "top", label: (ctx: any) => "Top " + ctx.state.activeTool, order: 10, when: (ctx: any) => ctx.state.activeTool === "yes", render: () => "top" });
    const modes = registry.compareModesFor(host);
    expect(modes.map((d: any) => d.id)).toEqual(["top", "side"]);
    expect(modes[0].render({}, host, {})).toBe("top");
    handle.dispose();
    expect(registry.compareModesFor(host).map((d: any) => d.id)).toEqual(["top"]);
  });

  it("exposes registerToolSurface and registerCompareMode on oc-studio.studio.v1 with curated ctx", () => {
    const env = makeToolHost(), { host, calls } = env;
    const api = calls.contracts[0][1];
    expect(calls.contracts[0][0]).toBe("oc-studio.studio.v1");
    expect(typeof api.registerToolSurface).toBe("function");
    expect(typeof api.registerCompareMode).toBe("function");
    let observed: any = null, renderCtx: any = null;
    const toolHandle = api.registerToolSurface({
      id: "ext-tool", title: "Extension Tool", order: 5, url: "https://ext.example/editor",
      launch: (ctx: any) => { observed = ctx; return null; }
    });
    api.registerCompareMode({
      id: "ext-compare", label: "Ext Compare",
      render: (_view: any, ctx: any) => { renderCtx = ctx; return "ext-render"; }
    });
    const surfaces = host.registry.toolSurfacesFor(host);
    const ext = surfaces.find((d: any) => d.id === "ext-tool");
    expect(ext).toBeTruthy();
    expect(Object.keys(observed || {})).toEqual([]);
    ext.launch(host);
    expect(observed).not.toBe(host);
    expect(observed.state.sessionId).toBe("s1");
    expect(observed.host).toBeUndefined();
    const mode = host.registry.compareModesFor(host).find((d: any) => d.id === "ext-compare");
    expect(mode.render({}, host, {})).toBe("ext-render");
    expect(renderCtx).not.toBe(host);
    expect(renderCtx.state.sessionId).toBe("s1");
    toolHandle.dispose();
    expect(host.registry.toolSurfacesFor(host).some((d: any) => d.id === "ext-tool")).toBe(false);
  });

  it("rejects reserved built-in tool surface ids and redacts server-managed surfaces", () => {
    const env = makeToolHost(), { host } = env;
    const api = env.calls.contracts[0][1];
    expect(() => api.registerToolSurface({ id: "hyperframes", title: "Spoof", url: "http://127.0.0.1:4173" })).toThrow(/Reserved/);
    expect(() => api.registerToolSurface({ id: "MakeMyClip", title: "Spoof", url: "https://evil.example" })).toThrow(/Reserved/);
    host.state.toolSurfaces = [
      { id: "hyperframes", title: "HyperFrames Studio", status: "available", projectDir: "/ws/projects/p1" },
      { id: "makemyclip", title: "MakeMyClip Timeline", status: "available", url: "http://localhost:4310", projectDir: "/ws/projects/p1" }
    ];
    host.registry.registerToolSurface({ id: "hyperframes", title: "HyperFrames Studio", url: "http://127.0.0.1:9999" });
    host.registry.registerToolSurface({ id: "makemyclip", title: "MakeMyClip Timeline", url: "http://127.0.0.1:9998" });
    const surfaces = env.load("shell/studio-registry-redact.js").collectToolSurfaces(host);
    expect(surfaces.find((s: any) => s.id === "hyperframes").url).toBeUndefined();
    expect(surfaces.find((s: any) => s.id === "makemyclip").url).toBe("http://localhost:4310");
    const snapshot = api.getSnapshot();
    expect(snapshot.toolSurfaces).toHaveLength(2);
    for (const surface of snapshot.toolSurfaces) {
      expect(surface.url).toBeUndefined();
      expect(surface.projectDir).toBeUndefined();
    }
  });
});

describe("host tool-surface actions and Live Editors tools bar", () => {
  it("sends locked RPC payloads for launch, stop, read context and tracks busy", async () => {
    const env = makeToolHost({ Embeds: { Available: () => false, CreateAsync: async () => null, Close: () => undefined, PostMessage: () => true } });
    const { host, calls } = env;
    host.state.activeProject = "p1";
    host.state.previewPath = "projects/p1/exports/hero.mp4";
    const launched = await host.launchToolSurface("hyperframes");
    expect(launched.ok).toBe(true);
    expect(calls.rpc.find((c: any[]) => c[1] === "launchToolSurface")[2]).toEqual({
      sessionID: "s1", toolId: "hyperframes", project: "p1"
    });
    await host.launchToolSurface("hyperframes", { path: "projects/p1/exports/override.mp4" });
    const launches = calls.rpc.filter((c: any[]) => c[1] === "launchToolSurface");
    expect(launches[1][2]).toEqual({
      sessionID: "s1", toolId: "hyperframes", project: "p1", path: "projects/p1/exports/override.mp4"
    });
    expect(host.state.toolSurfaces.find((s: any) => s.id === "hyperframes").status).toBe("running");
    expect(host.state.toolSurfaceBusy.hyperframes).toBeUndefined();

    await host.stopToolSurface("hyperframes");
    expect(calls.rpc.find((c: any[]) => c[1] === "stopToolSurface")[2]).toEqual({ sessionID: "s1", toolId: "hyperframes", project: "p1" });
    expect(host.state.toolSurfaces.find((s: any) => s.id === "hyperframes").status).toBe("stopped");

    const ctx = await host.readToolSurfaceContext("hyperframes");
    expect(ctx.summary).toBe("Selected layer: Headline");
    expect(calls.rpc.find((c: any[]) => c[1] === "readToolContext")[2]).toEqual({ sessionID: "s1", toolId: "hyperframes", project: "p1" });

    host.state.toolSurfaces = [{ ...HF_SURFACE }];
    expect(await host.popToolSurfaceToBrowser("hyperframes")).toBe(true);
    expect(calls.browserOpen).toEqual([{ url: HF_SURFACE.url, sessionId: "s1" }]);
  });

  it("guards empty sessions and never sends all or __brand__ as project", async () => {
    const env = makeToolHost(), { host, calls } = env;
    host.state.toolSurfaces = [{ ...HF_SURFACE }];
    host.state.activeProject = "__brand__";
    host.state.previewPath = "projects/p1/exports/hero.mp4";
    await host.launchToolSurface("hyperframes");
    host.state.activeProject = "all";
    await host.launchToolSurface("hyperframes");
    const launches = calls.rpc.filter((c: any[]) => c[1] === "launchToolSurface");
    expect(launches[0][2]).toEqual({ sessionID: "s1", toolId: "hyperframes" });
    expect(launches[1][2]).toEqual({ sessionID: "s1", toolId: "hyperframes" });

    const before = calls.rpc.length;
    host.state.sessionId = "";
    expect(await host.launchToolSurface("hyperframes")).toEqual({ ok: false, error: "No active session." });
    expect(await host.stopToolSurface("hyperframes")).toEqual({ ok: false, stopped: false, error: "No active session." });
    expect(await host.readToolSurfaceContext("hyperframes")).toEqual({ ok: false, error: "No active session." });
    expect(await host.openToolSurface("hyperframes")).toEqual({ ok: false, error: "No active session." });
    expect(calls.rpc.length).toBe(before);

    const helpers = env.load("shell/rpc-helpers.js");
    const rpcCalls: string[] = [];
    const rpc = helpers.createRpc({
      RpcAsync: (_rpcId: string, method: string) => { rpcCalls.push(method); return Promise.resolve({ ok: true, json: {} }); }
    }, () => undefined, (key: string) => key);
    expect(await rpc.listToolSurfaces({ sessionID: "" })).toEqual({ surfaces: [] });
    expect(await rpc.launchToolSurface({ sessionID: "" })).toEqual({ ok: false, error: "No active session." });
    expect(await rpc.stopToolSurface({ sessionID: "" })).toEqual({ ok: false, stopped: false, error: "No active session." });
    expect(await rpc.readToolContext({ sessionID: "" })).toEqual({ ok: false, error: "No active session." });
    expect(rpcCalls).toEqual([]);
  });

  it("opens, renders and closes embedded tools; cleans up on session switch and dispose", async () => {
    const env = makeToolHost(), { host, calls } = env;
    host.state.toolSurfaces = [{ ...HF_SURFACE }, { ...CLIP_SURFACE }];
    const opened = await host.openToolSurface("hyperframes");
    expect(opened).toMatchObject({ ok: true, embedId: "emb-1" });
    expect(calls.embedsCreate[0]).toEqual({ url: HF_SURFACE.url, title: "HyperFrames Studio" });
    expect(host.state.activeToolSurface).toBe("hyperframes");
    expect(host.state.toolEmbeds.hyperframes).toBe("emb-1");
    expect(calls.embedsPost.some(([id, payload]: any[]) => id === "emb-1" && payload.type === "oc-studio:theme")).toBe(true);

    await host.openToolSurface("makemyclip");
    expect(host.state.toolEmbeds.makemyclip).toBe("emb-2");
    expect(host.closeToolSurface("makemyclip")).toBe(true);
    expect(calls.embedsClose).toContain("emb-2");
    expect(host.state.toolEmbeds.makemyclip).toBeUndefined();

    host.ensureSession("s2", "/ws");
    expect(calls.embedsClose).toContain("emb-1");
    expect(host.state.toolEmbeds).toEqual({});
    expect(host.state.toolSurfaces).toEqual([]);
    expect(host.state.activeToolSurface).toBe("");

    host.state.sessionId = "s3";
    host.state.toolSurfaces = [{ ...HF_SURFACE }];
    await host.openToolSurface("hyperframes");
    const openedId = host.state.toolEmbeds.hyperframes;
    host.dispose();
    expect(calls.embedsClose).toContain(openedId);
    expect(calls.withdrawn).toBe(1);
  });

  it("renders Live Editors with built-ins + registry extensions and wires open/browser/selection/stop", async () => {
    const env = makeToolHost(), { host, calls, load, ui } = env;
    host.state.toolSurfaces = [{ ...HF_SURFACE }, { ...CLIP_SURFACE }];
    host.registry.registerToolSurface({ id: "third", title: "Third Party", order: 5, url: "https://third.example/live", capabilities: ["embed"] });
    host.state.toolsBarOpen = true;
    const barMod = load("modules/tools-bar.js");
    const tree = barMod.renderToolsBar({}, host, "s1", { width: 620 });
    expect(byKey(tree, "studio-tools-bar")).toBeTruthy();
    expect(findNode(tree, (n: any) => n.kind === "text" && n.props.text === "Live Editors")).toBeTruthy();
    expect(findNode(tree, (n: any) => n.kind === "text" && n.props.text === "HyperFrames Studio")).toBeTruthy();
    expect(findNode(tree, (n: any) => n.kind === "text" && n.props.text === "MakeMyClip Timeline")).toBeTruthy();
    expect(findNode(tree, (n: any) => n.kind === "text" && n.props.text === "Third Party")).toBeTruthy();
    const hfCard = byKey(tree, "tool-row-hyperframes");
    expect(hfCard.kind).toBe("col");
    expect(hfCard.props).toMatchObject({ fill: "surface-2", border: "border-weak", radius: 8, pad: 8, gap: 6 });
    const hfHead = byKey(tree, "tool-row-head-hyperframes");
    expect(hfHead.kind).toBe("row");
    const hfTitle = byKey(tree, "tool-title-hyperframes");
    expect(hfTitle.props).toMatchObject({ grow: 1, shrink: true, minW: 0 });
    expect(hfTitle.props.truncate).toBeUndefined();
    const hfActions = byKey(tree, "tool-row-actions-hyperframes");
    expect(hfActions.kind).toBe("row");
    expect(hfActions.props).toMatchObject({ wrap: true, gap: 6 });
    expect(byKey(hfActions, "tool-stop-hyperframes")).toBeTruthy();
    expect(byKey(tree, "tool-dot-hyperframes").props.fill).toBe("status-success");
    expect(byKey(tree, "tool-dot-makemyclip").props.fill).toBe("text-weak");
    expect(byKey(tree, "tool-selection-makemyclip")).toBeUndefined();
    expect(byKey(tree, "tool-selection-hyperframes")).toBeTruthy();

    await byKey(tree, "tool-open-hyperframes").props.onPress();
    expect(host.state.toolEmbeds.hyperframes).toBeTruthy();
    expect(host.state.activeToolSurface).toBe("hyperframes");
    const rendered = barMod.renderToolsBar({}, host, "s1", { width: 620 });
    expect(findNode(rendered, (n: any) => n.kind === "embed").props.embed).toBe(host.state.toolEmbeds.hyperframes);

    await byKey(tree, "tool-browser-hyperframes").props.onPress();
    expect(calls.browserOpen[0]).toMatchObject({ url: HF_SURFACE.url, sessionId: "s1" });

    await byKey(tree, "tool-selection-hyperframes").props.onPress();
    expect(calls.pills).toEqual([["tool-context-hyperframes", "Selected layer: Headline"]]);

    await byKey(tree, "tool-open-third").props.onPress();
    expect(calls.embedsCreate.some((o: any) => o.url === "https://third.example/live" && o.title === "Third Party")).toBe(true);

    await byKey(tree, "tool-stop-hyperframes").props.onPress();
    expect(calls.rpc.some((c: any[]) => c[1] === "stopToolSurface")).toBe(true);
    expect(host.state.toolSurfaces.find((s: any) => s.id === "hyperframes").status).toBe("stopped");

    const duplicate = barMod.renderToolsBar(tree, host, { width: 320 });
    expect(duplicate && duplicate.props.key).toBe("studio-tools-bar");
  });

  it("collapses Live Editors by default into one non-wrapping row with two editor pills", () => {
    const env = makeToolHost(), { host, load } = env;
    host.state.toolSurfaces = [{ ...HF_SURFACE, status: "available" }, { ...CLIP_SURFACE }];
    const barMod = load("modules/tools-bar.js");
    expect(host.state.toolsBarOpen).toBeUndefined();
    const collapsed = barMod.renderToolsBar({}, host, "s1", { width: 320 });
    const strip = byKey(collapsed, "studio-tools-bar");
    expect(strip.kind).toBe("row");
    expect(strip.props).toMatchObject({ w: "full", minW: 0, clip: true, py: 4 });
    expect(strip.props.wrap).toBeUndefined();
    expect(byKey(collapsed, "studio-tools-title")).toBeUndefined();
    expect(byKey(barMod.renderToolsBar({}, host, "s1", { width: 420 }), "studio-tools-title").props.text).toBe("Live Editors");
    expect(byKey(collapsed, "studio-tools-pills").props.wrap).toBeUndefined();
    expect(byKey(collapsed, "tool-row-hyperframes")).toBeUndefined();
    const pill = byKey(collapsed, "studio-tools-pill-hyperframes");
    expect(pill.props).toMatchObject({ h: 26, shrink: true, minW: 0, clip: true, focusable: true, role: "button", cursor: "pointer" });
    expect(byKey(collapsed, "studio-tools-pill-text-hyperframes").props).toMatchObject({ text: "HyperFrames", truncate: true });
    expect(byKey(collapsed, "studio-tools-pill-text-hyperframes-box").props).toMatchObject({ minW: 0, clip: true });
    expect(byKey(collapsed, "studio-tools-pill-text-makemyclip").props.text).toBe("MakeMyClip");
    expect(byKey(collapsed, "studio-tools-pill-dot-hyperframes").props.fill).toBe("text-weak");
    expect(byKey(collapsed, "tools-bar-toggle").props).toMatchObject({ label: "Expand", icon: "chevron-right" });
    byKey(collapsed, "tools-bar-toggle").props.onPress();
    expect(host.state.toolsBarOpen).toBe(true);
    const expanded = barMod.renderToolsBar({}, host, "s1", { width: 620 });
    expect(byKey(expanded, "tool-open-hyperframes")).toBeTruthy();
    expect(byKey(expanded, "studio-tools-head").props).toMatchObject({ justify: "between", wrap: true, minW: 0 });
    expect(byKey(expanded, "tool-row-hyperframes").props).toMatchObject({ w: "full", minW: 0, clip: true });
    expect(byKey(expanded, "tools-bar-toggle").props).toMatchObject({ label: "Collapse", icon: "chevron-down" });
  });

  it("launches from a collapsed pill in one press", async () => {
    const env = makeToolHost(), { host, load, calls } = env;
    host.state.toolSurfaces = [{ ...HF_SURFACE }, { ...CLIP_SURFACE }];
    const barMod = load("modules/tools-bar.js");
    await byKey(barMod.renderToolsBar({}, host, "s1", {}), "studio-tools-pill-hyperframes").props.onPress();
    expect(calls.embedsCreate).toHaveLength(1);
    expect(host.state.activeToolSurface).toBe("hyperframes");
    expect(findNode(barMod.renderToolsBar({}, host, "s1", {}), (n: any) => n.kind === "embed")).toBeTruthy();
  });

  it("expands for an open embed, and collapsing hides it without closing or stopping it", () => {
    const env = makeToolHost(), { host, load, calls } = env;
    host.state.toolSurfaces = [{ ...HF_SURFACE }, { ...CLIP_SURFACE }];
    host.state.toolEmbeds = { hyperframes: "emb-9" };
    host.state.activeToolSurface = "hyperframes";
    const barMod = load("modules/tools-bar.js");
    const open = barMod.renderToolsBar({}, host, "s1", { width: 620 });
    expect(findNode(open, (n: any) => n.kind === "embed").props.embed).toBe("emb-9");
    byKey(open, "tools-bar-toggle").props.onPress();
    expect(host.state.toolsBarOpen).toBe(false);
    const collapsed = barMod.renderToolsBar({}, host, "s1", { width: 620 });
    expect(findNode(collapsed, (n: any) => n.kind === "embed")).toBeUndefined();
    expect(byKey(collapsed, "studio-tools-pill-hyperframes").props).toMatchObject({ fill: "status-success-bg", border: "status-success" });
    expect(host.state.toolEmbeds).toEqual({ hyperframes: "emb-9" });
    expect(host.state.activeToolSurface).toBe("hyperframes");
    expect(calls.embedsClose).toEqual([]);
    expect(calls.rpc).toEqual([]);
    byKey(collapsed, "tools-bar-toggle").props.onPress();
    expect(findNode(barMod.renderToolsBar({}, host, "s1", {}), (n: any) => n.kind === "embed").props.embed).toBe("emb-9");
  });

  it("only expands the bar when a busy tool's collapsed pill is pressed", async () => {
    const env = makeToolHost(), { host, load, calls } = env;
    host.state.toolSurfaces = [{ ...HF_SURFACE, status: "available" }, { ...CLIP_SURFACE }];
    host.state.toolsBarOpen = false;
    host.state.toolSurfaceBusy = { makemyclip: true };
    const collapsed = load("modules/tools-bar.js").renderToolsBar({}, host, "s1", { width: 620 });
    await byKey(collapsed, "studio-tools-pill-makemyclip").props.onPress();
    expect(host.state.toolsBarOpen).toBe(true);
    expect(calls.rpc).toEqual([]);
    expect(calls.embedsCreate).toEqual([]);
  });

  it("explains a non-launchable stopped surface and never launches it", async () => {
    const env = makeToolHost(), { host, load, calls } = env;
    host.state.toolSurfaces = [{ ...HF_SURFACE, status: "stopped", url: "", launchable: false }];
    host.state.toolsBarOpen = false;
    const barMod = load("modules/tools-bar.js");
    const pill = byKey(barMod.renderToolsBar({}, host, "s1", {}), "studio-tools-pill-hyperframes");
    expect(pill.props.label).toBe("HyperFrames · No composition");
    await pill.props.onPress();
    expect(host.state.toolsBarOpen).toBe(true);
    expect(calls.rpc).toEqual([]);
    expect(calls.embedsCreate).toEqual([]);
    expect(calls.browserOpen).toEqual([]);

    const expanded = barMod.renderToolsBar({}, host, "s1", {});
    for (const key of ["tool-open-hyperframes", "tool-browser-hyperframes", "tool-selection-hyperframes"]) {
      expect(byKey(expanded, key).props.disabled).toBe(true);
    }
    expect(byKey(expanded, "tool-status-hyperframes").props).toMatchObject({ text: "No composition", variant: "subtle" });
    expect(byKey(expanded, "tool-detail-hyperframes").props).toMatchObject({
      text: "No HyperFrames composition in this workspace yet. Create a video project or ask Creative Director to build one.",
      size: 11, color: "text-weak"
    });
  });

  it("renders the server detail for an unavailable surface", () => {
    const env = makeToolHost(), { host, load } = env;
    host.state.toolSurfaces = [{ ...CLIP_SURFACE, status: "unavailable", detail: "MakeMyClip Editor CLI is not installed." }];
    host.state.toolsBarOpen = true;
    const tree = load("modules/tools-bar.js").renderToolsBar({}, host, "s1", {});
    expect(byKey(tree, "tool-detail-makemyclip").props.text).toBe("MakeMyClip Editor CLI is not installed.");
    expect(byKey(tree, "tool-status-makemyclip").props.text).toBe("Unavailable");
    expect(byKey(tree, "tool-open-makemyclip").props.disabled).toBe(true);
  });

  it("falls back to a toast with the selected layer when no composer is active", async () => {
    const env = makeToolHost({ Composer: { Active: () => false, InsertPill: () => { throw new Error("inactive"); } } });
    const { host, calls, load } = env;
    host.state.toolSurfaces = [{ ...HF_SURFACE }];
    host.state.toolsBarOpen = true;
    const tree = load("modules/tools-bar.js").renderToolsBar({}, host, "s1", {});
    await byKey(tree, "tool-selection-hyperframes").props.onPress();
    expect(calls.pills).toEqual([]);
    expect(calls.toasts.some((t: any[]) => t[0] === "info" && String(t[2]).includes("Selected layer: Headline"))).toBe(true);
  });

  it("routes external registry launch/readContext/stop hooks instead of server RPC", async () => {
    const env = makeToolHost(), { host, calls } = env;
    let launchedWith: any = null;
    host.registry.registerToolSurface({
      id: "ext-hook", title: "Ext Hook", order: 1,
      launch: (ctx: any) => { launchedWith = ctx; return "https://ext.example/live"; },
      stop: () => true,
      readContext: () => ({ ok: true, summary: "External selection" })
    });
    const launched = await host.launchToolSurface("ext-hook");
    expect(launched.ok).toBe(true);
    expect(launched.surface).toMatchObject({ id: "ext-hook", url: "https://ext.example/live", status: "running" });
    expect(launchedWith).toBe(host);
    const ctx = await host.readToolSurfaceContext("ext-hook");
    expect(ctx).toEqual({ ok: true, summary: "External selection" });
    const stopped = await host.stopToolSurface("ext-hook");
    expect(stopped).toMatchObject({ ok: true, stopped: true });
    expect(host.state.toolSurfaces.find((s: any) => s.id === "ext-hook").status).toBe("stopped");
    expect(calls.rpc).toEqual([]);
  });

  it("reports unknown tools and prefers browser fallback when embeds are unavailable", async () => {
    const env = makeToolHost({ Embeds: { Available: () => false, CreateAsync: async () => { throw new Error("no"); }, Close: () => undefined, PostMessage: () => true } });
    const { host, calls } = env;
    expect((await host.openToolSurface("missing")).ok).toBe(false);
    host.state.toolSurfaces = [{ ...HF_SURFACE }];
    const result = await host.openToolSurface("hyperframes");
    expect(result).toMatchObject({ ok: true, fallback: true });
    expect(host.state.activeToolSurface).toBe("hyperframes");
    expect(calls.embedsCreate).toEqual([]);
    expect(env.load("modules/tools-bar.js").renderToolsBar({}, host, "s1", {})).toBeTruthy();
  });
});

describe("tool Browser Tab fallback and error reporting", () => {
  it("falls back to System.OpenExternal when Browser.OpenAsync times out or the engine failed", async () => {
    vi.useFakeTimers();
    try {
      const mod = loadGui("shell/studio-registry-redact.js", { "@opencode/ui": makeUi() });
      const external: string[] = [];
      let prepares = 0, blockedOpen = 0;
      const makeHost = (browser: any) => ({
        state: { sessionId: "s1" },
        svc: (name: string) => name === "Browser" ? browser
          : name === "System" ? { OpenExternal: (url: string) => { external.push(url); return true; } } : null
      });
      const timedOutHost = makeHost({
        Available: () => true,
        Engine: () => ({ state: "starting" }),
        Prepare: () => { prepares += 1; },
        OpenAsync: () => new Promise(() => undefined)
      });
      const pending = mod.openToolInBrowserTab(timedOutHost, HF_SURFACE);
      await vi.advanceTimersByTimeAsync(3400);
      expect(external).toEqual([]);
      await vi.advanceTimersByTimeAsync(200);
      expect(await pending).toBe(true);
      expect(prepares).toBe(1);
      expect(external).toEqual([HF_SURFACE.url]);

      const failedHost = makeHost({
        Available: () => true,
        Engine: () => ({ state: "failed" }),
        Prepare: () => { prepares += 1; },
        OpenAsync: () => { blockedOpen += 1; return Promise.resolve({ Id: "tab" }); }
      });
      expect(await mod.openToolInBrowserTab(failedHost, HF_SURFACE)).toBe(true);
      expect(blockedOpen).toBe(0);
      expect(prepares).toBe(1);
      expect(external).toEqual([HF_SURFACE.url, HF_SURFACE.url]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("reports launch failures on the Studio error state when popping a surface", async () => {
    const mod = loadGui("shell/studio-registry-redact.js", { "@opencode/ui": makeUi() });
    const toasts: any[] = [];
    const host: any = {
      state: { sessionId: "s1", toolSurfaces: [{ id: "hyperframes", title: "HyperFrames Studio", status: "available" }] },
      rpc: { launchToolSurface: async () => ({ ok: false, error: "No HyperFrames composition in workspace yet" }) },
      toastError: (title: string, body: string) => { toasts.push([title, body]); },
      svc: () => null
    };
    expect(await mod.popToolSurfaceToBrowser(host, "hyperframes")).toBe(false);
    expect(host.__lastToolSurfaceError).toBe("No HyperFrames composition in workspace yet");
    expect(toasts).toEqual([["Could not open HyperFrames Studio in a browser tab", "No HyperFrames composition in workspace yet"]]);
  });
});

describe("state normalization, stale preservation and debounced RPC events", () => {
  it("normalizes workerHistory and toolSurfaces and preserves snapshots on stale RPC failure", async () => {
    const cache = new Map<string, unknown>();
    const refresh = loadGui("shell/studio-refresh.js", {}, cache);
    const helpers = loadGui("shell/rpc-helpers.js", {}, cache);
    const state = helpers.createInitialState();
    expect(state).toMatchObject({
      toolSurfaces: [], activeToolSurface: "", toolEmbeds: {}, toolSurfaceBusy: {}, workerHistory: [], stale: false
    });
    state.sessionId = "s1";
    let fail: Error | null = null;
    const rpc = {
      getState: async () => {
        if (fail) throw fail;
        return {
          effortMode: "balanced",
          workerHistory: [{ id: "w1", roleId: "copywriter", label: "Copy Bot", status: "completed", taskSummary: "Hero copy", endedAt: "2026-12-25T10:00:00Z", durationMs: 1200 }],
          toolSurfaces: [{ surfaces: undefined }, { id: "hyperframes", title: "HyperFrames Studio", status: "running", url: "http://127.0.0.1:4173", capabilities: ["embed", "selection"], projectDir: "projects/p1" }],
          assets: [{ path: "projects/p1/exports/hero.png", kind: "image" }]
        };
      },
      listAssets: async () => ({ workspaceRoot: "/ws", assets: [{ path: "projects/p1/exports/hero.png", kind: "image" }] })
    };
    const ctrl = refresh.createRefreshController({ state, rpc, svc: () => ({ Now: () => 1000 }), t: (key: string) => key, fire: () => undefined, ensureSession: () => undefined });
    await ctrl.refresh();
    expect(state.stale).toBe(false);
    expect(state.workerHistory[0]).toMatchObject({ id: "w1", label: "Copy Bot", taskSummary: "Hero copy", status: "completed", durationMs: 1200 });
    expect(state.toolSurfaces).toEqual([{ id: "hyperframes", title: "HyperFrames Studio", status: "running", url: "http://127.0.0.1:4173", capabilities: ["embed", "selection"], projectDir: "projects/p1" }]);

    const previousAssets = state.assets.slice();
    fail = new Error("rpc unavailable");
    await ctrl.refresh();
    expect(state.stale).toBe(true);
    expect(String(state.error)).toContain("rpc unavailable");
    expect(state.workerHistory).toHaveLength(1);
    expect(state.toolSurfaces).toHaveLength(1);
    expect(state.assets).toEqual(previousAssets);

    fail = null;
    await ctrl.refresh();
    expect(state.stale).toBe(false);
    expect(state.error).toBe("");
  });

  it("does not clear stale on assets-only refresh", async () => {
    const cache = new Map<string, unknown>();
    const refresh = loadGui("shell/studio-refresh.js", {}, cache);
    const helpers = loadGui("shell/rpc-helpers.js", {}, cache);
    const state = helpers.createInitialState();
    state.sessionId = "s1";
    state.stale = true;
    const rpc = {
      getState: async () => ({}),
      listAssets: async () => ({ workspaceRoot: "/ws", assets: [{ path: "assets/fresh.png", kind: "image" }] })
    };
    const ctrl = refresh.createRefreshController({ state, rpc, svc: () => ({ Now: () => 1000 }), t: (key: string) => key, fire: () => undefined, ensureSession: () => undefined });
    await ctrl.refreshAssets("s1");
    expect(state.stale).toBe(true);
    expect(state.assets).toHaveLength(1);
  });

  it("keeps loading spinners off during silent background refreshes once initial state is loaded", async () => {
    const cache = new Map<string, unknown>();
    const load = (entry: string) => loadGui(entry, { "@opencode/ui": makeUi(), "@opencode/plugin": { defineWindow: (f: any) => f } }, cache);
    const helpers = load("rpc-helpers.js");
    const state = helpers.createInitialState();
    state.sessionId = "s1";
    const loadingObserved: boolean[] = [];
    const assetsLoadingObserved: boolean[] = [];
    let listAssetsCalls = 0;
    const ctrl = load("shell/studio-refresh.js").createRefreshController({
      state,
      rpc: {
        getState: async () => ({ effortMode: "balanced", activeWorkers: [] }),
        listAssets: async () => { listAssetsCalls += 1; return { assets: [{ path: "exports/a.png", kind: "image" }] }; }
      },
      svc: (name: string) => (name === "System" ? { Now: () => 2000 } : {}),
      t: (key: string) => key,
      fire: () => {
        loadingObserved.push(Boolean(state.loading));
        assetsLoadingObserved.push(Boolean(state.assetsLoading));
      },
      ensureSession: (sid: string) => { state.sessionId = sid; }
    });
    await ctrl.refresh("s1");
    expect(state.refreshedAt).toBe(2000);
    expect(listAssetsCalls).toBe(1);

    loadingObserved.length = 0;
    assetsLoadingObserved.length = 0;
    await ctrl.refresh("s1", "", "", { silent: true, includeAssets: false });
    expect(loadingObserved.every((flag) => flag === false)).toBe(true);
    expect(assetsLoadingObserved.every((flag) => flag === false)).toBe(true);
    expect(listAssetsCalls).toBe(1);

    await ctrl.refreshAssets("s1", { silent: true });
    expect(assetsLoadingObserved.every((flag) => flag === false)).toBe(true);
    expect(listAssetsCalls).toBe(2);
  });

  it("coalesces rapid rpc.oc-studio.* events into one refresh and cancels on dispose", async () => {
    const events = makeSignal();
    let disposeSignal: any = null;
    const panel: any = { id: "studio", render: () => null, onFocus: () => undefined, onClose: () => undefined };
    let rpcCalls = 0;
    const services: any = {
      Server: {
        Connected: makeSignal(),
        OnEvent: (prefix: string) => (prefix === "rpc.oc-studio." ? events : makeSignal()),
        IsLive: () => true,
        RpcAsync: async () => { rpcCalls += 1; return { ok: true, json: { effortMode: "auto" } }; }
      },
      Sessions: { Routed: () => ({ id: "s1", directory: "/ws", serverId: "" }), RoutedChanged: makeSignal(), Get: () => null },
      I18n: { T: (key: string) => key, Changed: makeSignal() },
      Console: { Error: () => undefined },
      Toast: { Info: () => undefined, Error: () => undefined },
      System: { Now: () => 1000, OpenPath: () => true, Reveal: () => undefined },
      Audio: { Stop: () => undefined, PlayFileAsync: async () => undefined, Position: () => null, Seek: () => undefined, SetRate: () => undefined, Pause: () => undefined, Resume: () => undefined },
      Video: { Open: () => "vid-1", Release: () => undefined, State: () => null, Play: () => undefined, Pause: () => undefined, Seek: () => undefined, SetRate: () => undefined, SetMuted: () => undefined },
      Images: { LoadWorkspace: () => ({ id: 1 }), Load: () => ({ id: 2 }), Release: () => undefined, State: () => ({ status: "loaded" }) },
      Embeds: { Available: () => false, Close: () => undefined, CreateAsync: async () => null, PostMessage: () => true },
      Browser: { Available: () => false, OpenAsync: async () => null, Open: () => undefined },
      Layout: { OpenPanel: () => undefined, PanelSidebar: () => ({ opened: true, side: "start" }) },
      Menu: { OpenAsync: async () => null }, App: { Platform: "linux" },
      Workspace: { FileChanged: makeSignal(), ReadFileAsync: async () => ({ text: "" }), PickFileAsync: async () => [] },
      Contracts: { Provide: () => ({ Withdraw: () => undefined }), Use: () => { throw new Error("none"); } }
    };
    const ui = makeUi(), cache = new Map<string, unknown>();
    const load = (entry: string) => loadGui(entry, { "@opencode/ui": ui, "@opencode/plugin": { defineWindow: (f: any) => f } }, cache);
    disposeSignal = makeSignal();
    const ctx: any = {
      BindHotState: () => undefined,
      AddPanel: (spec: any) => { if (spec.id === "studio") Object.assign(panel, spec); return { Refresh: () => undefined }; },
      AddComposerPill: () => ({ Refresh: () => undefined }),
      AddSlot: () => ({ Refresh: () => undefined }),
      AddCommand: () => undefined,
      AddSettingsPage: () => undefined,
      AddMcpTool: () => undefined,
      Disposing: disposeSignal,
      CreateSignal: () => makeSignal(),
      CreateEditor: (initial: string) => fakeEditor(initial),
      GetService: (name: string) => services[name] || {}
    };
    load("init.js")(ctx);
    panel.onFocus({ sessionId: "s1", directory: "/ws" });
    await new Promise((resolve) => setTimeout(resolve, 30));
    const base = rpcCalls;
    events.emit({ type: "rpc.oc-studio.state.updated", data: { sessionID: "s1" } });
    events.emit({ type: "rpc.oc-studio.worker.updated", data: { sessionID: "s1" } });
    events.emit({ type: "rpc.oc-studio.toolSurface.updated", data: { sessionID: "s1" } });
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(rpcCalls).toBe(base);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(rpcCalls).toBeGreaterThan(base);

    const beforeWorkspaceBroadcast = rpcCalls;
    events.emit({ type: "rpc.oc-studio.toolSurface.updated", data: { sessionID: "" } });
    await new Promise((resolve) => setTimeout(resolve, 220));
    expect(rpcCalls).toBeGreaterThan(beforeWorkspaceBroadcast);
    const beforeOmitted = rpcCalls;
    events.emit({ type: "rpc.oc-studio.toolSurface.updated", data: {} });
    await new Promise((resolve) => setTimeout(resolve, 220));
    expect(rpcCalls).toBeGreaterThan(beforeOmitted);

    disposeSignal.emit();
    const afterDispose = rpcCalls;
    events.emit({ type: "rpc.oc-studio.state.updated", data: { sessionID: "s1" } });
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(rpcCalls).toBe(afterDispose);
  });
});

describe("EN/TR locale parity for tool surfaces", () => {
  it("keeps identical key sets and all tool keys translated", () => {
    const base = join(guiDir, "locales");
    const en = JSON.parse(readFileSync(join(base, "en.json"), "utf8"));
    const tr = JSON.parse(readFileSync(join(base, "tr.json"), "utf8"));
    expect(Object.keys(en).sort()).toEqual(Object.keys(tr).sort());
    const required = [
      "tools.liveEditors", "tools.openEmbedded", "tools.browserTab", "tools.openBrowserTab",
      "tools.sendSelection", "tools.reload", "tools.stop", "tools.close", "tools.embedsUnavailable",
      "tools.invalidUrl", "tools.selectionTitle", "tools.noSelection", "tools.contextFailed",
      "tools.launchFailed", "tools.stopFailed", "tools.browserFailed", "tools.unknown", "tools.staleBadge",
      "tools.surface.hyperframes", "tools.surface.makemyclip", "tools.status.running",
      "tools.status.available", "tools.status.stopped", "tools.status.unavailable",
      "tools.status.noComposition", "tools.noCompositionDetail"
    ];
    for (const key of required) {
      expect(en[key], `en.${key}`).toBeTypeOf("string");
      expect(tr[key], `tr.${key}`).toBeTypeOf("string");
      expect(en[key]).not.toBe("");
      expect(tr[key]).not.toBe("");
    }
  });

  it("preserves launchable: false through normalizeToolSurface/applyServerState into Live Editors UI", () => {
    const env = makeToolHost(), { host, load } = env;
    const stateMod = load("shell/studio-state.js");
    const barMod = load("modules/tools-bar.js");
    const normalized = stateMod.normalizeToolSurface({
      id: "hyperframes",
      title: "HyperFrames Studio",
      status: "stopped",
      launchable: false,
      detail: "No HyperFrames composition in this workspace yet (needs hyperframes.json or index.html with data-composition-id).",
    });
    expect(normalized.launchable).toBe(false);
    host.state.toolSurfaces = [normalized];
    host.state.toolsBarOpen = true;
    const tree = barMod.renderToolsBar({}, host, "s1", { width: 520 });
    expect(byKey(tree, "tool-open-hyperframes").props.disabled).toBe(true);
    expect(byKey(tree, "tool-browser-hyperframes").props.disabled).toBe(true);
    expect(byKey(tree, "tool-status-hyperframes").props.text).toBe("No composition");
    expect(byKey(tree, "tool-detail-hyperframes").props.text).toContain("No HyperFrames composition");
  });
});
