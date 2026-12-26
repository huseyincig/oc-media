import { readFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";

const guiDir = join(dirname(fileURLToPath(import.meta.url)), "..", "gui-experimental");

function loadGui(entry: string, overrides: Record<string, unknown>, cache: Map<string, unknown>, fromDir: string = guiDir): any {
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
    "openInButton", "settingsRow", "markdown", "code", "canvas", "progressBar"
  ]) ui[kind] = node(kind);
  return ui;
}

function env() {
  const cache = new Map<string, unknown>(), ui = makeUi();
  return (entry: string) => loadGui(entry, { "@opencode/ui": ui }, cache);
}

function findAll(root: any, predicate: (node: any) => boolean, out: any[] = []): any[] {
  if (!root || typeof root !== "object") return out;
  if (Array.isArray(root)) { root.forEach((entry) => findAll(entry, predicate, out)); return out; }
  if (predicate(root)) out.push(root);
  findAll(root.children, predicate, out);
  return out;
}
const byKey = (root: any, key: string): any => findAll(root, (n) => n.props?.key === key)[0];

function deferred<T = any>() {
  let resolve!: (value: T) => void, reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

const CLIPPED = { shrink: true, minW: 0, clip: true };
function expectClipped(tree: any, key: string) {
  expect(byKey(tree, key + "-box")?.props, key).toMatchObject(CLIPPED);
  expect(byKey(tree, key).props.truncate, key).toBe(true);
}

const LONG = "very-long-identifier-".repeat(8);
const SURFACE = { id: "hyperframes", title: "HyperFrames " + LONG, status: "running", url: "http://127.0.0.1:4173", capabilities: ["embed"] };

describe("concurrency guards", () => {
  function effortHost() {
    const pending: Array<ReturnType<typeof deferred>> = [], toasts: any[] = [];
    const signal = () => ({ Version: () => 0, Fire: () => undefined, Connect: () => ({ Disconnect: () => undefined }) });
    const services: any = {
      Server: {
        Connected: signal(), OnEvent: () => signal(), IsLive: () => true,
        RpcAsync: (_id: string, method: string) => {
          if (method !== "setEffort") return Promise.resolve({ ok: true, json: {} });
          const next = deferred(); pending.push(next); return next.promise;
        }
      },
      Sessions: { Routed: () => null, RoutedChanged: signal(), Get: () => null },
      Toast: { Info: (...a: any[]) => toasts.push(a), Error: (...a: any[]) => toasts.push(a) },
      System: { Now: () => 1000 },
      I18n: { T: (key: string) => key, Changed: signal() }
    };
    const host = env()("shell/studio-host.js").createHost({
      CreateSignal: signal,
      CreateEditor: () => ({ Text: () => "", SetText: () => undefined, Version: () => 0 }),
      GetService: (name: string) => services[name] || {}
    });
    host.state.sessionId = "s1";
    return { host, pending, toasts };
  }

  it.each(["success", "failure"])("ignores a stale effort %s that resolves after a newer request", async (kind) => {
    const { host, pending, toasts } = effortHost();
    const first = host.setEffortMode("s1", "low");
    const second = host.setEffortMode("s1", "deep");
    await vi.waitFor(() => expect(pending).toHaveLength(2));
    pending[1].resolve({ ok: true, json: { effortMode: "deep" } });
    await second;
    const count = toasts.length;
    if (kind === "success") pending[0].resolve({ ok: true, json: { effortMode: "low" } });
    else pending[0].reject(new Error("boom"));
    await first;
    expect(host.state.effortMode).toBe("deep");
    expect(toasts).toHaveLength(count);
  });

  it("keeps session B busy when session A's launch finishes", async () => {
    const mod = env()("shell/studio-registry-redact.js");
    const calls: Array<ReturnType<typeof deferred>> = [];
    const host: any = {
      state: { sessionId: "a", toolSurfaceBusy: {}, toolSurfaces: [] },
      rpc: { launchToolSurface: () => { const d = deferred(); calls.push(d); return d.promise; } },
      svc: () => null
    };
    const a = mod.launchToolSurface(host, "hyperframes");
    host.state.sessionId = "b";
    host.state.toolSurfaceBusy = {};
    const b = mod.launchToolSurface(host, "hyperframes");
    calls[0].resolve({ ok: true });
    await a;
    expect(host.state.toolSurfaceBusy.hyperframes).toBe(true);
    calls[1].resolve({ ok: true });
    await b;
    expect(host.state.toolSurfaceBusy.hyperframes).toBeUndefined();
  });

  it("closes a Browser tab that opens after the external fallback", async () => {
    vi.useFakeTimers();
    try {
      const mod = env()("shell/studio-registry-redact.js");
      const open = deferred(), external: string[] = [];
      let closed = 0;
      const host = {
        state: { sessionId: "s1" },
        svc: (name: string) => name === "Browser" ? { OpenAsync: () => open.promise }
          : name === "System" ? { OpenExternal: (url: string) => { external.push(url); } } : null
      };
      const pending = mod.openToolInBrowserTab(host, SURFACE);
      await vi.advanceTimersByTimeAsync(3600);
      expect(await pending).toBe(true);
      expect(external).toHaveLength(1);
      open.resolve({ Id: "late", Close: () => { closed += 1; } });
      await vi.advanceTimersByTimeAsync(0);
      expect(closed).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("320px overflow protection", () => {
  it("clips inspector rows and keeps full paths out of activity button text", () => {
    const load = env();
    const path = "projects/2026-12-26-" + LONG + "/exports/final-card.png";
    const worker = { id: "w1", label: LONG, roleId: LONG, status: "running", task: LONG, startedAt: LONG };
    const host: any = {
      state: {
        sessionId: "s1", workerDetails: [worker], inspectTabs: {},
        activity: [{ workerId: "w1", label: "Exported " + path, path }, { workerId: "w1", label: LONG }]
      },
      t: (key: string) => key
    };
    const spec = load("modules/instance-tabs.js").buildInspectPanelSpec(host, null, {});
    const tree = spec.render({}, { instance: "worker:w1" });
    for (const key of ["inspect-worker-title", "inspect-worker-task", "inspect-worker-started", "inspect-worker-activity-1"]) expectClipped(tree, key);
    const button = byKey(tree, "inspect-worker-activity-0").props;
    expect(button.text).toContain("final-card.png");
    expect(button.text).not.toContain("projects/");
    expect(button.text.length).toBeLessThanOrEqual(80);
    expect(button.label).toContain(path);
    expect(byKey(tree, "inspect-worker-role").props.text.length).toBeLessThanOrEqual(28);

    const asset = spec.render({}, { instance: "asset:" + path });
    for (const key of ["inspect-asset-title", "inspect-asset-path"]) expectClipped(asset, key);
  });

  it("clips task-graph text and bounds its badges", () => {
    const load = env();
    const host: any = {
      state: {
        sessionId: "s1", roles: [], activity: [], activeWorkers: [],
        workerDetails: [
          { id: "w1", label: LONG, roleId: LONG, status: "running", model: LONG, variant: LONG },
          { id: "w2", label: LONG, roleId: "copywriter", status: "running" }
        ]
      },
      t: (key: string) => key
    };
    const tree = load("modules/team-taskgraph.js").renderTaskGraph(host, "s1", { width: 320 });
    for (const key of ["team-graph-node-custom-0-label", "team-graph-node-copywriter-worker", "team-graph-active-summary"]) expectClipped(tree, key);
    expect(byKey(tree, "team-graph-node-custom-0").props.clip).toBe(true);
    for (const [key, max] of [["team-graph-node-custom-0-role", 24], ["team-graph-model-custom-0", 28], ["team-graph-variant-custom-0", 16]] as const) {
      expect(byKey(tree, key).props.text.length, key).toBeLessThanOrEqual(max);
    }
  });

  it("clips the tool embed title", () => {
    const load = env();
    const host: any = {
      state: { sessionId: "s1", toolEmbeds: { hyperframes: "emb-1" } },
      t: (key: string) => key,
      svc: (name: string) => name === "Embeds" ? { Available: () => true } : {}
    };
    const tree = load("shell/embed-surface.js").renderActiveToolEmbed(host, SURFACE, {});
    expectClipped(tree, "tool-embed-title-hyperframes");
  });

  it("middle-truncates project tab labels while keeping ids", () => {
    const load = env();
    const id = "2026-12-26-" + LONG + "tail";
    const state = { activeProject: "all", projects: [{ id }] };
    const tree = load("shell/project-scope.js").renderProjectBar({ state, t: (key: string) => key }, state, "s1", "/ws", { width: 320 });
    const item = byKey(tree, "studio-project-tabs").props.items[2];
    expect(item.id).toBe(id);
    expect(item.label).toHaveLength(28);
    expect(item.label).toContain("…");
    expect(item.label.endsWith("tail")).toBe(true);
  });
});

describe("honest status and counts", () => {
  it("does not infer specialist status from activity text", () => {
    const state = { workerDetails: [], activeWorkers: [], activity: [{ label: "note: copywriter failed yesterday" }] };
    const tree = env()("modules/team-flow-canvas.js").renderAgencyFlow({ state, t: (key: string) => key }, state, false);
    expect(byKey(tree, "team-flow-copywriter-dot").props.fill).not.toBe("status-danger");
    const idle = env()("modules/team-flow-canvas.js").renderAgencyFlow({ state: {}, t: (key: string) => key }, {}, false);
    expect(byKey(tree, "team-flow-copywriter-dot").props.fill).toBe(byKey(idle, "team-flow-copywriter-dot").props.fill);
  });

  it("marks a truncated listing with + and resets the mark on session and project change", async () => {
    const load = env();
    const state = load("shell/rpc-helpers.js").createInitialState();
    state.sessionId = "s1";
    const controller = load("shell/studio-refresh.js").createRefreshController({
      state,
      rpc: {
        getState: async () => ({}),
        listAssets: async () => ({ totalCount: 5000, truncated: true, assets: [{ path: "assets/a.png", kind: "image" }] })
      },
      svc: () => ({ Now: () => 1000 }), t: (key: string) => key, fire: () => undefined, ensureSession: () => undefined
    });
    await controller.refreshAssets("s1");
    expect(state.assetsTruncated).toBe(true);

    const host: any = {
      state: { ...state, assetView: "list" }, fire: () => undefined, thumbFor: () => null,
      t: (key: string, args?: any) => args && args.count !== undefined ? args.count + " assets" : args && args.total !== undefined ? "of " + args.total : key
    };
    const tree = load("modules/assets-module.js").renderAssets({}, host, "s1", { width: 320 });
    expect(byKey(tree, "assets-count").props.text).toBe("5000+ assets");
    expect(byKey(tree, "assets-page-loaded").props.text).toBe("of 5000+");
    let badge: any;
    load("modules/assets-module.js").registerAssetsModule({ registerTab: (tab: any) => { badge = tab.badge; } }, host);
    expect(badge({})).toBe("5000+");

    load("shell/studio-session-reset.js").resetSessionFields(state, {});
    expect(state.assetsTruncated).toBe(false);
  });

  it("does not downgrade an unavailable surface when a stop is a no-op", async () => {
    const mod = env()("shell/studio-registry-redact.js");
    const host: any = {
      state: { sessionId: "s1", toolSurfaces: [{ id: "hyperframes", title: "HyperFrames", status: "unavailable" }] },
      rpc: { stopToolSurface: async () => ({ ok: true, stopped: false }) },
      svc: () => null
    };
    await mod.stopToolSurface(host, "hyperframes");
    expect(host.state.toolSurfaces[0].status).toBe("unavailable");
  });

  it("labels zoom factors honestly and draws theme-safe fallback guides", () => {
    const load = env();
    const host: any = { state: { sessionId: "s1", compareA: "a.png", compareB: "b.png" }, t: (key: string) => key, svc: () => ({}) };
    const curtain = load("modules/compare-curtain.js");
    const tree = curtain.renderCurtainCompare({}, host, "s1", { width: 320 });
    expect(byKey(tree, "compare-curtain-zoom").props.items.map((i: any) => i.label).slice(1)).toEqual(["1.35×", "1.85×"]);
    const svg = curtain.buildSafeZoneSvg("9:16", 360, 640);
    expect(svg).not.toContain("white");
    expect(svg).toContain("#0ea5e9");
  });
});

describe("unrouted preview isolation", () => {
  it("keeps a preview for another session in the background", async () => {
    const calls: any[] = [];
    let tool: any;
    const handle = () => ({ Refresh: () => undefined, Dispose: () => undefined });
    const host: any = {
      state: { sessionId: "active" }, t: (key: string) => key, svc: () => ({}),
      requestOpen: async (request: any) => { calls.push(request); return { ok: true, normalizedPath: request.path }; }
    };
    env()("shell/init-chrome.js").registerChrome({
      AddComposerPill: handle, AddCommand: handle, AddTitlebarItem: handle, AddSettingsPage: handle,
      AddMcpTool: (def: any) => { tool = def; return handle(); }
    }, host, { routedSessionId: () => "" });
    const result = await tool.call({ path: "exports/card.png" }, { sessionId: "other" });
    expect(calls[0]).toMatchObject({ sessionId: "other", background: true });
    expect(result.background).toBe(true);
    expect(host.state.sessionId).toBe("active");
  });
});
