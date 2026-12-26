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
    icon: (name: any, props?: any) => ({ kind: "icon", props: { ...(props || {}), name }, children: [] }),
    hex: (value: any) => ({ color: String(value) })
  };
  for (const kind of ["badge", "row", "col", "box", "button", "segmented", "divider", "tabs", "virtualList", "canvas", "loader"]) ui[kind] = node(kind);
  return ui;
}

function findKey(root: any, key: string): any {
  if (Array.isArray(root)) {
    for (const entry of root) { const found = findKey(entry, key); if (found) return found; }
    return undefined;
  }
  if (!root || typeof root !== "object") return undefined;
  return root.props?.key === key ? root : findKey(root.children, key);
}

const plain = (value: unknown) => JSON.parse(JSON.stringify(value));
const tick = () => new Promise((done) => setTimeout(done, 0));

function loader() {
  const cache = new Map<string, unknown>();
  const ui = makeUi();
  return (entry: string) => loadGui(entry, { "@opencode/ui": ui }, cache);
}

function makeHost() {
  const load = loader();
  const server: { state: any; calls: string[] } = { state: {}, calls: [] };
  const editor = () => { let text = ""; return { Text: () => text, SetText: (v: string) => { text = v; }, Version: () => 0 }; };
  const services: Record<string, any> = {
    Server: {
      RpcAsync: async (_id: string, method: string) => {
        server.calls.push(method);
        if (method === "getState") return { ok: true, json: { output: server.state } };
        return { ok: true, json: { output: { workspaceRoot: "/ws", assets: [] } } };
      }
    },
    I18n: { T: (key: string) => key },
    System: { Now: () => 1000 },
    Toast: { Info: () => undefined, Error: () => undefined },
    Sessions: { Get: () => null, Routed: () => null, Open: () => [] }
  };
  const ctx = {
    CreateSignal: () => ({ Version: () => 0, Fire: () => undefined, Connect: () => undefined }),
    GetService: (name: string) => services[name] || { Stop: () => undefined, Close: () => undefined, Release: () => undefined },
    CreateEditor: editor
  };
  return { host: load("shell/studio-host.js").createHost(ctx), load, server };
}

const projects = [{ id: "a", path: "projects/a" }, { id: "b", path: "projects/b" }];
const decision = (projectId: string) => ({
  projectId, path: `projects/${projectId}/concepts.md`, title: `Concepts ${projectId}`,
  updatedAt: "2026-12-26T10:00:00Z", excerpt: "Pick B", hasRecommendation: true, truncated: false,
  mediaPaths: [`projects/${projectId}/exports/a.png`, "../outside.png", "/etc/passwd"]
});

