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

function makeSignal(): any {
  const listeners: Array<(...args: any[]) => any> = [];
  return {
    Version: () => 0, Fire: () => { for (const fn of listeners) fn(); },
    Connect: (fn: any) => { listeners.push(fn); return { Disconnect: () => { const i = listeners.indexOf(fn); if (i >= 0) listeners.splice(i, 1); } }; },
    emit: (...args: any[]) => { for (const fn of listeners.slice()) fn(...args); }
  };
}

const fakeEditor = (initial = ""): any => {
  let text = initial;
  return { Text: () => text, SetText: (v: unknown) => { text = String(v || ""); }, Version: () => 0 };
};

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function makeStudioEnv() {
  const ui = makeUi(), cache = new Map<string, unknown>();
  const calls: any = { rpc: [], embedsClose: [], embedsCreate: 0, audioPause: 0, audioStop: 0, videoOpen: 0, videoRelease: 0 };
  const services: any = {
    Server: {
      Connected: makeSignal(), OnEvent: () => makeSignal(), IsLive: () => true,
      RpcAsync: async () => ({ ok: true, json: { output: {} } })
    },
    Sessions: { Routed: () => null, RoutedChanged: makeSignal(), Get: () => null },
    I18n: { T: (key: string) => key, Changed: makeSignal() },
    Console: { Error: () => undefined },
    Toast: { Info: () => undefined, Error: () => undefined },
    System: { Now: () => 1000, OpenPath: () => true, Reveal: () => undefined, ClipboardImageAsync: async () => ({ image: {}, width: 1, height: 1 }) },
    Audio: {
      Stop: () => { calls.audioStop += 1; }, PlayFileAsync: () => new Promise<void>(() => undefined),
      Position: () => ({ time: 1, duration: 10, rate: 1 }), Seek: () => undefined, SetRate: () => undefined,
      Pause: () => { calls.audioPause += 1; }, Resume: () => undefined
    },
    Video: {
      Open: (path: string) => { calls.videoOpen += 1; return "vid-for-" + path; },
      Release: () => { calls.videoRelease += 1; }, State: () => ({ playing: true, muted: false, time: 1, duration: 5, rate: 1 }),
      Play: () => undefined, Pause: () => undefined, Seek: () => undefined, SetRate: () => undefined, SetMuted: () => undefined
    },
    Images: { LoadWorkspace: (path: string) => ({ id: "img-" + path }), Load: () => ({ id: 2 }), Release: () => undefined, State: () => ({ status: "loaded" }) },
    Embeds: {
      Available: () => true,
      CreateAsync: async () => { calls.embedsCreate += 1; return "emb-" + calls.embedsCreate; },
      Close: (id: string) => calls.embedsClose.push(id), PostMessage: () => true
    },
    Theme: { IsDark: () => true, Resolve: (token: string) => "#" + token, Changed: makeSignal() },
    Browser: { Available: () => false, OpenAsync: async () => null, Open: () => undefined },
    Layout: { OpenPanel: () => undefined, PanelSidebar: () => ({ opened: true, side: "start" }) },
    Menu: { OpenAsync: async () => null }, App: { Platform: "darwin" }, Tabs: { Open: () => "tab-1" },
    Workspace: { FileChanged: makeSignal(), ReadFileAsync: async () => ({ text: "" }), PickFileAsync: async () => [] },
    Contracts: { Provide: () => ({ Withdraw: () => undefined }), Use: () => { throw new Error("none"); } }
  };
  const ctx = {
    CreateSignal: () => makeSignal(), CreateEditor: (initial: string) => fakeEditor(initial),
    GetService: (name: string) => services[name] || {}
  };
  const load = (entry: string) => loadGui(entry, { "@opencode/ui": ui, "@opencode/plugin": { defineWindow: (f: any) => f } }, cache);
  const host = load("studio-host.js").createHost(ctx);
  return { host, services, calls, ui, load, cache };
}

