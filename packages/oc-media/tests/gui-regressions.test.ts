import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";

const guiDir = join(dirname(fileURLToPath(import.meta.url)), "..", "gui-experimental");

function loadGui(
  entry: string,
  overrides: Record<string, unknown> = {},
  cache: Map<string, unknown> = new Map(),
): any {
  if (cache.has(entry)) return cache.get(entry);
  const filename = join(guiDir, entry);
  const mod = { exports: {} as any };
  const sandbox: Record<string, unknown> = {
    module: mod,
    exports: mod.exports,
    console,
    setTimeout,
    clearTimeout,
    require: (id: string) => {
      if (Object.prototype.hasOwnProperty.call(overrides, id)) return overrides[id];
      if (id.startsWith("./")) return loadGui(id.slice(2), overrides, cache);
      throw new Error(`Unexpected GUI require: ${id}`);
    },
  };
  runInNewContext(readFileSync(filename, "utf8"), sandbox, { filename });
  cache.set(entry, mod.exports);
  return mod.exports;
}

function fakeEditor(initial = ""): any {
  let text = initial;
  return {
    Text: () => text,
    SetText: (value: unknown) => {
      text = String(value || "");
    },
    Version: () => 0,
  };
}

function makeFakeUi(): any {
  const node = (kind: string) => (props: any, children?: any) => ({
    kind,
    props: props || {},
    children: children || [],
  });
  return {
    text: node("text"),
    badge: node("badge"),
    row: node("row"),
    col: node("col"),
    button: node("button"),
    segmented: node("segmented"),
    divider: node("divider"),
    icon: node("icon"),
    field: node("field"),
    splitPane: node("splitPane"),
  };
}

function findNode(root: any, predicate: (node: any) => boolean): any {
  if (!root) return undefined;
  if (Array.isArray(root)) {
    for (const entry of root) {
      const found = findNode(entry, predicate);
      if (found) return found;
    }
    return undefined;
  }
  if (typeof root !== "object") return undefined;
  if (predicate(root)) return root;
  return findNode(root.children, predicate);
}

describe("GUI media-actions fail-closed regressions", () => {
  it("does not apply rejected non-URL paths to preview or compare state", async () => {
    const cache = new Map<string, unknown>();
    const rpcHelpers = loadGui("rpc-helpers.js", {}, cache);
    const mediaActions = loadGui("media-actions.js", {}, cache);
    const state = rpcHelpers.createInitialState();
    state.sessionId = "s1";
    state.previewPath = "assets/safe.png";
    state.tab = "preview";
    const applied: string[] = [];
    const toasts: unknown[][] = [];
    const deps = {
      svc: () => ({ OpenPanel: () => undefined }),
      t: (key: string) => key,
      state,
      editors: {
        path: fakeEditor("assets/safe.png"),
        compareA: fakeEditor("assets/a.png"),
        compareB: fakeEditor("assets/b.png"),
      },
      fire: () => undefined,
      toastInfo: (...args: unknown[]) => toasts.push(["info", ...args]),
      toastError: (...args: unknown[]) => toasts.push(["error", ...args]),
      ensureSession: () => undefined,
      setPreviewPath: (path: string) => {
        applied.push(path);
        state.previewPath = path;
      },
      rpc: {
        requestPreview: async () => ({
          ok: false,
          error: "Path is outside the workspace.",
          normalizedPath: "../outside.png",
        }),
      },
    };
    const actions = mediaActions.createMediaActions(deps);

    const studio = await actions.requestOpen({
      sessionId: "s1",
      path: "../outside.png",
      mode: "studio",
    });
    expect(studio.ok).toBe(false);
    expect(state.previewPath).toBe("assets/safe.png");
    expect(state.tab).toBe("preview");
    expect(applied).toEqual([]);
    expect(toasts).toHaveLength(1);

    state.tab = "compare";
    state.compareA = "assets/a.png";
    state.compareB = "assets/b.png";
    const compare = await actions.requestOpen({
      sessionId: "s1",
      path: "../outside.png",
      mode: "compare",
    });
    expect(compare.ok).toBe(false);
    expect(state.compareA).toBe("assets/a.png");
    expect(state.compareB).toBe("assets/b.png");
    expect(state.tab).toBe("compare");
    expect(toasts).toHaveLength(2);
  });
});

