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

interface UiOptions {
  virtualList?: boolean;
}

function makeUi(options: UiOptions = {}): any {
  const node = (kind: string) => (props: any, children?: any) => ({ kind, props: props || {}, children: children || [] });
  const icon = (a: any, props?: any) => ({ kind: "icon", props: typeof a === "string" ? { ...(props || {}), name: a } : (a || {}), children: [] });
  const ui: any = {
    text: (text: any, props?: any) => ({ kind: "text", props: { ...(props || {}), text }, children: [] }),
    icon,
    hex: (value: any) => ({ color: String(value) })
  };
  const kinds = ["badge", "row", "col", "button", "segmented", "divider", "tabs", "loader", "box"];
  if (options.virtualList !== false) kinds.push("virtualList");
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
const findKey = (root: any, key: string): any => findAll(root, (node) => node && node.props && node.props.key === key)[0];

function makeHost(stateOverrides: Record<string, any> = {}, uiOptions: UiOptions = {}) {
  const ui = makeUi(uiOptions);
  const cache = new Map<string, unknown>();
  const load = (entry: string) => loadGui(entry, { "@opencode/ui": ui }, cache);
  const calls = { inspect: [] as any[], subagent: [] as any[], open: [] as any[] };
  const host: any = {
    state: { sessionId: "s1", activeProject: "all", ...stateOverrides },
    t: (key: string) => key,
    fire: () => undefined,
    openInspect: (target: any) => { calls.inspect.push(target); return target; },
    openSubagentSession: (id: any) => { calls.subagent.push(id); return "tab:" + id; },
    requestOpen: async (request: any) => { calls.open.push(request); return { ok: true, normalizedPath: request.path }; }
  };
  return { host, ui, load, calls };
}

describe("OC-Studio Agency Command Center — status queue", () => {
  const queueState = () => ({
    sessionId: "s1",
    activeProject: "all",
    workerDetails: [
      { id: "w-run", label: "Copy Bot", roleId: "copywriter", status: "running", model: "openai/gpt-5", variant: "high", durationMs: 4200, taskSummary: "Write hero copy", childSessionId: "child-run" },
      { id: "w-review", label: "Brand QA", roleId: "brand-guardian", status: "active", model: "openai/gpt-5", taskSummary: "Review palette" },
      { id: "w-fail", label: "Art Lead", roleId: "art-director", status: "failed", durationMs: 800, taskSummary: "Render key art" },
      { id: "w-done", label: "Motion Cut", roleId: "motion-designer", status: "completed", variant: "high", startedAt: "2026-12-25T09:00:00Z", endedAt: "2026-12-25T09:00:10Z", taskSummary: "Export teaser" }
    ],
    workerHistory: [
      { id: "w-arch", label: "Archived Copy", roleId: "copywriter", status: "completed", durationMs: 2200, taskSummary: "Old draft" }
    ],
    activity: [
      { id: "a-exp", kind: "export", label: "Exported hero", path: "assets/hero.png", timestamp: "2026-12-25T09:05:00Z" },
      { id: "a-err", kind: "failed", label: "Render failed", timestamp: "2026-12-25T09:04:00Z" }
    ]
  });

  const card = (tree: any, listKey: string, index: number) => findKey(findKey(tree, listKey).props.renderRow(index), "queue-item-" + index);

  it("classifies the same lanes and preserves real timestamps on every item", () => {
    const env = makeHost(queueState());
    const lanes = env.load("modules/team-queue.js").collectQueue(env.host.state, env.host, "s1");
    expect(Object.fromEntries(Object.entries(lanes).map(([lane, items]: any) => [lane, items.map((i: any) => i.id)]))).toEqual({
      running: ["w-run"], review: ["w-review"], attention: ["w-fail", "a-err"], done: ["w-done", "w-arch", "a-exp"]
    });
    expect(lanes.done[0]).toMatchObject({ startedAt: "2026-12-25T09:00:00Z", endedAt: "2026-12-25T09:00:10Z", timestamp: "" });
    expect(lanes.done[2]).toMatchObject({ timestamp: "2026-12-25T09:05:00Z", startedAt: "", endedAt: "" });
    expect(lanes.running[0]).toMatchObject({ startedAt: "", endedAt: "", timestamp: "" });
  });

  it("shows a pill switcher with one unbounded lane below 760px", () => {
    const env = makeHost(queueState());
    const queue = env.load("modules/team-queue.js");
    let tree = queue.renderQueue(env.host, "s1", { width: 759, contentWidth: 759 });
    const tabs = findKey(tree, "team-queue-tabs");
    expect(tabs.props.value).toBe("running");
    expect(tabs.props.items.map((item: any) => item.label)).toEqual(["Running", "Review / QA", "Attention", "Done"]);
    expect(tabs.props.items.map((item: any) => item.badge)).toEqual(["1", "1", "2", "3"]);
    expect(findKey(tree, "team-queue-columns")).toBeUndefined();
    expect(findKey(tree, "team-queue-total").props.text).toBe("7 items");
    const list = findKey(tree, "team-queue-list");
    expect(list.props).toMatchObject({ count: 1, scrollY: false });
    expect(list.props.maxH).toBeUndefined();
    const row = card(tree, "team-queue-list", 0);
    expect(row.props).toMatchObject({ role: "button", focusable: true, w: "full", minW: 0, clip: true, fill: "surface-2" });
    expect(findKey(row, "queue-label-0").props.text).toBe("Copy Bot");
    expect(findKey(row, "queue-duration-0").props.text).toBe("4.2s");
    expect(findKey(row, "queue-summary-0").props.text).toBe("copywriter · Write hero copy");
    expect(findKey(row, "queue-time-0")).toBeUndefined();

    tabs.props.onChange({ value: "done" });
    expect(env.host.state.teamQueueLane).toBe("done");
    tree = queue.renderQueue(env.host, "s1", { contentWidth: 320 });
    expect(findKey(tree, "team-queue-list").props.count).toBe(3);
    expect(findKey(card(tree, "team-queue-list", 0), "queue-time-0").props.text).toMatch(/^12-25 \d\d:\d\d$/);
  });

  it("shows four equal status columns from 760px", () => {
    const env = makeHost(queueState());
    const tree = env.load("modules/team-queue.js").renderQueue(env.host, "s1", { width: 760, contentWidth: 760 });
    expect(findKey(tree, "team-queue-tabs")).toBeUndefined();
    const columns = findKey(tree, "team-queue-columns");
    expect(columns.props).toMatchObject({ cols: 4, w: "full", minW: 0 });
    expect(columns.children).toHaveLength(4);
    for (const [lane, count] of [["running", 1], ["review", 1], ["attention", 2], ["done", 3]] as const) {
      expect(findKey(tree, `team-queue-column-${lane}-count`).props.text).toBe(`${count} items`);
      expect(findKey(tree, `team-queue-list-${lane}`).props).toMatchObject({ count, scrollY: false });
    }
  });

  it("selects a worker card into the shared Inspector with its actions", () => {
    const env = makeHost(queueState());
    const queue = env.load("modules/team-queue.js");
    const render = () => queue.renderQueue(env.host, "s1", { contentWidth: 320 });
    card(render(), "team-queue-list", 0).props.onPress();
    expect(env.host.state.teamSelection).toEqual({ kind: "worker", id: "w-run" });
    const tree = render();
    expect(card(tree, "team-queue-list", 0).props).toMatchObject({ fill: "surface-selected", border: "border-strong" });
    findKey(tree, "team-inspector-inspect").props.onPress();
    findKey(tree, "team-inspector-open-session").props.onPress();
    expect(env.calls.inspect[0]).toEqual({ kind: "worker", workerId: "w-run", label: "Copy Bot" });
    expect(env.calls.subagent).toEqual(["child-run"]);
  });

  it("selects an activity card and keeps its Preview action", async () => {
    const env = makeHost({ ...queueState(), teamQueueLane: "done" });
    const queue = env.load("modules/team-queue.js");
    const render = () => queue.renderQueue(env.host, "s1", { contentWidth: 320 });
    card(render(), "team-queue-list", 2).props.onPress();
    expect(env.host.state.teamSelection).toEqual({ kind: "event", id: "activity-a-exp" });
    const tree = render();
    expect(findKey(tree, "team-queue-event-title").props.text).toBe("Exported hero");
    await findKey(tree, "team-queue-event-preview").props.onPress();
    expect(env.calls.open[0]).toEqual({ sessionId: "s1", path: "assets/hero.png", mode: "studio" });
    findKey(tree, "team-queue-event-close").props.onPress();
    expect(env.host.state.teamSelection).toBeNull();
  });

  it("falls back to a plain column when ui.virtualList is unavailable", () => {
    const env = makeHost(queueState(), { virtualList: false });
    const tree = env.load("modules/team-queue.js").renderQueue(env.host, "s1");
    const list = findKey(tree, "team-queue-list");
    expect(list.kind).toBe("col");
    expect(findKey(list, "queue-item-0")).toBeTruthy();
    expect(findKey(list, "queue-label-0").props.text).toBe("Copy Bot");
  });

  it("shows an honest Stale warning while keeping the last valid snapshot readable", () => {
    const env = makeHost({ ...queueState(), stale: true });
    const queue = env.load("modules/team-queue.js");
    let tree = queue.renderQueue(env.host, "s1");
    expect(findKey(tree, "team-queue-stale").props).toMatchObject({ text: "Stale", variant: "warning" });
    expect(findKey(tree, "team-queue-stale-note").props.text).toContain("last known snapshot");
    expect(findKey(card(tree, "team-queue-list", 0), "queue-label-0").props.text).toBe("Copy Bot");
    env.host.state.stale = false;
    tree = queue.renderQueue(env.host, "s1");
    expect(findKey(tree, "team-queue-stale")).toBeUndefined();
    expect(findKey(tree, "team-queue-stale-note")).toBeUndefined();
  });

  it("renders an empty-lane state and zero counts when no real workers or queue activity exist", () => {
    const env = makeHost({ workerDetails: [], workerHistory: [], activeWorkers: [], activity: [{ id: "i1", kind: "info", label: "Just a note" }] });
    const tree = env.load("modules/team-queue.js").renderQueue(env.host, "s1");
    expect(findKey(tree, "team-queue-tabs").props.items.map((item: any) => item.badge)).toEqual(["0", "0", "0", "0"]);
    expect(findKey(tree, "team-queue-list")).toBeUndefined();
    expect(findKey(tree, "team-queue-empty").props.text).toBe("Nothing in this lane yet.");
  });

  it("keeps Graph and Queue statuses accurate when watchdog telemetry phase is idle or tool", () => {
    const state = {
      sessionId: "s1",
      activeProject: "all",
      workerDetails: [
        {
          id: "w-motion", label: "Motion Designer", roleId: "motion-designer", status: "running",
          phase: "tool", lastTool: "read", toolCount: 37, taskSummary: "Reference video analysis",
          startedAt: "2026-12-25T09:06:51Z", updatedAt: "2026-12-25T09:07:10Z"
        }
      ],
      workerHistory: [
        {
          id: "w-strategy", label: "Brand Strategist", roleId: "brand-strategist", status: "completed",
          phase: "idle", startedAt: "2026-12-25T09:05:00Z", endedAt: "2026-12-25T09:06:23Z", durationMs: 83000
        }
      ],
      activeWorkers: ["w-motion"],
      activity: [
        { id: "a1", kind: "delegation", label: "Delegated to brand-strategist: research", timestamp: "2026-12-25T09:05:00Z" },
        { id: "a2", kind: "delegation", label: "Delegation completed: brand-strategist", timestamp: "2026-12-25T09:06:23Z" },
        { id: "a3", kind: "delegation", label: "Delegated to motion-designer: video analysis", timestamp: "2026-12-25T09:06:51Z" },
        { id: "a4", kind: "worker", label: "Watchdog nudge (loop detected): motion-designer", timestamp: "2026-12-25T09:06:56Z" },
        { id: "a5", kind: "worker", label: "Watchdog nudge (loop detected): motion-designer", timestamp: "2026-12-25T09:06:57Z" }
      ]
    };
    const env = makeHost(state);
    const graphTree = env.load("modules/team-taskgraph.js").renderTaskGraph(env.host, "s1", { width: 640 });
    expect(findKey(graphTree, "team-graph-node-brand-strategist-status").props.text).toBe("Completed");
    expect(findKey(graphTree, "team-graph-node-motion-designer-status").props.text).toBe("Running");
    expect(findKey(graphTree, "team-graph-active-summary").props.text).toBe("1 active");

    const queue = env.load("modules/team-queue.js");
    const lanes = queue.collectQueue(env.host.state, env.host, "s1");
    expect(lanes.running.map((i: any) => i.id)).toEqual(["w-motion"]);
    expect(lanes.review).toHaveLength(0);
    expect(lanes.attention).toHaveLength(0);
    expect(lanes.done.map((i: any) => i.id)).toEqual(["w-strategy"]);
  });
});