describe("GUI audit fixes — audio, refresh, and session identity", () => {
  it("keeps audio polling out of render and pauses/clears it off the Preview tab", async () => {
    const ui = makeUi(), cache = new Map<string, unknown>();
    const load = (entry: string) => loadGui(entry, { "@opencode/ui": ui }, cache);
    const state: any = {
      sessionId: "s1", tab: "preview", audioPlaying: true, audioPath: "audio/cue.mp3",
      audioTimer: null, audioPaused: false
    };
    const media = load("modules/previewers-media.js");
    let fires = 0;
    const renderHost: any = {
      state, t: (key: string) => key, fire: () => { fires += 1; },
      svc: (name: string) => name === "App" ? { Platform: "darwin" }
        : name === "Audio" ? { Position: () => ({ time: 1, duration: 4, rate: 1 }), Pause: () => undefined, Resume: () => undefined, Stop: () => undefined } : {}
    };
    media.renderAudioPreview({ path: "audio/cue.mp3", kind: "audio" }, renderHost, {}, "s1");
    expect(state.audioTimer).toBeNull();
    expect(fires).toBe(0);

    let finishPlay: () => void = () => undefined;
    let paused = 0;
    const pendingPlay = new Promise<void>((resolve) => { finishPlay = resolve; });
    const actionsState: any = { sessionId: "s1", tab: "preview" };
    const actions = load("shell/media-actions.js").createMediaActions({
      svc: (name: string) => name === "App" ? { Platform: "darwin" }
        : name === "Audio" ? { Stop: () => undefined, PlayFileAsync: () => pendingPlay, Pause: () => { paused += 1; }, Resume: () => undefined } : {},
      t: (key: string) => key, state: actionsState, editors: {}, fire: () => undefined, rpc: {},
      ensureSession: () => undefined, setPreviewPath: () => undefined,
      toastInfo: () => undefined, toastError: () => undefined
    });
    void actions.playAudioFile("audio/cue.mp3");
    expect(actionsState.audioTimer).not.toBeNull();
    actionsState.tab = "compare";
    await wait(280);
    expect(paused).toBeGreaterThan(0);
    expect(actionsState.audioTimer).toBeNull();
    expect(actionsState.audioPaused).toBe(true);
    finishPlay();
    await Promise.resolve();

    const env = makeStudioEnv();
    env.host.state.sessionId = "s1";
    env.host.state.tab = "preview";
    void env.host.playAudioFile("audio/cue.mp3");
    expect(env.host.state.audioTimer).not.toBeNull();
    const panel = env.load("shell/studio-panel.js");
    const tree = panel.renderStudioPanel({}, env.host, { sessionId: "s1", directory: "", width: 620, height: 420, locale: "en" });
    findKey(tree, "studio-tabs").props.onChange({ value: "compare" });
    expect(env.calls.audioPause).toBeGreaterThan(0);
    expect(env.host.state.audioPaused).toBe(true);
    expect(env.host.state.audioTimer).toBeNull();
  });

  it("coalesces trailing refreshes and discards stale workspace responses", async () => {
    const cache = new Map<string, unknown>();
    const refresh = loadGui("shell/studio-refresh.js", {}, cache);
    const helpers = loadGui("shell/rpc-helpers.js", {}, cache);
    const state = helpers.createInitialState();
    state.sessionId = "s1";
    state.sessionDirectory = "/ws1";
    state.sessionServer = "srv1";
    const pending: Array<{ resolve: (value: any) => void }> = [];
    let rpcCalls = 0;
    const rpc = {
      getState: () => {
        rpcCalls += 1;
        return new Promise((resolve) => pending.push({ resolve }));
      },
      listAssets: async () => ({ workspaceRoot: "/ws1", assets: [] })
    };
    let ctrl: any = null;
    const ensureSession = (sid: string, directory?: string, serverId?: string) => {
      const nextDir = directory ? String(directory) : (sid === state.sessionId ? state.sessionDirectory : "");
      const nextSrv = serverId ? String(serverId) : (sid === state.sessionId ? state.sessionServer : "");
      if (sid !== state.sessionId || nextDir !== state.sessionDirectory || nextSrv !== state.sessionServer) {
        state.sessionId = sid;
        state.sessionDirectory = nextDir;
        state.sessionServer = nextSrv;
        ctrl.reset();
      }
    };
    ctrl = refresh.createRefreshController({
      state, rpc, svc: () => ({ Now: () => 1000 }), t: (key: string) => key, fire: () => undefined, ensureSession
    });
    const first = ctrl.refresh("s1", "/ws1", "srv1");
    await Promise.resolve();
    expect(rpcCalls).toBe(1);
    const trailing = ctrl.refresh("s1", "/ws1", "srv1");
    pending[0].resolve({ effortMode: "first" });
    await wait(0);
    expect(rpcCalls).toBe(2);
    pending[1].resolve({ effortMode: "second" });
    await Promise.all([first, trailing]);
    expect(state.effortMode).toBe("second");

    // Session/workspace switch while a response is in flight must discard the old payload.
    const stalePromise = ctrl.refresh("s1", "/ws2", "srv1");
    await Promise.resolve();
    expect(rpcCalls).toBe(3);
    const switched = ctrl.refresh("s1", "/ws3", "srv1");
    pending[2].resolve({ effortMode: "stale-workspace" });
    await wait(0);
    expect(rpcCalls).toBe(4);
    pending[3].resolve({ effortMode: "fresh-workspace" });
    await Promise.all([stalePromise, switched]);
    expect(state.effortMode).toBe("fresh-workspace");
    expect(state.sessionDirectory).toBe("/ws3");
  });

  it("resets on workspace/server changes and namespaces image/text caches by workspace", async () => {
    const cache = new Map<string, unknown>();
    const mediaCache = loadGui("shell/media-cache.js", {}, cache);
    const opened: string[] = [];
    const svc = () => ({
      LoadWorkspace: (path: string) => { opened.push(path); return { id: opened.length, path }; },
      Load: (path: string) => ({ id: "l-" + path, path }),
      Release: () => undefined, State: () => ({ status: "loaded" })
    });
    const first = mediaCache.imageFor(svc, "assets/a.png", "full", "/ws-one");
    const second = mediaCache.imageFor(svc, "assets/a.png", "full", "/ws-two");
    expect(first).not.toBe(second);
    expect(opened).toEqual(["assets/a.png", "assets/a.png"]);
    mediaCache.releaseAll(svc);

    const env = makeStudioEnv();
    env.host.state.sessionId = "s1";
    env.host.state.sessionDirectory = "/ws-one";
    env.host.state.sessionServer = "srv-one";
    env.host.state.assets = [{ path: "assets/a.png", kind: "image" }];
    env.host.ensureSession("s1", "/ws-two", "srv-one");
    expect(env.host.state.sessionDirectory).toBe("/ws-two");
    expect(env.host.state.assets).toEqual([]);
    env.host.ensureSession("s1", "/ws-two", "srv-two");
    expect(env.host.state.sessionServer).toBe("srv-two");

    const state: any = loadGui("rpc-helpers.js", {}, cache).createInitialState();
    state.sessionId = "s1";
    state.workspaceRoot = "/ws-one";
    const actions = loadGui("shell/media-actions.js", {}, cache).createMediaActions({
      svc: (name: string) => name === "Workspace" ? { ReadFileAsync: async () => ({ text: "hello" }) } : {},
      t: (key: string) => key, state, editors: {}, fire: () => undefined, rpc: {},
      ensureSession: () => undefined, setPreviewPath: () => undefined,
      toastInfo: () => undefined, toastError: () => undefined
    });
    await actions.readTextPreview("notes/a.txt");
    expect(Object.keys(state.textPreviews)).toEqual(["/ws-one::notes/a.txt"]);
  });
});