describe("GUI rpc routing and studio host regressions", () => {
  it("only uses Sessions.Routed() when sid is empty or matches routed id", () => {
    const rpcHelpers = loadGui("rpc-helpers.js");
    const state = rpcHelpers.createInitialState();
    state.sessionDirectory = "C:\\cached";
    state.sessionServer = "cached-server";
    let routed: any = { id: "other", directory: "/other", serverId: "other-server" };
    const svc = (name: string) => {
      if (name === "Sessions") {
        return { Get: () => null, Routed: () => routed };
      }
      return null;
    };
    expect(rpcHelpers.resolveRpcOptions(svc, state, "wanted")).toEqual({
      directory: "C:\\cached",
      server: "cached-server",
    });

    routed = { id: "wanted", directory: "/wanted", serverId: "wanted-server" };
    expect(rpcHelpers.resolveRpcOptions(svc, state, "wanted")).toEqual({
      directory: "/wanted",
      server: "wanted-server",
    });
    expect(rpcHelpers.resolveRpcOptions(svc, { sessionDirectory: "", sessionServer: "" }, "")).toEqual({
      directory: "/wanted",
      server: "wanted-server",
    });
  });

  it("resets omitted model/variant state and preserves recent preview metadata", async () => {
    const cache = new Map<string, unknown>();
    const rpcHelpers = loadGui("rpc-helpers.js", {}, cache);
    const studioHost = loadGui("studio-host.js", {}, cache);
    let statePayload: any = {
      effortMode: "auto",
      appliedModel: "openai/gpt#high",
      resolvedDirectorVariant: "high",
      directorId: "creative-director",
      roles: [],
      activeWorkers: [],
      recentPreviews: [
        { path: "assets/a.png", mode: "compare", compareWith: "assets/b.png", requestedAt: "t" },
        { path: "assets/c.png", mode: "studio" },
        { path: "assets/d.png" },
      ],
    };
    let setEffortPayload: any = { effortMode: "auto" };
    const server = {
      RpcAsync: async (_id: string, method: string) => {
        if (method === "getState") return { ok: true, json: { output: statePayload } };
        if (method === "setEffort") return { ok: true, json: { output: setEffortPayload } };
        if (method === "listAssets") {
          return { ok: true, json: { output: { workspaceRoot: "/ws", assets: [] } } };
        }
        throw new Error(`unexpected method ${method}`);
      },
    };
    const toasts: unknown[] = [];
    const service = (name: string): any => {
      if (name === "Server") return server;
      if (name === "I18n") return { T: (key: string) => key };
      if (name === "Toast") {
        return { Info: (...args: unknown[]) => toasts.push(args), Error: (...args: unknown[]) => toasts.push(args) };
      }
      if (name === "System") return { Now: () => 12345 };
      if (name === "Sessions") return { Get: () => null, Routed: () => null };
      if (name === "Layout") return { OpenPanel: () => undefined };
      if (name === "Video") return { Open: () => 1, Release: () => undefined };
      return { Stop: () => undefined, Close: () => undefined, Release: () => undefined };
    };
    const ctx = {
      CreateSignal: () => ({ Version: () => 0, Fire: () => undefined, Connect: () => undefined }),
      GetService: service,
      CreateEditor: (initial: string) => fakeEditor(initial),
    };
    const host = studioHost.createHost(ctx);
    await host.refresh("s1", "/ws", "srv");
    expect(host.state.appliedModel).toBe("openai/gpt#high");
    expect(host.state.resolvedDirectorVariant).toBe("high");
    expect(host.state.recentPreviews).toEqual([
      { path: "assets/a.png", mode: "compare", compareWith: "assets/b.png" },
      { path: "assets/c.png", mode: "studio" },
      { path: "assets/d.png" },
    ]);

    statePayload = {
      effortMode: "auto",
      directorId: "creative-director",
      roles: [],
      activeWorkers: [],
      recentPreviews: [],
    };
    await host.refresh("s1");
    expect(host.state.appliedModel).toBe("");
    expect(host.state.resolvedDirectorVariant).toBe("");

    host.state.appliedModel = "openai/gpt#high";
    host.state.resolvedDirectorVariant = "high";
    setEffortPayload = { effortMode: "auto" };
    await host.setEffortMode("s1", "auto");
    expect(host.state.appliedModel).toBe("");
    expect(host.state.resolvedDirectorVariant).toBe("");
  });

  it("reopens compare and studio previews accurately from the Team tab", async () => {
    const cache = new Map<string, unknown>();
    const rpcHelpers = loadGui("rpc-helpers.js", {}, cache);
    const teamTab = loadGui("team-tab.js", { "@opencode/ui": makeFakeUi() }, cache);
    const calls: any[] = [];
    const state = rpcHelpers.createInitialState();
    state.sessionId = "s1";
    state.recentPreviews = [
      { path: "assets/a.png", mode: "compare", compareWith: "assets/b.png" },
      { path: "assets/c.png", mode: "studio" },
    ];
    const host = {
      state,
      t: (key: string) => key,
      requestOpen: async (request: any) => {
        calls.push(request);
        return { ok: true };
      },
    };
    const tree = teamTab.renderTeam({}, host, "s1");
    const recentA = findNode(tree, (node) => node.kind === "button" && node.props.key === "recent-0");
    const recentC = findNode(tree, (node) => node.kind === "button" && node.props.key === "recent-1");
    await recentA.props.onPress();
    await recentC.props.onPress();
    expect(calls).toEqual([
      { sessionId: "s1", path: "assets/a.png", mode: "compare", compareWith: "assets/b.png" },
      { sessionId: "s1", path: "assets/c.png", mode: "studio" },
    ]);
  });
});