describe("worker-state normalization", () => {
  it("never invents timestamps and keeps real ones", () => {
    const workers = loader()("shell/worker-state.js").normalizeWorkerDetails([
      { id: "a", startedAt: "2026-12-26T09:00:00Z" },
      { id: "b", updatedAt: "2026-12-26T09:01:00Z" },
      { id: "c", lastActivityAt: "2026-12-26T09:02:00Z" }
    ]);
    expect(workers.map((w: any) => [w.startedAt, w.updatedAt])).toEqual([
      ["2026-12-26T09:00:00Z", ""], ["", "2026-12-26T09:01:00Z"], ["", "2026-12-26T09:02:00Z"]
    ]);
    const cards = loader()("modules/team-cards.js");
    const merged = cards.mergeWorkers({ workerDetails: workers });
    expect(merged.map((w: any) => [w.startedAt, w.updatedAt])).toEqual(workers.map((w: any) => [w.startedAt, w.updatedAt]));
  });

  it("does not use a session's update time as its start time", () => {
    const sessions = { Get: () => null, Routed: () => ({ id: "root" }), Open: () => [{ id: "child", parentId: "root", busy: true, updatedAt: "2026-12-26T09:00:00Z" }] };
    const cards = loader()("modules/team-cards.js");
    const host = { svc: (name: string) => name === "Sessions" ? sessions : null };
    const merged = cards.mergeWorkers({ sessionId: "root" }, host, "root");
    expect(merged[0]).toMatchObject({ startedAt: "", updatedAt: "2026-12-26T09:00:00Z" });
  });

  it("carries a capped result excerpt through normalization and merge", () => {
    const load = loader();
    const workers = load("shell/worker-state.js").normalizeWorkerDetails([{ id: "a", resultExcerpt: "x".repeat(5000) }, { id: "b" }]);
    expect(workers[0].resultExcerpt).toHaveLength(2000);
    expect(workers[1].resultExcerpt).toBe("");
    expect(load("modules/team-cards.js").mergeWorkers({ workerDetails: workers })[0].resultExcerpt).toHaveLength(2000);
  });

  it("normalizes a Creative Lab decision and drops unusable or escaping paths", () => {
    const normalize = loader()("shell/worker-state.js").normalizeCreativeLabDecision;
    expect(plain(normalize(decision("a")))).toEqual({ ...decision("a"), mediaPaths: ["projects/a/exports/a.png"] });
    // A workspace without projects reports its root document with no projectId.
    expect(plain(normalize({ path: "concepts.md", excerpt: "x" }))).toMatchObject({ projectId: "", path: "concepts.md" });
    for (const bad of [undefined, null, "x", {}, { projectId: "a" }, { ...decision("a"), path: "../concepts.md" }]) {
      expect(normalize(bad)).toBeNull();
    }
  });
});

describe("team-data buckets", () => {
  it("assigns each worker exactly one bucket, first match wins", () => {
    const data = loader()("modules/team-data.js");
    const cases: Array<[any, string]> = [
      [{ status: "failed" }, "attention"],
      [{ status: "running", health: "stalled_warning" }, "attention"],
      [{ status: "queued", health: "loop_detected" }, "attention"],
      [{ status: "completed", health: "interrupted_loop" }, "attention"],
      [{ status: "completed", health: "stalled_warning" }, "completed"],
      [{ status: "queued" }, "waiting"],
      [{ status: "pending" }, "waiting"],
      [{ status: "idle" }, "waiting"],
      [{ status: "running", phase: "thinking" }, "running"],
      [{ status: "active" }, "running"],
      [{ status: "completed" }, "completed"]
    ];
    expect(cases.map(([worker]) => data.bucketOf(worker))).toEqual(cases.map(([, bucket]) => bucket));
    const summary = data.summarizeWorkers(cases.map(([worker]) => worker));
    expect(plain(summary)).toEqual({ total: 11, attention: 4, waiting: 3, running: 2, completed: 2 });
  });
});

const touched = () => ({
  teamView: "graph", teamSelection: { kind: "worker", id: "w1" }, teamGraphCamera: { scale: 2, x: 3, y: 4 },
  teamGraphDrag: { x: 1 }, teamGraphFoldDone: true, teamTimelineView: { zoom: 2, start: 5 }, teamTimelineFilter: "workers",
  teamQueueLane: "done", labDetailId: "w1", labReturnId: "w1", teamSections: { roles: true }, creativeLabDecision: decision("a")
});