describe("GUI audit fixes — preview paths, video inspect, embeds, and safe zones", () => {
  it("routes quick picks, brief opening and clipboard paste through setPreviewPath", async () => {
    const ui = makeUi(), cache = new Map<string, unknown>();
    const load = (entry: string) => loadGui(entry, { "@opencode/ui": ui }, cache);
    const applied: string[] = [];
    const state: any = {
      sessionId: "s1", workspaceRoot: "/ws",
      assets: [{ path: "assets/a.png", kind: "image", label: "A" }],
      projects: [{ id: "p1", path: "projects/p1", hasBrief: true, assetCount: 1 }],
      activeProject: "all"
    };
    const host: any = {
      state, t: (key: string) => key, fire: () => undefined,
      setPreviewPath: (path: string) => { applied.push(path); state.previewPath = path; },
      thumbFor: () => ({ id: "thumb", path: "assets/a.png" })
    };
    const picks = load("modules/preview-quick-picks.js").renderQuickPickGallery(host, "s1", state);
    await findKey(picks, "preview-quick-pick-0").props.onPress();
    state.activeProject = "p1";
    const bar = load("shell/project-scope.js").renderProjectBar(host, state, "s1", "/ws", { width: 700 });
    await findKey(bar, "studio-project-open-brief").props.onPress();
    expect(applied).toEqual(["assets/a.png", "projects/p1/brief.md"]);

    let pasteApplied = "";
    const actionsState: any = { sessionId: "s1", workspaceRoot: "/ws", tab: "preview", previewPath: "assets/old.png" };
    const actions = loadGui("shell/media-actions.js", {}, cache).createMediaActions({
      svc: (name: string) => name === "System" ? { ClipboardImageAsync: async () => ({ image: { id: 1 }, width: 1, height: 1 }) }
        : name === "Images" ? { Release: () => undefined } : name === "Layout" ? { OpenPanel: () => undefined } : {},
      t: (key: string) => key, state: actionsState, editors: {}, fire: () => undefined, rpc: {},
      ensureSession: () => undefined, setPreviewPath: (path: string) => { pasteApplied = path; actionsState.previewPath = path; },
      toastInfo: () => undefined, toastError: () => undefined
    });
    await actions.pasteClipboardImage("s1");
    expect(pasteApplied).toBe("");
    expect(actionsState.previewPath).toBe("");
  });

  it("allocates video handles for Inspect targets and activates playback controls", async () => {
    const env = makeStudioEnv();
    env.host.state.sessionId = "s1";
    env.host.openInspect({ kind: "asset", path: "clips/demo.mp4" });
    expect(env.host.state.videoId).toBe("vid-for-clips/demo.mp4");
    const media = env.load("modules/previewers-media.js");
    const tree = media.renderVideoPreview({ path: "clips/demo.mp4", kind: "video" }, env.host, {}, "s1");
    expect(findKey(tree, "video-play").props.disabled).toBe(false);

    const ui = makeUi(), cache = new Map<string, unknown>();
    const mediaLazy = loadGui("modules/previewers-media.js", { "@opencode/ui": ui }, cache);
    const state: any = { sessionId: "s1", workspaceRoot: "/ws", videoId: null, videoSrc: "" };
    const lazyHost: any = {
      state, t: (key: string) => key, fire: () => undefined,
      ensureVideo: (path: string) => { state.videoId = "vid-lazy"; state.videoSrc = path; return "vid-lazy"; }
    };
    mediaLazy.renderVideoPreview({ path: "clips/lazy.mp4", kind: "video" }, lazyHost, {}, "s1");
    expect(state.videoId).toBeNull();
    await wait(0);
    expect(state.videoId).toBe("vid-lazy");
    const rerendered = mediaLazy.renderVideoPreview({ path: "clips/lazy.mp4", kind: "video" }, lazyHost, {}, "s1");
    expect(findKey(rerendered, "video-play").props.disabled).toBe(false);
  });

  it("validates embed URLs and reconciles changed URLs/project switches", async () => {
    const ui = makeUi(), cache = new Map<string, unknown>();
    const media = loadGui("modules/previewers-media.js", { "@opencode/ui": ui }, cache);
    const state: any = { sessionId: "s1", embedId: "emb-1", embedUrl: "https://example.com/a" };
    const host: any = { state, t: (key: string) => key, fire: () => undefined, svc: () => ({}) };
    const mismatched = media.renderWebPreview({ path: "https://example.com/b", kind: "web" }, host, {}, "s1");
    expect(findNode(mismatched, (n: any) => n.kind === "embed")).toBeUndefined();
    const matched = media.renderWebPreview({ path: "https://example.com/a", kind: "web" }, host, {}, "s1");
    expect(findNode(matched, (n: any) => n.kind === "embed")).toBeTruthy();

    const env = makeStudioEnv();
    env.host.state.sessionId = "s1";
    env.host.state.sessionDirectory = "/ws";
    env.host.state.sessionServer = "srv";
    const oldSurface = { id: "hyperframes", title: "HyperFrames", status: "running", url: "http://127.0.0.1:4173", capabilities: ["embed"] };
    env.host.state.toolSurfaces = [oldSurface];
    expect(await env.host.openToolSurface("hyperframes")).toMatchObject({ ok: true });
    expect(env.host.state.toolEmbeds.hyperframes).toBe("emb-1");
    env.services.Server.RpcAsync = async (_id: string, method: string) => {
      if (method === "getState") return { ok: true, json: { output: { toolSurfaces: [{ ...oldSurface, url: "http://127.0.0.1:5000" }] } } };
      if (method === "listAssets") return { ok: true, json: { output: { workspaceRoot: "/ws", assets: [] } } };
      return { ok: true, json: { output: {} } };
    };
    await env.host.refresh("s1", "/ws", "srv");
    expect(env.calls.embedsClose).toContain("emb-1");
    expect(env.host.state.toolEmbeds).toEqual({});
    expect(env.host.state.activeToolSurface).toBe("");

    env.services.Server.RpcAsync = async (_id: string, method: string) => {
      if (method === "getState") return { ok: true, json: { output: { toolSurfaces: [{ ...oldSurface, url: "http://127.0.0.1:5001" }] } } };
      if (method === "listAssets") return { ok: true, json: { output: { workspaceRoot: "/ws", assets: [] } } };
      return { ok: true, json: { output: {} } };
    };
    await env.host.refresh("s1", "/ws", "srv");
    expect(await env.host.openToolSurface("hyperframes")).toMatchObject({ ok: true });
    const openedId = env.host.state.toolEmbeds.hyperframes;
    env.host.setActiveProject("p2", "s1", "/ws");
    expect(env.calls.embedsClose).toContain(openedId);
    expect(env.host.state.toolEmbeds).toEqual({});
  });

  it("schedules lazy safe-zone overlay allocation outside render on resize/reopen", async () => {
    const env = makeStudioEnv();
    env.host.state.sessionId = "s1";
    env.host.state.compareA = "assets/before.png";
    env.host.state.compareB = "assets/after.png";
    env.host.state.compareSafeZone = "4:5";
    env.host.state.compareZoom = "fit";
    const svgs: string[] = [];
    env.services.Images = {
      FromSvg: (svg: string) => { svgs.push(svg); return { id: "svg-" + svgs.length }; },
      LoadWorkspace: (path: string) => ({ id: "img-" + path }), Load: () => ({ id: 2 }),
      Release: () => undefined, State: () => ({ status: "loaded" })
    };
    const curtain = env.load("modules/compare-curtain.js");
    curtain.renderCurtainCompare({}, env.host, "s1", { width: 500, height: 500 });
    expect(svgs).toHaveLength(0);
    await wait(0);
    expect(svgs).toHaveLength(1);
    curtain.renderCurtainCompare({}, env.host, "s1", { width: 501, height: 500 });
    expect(svgs).toHaveLength(1);
    await wait(0);
    expect(svgs).toHaveLength(2);
  });
});