describe("GUI compare-tab and hot-state regressions", () => {
  it("routes compare path submissions through requestOpen in compare mode", async () => {
    const cache = new Map<string, unknown>();
    const compareTab = loadGui("compare-tab.js", { "@opencode/ui": makeFakeUi() }, cache);
    const calls: any[] = [];
    const state: any = { compareA: "", compareB: "", compareSplit: 0 };
    const host = {
      state,
      t: (key: string) => key,
      fire: () => undefined,
      editors: { compareA: fakeEditor(""), compareB: fakeEditor("") },
      requestOpen: async (request: any) => {
        calls.push(request);
        return { ok: false, normalizedPath: request.path };
      },
    };
    const tree = compareTab.renderCompare({}, host, "s1");
    const fieldA = findNode(tree, (node) => node.kind === "field" && node.props.key === "compare-field-a");
    await fieldA.props.onSubmit({ text: "../outside.png" });
    expect(calls).toEqual([{ sessionId: "s1", path: "../outside.png", mode: "compare" }]);
    expect(state.compareA).toBe("");
  });

  it("restores preview path through setPreviewPath and persists compareSplit on hot reload", () => {
    const cache = new Map<string, unknown>();
    const helpers = loadGui("rpc-helpers.js", {}, cache);
    let savedState: { get?: () => any; restore?: (saved: any) => void } = {};
    const previewCalls: string[] = [];
    const fakeHost = {
      state: helpers.createInitialState(),
      changed: { Version: () => 0, Connect: () => undefined },
      t: (key: string) => key,
      svc: (name: string): any => {
        if (name === "Sessions") {
          return {
            Routed: () => null,
            RoutedChanged: { Connect: () => undefined },
            Get: () => null,
          };
        }
        if (name === "Server") {
          return {
            Connected: { Connect: () => undefined },
            OnEvent: () => ({ Connect: () => undefined }),
          };
        }
        if (name === "Video") return { Changed: { Connect: () => undefined } };
        if (name === "I18n") return { T: (key: string) => key, Changed: { Connect: () => undefined } };
        return {};
      },
      editors: {
        path: fakeEditor(""),
        compareA: fakeEditor(""),
        compareB: fakeEditor(""),
      },
      ensureSession: () => undefined,
      refresh: async () => undefined,
      cleanupMedia: () => undefined,
      fire: () => undefined,
      dispose: () => undefined,
      setPreviewPath: (path: string) => {
        previewCalls.push(path);
        fakeHost.state.previewPath = path;
      },
    };
    const init = loadGui(
      "init.js",
      {
        "@opencode/plugin": { defineWindow: (factory: any) => factory },
        "@opencode/ui": makeFakeUi(),
        "./studio-host.js": { createHost: () => fakeHost },
        "./studio-panel.js": { renderStudioPanel: () => null },
      },
      cache,
    );
    const contribution = { Refresh: () => undefined };
    const ctx = {
      BindHotState: (get: () => any, restore: (saved: any) => void) => {
        savedState = { get, restore };
      },
      AddPanel: () => contribution,
      AddComposerPill: () => contribution,
      AddSlot: () => contribution,
      AddCommand: () => undefined,
      AddSettingsPage: () => undefined,
      AddMcpTool: () => undefined,
      Disposing: { Connect: () => undefined },
    };
    init(ctx);

    fakeHost.state.tab = "compare";
    fakeHost.state.previewPath = "assets/clip.mp4";
    fakeHost.state.compareA = "assets/a.png";
    fakeHost.state.compareB = "assets/b.png";
    fakeHost.state.compareSplit = 240;
    const saved = savedState.get!();
    expect(saved.compareSplit).toBe(240);

    fakeHost.state.previewPath = "";
    fakeHost.state.compareA = "";
    fakeHost.state.compareB = "";
    fakeHost.state.compareSplit = 0;
    savedState.restore!(saved);
    expect(previewCalls).toEqual(["assets/clip.mp4"]);
    expect(fakeHost.state.previewPath).toBe("assets/clip.mp4");
    expect(fakeHost.state.compareA).toBe("assets/a.png");
    expect(fakeHost.state.compareB).toBe("assets/b.png");
    expect(fakeHost.state.compareSplit).toBe(240);
  });
});