describe("team UI state", () => {
  const identity = { sessionId: "s1", sessionDirectory: "/ws", sessionServer: "srv", activeProject: "a" };

  it("resets to defaults per session and keeps the view on project switch", () => {
    const ui = loader()("shell/team-ui-state.js");
    const state: any = touched();
    ui.resetProjectTeamUiState(state);
    expect(state).toMatchObject({ teamView: "graph", labDetailId: "", labReturnId: "", creativeLabDecision: null, teamSelection: null, teamGraphCamera: null, teamGraphDrag: null, teamQueueLane: "done" });
    ui.resetTeamUiState(state);
    expect(plain(state)).toMatchObject({
      teamView: "overview", teamSelection: null, teamGraphCamera: null, teamGraphDrag: null, teamGraphFoldDone: false,
      teamTimelineView: { zoom: 1, start: 0 }, teamTimelineFilter: "all", teamQueueLane: "running", labDetailId: "", labReturnId: "", teamSections: {}
    });
  });

  it("snapshots without drag state and restores only on exact identity", () => {
    const ui = loader()("shell/team-ui-state.js");
    const snap = plain(ui.snapshotTeamUiState({ ...touched(), ...identity }));
    expect(snap).toMatchObject({ sessionId: "s1", directory: "/ws", server: "srv", activeProject: "a" });
    expect(JSON.stringify(snap)).not.toContain("teamGraphDrag");
    for (const [key, other] of Object.entries({ sessionId: "s2", sessionDirectory: "/other", sessionServer: "x", activeProject: "b" })) {
      const state: any = { ...identity, [key]: other };
      expect(ui.restoreTeamUiState(state, snap)).toBe(false);
      expect(state.teamView).toBeUndefined();
    }
    const state: any = { ...identity };
    expect(ui.restoreTeamUiState(state, snap)).toBe(true);
    expect(state).toMatchObject({ teamView: "graph", teamQueueLane: "done", labDetailId: "w1" });
  });
});

describe("studio host team wiring", () => {
  it("clears team selection on session switch", () => {
    const { host } = makeHost();
    host.ensureSession("s1", "/ws", "srv");
    Object.assign(host.state, touched());
    host.ensureSession("s2", "/ws", "srv");
    expect(host.state).toMatchObject({ teamView: "overview", teamSelection: null, labDetailId: "", creativeLabDecision: null });
  });

  it("keeps team UI across refreshes and clears only vanished references", async () => {
    const { host, server } = makeHost();
    server.state = { workerDetails: [{ id: "w1", status: "running" }] };
    await host.refresh("s1", "/ws", "srv");
    Object.assign(host.state, touched(), { teamGraphDrag: null });
    await host.refresh("s1", "/ws", "srv");
    expect(host.state).toMatchObject({ teamView: "graph", teamSelection: { kind: "worker", id: "w1" }, labDetailId: "w1", teamQueueLane: "done", teamGraphCamera: { scale: 2 }, teamTimelineView: { zoom: 2 } });
    host.state.teamSelection = { kind: "event", id: "worker-w1" };
    await host.refresh("s1", "/ws", "srv");
    expect(host.state.teamSelection).toEqual({ kind: "event", id: "worker-w1" });
    server.state = { workerDetails: [{ id: "w2", status: "running" }] };
    await host.refresh("s1", "/ws", "srv");
    expect(host.state).toMatchObject({ teamSelection: null, labDetailId: "", teamView: "graph", teamQueueLane: "done" });
  });

  it("restores hot team state on the first matching ensureSession", () => {
    const first = makeHost().host;
    first.ensureSession("s1", "/ws", "srv");
    Object.assign(first.state, touched(), { activeProject: "a" });
    const snap = plain(first.teamSnapshot());

    const { host } = makeHost();
    host.holdTeamSnapshot(snap);
    expect(plain(host.teamSnapshot())).toEqual(snap);
    host.ensureSession("s1");
    expect(host.state.teamView).toBe("overview");
    host.ensureSession("s1", "/ws", "srv");
    expect(host.state).toMatchObject({ activeProject: "a", teamView: "graph", labDetailId: "w1" });

    const other = makeHost().host;
    other.holdTeamSnapshot(snap);
    other.ensureSession("s2", "/ws", "srv");
    other.ensureSession("s1", "/ws", "srv");
    expect(other.state).toMatchObject({ activeProject: "all", teamView: "overview" });
  });

  it("refreshes state on project switch and drops a late decision from the previous project", async () => {
    const { host, server } = makeHost();
    server.state = { projects, creativeLabDecision: decision("a") };
    await host.refresh("s1", "/ws", "srv");
    await host.setActiveProject("a", "s1", "/ws");
    await tick();
    expect(host.state.creativeLabDecision.projectId).toBe("a");
    host.state.labDetailId = "synthesis";
    const before = server.calls.filter((method) => method === "getState").length;
    const pending = host.setActiveProject("b", "s1", "/ws");
    expect(host.state).toMatchObject({ creativeLabDecision: null, labDetailId: "" });
    await pending;
    await tick();
    expect(server.calls.filter((method) => method === "getState").length).toBeGreaterThan(before);
    expect(host.state).toMatchObject({ activeProject: "b", creativeLabDecision: null });
    server.state = { projects, creativeLabDecision: decision("b") };
    await host.refresh("s1", "/ws", "srv");
    expect(host.state.creativeLabDecision.projectId).toBe("b");
    server.state = { projects, creativeLabDecision: decision("a") };
    await host.refresh("s1", "/ws", "srv");
    expect(host.state.creativeLabDecision.projectId).toBe("b");
  });
});