describe("GUI architect review fixes — RPC options and browser embed race", () => {
  it("returns undefined when an explicit different session misses Sessions.Get", () => {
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
    const state: any = { sessionId: "s1", tab: "preview", embedId: null, embedUrl: "" };
    const pending: Array<{ url: string; resolve: (id: string) => void }> = [];
    const closed: string[] = [];
    const actions = loadGui("shell/media-actions.js").createMediaActions({
      svc: (name: string) => name === "Embeds" ? {
        Available: () => true,
        CreateAsync: (input: any) => new Promise<string>((resolve) => pending.push({ url: input.url, resolve })),
        Close: (id: string) => closed.push(id)
      } : name === "Browser" ? { Available: () => false, OpenAsync: async () => null }
        : name === "Contracts" ? { Use: () => { throw new Error("none"); } } : {},
      t: (key: string) => key, state, editors: {}, fire: () => undefined, rpc: {},
      ensureSession: () => undefined, setPreviewPath: () => undefined,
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
    const mismatch = actions.openInBrowser("https://example.com/other", "s2");
    await wait(0);
    pending[2].resolve("emb-mismatch");
    expect(await mismatch).toBe(false);
    expect(closed).toContain("emb-mismatch");
    expect(state.embedId).toBe("emb-newer");
  });
});

