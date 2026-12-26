import { readFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
const guiDir = join(dirname(fileURLToPath(import.meta.url)), "..", "gui-experimental");
function loadGui(entry: string, overrides: Record<string, unknown> = {}, cache: Map<string, unknown> = new Map(), fromDir: string = guiDir): any {
  const resolved = isAbsolute(entry) ? entry : resolve(fromDir, entry); if (cache.has(resolved)) return cache.get(resolved);
  const mod = { exports: {} as any };
  const sandbox: Record<string, unknown> = { module: mod, exports: mod.exports, console, setTimeout, clearTimeout, require: (id: string) => {
    if (Object.prototype.hasOwnProperty.call(overrides, id)) return overrides[id];
    if (id.startsWith("./") || id.startsWith("../")) return loadGui(id, overrides, cache, dirname(resolved));
    throw new Error(`Unexpected GUI require: ${id}`);
  } };
  runInNewContext(readFileSync(resolved, "utf8"), sandbox, { filename: resolved }); cache.set(resolved, mod.exports); return mod.exports;
}
const fakeEditor = (initial = ""): any => { let text = initial; return { Text: () => text, SetText: (v: unknown) => { text = String(v || ""); }, Version: () => 0 }; };
function makeFakeUi(): any {
  const node = (kind: string) => (props: any, children?: any) => ({ kind, props: props || {}, children: children || [] });
  const ui: any = { text: (text: any, props?: any) => ({ kind: "text", props: { ...(props || {}), text }, children: [] }), icon: (a: any, props?: any) => ({ kind: "icon", props: typeof a === "string" ? { ...(props || {}), name: a } : (a || {}), children: [] }), hex: (v: any) => ({ color: String(v) }) };
  for (const kind of ["badge", "row", "col", "button", "segmented", "divider", "field", "splitPane", "tabs", "loader", "image", "video", "embed", "dropZone", "box", "frame", "dragItem", "virtualList", "slider", "panelSidebar", "openInButton", "settingsRow", "markdown", "code"]) ui[kind] = node(kind);
  return ui;
}
function findNode(root: any, predicate: (node: any) => boolean): any { if (Array.isArray(root)) { for (const entry of root) { const found = findNode(entry, predicate); if (found) return found; } return undefined; }
  return !root || typeof root !== "object" ? undefined : (predicate(root) ? root : findNode(root.children, predicate));
}
function mediaActionsFor(state: any, rpc: any, svc: (name: string) => any, extra: any = {}): any {
  const cache = new Map<string, unknown>(), mod = loadGui("media-actions.js", {}, cache); Object.assign(state, { ...loadGui("rpc-helpers.js", {}, cache).createInitialState(), ...state });
  return mod.createMediaActions({ svc, t: (key: string) => key, state, rpc, fire: extra.fire || (() => undefined), editors: { path: fakeEditor(""), compareA: fakeEditor(""), compareB: fakeEditor("") }, ensureSession: () => undefined, setPreviewPath: extra.setPreviewPath || ((path: string) => { state.previewPath = path; }), toastInfo: extra.toastInfo || (() => undefined), toastError: extra.toastError || (() => undefined) });
}
describe("GUI media-actions fail-closed regressions", () => {
  it("does not apply rejected or RPC-failed non-URL paths; URLs may still open", async () => {
    const state: any = { sessionId: "s1", previewPath: "assets/safe.png", tab: "preview" }, applied: string[] = [], toasts: unknown[][] = [];
    const svc = () => ({ OpenPanel: () => undefined }), extra = { setPreviewPath: (path: string) => { applied.push(path); state.previewPath = path; }, toastInfo: (...args: unknown[]) => toasts.push(["info", ...args]), toastError: (...args: unknown[]) => toasts.push(["error", ...args]) };
    const actions = mediaActionsFor(state, { requestPreview: async () => ({ ok: false, error: "Path is outside the workspace.", normalizedPath: "../outside.png" }) }, svc, extra);
    expect(await actions.requestOpen({ sessionId: "s1", path: "../outside.png", mode: "studio" })).toMatchObject({ ok: false });
    expect(state.previewPath).toBe("assets/safe.png"); expect(state.tab).toBe("preview"); expect(applied).toEqual([]); expect(toasts).toHaveLength(1);
    state.tab = "compare"; state.compareA = "assets/a.png"; state.compareB = "assets/b.png";
    expect(await actions.requestOpen({ sessionId: "s1", path: "../outside.png", mode: "compare" })).toMatchObject({ ok: false });
    expect([state.compareA, state.compareB, state.tab, toasts.length]).toEqual(["assets/a.png", "assets/b.png", "compare", 2]);
    const offline = mediaActionsFor({ sessionId: "s1" }, { requestPreview: async () => { throw new Error("rpc unavailable"); } }, svc, extra);
    expect(await offline.requestOpen({ sessionId: "s1", path: "../outside.png", mode: "studio" })).toMatchObject({ ok: false, normalizedPath: "../outside.png" });
    expect(state.previewPath).toBe("assets/safe.png"); expect(applied).toEqual([]);
    expect(await offline.requestOpen({ sessionId: "s1", path: "https://cdn.example/a.png", mode: "studio" })).toMatchObject({ ok: true, normalizedPath: "https://cdn.example/a.png" });
    expect(applied).toEqual(["https://cdn.example/a.png"]);
  });
  it("reads text previews off the UI thread capped at 64KB and caches them", async () => {
    const cache = new Map<string, unknown>(), state = loadGui("rpc-helpers.js", {}, cache).createInitialState(); state.sessionId = "s1";
    let reads = 0; const big = "a".repeat(70000);
    const svc = (name: string) => name === "Workspace" ? { ReadFileAsync: async () => { reads += 1; return { text: big }; } } : (name === "Tabs" ? { Open: () => "tab-1" } : {});
    const actions = loadGui("media-actions.js", {}, cache).createMediaActions({ svc, t: (key: string) => key, state, editors: {}, fire: () => undefined, rpc: {},
      toastInfo: () => undefined, toastError: () => undefined, ensureSession: () => undefined, setPreviewPath: () => undefined });
    const record = await actions.readTextPreview("notes/copy.txt");
    expect(record.status).toBe("loaded"); expect(record.text).toHaveLength(65536); expect(record.truncated).toBe(true); expect(reads).toBe(1);
    expect(await actions.readTextPreview("notes/copy.txt")).toBe(record); expect(reads).toBe(1);
    expect(state.textPreviews["notes/copy.txt"]).toBe(record); expect(actions.openSubagentSession("child-1")).toBe("tab-1");
  });
  it("validates text preview extension/traversal/root/size and retries cached errors", async () => {
    let reads = 0; let fail = true;
    const state: any = { sessionId: "s1", workspaceRoot: "/ws", assets: [{ path: "notes/huge.txt", sizeBytes: 300 * 1024 }] };
    const svc = (name: string) => name === "Workspace" ? { ReadFileAsync: async (path: string) => { reads += 1; if (fail) { fail = false; return { error: "transient" }; } return { text: "recovered:" + path }; } } : {};
    const actions = mediaActionsFor(state, {}, svc);
    expect(await actions.readTextPreview("notes/code.exe")).toMatchObject({ status: "error", ok: false });
    expect(await actions.readTextPreview("../secret.txt")).toMatchObject({ status: "error" });
    expect(await actions.readTextPreview("/outside/notes.txt")).toMatchObject({ status: "error", error: "Path is outside the workspace." });
    expect(await actions.readTextPreview("notes/huge.txt")).toMatchObject({ status: "error", error: "File too large for text preview" }); expect(reads).toBe(0);
    expect(await actions.readTextPreview("notes/retry.txt")).toMatchObject({ status: "error", ok: false, error: "transient" });
    expect(await actions.readTextPreview("notes/retry.txt")).toMatchObject({ status: "loaded", ok: true, text: "recovered:notes/retry.txt" }); expect(reads).toBe(2);
    await actions.readTextPreview("notes/retry.txt", { force: true }); expect(reads).toBe(3);
    for (const ext of ["xml", "fcpxml", "csv", "yaml", "yml"]) expect(await actions.readTextPreview("notes/data." + ext, { force: true })).toMatchObject({ ok: true });
    expect(await actions.readTextPreview("/ws/notes/inside.txt", { force: true })).toMatchObject({ status: "loaded", ok: true });
  });
  it("polls Audio.Position clock on non-Linux platforms and cancels on stop/session switch", async () => {
    let fires = 0, finishPlay: () => void = () => undefined; const state: any = { sessionId: "s1" };
    const pendingPlay = new Promise<void>((resolve) => { finishPlay = resolve; });
    let time = 0;
    const svc = (name: string) => name === "App" ? { Platform: "darwin" } : name === "Audio" ? { Stop: () => undefined, PlayFileAsync: () => pendingPlay, Position: () => ({ time: time++, duration: 60, rate: 1 }) } : {};
    const actions = mediaActionsFor(state, {}, svc, { fire: () => { fires += 1; } });
    void actions.playAudioFile("audio/cue.mp3"); expect(state.audioPlaying).toBe(true); expect(state.audioTimer).not.toBeNull();
    await new Promise((resolve) => setTimeout(resolve, 280)); expect(fires).toBeGreaterThanOrEqual(2);
    actions.stopAudio(); expect(state.audioTimer).toBeNull(); expect(state.audioPlaying).toBe(false); finishPlay();
    const linuxState: any = { sessionId: "s1" }; let finishLinux: () => void = () => undefined;
    const linux = mediaActionsFor(linuxState, {}, (name: string) => name === "App" ? { Platform: "linux" } : name === "Audio"
      ? { Stop: () => undefined, PlayFileAsync: () => new Promise<void>((resolve) => { finishLinux = resolve; }) } : {});
    void linux.playAudioFile("audio/cue.mp3"); expect(linuxState.audioTimer).toBeNull(); linux.stopAudio(); finishLinux();
  });
});
describe("GUI rpc routing, state normalization and studio host regressions", () => {
  it("only uses Sessions.Routed() when sid is empty or matches routed id", () => {
    const rpcHelpers = loadGui("rpc-helpers.js"), state = rpcHelpers.createInitialState();
    state.sessionDirectory = "C:\\cached"; state.sessionServer = "cached-server";
    let routed: any = { id: "other", directory: "/other", serverId: "other-server" };
    const svc = (name: string) => name === "Sessions" ? { Get: () => null, Routed: () => routed } : null;
    expect(rpcHelpers.resolveRpcOptions(svc, state, "wanted")).toBeUndefined();
    routed = { id: "wanted", directory: "/wanted", serverId: "wanted-server" };
    expect(rpcHelpers.resolveRpcOptions(svc, state, "wanted")).toEqual({ directory: "/wanted", server: "wanted-server" });
    expect(rpcHelpers.resolveRpcOptions(svc, { sessionDirectory: "", sessionServer: "" }, "")).toEqual({ directory: "/wanted", server: "wanted-server" });
  });
  it("preserves server worker/activity/toolHealth shapes instead of flattening them", () => {
    const stateMod = loadGui("shell/studio-state.js"), state = loadGui("rpc-helpers.js").createInitialState();
    const health = { checkedAt: "2026-12-24T00:00:00.000Z", stale: true, configLoaded: 2, assetDirCount: 1, mcpServers: [{ name: "oc-studio", status: "connected" }] };
    const workers = stateMod.normalizeWorkerDetails([{ id: "w1", roleId: "copywriter", label: "Copy Bot", status: "running", childSessionID: "child-1", startedAt: "t0", taskSummary: "Write hero" }]);
    expect(workers[0]).toMatchObject({ id: "w1", label: "Copy Bot", role: "copywriter", roleId: "copywriter", status: "running", task: "Write hero", taskSummary: "Write hero", childSessionId: "child-1", childSessionID: "child-1", updatedAt: "", startedAt: "t0" });
    expect(stateMod.normalizeActivity([{ id: "a1", kind: "delegation", label: "Delegated", roleId: "art-director", timestamp: "t1" }])[0]).toMatchObject({ id: "a1", text: "Delegated", roleId: "art-director", workerId: "art-director" });
    stateMod.applyServerState(state, { workerDetails: workers, activity: stateMod.normalizeActivity([{ id: "a1", kind: "export", label: "Exported" }]), toolHealth: health }, 99, (key: string) => key);
    expect(state.toolHealth).toEqual(health);
    expect(stateMod.normalizeToolHealth([{ id: "oc-studio", status: "ok" }])).toEqual([{ id: "oc-studio", label: "oc-studio", status: "ok", detail: "" }]);
    expect(stateMod.normalizeToolHealth({ stale: false, configLoaded: 1, mcpServers: "bad" })).toEqual({ checkedAt: "", configLoaded: 1, assetDirCount: 0, stale: false });
  });
  it("resets omitted model/variant state and preserves recent preview metadata", async () => {
    const cache = new Map<string, unknown>(), studioHost = loadGui("studio-host.js", {}, cache);
    let statePayload: any = {
      effortMode: "auto", appliedModel: "openai/gpt#high", resolvedDirectorVariant: "high", directorId: "creative-director", roles: [], activeWorkers: [],
      recentPreviews: [{ path: "assets/a.png", mode: "compare", compareWith: "assets/b.png", requestedAt: "t" }, { path: "assets/c.png", mode: "studio" }, { path: "assets/d.png" }],
    };
    let setEffortPayload: any = { effortMode: "auto" };
    const server = { RpcAsync: async (_id: string, method: string) => {
      if (method === "getState") return { ok: true, json: { output: statePayload } };
      if (method === "setEffort") return { ok: true, json: { output: setEffortPayload } };
      if (method === "listAssets") return { ok: true, json: { output: { workspaceRoot: "/ws", assets: [] } } };
      throw new Error(`unexpected method ${method}`);
    } };
    const toasts: unknown[] = [];
    const service = (name: string): any => name === "Server" ? server : name === "I18n" ? { T: (key: string) => key }
      : name === "Toast" ? { Info: (...a: unknown[]) => toasts.push(a), Error: (...a: unknown[]) => toasts.push(a) }
      : name === "System" ? { Now: () => 12345 } : name === "Sessions" ? { Get: () => null, Routed: () => null }
      : name === "Layout" ? { OpenPanel: () => undefined } : name === "Video" ? { Open: () => 1, Release: () => undefined }
      : { Stop: () => undefined, Close: () => undefined, Release: () => undefined };
    const ctx = { CreateSignal: () => ({ Version: () => 0, Fire: () => undefined, Connect: () => undefined }), GetService: service, CreateEditor: (initial: string) => fakeEditor(initial) };
    const host = studioHost.createHost(ctx);
    await host.refresh("s1", "/ws", "srv");
    expect(host.state.appliedModel).toBe("openai/gpt#high"); expect(host.state.resolvedDirectorVariant).toBe("high");
    expect(host.state.recentPreviews).toEqual([
      { path: "assets/a.png", mode: "compare", compareWith: "assets/b.png" }, { path: "assets/c.png", mode: "studio" }, { path: "assets/d.png" },
    ]);
    statePayload = { effortMode: "auto", directorId: "creative-director", roles: [], activeWorkers: [], recentPreviews: [] };
    await host.refresh("s1");
    expect(host.state.appliedModel).toBe(""); expect(host.state.resolvedDirectorVariant).toBe("");
    host.state.appliedModel = "openai/gpt#high"; host.state.resolvedDirectorVariant = "high"; setEffortPayload = { effortMode: "auto" };
    await host.setEffortMode("s1", "auto");
    expect(host.state.appliedModel).toBe(""); expect(host.state.resolvedDirectorVariant).toBe("");
  });
  it("reopens compare and studio previews accurately from the Team tab", async () => {
    const cache = new Map<string, unknown>(), teamTab = loadGui("team-tab.js", { "@opencode/ui": makeFakeUi() }, cache);
    const calls: any[] = [], state = loadGui("rpc-helpers.js", {}, cache).createInitialState(); state.sessionId = "s1";
    state.recentPreviews = [{ path: "assets/a.png", mode: "compare", compareWith: "assets/b.png" }, { path: "assets/c.png", mode: "studio" }];
    const host = { state, t: (key: string) => key, requestOpen: async (request: any) => { calls.push(request); return { ok: true }; } };
    state.teamSections = { setup: true, recent: true };
    const tree = teamTab.renderTeam({}, host, "s1");
    await findNode(tree, (node) => node.props.key === "recent-0").props.onPress();
    await findNode(tree, (node) => node.props.key === "recent-1").props.onPress();
    expect(calls).toEqual([{ sessionId: "s1", path: "assets/a.png", mode: "compare", compareWith: "assets/b.png" }, { sessionId: "s1", path: "assets/c.png", mode: "studio" }]);
  });
});
describe("GUI compare-tab and hot-state regressions", () => {
  it("routes compare path submissions through requestOpen in compare mode", async () => {
    const cache = new Map<string, unknown>(), compareTab = loadGui("compare-tab.js", { "@opencode/ui": makeFakeUi() }, cache);
    const calls: any[] = [], state: any = { compareA: "", compareB: "", compareSplit: 0 };
    const host = {
      state, t: (key: string) => key, fire: () => undefined, editors: { compareA: fakeEditor(""), compareB: fakeEditor("") },
      requestOpen: async (request: any) => { calls.push(request); return { ok: false, normalizedPath: request.path }; },
    };
    const tree = compareTab.renderCompare({}, host, "s1");
    await findNode(tree, (node) => node.kind === "field" && node.props.key === "compare-field-a").props.onSubmit({ text: "../outside.png" });
    expect(calls).toEqual([{ sessionId: "s1", path: "../outside.png", mode: "compare" }]); expect(state.compareA).toBe("");
  });
  it("restores preview path through setPreviewPath and persists compareSplit on hot reload", () => {
    const cache = new Map<string, unknown>(), helpers = loadGui("rpc-helpers.js", {}, cache);
    const state: any = { previewPath: "", compareA: "", compareB: "", compareSplit: 0, searchQuery: "", searchVersion: 0, tab: "preview", assetKind: "all", assetFolder: "all", locale: "en" };
    let savedState: { get?: () => any; restore?: (saved: any) => void } = {}; const previewCalls: string[] = [];
    const fakeHost: any = { state, changed: { Version: () => 0, Connect: () => undefined }, t: (key: string) => key,
      svc: (name: string): any => name === "Sessions" ? { Routed: () => null, RoutedChanged: { Connect: () => undefined }, Get: () => null }
        : name === "Server" ? { Connected: { Connect: () => undefined }, OnEvent: () => ({ Connect: () => undefined }) }
        : name === "Video" ? { Changed: { Connect: () => undefined } } : name === "I18n" ? { T: (key: string) => key, Changed: { Connect: () => undefined } } : {},
      editors: { path: fakeEditor(""), compareA: fakeEditor(""), compareB: fakeEditor("") },
      ensureSession: () => undefined, refresh: async () => undefined, cleanupMedia: () => undefined, fire: () => undefined, dispose: () => undefined,
      setPreviewPath: (path: string) => { previewCalls.push(path); fakeHost.state.previewPath = path; } };
    const init = loadGui("init.js", { "@opencode/plugin": { defineWindow: (factory: any) => factory }, "@opencode/ui": makeFakeUi(),
      "./studio-host.js": { createHost: () => fakeHost }, "./studio-panel.js": { renderStudioPanel: () => null } }, cache);
    const contribution = { Refresh: () => undefined };
    init({ BindHotState: (get: () => any, restore: (saved: any) => void) => { savedState = { get, restore }; }, AddPanel: () => contribution,
      AddComposerPill: () => contribution, AddSlot: () => contribution, AddCommand: () => undefined, AddSettingsPage: () => undefined, AddMcpTool: () => undefined, Disposing: { Connect: () => undefined } });
    Object.assign(fakeHost.state, { tab: "compare", previewPath: "assets/clip.mp4", compareA: "assets/a.png", compareB: "assets/b.png", compareSplit: 240 });
    const saved = savedState.get!(); expect(saved.compareSplit).toBe(240);
    Object.assign(fakeHost.state, { previewPath: "", compareA: "", compareB: "", compareSplit: 0 });
    savedState.restore!(saved);
    expect(previewCalls).toEqual(["assets/clip.mp4"]); expect(fakeHost.state).toMatchObject({ previewPath: "assets/clip.mp4", compareA: "assets/a.png", compareB: "assets/b.png", compareSplit: 240 });
  });
});
describe("GUI studio registry and contract regressions", () => {
  it("orders slots, replaces ids idempotently, isolates callback throws and disposes", () => {
    const regMod = loadGui("shell/studio-registry.js");
    let changes = 0;
    const registry = regMod.createStudioRegistry(() => { changes += 1; });
    const h1 = registry.registerTab({ id: "b", title: "B", priority: 20, render: () => null });
    const h2 = registry.registerTab({ id: "a", title: "A", priority: 10, render: () => null });
    expect(registry.tabsSorted().map((t: any) => t.id)).toEqual(["a", "b"]);
    const h3 = registry.registerTab({ id: "a", title: "A2", priority: 5, render: () => null });
    expect(registry.tabsSorted().map((t: any) => t.title)).toEqual(["A2", "B"]);
    expect(registry.tabsSorted()).toHaveLength(2); expect(changes).toBe(3);
    h2.dispose(); expect(registry.tabsSorted().map((t: any) => t.id)).toEqual(["a", "b"]);
    h2.Withdraw(); h3.Withdraw(); expect(registry.tabsSorted().map((t: any) => t.id)).toEqual(["b"]); expect(changes).toBe(4);
    h1.dispose(); expect(registry.tabsSorted()).toHaveLength(0); expect(changes).toBe(5);
    h1.dispose(); expect(changes).toBe(5);
    expect(() => registry.registerTab({ id: "", render: () => null })).toThrow(/id is required/);
    expect(() => registry.registerTab({ id: "x" })).toThrow(/render must be a function/);
    const logged: any[] = []; const ctx = { logError: (...args: any[]) => logged.push(args) };
    registry.registerPreviewer({ id: "bad", priority: 1, matches: () => { throw new Error("boom"); }, render: () => null });
    registry.registerPreviewer({ id: "good", priority: 2, matches: (asset: any) => asset.kind === "image", render: () => null });
    expect(registry.previewerFor({ kind: "image" }, ctx).id).toBe("good");
    registry.registerAssetAction({ id: "act2", priority: 2, run: () => null });
    registry.registerAssetAction({ id: "act1", priority: 1, when: () => { throw new Error("nope"); }, run: () => null });
    expect(registry.actionsFor({}, ctx).map((a: any) => a.id)).toEqual(["act2"]);
    registry.registerInspector({ id: "ins", priority: 1, render: () => null, when: (t: any) => t.path === "a.png" });
    expect(registry.inspectorsFor({ path: "a.png" }, ctx).map((i: any) => i.id)).toEqual(["ins"]);
    registry.registerStatusProvider({ id: "s1", priority: 1, provide: () => { throw new Error("bad provider"); } });
    registry.registerStatusProvider({ id: "s2", priority: 2, provide: () => ({ text: "3 workers", variant: "success" }) });
    expect(registry.statusStrip(ctx)).toEqual([{ id: "s2", text: "3 workers", variant: "success" }]);
    expect(logged.length).toBeGreaterThanOrEqual(3);
  });
  it("builds a curated public contract and falls back to oc-studio.studio", async () => {
    const cache = new Map<string, unknown>(), regMod = loadGui("shell/studio-registry.js", {}, cache);
    const state = loadGui("rpc-helpers.js", {}, cache).createInitialState(), calls: any[] = [];
    const host = {
      state, t: (k: string) => k, changed: { Version: () => 0 },
      openInspect: (target: any) => { calls.push(["inspect", target]); return target; },
      requestOpen: async (req: any) => { calls.push(["open", req]); return { ok: true, normalizedPath: req.path }; },
      refresh: async (sid: string) => { calls.push(["refresh", sid]); },
    };
    const registry = regMod.createStudioRegistry(() => undefined), api = regMod.createPublicContract(host, registry);
    expect(api.version).toBe(1);
    let seen: any = null;
    api.registerTab({ id: "ext", title: "Ext", render: (_view: any, ctx: any, sid: any, layout: any) => { seen = { ctx, sid, layout }; return { kind: "node" }; } });
    expect(registry.tabsSorted()[0].render({}, host, "s1", { width: 600 })).toEqual({ kind: "node" });
    expect(seen.sid).toBe("s1"); expect(seen.layout).toEqual({ width: 600 });
    expect(seen.ctx.state).not.toBe(host.state); expect("requestOpen" in seen.ctx).toBe(false);
    seen.ctx.state.tab = "mutated"; expect(host.state.tab).toBe("preview");
    const snap = api.getSnapshot(); snap.assets.push({ path: "x" }); expect(host.state.assets).toEqual([]);
    await api.openAsset("assets/a.png", { mode: "compare" });
    expect(calls[0][1]).toMatchObject({ path: "assets/a.png", mode: "compare" });
    host.state.previewPath = "assets/a.png";
    api.openInspect({ path: "assets/a.png" }); expect(calls[1][0]).toBe("inspect");
    await api.refresh(); expect(calls[2]).toEqual(["refresh", ""]);
    const provided: any[] = [], ctx = { GetService: (name: string) => name === "Contracts" ? { Provide: (id: string) => {
      provided.push(id); if (id === "oc-studio.studio.v1") throw new Error("multi-dot rejected"); return { Withdraw: () => provided.push("withdrawn") };
    } } : null };
    const handle = regMod.provideStudioContract(ctx, host, registry);
    expect(handle.contractId).toBe("oc-studio.studio"); expect(provided).toEqual(["oc-studio.studio.v1", "oc-studio.studio"]);
    handle.withdraw(); handle.withdraw(); expect(provided).toEqual(["oc-studio.studio.v1", "oc-studio.studio", "withdrawn"]);
    const none = regMod.provideStudioContract({ GetService: () => { throw new Error("no"); } }, host, registry);
    expect(none.contractId).toBe(""); expect(() => none.withdraw()).not.toThrow();
  });
  it("rejects reserved ids, pins external routing, validates subagents and redacts snapshots", async () => {
    const regMod = loadGui("shell/studio-registry.js"), state = loadGui("rpc-helpers.js").createInitialState();
    Object.assign(state, { sessionId: "active", sessionDirectory: "/ws/secret", sessionServer: "srv", workspaceRoot: "/ws/secret",
      configPaths: { global: "/home/u/config", loaded: ["/ws/secret/a.json"] }, textPreviews: { "notes/a.txt": { status: "loaded", text: "secret preview" } },
      assets: [{ path: "assets/a.png", absolutePath: "/ws/secret/assets/a.png", raw: { path: "assets/a.png", absolutePath: "/ws/secret/assets/a.png" } }],
      workerDetails: [{ id: "w1", label: "Bot", status: "running", taskSummary: "private prompt", task: "private prompt", childSessionID: "child-1" }] });
    const calls: any[] = [];
    const host: any = { state, t: (key: string) => key, openInspect: (target: any) => target, requestOpen: async (req: any) => { calls.push(["open", req]); return { ok: true, normalizedPath: req.path }; },
      refresh: async (...args: any[]) => { calls.push(["refresh", ...args]); }, openSubagentSession: (id: any) => { calls.push(["sub", id]); return "sub:" + id; } };
    const registry = regMod.createStudioRegistry(() => undefined), api = regMod.createPublicContract(host, registry);
    for (const id of ["preview", "compare", "assets", "team", "image", "video", "audio", "web", "master", "text"]) expect(() => api.registerTab({ id, render: () => null })).toThrow("Reserved built-in Studio id: " + id);
    expect(() => api.registerPreviewer({ id: "image", render: () => null })).toThrow(/Reserved built-in Studio id/);
    expect(() => api.registerAssetAction({ id: "preview", run: () => null })).toThrow(/Reserved built-in Studio id/);
    expect(() => api.registerInspector({ id: "team", render: () => null })).toThrow(/Reserved built-in Studio id/);
    expect(() => api.registerStatusProvider({ id: "web", provide: () => null })).toThrow(/Reserved built-in Studio id/);
    registry.registerTab({ id: "preview", render: () => null }); expect(registry.tabsSorted().some((tab: any) => tab.id === "preview")).toBe(true);
    await api.openAsset("assets/a.png", { sessionId: "hijack", directory: "/evil", serverId: "evil", mode: "compare" });
    expect(calls[0]).toEqual(["open", { sessionId: "active", path: "assets/a.png", mode: "compare", directory: "/ws/secret", serverId: "srv" }]);
    await api.refresh({ sessionId: "hijack", directory: "/evil", serverId: "evil" }); expect(calls[1]).toEqual(["refresh", "active", "/ws/secret", "srv"]);
    const ctx = regMod.createCuratedContext(host, false); expect("requestOpen" in ctx).toBe(false);
    expect(ctx.openSubagentSession("child-1")).toBe("sub:child-1"); expect(ctx.openSubagentSession("child-2")).toBeNull();
    expect(calls.filter((call) => call[0] === "sub")).toEqual([["sub", "child-1"]]);
    const snap = api.getSnapshot(); expect(snap.sessionId).toBe("active");
    for (const key of ["textPreviews", "configPaths", "workspaceRoot", "sessionDirectory", "sharedLibraryDir"]) expect(snap[key]).toBeUndefined();
    expect(snap.assets[0].absolutePath).toBeUndefined(); expect(snap.assets[0].raw.absolutePath).toBeUndefined();
    expect(snap.workerDetails[0].taskSummary).toBeUndefined(); expect(snap.workerDetails[0].task).toBeUndefined();
    expect(JSON.stringify(snap)).not.toContain("/ws/secret"); expect(JSON.stringify(snap)).not.toContain("private prompt"); expect(ctx.state.textPreviews).toBeUndefined();
  });
});
describe("GUI dual-tier LRU media cache regressions", () => {
  it("uses tier maxSizes, LRU touches/eviction, shared-handle release safety and progressive fallback", () => {
    const mc = loadGui("media-cache.js");
    const released: any[] = [], loads: any[] = [];
    let next = 0, dedupe = false, status = "loaded";
    const handles = new Map<string, any>();
    const images: any = {
      LoadWorkspace: (path: string, opts: any) => {
        loads.push(["ws", path, opts]);
        if (dedupe && handles.has(path)) return handles.get(path);
        const handle = { id: ++next, path, maxSize: opts.maxSize };
        if (dedupe) handles.set(path, handle);
        return handle;
      },
      Load: (src: string, opts: any) => { loads.push(["url", src, opts]); return { id: ++next, src, maxSize: opts.maxSize }; },
      State: () => ({ status }), Release: (handle: any) => released.push(handle),
    };
    const svc = (name: string) => name === "Images" ? images : null;
    const full = mc.imageFor(svc, "full.png");
    expect(loads[0]).toEqual(["ws", "full.png", { maxSize: 2048 }]);
    expect(mc.imageFor(svc, "full.png")).toBe(full); expect(loads).toHaveLength(1);
    expect(mc.thumbFor(svc, "full.png")).toMatchObject({ maxSize: 256 }); expect(loads[1]).toEqual(["ws", "full.png", { maxSize: 256 }]);
    expect(mc.imageFor(svc, "https://x/y.png")).toMatchObject({ maxSize: 2048 }); expect(loads[2][0]).toBe("url");
    for (let i = 0; i < 24; i += 1) mc.imageFor(svc, "p" + i + ".png");
    mc.imageFor(svc, "p0.png"); mc.imageFor(svc, "p24.png");
    const releasedPaths = released.map((handle: any) => handle.path);
    expect(releasedPaths).toContain("p1.png"); expect(releasedPaths).not.toContain("p0.png");
    dedupe = true; status = "loading"; mc.releaseAll(svc); released.length = 0; loads.length = 0;
    const prog = mc.progressiveImage(svc, "shared.png");
    const fullH = mc.imageFor(svc, "shared.png", "full"), thumbH = mc.thumbFor(svc, "shared.png");
    expect(fullH).toBe(thumbH); expect(prog).toBe(fullH);
    expect(loads[0][2]).toEqual({ maxSize: 2048 }); expect(loads[1][2]).toEqual({ maxSize: 256 });
    expect(mc.peekState(svc, fullH)).toEqual({ status: "loading" });
    status = "loaded"; expect(mc.progressiveImage(svc, "shared.png")).toBe(fullH); expect(loads).toHaveLength(2);
    mc.release(svc, "thumb"); expect(released).toEqual([]);
    mc.releaseAll(svc); expect(released).toEqual([fullH]);
    dedupe = false; released.length = 0;
    for (let i = 0; i < 97; i += 1) mc.thumbFor(svc, "t" + i + ".png");
    expect(released.map((handle: any) => handle.path)).toEqual(["t0.png"]);
    mc.release(svc); expect(released.length).toBeGreaterThan(1);
  });
});
describe("GUI studio panel shell regressions", () => {
  it("memoizes with responsive layout, forwards layout and cleans up only Studio-owned media", async () => {
    const cache = new Map<string, unknown>();
    const ui = makeFakeUi();
    const registryMod = loadGui("shell/studio-registry.js", {}, cache);
    const panel = loadGui("studio-panel.js", { "@opencode/ui": ui }, cache);
    const state = loadGui("rpc-helpers.js", {}, cache).createInitialState();
    state.sessionId = "s1"; state.tab = "board"; state.activeWorkers = ["w1"];
    const registry = registryMod.createStudioRegistry(() => undefined);
    let seenLayout: any = null;
    registry.registerTab({
      id: "board", title: "Board", icon: "folder", priority: 1,
      render: (_view: any, ctx: any, sid: any, layout: any) => {
        seenLayout = layout;
        return ui.button({ key: "board-body", text: "board-" + sid + "-" + ctx.state.sessionId });
      },
    });
    registry.registerStatusProvider({ id: "workers", provide: () => ({ text: "3 workers", variant: "success" }) });
    const memoCalls: any[] = [];
    const view = { dark: true, Memo: (key: string, version: string, build: () => any) => { memoCalls.push({ key, version }); return build(); } };
    let searchVersion = 0;
    const host: any = {
      state, registry, changed: { Version: () => 7 }, t: (k: string, a?: any) => a ? k + ":" + JSON.stringify(a) : k,
      editors: { search: { Text: () => "", SetText: () => undefined, Version: () => searchVersion }, path: fakeEditor(""), compareA: fakeEditor(""), compareB: fakeEditor("") },
      fire: () => undefined, refresh: async () => undefined, closeInspect: () => undefined,
      cleanupMedia: () => { throw new Error("full cleanupMedia must not run on panel close"); }, svc: () => ({}),
    };
    const props = { sessionId: "s1", directory: "/ws", width: 600, height: 400, locale: "en", pane: "split" };
    const wide = panel.renderStudioPanel(view, host, props, registry);
    expect(memoCalls).toEqual([]);
    expect(seenLayout).toMatchObject({ width: 600, height: 400, pane: "split", isWide: true, isCompact: false });
    expect(findNode(wide, (n: any) => n.kind === "tabs").props.items.map((i: any) => i.id)).toEqual(["board"]);
    expect(findNode(wide, (n: any) => n.props.key === "board-body").props.text).toBe("board-s1-s1");
    expect(findNode(wide, (n: any) => n.kind === "badge" && n.props.text === "3 workers")).toBeTruthy();
    expect(findNode(wide, (n: any) => n.props.key === "studio-subtitle")).toBeUndefined();
    const wideRoot = findNode(wide, (n: any) => n.props.key === "studio-root");
    expect(wideRoot.props).toMatchObject({ w: "full", h: 400, grow: 1, minH: 0, minW: 0 });
    expect(findNode(wide, (n: any) => n.props.key === "studio-chrome").props).toMatchObject({ shrink: false, px: 12, pt: 12 });
    expect(findNode(wide, (n: any) => n.props.key === "studio-scroll-board").props).toMatchObject({ w: "full", grow: 1, minH: 0, scrollY: true });
    expect(findNode(wide, (n: any) => n.props.key === "studio-body").props).toMatchObject({ w: "full", shrink: false, px: 12, py: 12 });
    searchVersion = 1; panel.renderStudioPanel(view, host, props, registry);
    expect(memoCalls).toEqual([]);
    const compact = panel.renderStudioPanel(view, host, { ...props, width: 320 }, registry);
    expect(findNode(compact, (n: any) => n.props.key === "studio-chrome").props.px).toBe(6);
    expect(findNode(compact, (n: any) => n.props.key === "studio-body").props.px).toBe(6);
    expect(findNode(compact, (n: any) => n.props.key === "studio-subtitle")).toBeUndefined();
    const empty = registryMod.createStudioRegistry(() => undefined);
    state.tab = "team";
    const legacy = panel.renderStudioPanel({}, host, props, empty);
    expect(findNode(legacy, (n: any) => n.kind === "tabs").props.items.map((i: any) => i.id)).toEqual(["preview", "compare", "assets", "team"]);
    expect(findNode(legacy, (n: any) => n.props.key === "team-root").props.pad).toBe(12);
    const compactLegacy = panel.renderStudioPanel({}, host, { ...props, width: 320 }, empty);
    expect(findNode(compactLegacy, (n: any) => n.props.key === "team-root").props.pad).toBe(8);
    const spec = panel.buildStudioPanelSpec(host, registry, { onClose: () => undefined });
    expect(spec.mobile).toEqual({ title: "studio.title", kind: "drawer", order: 40, icon: "photo" });
    const calls: any[] = [];
    const mediaState: any = {
      ...state, embedId: "emb-1", embedUrl: "https://example.test", audioPlaying: true, audioPath: "audio/a.mp3", audioTimer: null,
      videoId: "vid-1", videoSrc: "clips/demo.mp4", clipboardImage: { image: { id: "clip" } }, inspectTabs: {}, inspectTarget: null, inspectOpen: false,
    };
    const mediaHost: any = {
      state: mediaState, closeInspect: () => calls.push("inspect"), cleanupMedia: () => calls.push("cleanup-full"),
      svc: (name: string) => name === "Embeds" ? { Close: (id: any) => calls.push(["embed-close", id]) }
        : name === "Audio" ? { Stop: () => calls.push("audio-stop") } : {},
      releaseVideo: () => { calls.push(["release-video", mediaState.videoId]); mediaState.videoId = null; mediaState.videoSrc = ""; },
    };
    panel.buildStudioPanelSpec(mediaHost, registry).onClose({});
    expect(calls).toEqual([["embed-close", "emb-1"], "audio-stop", ["release-video", "vid-1"], "inspect"]);
    expect(mediaState.clipboardImage).toEqual({ image: { id: "clip" } });
    expect(mediaState.embedId).toBeNull(); expect(mediaState.audioPlaying).toBe(false); expect(mediaState.videoId).toBeNull();
    mediaState.videoId = "vid-2"; mediaState.videoSrc = "clips/inspect.mp4"; mediaState.inspectTabs = { "asset:clips/inspect.mp4": { path: "clips/inspect.mp4" } };
    calls.length = 0;
    panel.buildStudioPanelSpec(mediaHost, registry).onClose({});
    expect(calls).toEqual(["audio-stop", "inspect"]); expect(mediaState.videoId).toBe("vid-2");
    expect(mediaState.clipboardImage).toEqual({ image: { id: "clip" } });
  });
});
describe("GUI absolute-path, scope sanitization and mixed-version regressions", () => {
  it("relativizes absolute workspace paths and sanitizes scope, brand paths and snapshots", () => {
    const cache = new Map<string, unknown>(), helpers = loadGui("rpc-helpers.js", {}, cache), mod = loadGui("shell/studio-state.js", {}, cache);
    expect(helpers.relativizeWorkspacePath("/ws/projects/p1/exports/a.png", ["/ws"])).toBe("projects/p1/exports/a.png");
    expect(helpers.relativizeWorkspacePath("C:\\Work\\WS\\projects\\p1\\a.png", ["c:/work/ws"])).toBe("projects/p1/a.png");
    expect(helpers.relativizeWorkspacePath("/other/projects/p1/a.png", ["/ws"])).toBe("/other/projects/p1/a.png");
    expect(helpers.pathInProjectScope("__brand__", "brand/logo.png")).toBe(true);
    expect(helpers.pathInProjectScope("__brand__", "assets/logo.png")).toBe(true);
    expect(helpers.pathInProjectScope("__brand__", "projects/__brand__/logo.png")).toBe(false);
    expect(helpers.pathInProjectScope("__brand__", "/shared/lib/logo.png", null, "/shared/lib")).toBe(false);
    expect(helpers.assetProjectOf({ path: "projects/p1/a.png", project: "p2" })).toBe("p1");
    const projects = mod.normalizeProjects([{ id: "all" }, { id: "__brand__" }, { id: "../escape" }, { id: "a/b" }, { id: "a\\b" }, { id: ".hidden" },
      { id: "2026-12-25-alpha", path: "projects\\2026-12-25-alpha\\", assetCount: 2.9 }, { id: "2026-12-25-alpha" }, { id: "2026-12-25-beta" }]);
    expect(projects.map((p: any) => [p.id, p.path, p.assetCount])).toEqual([["2026-12-25-alpha", "projects/2026-12-25-alpha", 2], ["2026-12-25-beta", "projects/2026-12-25-beta", 0]]);
    expect(mod.normalizeBrandSummary({ hasProfile: true, profilePath: "/etc/passwd", hasKit: true, kitPath: "../kit.json", hasVoice: true, voicePath: "C:\\secret\\voice.md" }))
      .toMatchObject({ hasProfile: true, profilePath: "", kitPath: "", voicePath: "" });
    expect(mod.normalizeBrandSummary({ hasProfile: true, profilePath: "brand\\profile.md", hasKit: true, kitPath: "brand/brand-kit.json", hasVoice: true, voicePath: "brand/brand-voice.md" }))
      .toMatchObject({ profilePath: "brand/profile.md", kitPath: "brand/brand-kit.json", voicePath: "brand/brand-voice.md" });
    expect(mod.normalizeAssetRows([{ path: "/ws/projects/2026-12-25-alpha/exports/a.png", project: "2026-12-25-beta", kind: "image" }, { path: "C:\\Work\\WS\\assets\\logo.png", kind: "image" }], ["C:/Work/WS", "/ws"])
      .map((row: any) => [row.path, row.project])).toEqual([["projects/2026-12-25-alpha/exports/a.png", "2026-12-25-alpha"], ["assets/logo.png", "__brand__"]]);
    const regMod = loadGui("shell/studio-registry.js", {}, cache), state = helpers.createInitialState();
    state.sharedLibraryDir = "C:\\secret\\library"; state.sessionId = "s1";
    expect(regMod.createCuratedContext({ state, t: (key: string) => key }, false).getSnapshot().sharedLibraryDir).toBeUndefined();
  });
  it("handles absolute /ws project paths in Preview, Compare and Team with fail-closed scoping", async () => {
    const cache = new Map<string, unknown>(), ui = makeFakeUi(), p1 = "2026-12-25-alpha", p2 = "2026-12-25-beta", opens: any[] = [], images: string[] = [];
    const state: any = { sessionId: "s1", workspaceRoot: "/ws", sessionDirectory: "/ws", activeProject: p1,
      assets: [
        { path: "projects/" + p1 + "/exports/hero.png", kind: "image", label: "Hero", assetRole: "export", project: p1 },
        { path: "projects/" + p1 + "/designs/good.xcf", kind: "master", assetRole: "master", companionPreview: "projects/" + p1 + "/exports/hero.png", project: p1 },
        { path: "projects/" + p1 + "/designs/bad.xcf", kind: "master", assetRole: "master", companionPreview: "projects/" + p2 + "/exports/absent.png", project: p1 },
        { path: "projects/" + p2 + "/exports/other.png", kind: "image", assetRole: "export", project: p2 },
      ],
      previewPath: "/ws/projects/" + p1 + "/exports/hero.png",
      recentPreviews: [
        { path: "/ws/projects/" + p1 + "/exports/hero.png", mode: "compare", compareWith: "/ws/projects/" + p2 + "/exports/other.png" },
        { path: "/ws/projects/" + p2 + "/exports/other.png", mode: "studio" },
        { path: "/ws/projects/" + p1 + "/exports/latest.png", mode: "studio" },
      ],
      activity: [
        { id: "a1", kind: "export", label: "P1 exported", path: "/ws/projects/" + p1 + "/exports/hero.png" },
        { id: "a2", kind: "export", label: "P2 exported", path: "/ws/projects/" + p2 + "/exports/other.png" },
        { id: "a3", kind: "delegation", label: "Delegated copy" },
      ] };
    const host: any = { state, t: (key: string) => key, fire: () => undefined, editors: { search: fakeEditor(""), path: fakeEditor("") }, svc: () => ({}),
      requestOpen: async (request: any) => { opens.push(request); return { ok: true, normalizedPath: request.path }; },
      progressiveImage: (path: string) => { images.push(path); return { id: "img", path }; } };
    const preview = loadGui("modules/preview-module.js", { "@opencode/ui": ui }, cache), ptree = preview.renderPreview({}, host, "s1");
    expect(findNode(ptree, (n: any) => n.props.key === "preview-path").props.text).toBe("projects/" + p1 + "/exports/hero.png");
    expect(images).toEqual(["projects/" + p1 + "/exports/hero.png"]);
    const recent0 = findNode(ptree, (n: any) => n.kind === "button" && n.props.key === "preview-recent-0");
    expect(recent0.props.help).toBe("projects/" + p1 + "/exports/hero.png");
    await recent0.props.onPress();
    expect(opens[0]).toMatchObject({ path: "projects/" + p1 + "/exports/hero.png", mode: "compare" });
    expect(opens[0].compareWith).toBeUndefined();
    expect(findNode(ptree, (n: any) => n.props.key === "preview-recent-2")).toBeUndefined();
    state.compareA = "/ws/projects/" + p1 + "/exports/hero.png";
    const compare = loadGui("modules/compare-module.js", { "@opencode/ui": ui }, cache), ctree = compare.renderCompare({}, host, "s1", { width: 700 });
    expect(findNode(ctree, (n: any) => n.props.key === "compare-path-A").props.text).toBe("projects/" + p1 + "/exports/hero.png");
    expect(findNode(ctree, (n: any) => n.props.key === "compare-meta-role-A").props.text).toBe("export"); expect(findNode(ctree, (n: any) => n.props.key === "compare-pair-1")).toBeUndefined();
    findNode(ctree, (n: any) => n.kind === "button" && n.props.key === "compare-pair-0").props.onPress();
    expect([state.compareA, state.compareB]).toEqual(["projects/" + p1 + "/designs/good.xcf", "projects/" + p1 + "/exports/hero.png"]);
    state.teamSections = { setup: true, recent: true };
    const team = loadGui("modules/team-module.js", { "@opencode/ui": ui }, cache), ttree = team.renderTeam({}, host, "s1");
    expect(findNode(ttree, (n: any) => n.props.key === "recent-0").props.help).toBe("projects/" + p1 + "/exports/hero.png");
    expect(findNode(ttree, (n: any) => n.props.key === "recent-1").props.help).toBe("projects/" + p1 + "/exports/latest.png"); expect(findNode(ttree, (n: any) => n.props.key === "recent-2")).toBeUndefined();
    await findNode(ttree, (n: any) => n.props.key === "recent-0").props.onPress();
    expect(opens[1]).toMatchObject({ path: "projects/" + p1 + "/exports/hero.png", mode: "compare" });
    expect(opens[1].compareWith).toBeUndefined();
    const trajectory = loadGui("modules/team-trajectory.js", { "@opencode/ui": ui }, cache);
    const stamped = state.activity.map((entry: any, index: number) => ({ ...entry, timestamp: `2026-12-25T09:0${index}:00Z` }));
    const milestones = trajectory.collectMilestones({ ...state, activity: stamped });
    expect(Array.from(milestones, (event: any) => [event.label, event.path])).toEqual([
      ["P1 exported", "projects/" + p1 + "/exports/hero.png"], ["Delegated copy", ""],
    ]);
  });
  it("does not classify SVG exports, deliverables or outputs as masters", () => {
    const cache = new Map<string, unknown>(), ui = makeFakeUi(), mod = loadGui("modules/assets-module.js", { "@opencode/ui": ui }, cache);
    const state: any = { sessionId: "s1", workspaceRoot: "/ws", activeProject: "all", assetKind: "all", assetFolder: "all", assetView: "list", assets: [
      { path: "projects/p1/exports/hero.svg", kind: "image", label: "Export SVG" }, { path: "projects/p1/deliverables/poster.svg", kind: "image", label: "Deliverable SVG" },
      { path: "projects/p1/outputs/cut.svg", kind: "image", label: "Output SVG" }, { path: "projects/p1/sources/source.svg", kind: "image", label: "Source SVG", assetRole: "master" },
      { path: "notes/sketch.svg", kind: "image", label: "Sketch SVG" } ] };
    const host: any = { state, t: (key: string) => key, fire: () => undefined, svc: () => ({}), editors: { search: fakeEditor("") } };
    const rows = findNode(mod.renderAssets({}, host, "s1", { width: 800 }), (n: any) => n.props.key === "assets-list").children.filter((c: any) => c.kind !== "divider");
    for (let i = 0; i < 3; i += 1) expect(findNode(rows[i], (n: any) => n.props.key === "asset-role-badge")).toBeUndefined();
    expect(findNode(rows[3], (n: any) => n.props.key === "asset-role-badge").props.text).toBe("Master"); expect(findNode(rows[4], (n: any) => n.props.key === "asset-role-badge").props.text).toBe("Master");
  });
  it("retries listAssets without project for older servers and filters client-side", async () => {
    const cache = new Map<string, unknown>(), refresh = loadGui("shell/studio-refresh.js", {}, cache), helpers = loadGui("rpc-helpers.js", {}, cache);
    const state: any = helpers.createInitialState(); state.sessionId = "s1"; state.activeProject = "2026-12-25-alpha";
    const calls: any[] = [];
    const rpc: any = { listAssets: async (input: any) => {
      calls.push(input);
      if (Object.prototype.hasOwnProperty.call(input, "project")) throw new Error("Unknown property: project");
      return { workspaceRoot: "/ws", assets: [{ path: "projects/2026-12-25-alpha/exports/a.png", kind: "image" }, { path: "projects/2026-12-25-beta/exports/b.png", kind: "image" }] };
    } };
    const ctrl = refresh.createRefreshController({ state, rpc, svc: () => ({}), t: (key: string) => key, fire: () => undefined, ensureSession: () => undefined });
    await ctrl.refreshAssets("s1", { project: "2026-12-25-alpha" });
    expect(calls).toHaveLength(2); expect(calls[0].project).toBe("2026-12-25-alpha"); expect(Object.prototype.hasOwnProperty.call(calls[1], "project")).toBe(false);
    expect(state.assets.map((a: any) => a.path)).toEqual(["projects/2026-12-25-alpha/exports/a.png"]);
    calls.length = 0; rpc.listAssets = async (input: any) => { calls.push(input); throw new Error("boom"); };
    await ctrl.refreshAssets("s1", { project: "2026-12-25-alpha" });
    expect(calls).toHaveLength(1); expect(String(state.error)).toContain("boom");
  });
  it("fetches other assets with one capped RPC call and falls back to document+web on old servers", async () => {
    const cache = new Map<string, unknown>(), refresh = loadGui("shell/studio-refresh.js", {}, cache), helpers = loadGui("rpc-helpers.js", {}, cache), state: any = helpers.createInitialState(), calls: any[] = [];
    state.sessionId = "s1"; state.assetKind = "other";
    const rpc: any = { listAssets: async (input: any) => { calls.push(input); return { workspaceRoot: "/ws", assets: Array.from({ length: 140 }, (_, i) => ({ path: "notes/doc-" + i + ".md", kind: "document" })) }; } };
    const ctrl = refresh.createRefreshController({ state, rpc, svc: () => ({}), t: (key: string) => key, fire: () => undefined, ensureSession: () => undefined });
    await ctrl.refreshAssets("s1"); expect(calls).toEqual([{ sessionID: "s1", kind: "other", limit: 100 }]); expect(state.assets.length).toBe(100);
    calls.length = 0; state.assets = []; rpc.listAssets = async (input: any) => { calls.push(input); if (input.kind === "other") throw new Error('Invalid kind "other": expected one of image, video, audio, web, document'); const kind = input.kind, count = kind === "document" ? 70 : 50; return { workspaceRoot: "/ws", assets: Array.from({ length: count }, (_, i) => ({ path: kind + "/file-" + i + (kind === "web" ? ".html" : ".md"), kind })) }; };
    await ctrl.refreshAssets("s1"); expect(calls.map((c: any) => c.kind)).toEqual(["other", "document", "web"]); expect(calls.every((c: any) => c.limit === 100)).toBe(true); expect(state.assets.length).toBe(100);
  });
});
