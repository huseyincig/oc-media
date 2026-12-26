import { readFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";

const guiDir = join(dirname(fileURLToPath(import.meta.url)), "..", "gui-experimental");

function loadGui(entry: string, ui: any, cache: Map<string, unknown>, fromDir: string = guiDir): any {
  const resolved = isAbsolute(entry) ? entry : resolve(fromDir, entry);
  if (cache.has(resolved)) return cache.get(resolved);
  const mod = { exports: {} as any };
  runInNewContext(readFileSync(resolved, "utf8"), {
    module: mod, exports: mod.exports, console, setTimeout, clearTimeout,
    require: (id: string) => {
      if (id === "@opencode/ui") return ui;
      if (id.startsWith(".")) return loadGui(id, ui, cache, dirname(resolved));
      throw new Error(`Unexpected GUI require: ${id}`);
    }
  }, { filename: resolved });
  cache.set(resolved, mod.exports);
  return mod.exports;
}

function makeUi(): any {
  const node = (kind: string) => (props: any, children?: any) => ({ kind, props: props || {}, children: children || [] });
  const ui: any = {
    text: (text: any, props?: any) => ({ kind: "text", props: { ...(props || {}), text }, children: [] }),
    icon: (name: any, props?: any) => ({ kind: "icon", props: { ...(props || {}), name }, children: [] })
  };
  for (const kind of ["badge", "row", "col", "button", "segmented", "tabs", "box", "virtualList", "canvas"]) ui[kind] = node(kind);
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
const findKey = (root: any, key: string): any => findAll(root, (node) => node.props?.key === key)[0];

function makeHost(state: Record<string, any> = {}, extra: Record<string, any> = {}) {
  const ui = makeUi(), cache = new Map<string, unknown>();
  const calls = { open: [] as any[] };
  const host: any = {
    state: { sessionId: "s1", activeProject: "all", ...state },
    t: (key: string) => key,
    fire: () => undefined,
    openInspect: (target: any) => target,
    openSubagentSession: () => undefined,
    requestOpen: async (request: any) => { calls.open.push(request); return { ok: true }; },
    ...extra
  };
  const load = (entry: string) => loadGui(entry, ui, cache);
  const render = (contentWidth = 640) => load("modules/team-trajectory.js").renderTrajectory(host, "s1", { width: contentWidth, contentWidth, height: 600 });
  return { host, load, render, calls };
}

const at = (minute: number, second = 0) => new Date(Date.UTC(2026, 11, 25, 9, minute, second)).toISOString();
const canvasOf = (tree: any) => findKey(tree, "team-trajectory-canvas");
const bars = (tree: any) => canvasOf(tree).props.shapes.filter((s: any) => s.kind === "rect" && s.radius === 3).map((s: any) => ({ x: s.rect[0], y: s.rect[1], w: s.rect[2] }));
const rowKeys = (tree: any) => findAll(tree, (n) => /^team-trajectory-row-/.test(String(n.props?.key))).map((n) => n.props.key.slice("team-trajectory-row-".length));
const worker = (id: string, start: string, end = "", extra: Record<string, unknown> = {}) =>
  ({ id, label: id, roleId: "copywriter", status: end ? "completed" : "running", startedAt: start, endedAt: end, ...extra });
const cost = (shapes: any[]) => shapes.reduce((sum, s) => sum + (s.kind === "path" ? Math.max(8, s.d.length / 8) : s.kind === "arc" ? 32 : 1), 0);

describe("timeline scale", () => {
  const build = (spans: any[], events: any[] = [], refreshedAt = 0) => {
    const env = makeHost({ workerDetails: spans, activity: events, refreshedAt });
    const trajectory = env.load("modules/team-trajectory.js");
    const scale = env.load("modules/team-timeline-scale.js");
    const workers = trajectory.collectSpans(env.host.state);
    const model = scale.buildTimeline(workers, trajectory.collectMilestones(env.host.state, workers), refreshedAt);
    return { scale, model };
  };

  it("maps time monotonically and keeps a 5-minute gap joined", () => {
    const { scale, model } = build([worker("a", at(0), at(1)), worker("b", at(6), at(7))]);
    expect(model.breaks).toHaveLength(0);
    const map = scale.createMapping(model, 400, { zoom: 1, start: 0 });
    const xs = [0, 1, 3, 6, 7].map((m) => map.x(Date.parse(at(m))));
    for (let i = 1; i < xs.length; i += 1) expect(xs[i]).toBeGreaterThan(xs[i - 1]!);
    expect(xs[0]).toBeCloseTo(0, 5);
    expect(xs[4]).toBeCloseTo(400, 5);
  });

  it("splits a gap longer than 5 minutes into a fixed-width break with its real duration", () => {
    const { scale, model } = build([worker("a", at(0), at(1)), worker("b", at(7), at(8))]);
    expect(model.breaks.map((b: any) => b.durationMs)).toEqual([6 * 60000]);
    const map = scale.createMapping(model, 400, { zoom: 1, start: 0 });
    expect(map.x(Date.parse(at(7))) - map.x(Date.parse(at(1)))).toBeCloseTo(28, 5);
  });

  it("keeps the zoom window inside the axis and spaces ticks at least 64pt", () => {
    const { scale, model } = build([worker("a", at(0), at(30))]);
    const map = scale.createMapping(model, 500, { zoom: 4, start: 1 });
    expect(map.x(Date.parse(at(30)))).toBeCloseTo(500, 5);
    const ticks = scale.ticks(model, scale.createMapping(model, 500, { zoom: 1, start: 0 }), 500);
    expect(ticks.length).toBeGreaterThan(1);
    for (let i = 1; i < ticks.length; i += 1) expect(ticks[i].x - ticks[i - 1].x).toBeGreaterThanOrEqual(64);
    expect(ticks[0].elapsedMs).toBe(0);
  });

  it("merges markers within 10pt", () => {
    const { scale } = build([]);
    const merged = scale.clusterMarkers([{ x: 0, id: "a" }, { x: 6, id: "b" }, { x: 40, id: "c" }]);
    expect(merged.map((m: any) => m.ids)).toEqual([["a", "b"], ["c"]]);
  });

  it("never fabricates ends: duration, start-only and running spans stay distinct", () => {
    const { model } = build([
      worker("dur", at(0), "", { status: "completed", durationMs: 60000 }),
      worker("startonly", at(1), "", { status: "completed", lastEventAt: at(3) }),
      worker("live", at(2))
    ], [], Date.parse(at(4)));
    const byId = Object.fromEntries(model.items.map((i: any) => [i.span.workerId, i]));
    expect([byId.dur.shape, byId.dur.end - byId.dur.start]).toEqual(["solid", 60000]);
    expect(byId.startonly).toMatchObject({ shape: "marker", end: Date.parse(at(1)), lastEventTs: Date.parse(at(3)) });
    expect([byId.live.shape, byId.live.end]).toEqual(["open", Date.parse(at(4))]);
  });
});

describe("horizontal timeline rendering", () => {
  const state = () => ({
    refreshedAt: Date.parse(at(8)),
    workerDetails: [worker("w-copy", at(0), at(3), { childSessionId: "child-copy" }), worker("w-art", at(1), at(4)), worker("w-live", at(2))],
    workerHistory: [{ id: "w-none", label: "No Start", roleId: "art-director", status: "failed" }],
    activity: [
      { id: "a-export", kind: "export", workerId: "w-copy", label: "Exported hero", path: "assets/hero.png", timestamp: at(3) },
      { id: "a-tool", kind: "tool", label: "Palette synced", timestamp: at(5) }
    ]
  });

  it("draws overlapping workers on distinct rows at their true positions", () => {
    const tree = makeHost(state()).render(640);
    const [a, b] = bars(tree);
    expect(b.y).toBeGreaterThan(a.y);
    expect(b.x).toBeGreaterThan(a.x);
    expect(b.x).toBeLessThan(a.x + a.w);
    expect(rowKeys(tree)).toEqual(["worker-w-copy", "worker-w-art", "worker-w-live", "session"]);
    expect(findKey(tree, "team-trajectory-row-worker-w-copy").props.h).toBe(32);
    expect(findKey(tree, "team-trajectory-label-worker-w-copy").props.w).toBeLessThanOrEqual(148);
    expect(a.x).toBeGreaterThanOrEqual(148);
  });

  it("keeps a horizontal axis at 340pt with the label above a full-width track", () => {
    const tree = makeHost(state()).render(340);
    const canvas = canvasOf(tree).props;
    expect(canvas.w).toBeLessThanOrEqual(340);
    expect(canvas.viewBox).toEqual([canvas.w, canvas.h]);
    expect(findKey(tree, "team-trajectory-label-worker-w-copy").props).toMatchObject({ h: 16, clip: true, pin: { left: 0, top: 0 } });
    const [a, b] = bars(tree);
    expect(a.x).toBeLessThan(2);
    expect(b.x).toBeGreaterThan(a.x);
    expect(b.x).toBeLessThan(a.x + a.w);
    for (const bar of bars(tree)) expect(bar.x + bar.w).toBeLessThanOrEqual(canvas.w);
    expect(findAll(tree, (n) => n.props.scrollX)).toEqual([]);
  });

  it("lists workers without a start time separately and reports missing ends", () => {
    const env = makeHost({ ...state(), workerDetails: [worker("w-start", at(0), "", { status: "completed" })] });
    const tree = env.render(640);
    expect(rowKeys(tree)).not.toContain("worker-w-none");
    expect(findKey(tree, "team-trajectory-untimed-title").props.text).toBe("Start not reported");
    expect(findKey(tree, "team-trajectory-untimed-worker-w-none")).toBeTruthy();
    expect(findKey(tree, "team-trajectory-event-worker-w-start").props.label).toContain("Not reported");
    expect(bars(tree)).toEqual([]);
  });

  it("renders purely from refreshedAt", () => {
    const env = makeHost(state());
    const snapshot = JSON.stringify(env.host.state);
    const first = JSON.stringify(env.render(640));
    expect(JSON.stringify(env.render(640))).toBe(first);
    expect(JSON.stringify(env.host.state)).toBe(snapshot);
  });

  it("labels idle breaks", () => {
    const env = makeHost({ workerDetails: [worker("a", at(0), at(1)), worker("b", at(12), at(13))] });
    expect(findKey(env.render(640), "team-trajectory-break-0").children[0].props.text).toBe("11m idle");
  });

  it("selects spans into the inspector and markers into event details", async () => {
    const env = makeHost(state());
    findKey(env.render(640), "team-trajectory-event-worker-w-art").props.onPress();
    expect(env.host.state.teamSelection).toEqual({ kind: "worker", id: "w-art" });
    expect(findKey(env.render(640), "team-inspector")).toBeTruthy();

    findKey(env.render(640), "team-trajectory-event-activity-a-export").props.onPress();
    expect(env.host.state.teamSelection).toEqual({ kind: "event", id: "activity-a-export" });
    const tree = env.render(640);
    expect(findKey(tree, "team-trajectory-detail-path").props.text).toBe("assets/hero.png");
    expect(env.calls.open).toHaveLength(0);
    await findKey(tree, "team-trajectory-detail-open").props.onPress();
    expect(env.calls.open).toEqual([{ sessionId: "s1", path: "assets/hero.png", mode: "studio" }]);
    findKey(tree, "team-trajectory-detail-clear").props.onPress();
    expect(env.host.state.teamSelection).toBeNull();
  });

  it("cycles through merged markers so every event stays reachable", () => {
    const env = makeHost({ activity: [
      { id: "e1", kind: "tool", label: "One", timestamp: at(0) },
      { id: "e2", kind: "tool", label: "Two", timestamp: at(0, 1) },
      { id: "e3", kind: "tool", label: "Three", timestamp: at(4) }
    ] });
    let tree = env.render(640);
    expect(findKey(tree, "team-trajectory-cluster-activity-e1").children[0].props.text).toBe("2");
    findKey(tree, "team-trajectory-event-activity-e1").props.onPress();
    tree = env.render(640);
    findKey(tree, "team-trajectory-event-activity-e1").props.onPress();
    expect(env.host.state.teamSelection).toEqual({ kind: "event", id: "activity-e2" });
  });

  it("filters All, Workers, Events and Attention", () => {
    const env = makeHost(state());
    const pick = (value: string) => {
      findKey(env.render(640), "team-trajectory-filter").props.onChange({ value });
      expect(env.host.state.teamTimelineFilter).toBe(value);
      return env.render(640);
    };
    expect(findKey(env.render(640), "team-trajectory-filter").props.items.map((i: any) => i.id)).toEqual(["all", "workers", "events", "attention"]);
    let tree = pick("workers");
    expect(findKey(tree, "team-trajectory-event-activity-a-export")).toBeUndefined();
    tree = pick("events");
    expect(rowKeys(tree)).toEqual(["worker-w-copy", "session"]);
    expect(bars(tree)).toEqual([]);
    tree = pick("attention");
    expect(rowKeys(tree)).toEqual([]);
    expect(findKey(tree, "team-trajectory-untimed-worker-w-none")).toBeTruthy();
  });

  it("zooms, pans and fits, and marks stale data", () => {
    const env = makeHost({ ...state(), stale: true });
    let tree = env.render(640);
    expect(findKey(tree, "team-trajectory-zoom-value").props.text).toBe("1x");
    expect(findKey(tree, "team-trajectory-earlier").props.disabled).toBe(true);
    expect(findKey(tree, "team-trajectory-asof").props.text).toMatch(/^As of \d\d:\d\d$/);
    findKey(tree, "team-trajectory-zoom-in").props.onPress();
    expect(env.host.state.teamTimelineView).toEqual({ zoom: 2, start: 0.25 });
    tree = env.render(640);
    findKey(tree, "team-trajectory-later").props.onPress();
    findKey(env.render(640), "team-trajectory-later").props.onPress();
    expect(env.host.state.teamTimelineView).toEqual({ zoom: 2, start: 0.5 });
    findKey(env.render(640), "team-trajectory-fit").props.onPress();
    expect(env.host.state.teamTimelineView).toEqual({ zoom: 1, start: 0 });
    for (let i = 0; i < 8; i += 1) findKey(env.render(640), "team-trajectory-zoom-in").props.onPress();
    expect(env.host.state.teamTimelineView.zoom).toBe(16);
  });

  it("stays inside the canvas budget with 30 workers and 100 events", () => {
    const env = makeHost({
      workerDetails: Array.from({ length: 30 }, (_, i) => worker("w" + i, at(i % 20), at((i % 20) + 2))),
      activity: Array.from({ length: 100 }, (_, i) => ({ id: "e" + i, kind: "tool", label: "E" + i, timestamp: at(i % 40, i % 60) }))
    });
    for (const width of [340, 960]) {
      const shapes = canvasOf(env.render(width)).props.shapes;
      expect(shapes.length).toBeLessThanOrEqual(2048);
      expect(cost(shapes)).toBeLessThanOrEqual(16384);
    }
  });

  it("treats failed delegation milestones as attention, like the Queue", () => {
    const rows = [
      { id: "d-status", kind: "delegation", label: "Delegation outcome: copywriter", status: "failed", timestamp: at(0) },
      { id: "d-int", kind: "delegation", label: "Turn ended: art-director", status: "interrupted", timestamp: at(1) },
      { id: "d-label", kind: "delegation", label: "motion-designer failed: provider", timestamp: at(2) },
      { id: "d-watch", kind: "delegation", label: "Watchdog error for copywriter", timestamp: at(3) },
      { id: "d-ok", kind: "delegation", label: "Delegation completed: copywriter", status: "completed", timestamp: at(4) },
      { id: "d-nudge", kind: "delegation", label: "Watchdog nudge: previous tool failed", status: "healthy", timestamp: at(5) }
    ];
    const env = makeHost();
    const activity = env.load("shell/worker-state.js").normalizeActivity(rows);
    expect(activity[0].status).toBe("failed");
    env.host.state.activity = activity;
    const phases = env.load("modules/team-trajectory.js").collectMilestones(env.host.state, []).map((e: any) => [e.id, e.phase]);
    expect(phases).toEqual([
      ["activity-d-status", "failed"], ["activity-d-int", "failed"], ["activity-d-label", "failed"],
      ["activity-d-watch", "failed"], ["activity-d-ok", "completed"], ["activity-d-nudge", "completed"]
    ]);
    env.host.state.teamTimelineFilter = "attention";
    env.host.state.activity = [activity[0]];
    const shapes = canvasOf(env.render(640)).props.shapes;
    expect(shapes.find((s: any) => s.kind === "polygon").stroke).toBe("status-danger");
  });

  it("bounds rendered rows for unbounded worker counts and reports the overflow", () => {
    const env = makeHost({
      workerDetails: Array.from({ length: 300 }, (_, i) => worker("w" + i, at(i % 20), at((i % 20) + 2)))
        .concat(worker("bad", at(0), at(1), { status: "failed" }))
        .concat(Array.from({ length: 200 }, (_, i) => worker("u" + i, "")))
    });
    const tree = env.render(640);
    expect(rowKeys(tree)).toHaveLength(80);
    expect(rowKeys(tree)).toContain("worker-bad");
    expect(findKey(tree, "team-trajectory-overflow").props.text).toBe("+221 more rows not shown");
    expect(findAll(tree, (n) => /^team-trajectory-untimed-worker-/.test(String(n.props?.key)))).toHaveLength(80);
    expect(findKey(tree, "team-trajectory-untimed-overflow").props.text).toBe("+120 more rows not shown");
  });

  it("shows an honest empty state", () => {
    const tree = makeHost().render(640);
    expect(findKey(tree, "team-trajectory-empty")).toBeTruthy();
    expect(findKey(tree, "team-trajectory-count").props.text).toBe("0 events");
    expect(canvasOf(tree)).toBeUndefined();
  });
});
