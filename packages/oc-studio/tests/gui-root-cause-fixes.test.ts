import { readFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";

const guiDir = join(dirname(fileURLToPath(import.meta.url)), "..", "gui-experimental");
function loadGui(entry: string, overrides: Record<string, unknown>, cache: Map<string, any>, fromDir: string = guiDir): any {
  const resolved = isAbsolute(entry) ? entry : resolve(fromDir, entry);
  if (cache.has(resolved)) return cache.get(resolved);
  const mod = { exports: {} as any };
  runInNewContext(readFileSync(resolved, "utf8"), {
    module: mod, exports: mod.exports, console, setTimeout, clearTimeout,
    require: (id: string) => {
      if (Object.prototype.hasOwnProperty.call(overrides, id)) return overrides[id];
      if (id.startsWith("./") || id.startsWith("../")) return loadGui(id, overrides, cache, dirname(resolved));
      throw new Error(`Unexpected GUI require: ${id}`);
    },
  }, { filename: resolved });
  cache.set(resolved, mod.exports);
  return mod.exports;
}
function makeUi(): any {
  const node = (kind: string) => (props: any, children?: any) => ({ kind, props: props || {}, children: children || [] });
  const ui: any = {
    text: (text: any, props?: any) => ({ kind: "text", props: { ...(props || {}), text }, children: [] }),
    icon: (name: any, props?: any) => ({ kind: "icon", props: { ...(props || {}), name }, children: [] }),
    hex: (value: any) => ({ color: String(value) }),
  };
  for (const kind of ["badge", "row", "col", "button", "segmented", "divider", "field", "splitPane", "tabs", "loader", "image", "video", "embed", "dropZone", "box", "frame", "dragItem", "panelSidebar", "virtualList", "slider", "openInButton", "settingsRow", "markdown", "code"]) ui[kind] = node(kind);
  return ui;
}
const findKey = (root: any, key: string): any => {
  if (!root || typeof root !== "object") return undefined;
  if (Array.isArray(root)) return root.map((entry) => findKey(entry, key)).find(Boolean);
  return root.props?.key === key ? root : findKey(root.children, key);
};
const fakeEditor = (): any => { let text = ""; return { Text: () => text, SetText: (value: unknown) => { text = String(value || ""); }, Version: () => 0 }; };
const signal = (): any => ({ Version: () => 0, Fire: () => undefined, Connect: () => ({ Disconnect: () => undefined }) });
function makeEnv(services: Record<string, any> = {}) {
  const cache = new Map<string, any>();
  const load = (entry: string) => loadGui(entry, { "@opencode/ui": makeUi(), "@opencode/plugin": { defineWindow: (factory: any) => factory } }, cache);
  const svc = (name: string) => services[name] || {};
  const host = load("shell/studio-host.js").createHost({ CreateSignal: signal, CreateEditor: fakeEditor, GetService: svc });
  return { host, load, svc };
}
const flush = () => new Promise((done) => setTimeout(done, 0));

describe("registry tool embeds across server refresh", () => {
  const external = { id: "figma", title: "Figma", status: "running", url: "https://figma.example/editor" };
  const apply = (surfaces: any[], definitions: any[]) => {
    const env = makeEnv(), released: any[] = [];
    const mod = env.load("shell/studio-state.js");
    const state: any = { sessionId: "s1", toolSurfaces: surfaces, toolEmbeds: { figma: "emb-1" }, toolEmbedMeta: { figma: { url: external.url } }, activeToolSurface: "figma" };
    mod.applyServerState(state, { toolSurfaces: [] }, 1, (key: string) => key, { registrySurfaces: () => definitions, releaseToolEmbeds: (rows: any[]) => released.push(...rows) });
    return { state, released };
  };

  it("keeps embeds of registered surfaces the server never lists", () => {
    for (const surfaces of [[external], []]) {
      const { state, released } = apply(surfaces, [{ id: "figma", title: "Figma", url: external.url }]);
      expect(state.toolEmbeds).toEqual({ figma: "emb-1" });
      expect(released).toEqual([]);
    }
  });

  it("still releases embeds once the surface is unregistered", () => {
    const { state, released } = apply([external], []);
    expect(state.toolEmbeds).toEqual({});
    expect(released).toEqual([{ id: "figma", embedId: "emb-1" }]);
  });
});

describe("browser-fallback embed lifecycle", () => {
  it("shows the fallback embed for its URL and closes it when the preview moves on", async () => {
    const closed: string[] = [];
    const env = makeEnv({
      Embeds: { Available: () => true, CreateAsync: async () => "emb-web", Close: (id: string) => closed.push(id) },
      Browser: { Available: () => false }, Contracts: { Use: () => { throw new Error("none"); } }, System: { Now: () => 1 },
    });
    const { host } = env;
    host.state.sessionId = "s1";
    for (const url of ["https://example.com/page", "https://example.com/hero.png"]) {
      expect(await host.openInBrowser(url, "s1")).toBe(true);
      expect(host.state.previewPath).toBe(url);
      const tree = env.load("modules/preview-module.js").renderPreview({}, host, "s1");
      expect(findKey(tree, "preview-embed")?.props.embed).toBe("emb-web");
    }
    host.setPreviewPath("assets/next.png");
    expect(closed).toContain("emb-web");
    expect(host.state).toMatchObject({ embedId: null, embedUrl: "" });
  });
});

describe("text preview and inspect path confinement", () => {
  const setup = () => {
    const reads: string[] = [], videos: string[] = [];
    const env = makeEnv({
      Workspace: { ReadFileAsync: async (path: string) => { reads.push(path); return { text: "body" }; } },
      Video: { Open: (path: string) => { videos.push(path); return "vid"; }, Release: () => undefined },
      Audio: { Stop: () => undefined },
    });
    Object.assign(env.host.state, { sessionId: "s1", workspaceRoot: "/ws", assets: [{ path: "notes/a.txt" }, { path: "clips/a.mp4" }, { path: ".opencode/opencode.json" }] });
    const registry = env.load("shell/studio-registry.js");
    return { env, reads, videos, api: registry.createPublicContract(env.host, env.host.registry), ctx: registry.createCuratedContext(env.host, false) };
  };
  const refused = [".opencode/opencode.json", ".env.json", "notes/.git/config.txt", "C:secret.json", "../secret.json", "/etc/passwd.txt", "\\\\server\\share\\a.txt", "file:///etc/a.txt"];

  it("never reads hidden, drive-relative or outside-workspace files", async () => {
    const { env, reads, ctx } = setup();
    for (const path of refused) {
      expect(await env.host.readTextPreview(path)).toMatchObject({ status: "error", ok: false });
      expect(await ctx.readTextPreview(path)).toMatchObject({ status: "error", ok: false });
    }
    expect(reads).toEqual([]);
    expect(await env.host.readTextPreview("/ws/notes/a.txt")).toMatchObject({ status: "loaded" });
  });

  it("limits extension reads to listed assets and active selections", async () => {
    const { env, reads, ctx } = setup();
    expect(await ctx.readTextPreview("notes/unlisted.txt")).toMatchObject({ ok: false });
    expect(await ctx.readTextPreview("/ws/notes/a.txt")).toMatchObject({ ok: false });
    expect(reads).toEqual([]);
    expect(await ctx.readTextPreview("notes/a.txt")).toMatchObject({ ok: true });
    env.host.state.previewPath = "/ws/notes/brief.md";
    expect(await ctx.readTextPreview("notes/brief.md")).toMatchObject({ ok: true });
  });

  it("refuses external openInspect targets before storing them or opening video", () => {
    const { env, videos, api } = setup();
    const hostile = ["/etc/passwd", "/tmp/x.mp4", "C:secret.mp4", "../x.mp4", ".cache/x.mp4", "asset:/tmp/x.mp4", "unlisted.mp4",
      { kind: "asset", path: "/tmp/x.mp4" }, { kind: "asset", path: ["/tmp/x.mp4"] }, { instance: "asset:/etc/passwd" }, { key: "x:asset:/etc/passwd" },
      { kind: "worker", workerId: "w1", path: "/tmp/x.mp4" }];
    for (const target of hostile) expect(api.openInspect(target)).toBeNull();
    expect(env.host.state).toMatchObject({ inspectOpen: false, inspectTarget: null, selectedAssetPath: "" });
    expect(videos).toEqual([]);
    expect(api.openInspect("clips/a.mp4")).toMatchObject({ path: "clips/a.mp4" });
    expect(api.openInspect({ kind: "worker", workerId: "w1" })).toMatchObject({ workerId: "w1" });
    expect(videos).toEqual(["clips/a.mp4"]);
  });

  it("applies the same path rules to the host openInspect", () => {
    const { env, videos } = setup();
    for (const path of ["/etc/passwd", "/tmp/x.mp4", "C:secret.mp4", "../x.mp4", ".cache/x.mp4"]) expect(env.host.openInspect(path)).toBeNull();
    expect(env.host.state.inspectTarget).toBeNull();
    expect(videos).toEqual([]);
    expect(env.host.openInspect({ kind: "asset", path: "/ws/clips/a.mp4" })).toMatchObject({ path: "/ws/clips/a.mp4" });
  });
});

describe("browser-fallback embed URL guard", () => {
  it("creates no embed for plain remote http or userinfo URLs", async () => {
    const created: string[] = [];
    const env = makeEnv({
      Embeds: { Available: () => true, CreateAsync: async ({ url }: { url: string }) => { created.push(url); return "emb"; }, Close: () => undefined },
      Browser: { Available: () => false }, Contracts: { Use: () => { throw new Error("none"); } }, Audio: { Stop: () => undefined },
    });
    env.host.state.sessionId = "s1";
    for (const url of ["http://example.com", "https://user@example.com/", "http://localhost/"]) expect(await env.host.openInBrowser(url, "s1")).toBe(false);
    expect(created).toEqual([]);
    expect(await env.host.openInBrowser("http://localhost:4173/", "s1")).toBe(true);
    expect(created).toEqual(["http://localhost:4173/"]);
  });
});

describe("assets grid virtualList cache", () => {
  it("changes version and row keys when a same-sized filter swaps the visible assets", () => {
    const env = makeEnv();
    env.host.state.assetShowAll = true;
    env.host.state.assetView = "grid";
    const assets = env.load("modules/assets-module.js");
    const render = (prefix: string) => {
      env.host.state.assets = Array.from({ length: 30 }, (_, index) => ({ path: `assets/${prefix}-${index}.png`, kind: "image" }));
      return findKey(assets.renderAssets({}, env.host, "s1", { width: 700, isWide: true }), "assets-grid-vlist").props;
    };
    const first = render("a"), second = render("b");
    expect(second.version).not.toBe(first.version);
    expect(first.rowKey(0)).toBe("assets/a-0.png");
    expect(second.rowKey(0)).toBe("assets/b-0.png");
  });
});

describe("video ensure retry guard", () => {
  it("retries a failed open on the next render and clears guards on session reset", async () => {
    let opens = 0;
    const env = makeEnv({ Video: { Open: () => { opens += 1; throw new Error("busy"); }, Release: () => undefined, State: () => null }, Audio: { Stop: () => undefined } });
    env.host.ensureSession("s1", "/ws");
    const previewers = env.load("modules/previewers-media.js");
    const render = () => previewers.renderVideoPreview({ path: "clips/a.mp4", kind: "video" }, env.host, {}, "s1");
    render(); await flush();
    render(); await flush();
    expect(opens).toBe(2);
    env.host.__videoEnsureAttempted.stuck = true;
    env.host.__inspectVideoEnsure = { stuck: true };
    env.host.ensureSession("s2", "/ws");
    expect(env.host.__videoEnsureAttempted).toEqual({});
    expect(env.host.__inspectVideoEnsure).toEqual({});
  });
});

describe("audio clock polling", () => {
  it("redraws only when the displayed second changes", async () => {
    let time = 4.1, fires = 0;
    const env = makeEnv();
    const state: any = { sessionId: "s1" };
    const actions = env.load("shell/media-actions.js").createMediaActions({
      svc: (name: string) => name === "App" ? { Platform: "darwin" } : { Stop: () => undefined, PlayFileAsync: () => new Promise(() => undefined), Position: () => ({ time: (time += 0.01), duration: 60, rate: 1 }) },
      t: (key: string) => key, state, rpc: {}, fire: () => { fires += 1; }, editors: {}, ensureSession: () => undefined, setPreviewPath: () => undefined,
    });
    void actions.playAudioFile("audio/cue.mp3");
    const started = fires;
    await new Promise((done) => setTimeout(done, 850));
    actions.stopAudio();
    expect(fires - started).toBeLessThanOrEqual(2);
  });
});

describe("curtain compare state", () => {
  it("starts from shared defaults and resets them with the session", () => {
    const env = makeEnv(), { state } = env.host;
    const defaults = { compareMode: "split", compareCurtainRatio: 0.5, compareZoom: "fit", compareSafeZone: "off" };
    expect(state).toMatchObject(defaults);
    env.host.ensureSession("s1", "/ws");
    Object.assign(state, { compareMode: "curtain", compareCurtainRatio: 0.9, compareZoom: "100", compareSafeZone: "9:16" });
    env.host.ensureSession("s2", "/ws");
    expect(state).toMatchObject(defaults);
  });

  it("paints safe-zone guides with the resolved accent theme token", async () => {
    const env = makeEnv(), asked: string[] = [];
    const curtain = env.load("modules/compare-curtain.js");
    expect(curtain.buildSafeZoneSvg("9:16", 360, 640, "#123456")).toContain('stroke="#123456"');
    expect(readFileSync(join(guiDir, "modules", "compare-curtain.js"), "utf8")).not.toContain("#38bdf8");
    const svgs: string[] = [];
    const services: Record<string, any> = {
      Theme: { Resolve: (token: string) => { asked.push(token); return "#abcdef"; } },
      Images: { FromSvg: (svg: string) => { svgs.push(svg); return { id: 1 }; }, Release: () => undefined, State: () => ({ status: "loaded" }) },
    };
    env.host.svc = (name: string) => services[name] || {};
    Object.assign(env.host.state, { sessionId: "s1", compareA: "a.png", compareB: "b.png", compareSafeZone: "9:16" });
    env.host.thumbFor = env.host.progressiveImage = (path: string) => ({ id: path, path });
    curtain.renderCurtainCompare({}, env.host, "s1", { width: 400 });
    await flush();
    expect(asked).toContain("accent");
    expect(svgs[0]).toContain('stroke="#abcdef"');
  });
});

describe("taskgraph zoom reachability", () => {
  it("reserves a scaled, horizontally scrollable area when zoomed in", () => {
    const env = makeEnv();
    Object.assign(env.host.state, { sessionId: "s1", teamGraphZoom: 1.5, workerDetails: [{ id: "w1", label: "Copy", roleId: "copywriter", status: "running" }] });
    const tree = env.load("modules/team-taskgraph.js").renderTaskGraph(env.host, "s1", { width: 320 });
    const sizer = findKey(tree, "team-graph-sizer"), graph = findKey(tree, "team-graph-transform");
    expect(findKey(tree, "team-graph-scroll").props.scrollX).toBe(true);
    expect(sizer.props.w).toBe(Math.round(graph.props.w * 1.5));
    expect(graph.props.origin).toEqual({ x: 0, y: 0 });
  });
});

describe("child session oc_studio_preview routing", () => {
  it("treats a child subagent preview call for the active campaign root as foreground", async () => {
    const env = makeEnv();
    const calls: any[] = [];
    let toolDef: any = null;
    const origSvc = env.host.svc;
    env.host.t = (k: string) => k;
    env.host.svc = (name: string) =>
      name === "Sessions"
        ? {
            Get: (id: string) =>
              id === "child-1"
                ? { id: "child-1", parentId: "root-1", directory: "/ws" }
                : id === "root-1"
                  ? { id: "root-1", directory: "/ws" }
                  : null,
          }
        : origSvc(name);
    env.host.requestOpen = async (opts: any) => {
      calls.push(opts);
      return { ok: true, normalizedPath: opts.path };
    };
    const ctx = {
      AddComposerPill: () => ({ Refresh: () => {}, Dispose: () => {} }),
      AddCommand: () => ({ Dispose: () => {} }),
      AddTitlebarItem: () => ({ Refresh: () => {}, Dispose: () => {} }),
      AddSettingsPage: () => ({ Dispose: () => {} }),
      AddMcpTool: (def: any) => { toolDef = def; return { Dispose: () => {} }; },
    };
    const chrome = env.load("shell/init-chrome.js").registerChrome(ctx, env.host, {
      routedSessionId: () => "root-1",
    });
    const res = await toolDef.call({ path: "exports/card.png", mode: "studio" }, { sessionId: "child-1", directory: "/ws" });
    expect(res.ok).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ sessionId: "root-1", background: false, path: "exports/card.png" });
    chrome.dispose();
  });
});