describe("Creative Lab decision under All projects", () => {
  const apply = (activeProject: string | undefined, rows: unknown[]) => {
    const state: any = { activeProject };
    loader()("shell/studio-state.js").applyServerState(state, { projects: rows, creativeLabDecision: decision("a") }, 1, (key: string) => key);
    return state.creativeLabDecision;
  };

  it("drops a late project decision when several projects are listed", () => {
    expect(apply("all", projects)).toBeNull();
    expect(apply(undefined, projects)).toBeNull();
  });

  it("keeps it for a single project or the matching selection", () => {
    expect(apply("all", [projects[0]])).toMatchObject({ projectId: "a" });
    expect(apply("a", projects)).toMatchObject({ projectId: "a" });
  });
});

describe("team inspector and locales", () => {
  it("shows reported values, localized fallbacks and only wired actions", () => {
    const load = loader();
    const inspector = load("modules/team-inspector.js");
    const calls: string[] = [];
    const host = { state: { teamSelection: { kind: "worker", id: "w1" } }, t: (key: string) => key, fire: () => undefined, openSubagentSession: (id: string) => calls.push(id), openInspect: () => calls.push("inspect") };
    const tree = inspector.renderInspector(host, { id: "w1", label: "Copy", status: "failed", failureClass: "timeout", resultExcerpt: "Partial" });
    expect(findKey(tree, "team-inspector-status").props.text).toBe("failed");
    expect(findKey(tree, "team-inspector-status-icon").props.color).toBe("status-danger");
    expect(findKey(tree, "team-inspector-failure-value").props.text).toBe("timeout");
    expect(findKey(tree, "team-inspector-result-value").props.text).toBe("Partial");
    expect(findKey(tree, "team-inspector-model-value").props.text).toBe("Not reported");
    expect(findKey(tree, "team-inspector-range-value").props.text).toBe("Not reported → Not reported");
    expect(findKey(tree, "team-inspector-open-session")).toBeUndefined();
    findKey(tree, "team-inspector-inspect").props.onPress();
    findKey(tree, "team-inspector-close").props.onPress();
    expect(calls).toEqual(["inspect"]);
    expect(host.state.teamSelection).toBeNull();

    const main = { kind: "col", props: { key: "main" }, children: [] };
    expect(inspector.withInspector({ contentWidth: 900 }, main, tree).kind).toBe("row");
    expect(inspector.withInspector({ contentWidth: 899 }, main, tree).kind).toBe("col");
    expect(inspector.withInspector({ contentWidth: 900 }, main, null)).toBe(main);
  });

  it("keeps EN and TR key sets identical and free of the forbidden root", () => {
    const read = (name: string) => readFileSync(join(guiDir, "locales", name), "utf8");
    const en = JSON.parse(read("en.json"));
    const tr = JSON.parse(read("tr.json"));
    expect(Object.keys(tr)).toEqual(Object.keys(en));
    expect(read("tr.json").toLocaleLowerCase("tr")).not.toContain(["yar", "at"].join(""));
    expect(tr["team.view.lab"]).toBe("Kreatif Lab");
  });
});
