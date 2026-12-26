import { readFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";

const guiDir = join(dirname(fileURLToPath(import.meta.url)), "..", "gui-experimental");

function loadGui(entry: string, ui: unknown, cache: Map<string, unknown>, fromDir: string = guiDir): any {
  const resolved = isAbsolute(entry) ? entry : resolve(fromDir, entry);
  if (cache.has(resolved)) return cache.get(resolved);
  const mod = { exports: {} as any };
  runInNewContext(readFileSync(resolved, "utf8"), {
    module: mod, exports: mod.exports, console, setTimeout, clearTimeout,
    require: (id: string) => (id === "@opencode/ui" ? ui : loadGui(id, ui, cache, dirname(resolved)))
  }, { filename: resolved });
  cache.set(resolved, mod.exports);
  return mod.exports;
}

function makeUi(): any {
  const placed = new WeakSet<object>();
  const place = (children: any) => {
    if (!children) return [];
    const list = Array.isArray(children) ? children : [children];
    for (const child of list) {
      if (child && typeof child === "object" && "kind" in child) {
        if (placed.has(child)) throw new Error("a node can only be placed once");
        placed.add(child);
      }
    }
    return list;
  };
  const node = (kind: string) => (props: any, children?: any) => ({ kind, props: props || {}, children: place(children) });
  const ui: any = {
    text: (text: any, props?: any) => ({ kind: "text", props: { ...(props || {}), text }, children: [] }),
    icon: (name: any, props?: any) => ({ kind: "icon", props: { ...(props || {}), name }, children: [] }),
    hex: (value: any) => ({ color: String(value) })
  };
  for (const kind of ["badge", "row", "col", "box", "button", "segmented", "divider", "tabs", "loader", "virtualList", "canvas", "chart", "collapsible"]) ui[kind] = node(kind);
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
const byKey = (root: any, key: string): any => findAll(root, (node) => node.props && node.props.key === key)[0];
const keysStarting = (root: any, prefix: string): any[] => findAll(root, (node) => String(node.props?.key || "").startsWith(prefix));

function makeEnv(state: Record<string, any> = {}) {
  const ui = makeUi();
  const cache = new Map<string, unknown>();
  const load = (entry: string) => loadGui(entry, ui, cache);
  const calls = { fired: 0, effects: [] as string[] };
  const effect = (name: string) => () => { calls.effects.push(name); };
  const host: any = {
    state: { sessionId: "s1", activeProject: "all", roles: [{ id: "copywriter", label: "Copywriter" }], ...state },
    t: (key: string) => key,
    fire: () => { calls.fired += 1; },
    requestOpen: effect("requestOpen"), refresh: effect("refresh"), setEffortMode: effect("setEffortMode"),
    openInspect: effect("openInspect"), openSubagentSession: effect("openSubagentSession")
  };
  const render = (width = 360) => load("modules/team-module.js").renderTeam({}, host, "s1", { width, contentWidth: width });
  return { host, load, calls, render };
}

const worker = (id: string, status: string, extra: Record<string, any> = {}) => ({ id, label: id, roleId: "copywriter", status, ...extra });
const donutOf = () => makeEnv().load("modules/team-donut.js");
const summary = (attention: number, waiting: number, running: number, completed: number) =>
  ({ total: attention + waiting + running + completed, attention, waiting, running, completed });
const TAU = Math.PI * 2;
const events = (...stamps: string[]) => stamps.map((timestamp, index) => ({ id: "a" + index, kind: "info", text: "e" + index, timestamp }));

describe("computeDonutGeometry", () => {
  it("draws only the track for an empty summary, without percentages", () => {
    const geometry = donutOf().computeDonutGeometry(summary(0, 0, 0, 0));
    expect(geometry.total).toBe(0);
    expect(geometry.shapes).toHaveLength(1);
    expect(geometry.shapes[0]).toMatchObject({ kind: "circle", radius: 46, strokeWidth: 12, stroke: "border-weak" });
    expect(geometry.buckets.map((bucket: any) => bucket.percent)).toEqual([0, 0, 0, 0]);
  });

  it("draws a single non-zero bucket as a full circle in its semantic color", () => {
    const cases: Array<[any, string]> = [
      [summary(2, 0, 0, 0), "status-danger"], [summary(0, 2, 0, 0), "status-warning"],
      [summary(0, 0, 2, 0), "accent"], [summary(0, 0, 0, 2), "status-success"]
    ];
    for (const [input, color] of cases) {
      const geometry = donutOf().computeDonutGeometry(input);
      expect(geometry.shapes).toHaveLength(1);
      expect(geometry.shapes[0]).toMatchObject({ kind: "circle", stroke: color, center: [60, 60], radius: 46 });
    }
  });

  it("draws exact arcs from the top whose sweeps and gaps close the circle", () => {
    const shapes = donutOf().computeDonutGeometry(summary(1, 1, 1, 1)).shapes;
    expect(shapes.map((shape: any) => shape.stroke)).toEqual(["status-danger", "status-warning", "accent", "status-success"]);
    const gap = 3 / 46;
    shapes.forEach((shape: any, index: number) => {
      const cursor = -Math.PI / 2 + index * TAU / 4;
      expect(shape).toMatchObject({ kind: "arc", cap: "butt", strokeWidth: 12, radius: 46 });
      expect(shape.startAngle).toBeCloseTo(cursor + gap / 2, 10);
      expect(shape.endAngle).toBeCloseTo(cursor + TAU / 4 - gap / 2, 10);
    });
    const drawn = shapes.reduce((sum: number, shape: any) => sum + shape.endAngle - shape.startAngle, 0);
    expect(drawn + gap * 4).toBeCloseTo(TAU, 10);
  });

  it("shrinks the gap for a tiny slice so it never inverts", () => {
    const tiny = donutOf().computeDonutGeometry(summary(1, 0, 0, 999)).shapes[0];
    const sweep = TAU / 1000;
    expect(tiny.endAngle - tiny.startAngle).toBeCloseTo(sweep * 0.75, 10);
  });

  it("rounds percentages by largest remainder so they sum to 100", () => {
    const percents = (input: any) => donutOf().computeDonutGeometry(input).buckets.map((bucket: any) => bucket.percent);
    expect(percents(summary(1, 1, 1, 0))).toEqual([34, 33, 33, 0]);
    expect(percents(summary(1, 2, 3, 1))).toEqual([14, 29, 43, 14]);
    expect(percents(summary(1, 0, 0, 999))).toEqual([0, 0, 0, 100]);
  });
});

describe("Overview status summary", () => {
  it("has no flow canvas, KPI strip or raw activity feed", () => {
    const env = makeEnv({
      workerDetails: [worker("w1", "running")], toolHealth: { mcpServers: [{ name: "oc-gimp", status: "connected" }] },
      activity: events("2026-12-26T09:00:00Z"), teamSections: { setup: true }
    });
    const tree = env.render(900);
    expect(keysStarting(tree, "team-flow")).toEqual([]);
    expect(keysStarting(tree, "team-kpi")).toEqual([]);
    expect(keysStarting(tree, "team-activity")).toEqual([]);
    expect(findAll(tree, (node) => node.kind === "virtualList")).toEqual([]);
  });

  it("shows four mutually exclusive counts that add up to the total", () => {
    const env = makeEnv({
      workerDetails: [
        worker("a", "failed"), worker("b", "running", { health: "stalled_warning" }), worker("c", "queued"),
        worker("d", "running"), worker("e", "completed"), worker("f", "completed")
      ]
    });
    const tree = env.render();
    const counts = ["attention", "waiting", "running", "completed"].map((id) => Number(byKey(tree, "team-donut-count-" + id).props.text));
    expect(counts).toEqual([2, 1, 1, 2]);
    expect(byKey(tree, "team-donut-total").props.text).toBe("6");
    expect(counts.reduce((sum, value) => sum + value, 0)).toBe(6);
    const percents = ["attention", "waiting", "running", "completed"].map((id) => parseInt(byKey(tree, "team-donut-percent-" + id).props.text, 10));
    expect(percents.reduce((sum, value) => sum + value, 0)).toBe(100);
    expect(byKey(tree, "team-donut-canvas").props).toMatchObject({ w: 120, h: 120, viewBox: [120, 120] });
    expect(byKey(tree, "team-donut-center").props).toMatchObject({ pin: { left: 0, top: 0 }, w: 120, h: 120 });
  });

  it("shows an honest empty donut without a legend or percentages", () => {
    const tree = makeEnv().render();
    expect(byKey(tree, "team-donut-total").props.text).toBe("0");
    expect(byKey(tree, "team-donut-canvas").props.shapes).toHaveLength(1);
    expect(byKey(tree, "team-donut-empty").props.text).toBe("No delegated workers in this session.");
    expect(keysStarting(tree, "team-donut-percent-")).toEqual([]);
  });

  it("places the legend beside the donut only on wide panes", () => {
    const env = makeEnv({ workerDetails: [worker("a", "running")] });
    // The pane's 12pt padding comes off each side before the 440 threshold.
    expect(byKey(env.render(463), "team-donut").kind).toBe("col");
    expect(byKey(env.render(464), "team-donut").kind).toBe("row");
  });

  it("omits the activity chart without three timestamps spanning real time", () => {
    for (const activity of [
      [],
      events("2026-12-26T09:00:00Z", "2026-12-26T09:05:00Z", "not-a-date"),
      events("2026-12-26T09:00:00Z", "2026-12-26T09:00:00Z", "2026-12-26T09:00:00Z")
    ]) {
      expect(byKey(makeEnv({ activity }).render(), "team-activity-chart")).toBeUndefined();
    }
  });

  it("bins real timestamps into a bar chart with at most 12 bins", () => {
    const three = makeEnv({ activity: events("2026-12-26T09:00:00Z", "2026-12-26T09:00:01Z", "2026-12-26T09:10:00Z") });
    const chart = byKey(three.render(), "team-activity-chart");
    expect(chart.props.kind).toBe("bar");
    expect(Array.from(chart.props.series[0].values)).toEqual([2, 0, 1]);

    const many = makeEnv({ activity: events(...Array.from({ length: 30 }, (_, i) => new Date(Date.UTC(2026, 11, 26, 9, i)).toISOString())) });
    const values = Array.from<number>(byKey(many.render(), "team-activity-chart").props.series[0].values);
    expect(values).toHaveLength(12);
    expect(values.reduce((sum, value) => sum + value, 0)).toBe(30);
  });
});

describe("Overview cards", () => {
  it("lists at most four active runs, selects one into the inspector and links the rest to the queue", () => {
    const env = makeEnv({ workerDetails: ["a", "b", "c", "d", "e", "f"].map((id) => worker(id, "running", { taskSummary: "Task " + id })) });
    let tree = env.render();
    expect(findAll(tree, (node) => /^team-active-run-\d+$/.test(String(node.props?.key)))).toHaveLength(4);
    expect(byKey(tree, "worker-task-0").props).toMatchObject({ text: "Task a", truncate: true });
    expect(byKey(tree, "worker-role-0").props.text).toBe("Copywriter");
    expect(byKey(tree, "team-active-more").props.text).toBe("+2 more");

    byKey(tree, "team-active-run-1").props.onPress();
    expect(env.host.state.teamSelection).toEqual({ kind: "worker", id: "b" });
    tree = env.render();
    expect(byKey(tree, "team-inspector")).toBeTruthy();
    byKey(tree, "team-active-more").props.onPress();
    expect(env.host.state).toMatchObject({ teamView: "queue", teamQueueLane: "running" });
  });

  it("shows a quiet state without active runs", () => {
    const tree = makeEnv({ workerDetails: [worker("a", "completed")] }).render();
    expect(byKey(tree, "workers-empty").props.text).toBe("No workers are running right now.");
    expect(byKey(tree, "team-active-run-0")).toBeUndefined();
  });

  it("omits the highlight card without a real result", () => {
    expect(byKey(makeEnv({ workerDetails: [worker("a", "completed")] }).render(), "team-result-card")).toBeUndefined();
  });

  it("highlights the latest completed result and opens it in the inspector", () => {
    const env = makeEnv({ workerDetails: [
      worker("old", "completed", { resultExcerpt: "Old result", endedAt: "2026-12-26T09:00:00Z" }),
      worker("new", "completed", { resultExcerpt: "New result", endedAt: "2026-12-26T10:00:00Z" })
    ] });
    const card = byKey(env.render(), "team-result-card");
    expect(byKey(card, "team-result-excerpt").props.text).toBe("New result");
    card.props.onPress();
    expect(env.host.state.teamSelection).toEqual({ kind: "worker", id: "new" });
  });

  it("highlights a chair synthesis and jumps to the Lab", () => {
    const env = makeEnv({ creativeLabDecision: { projectId: "p", path: "concepts.md", title: "Concepts", updatedAt: "", excerpt: "Pick route B", hasRecommendation: true } });
    const card = byKey(env.render(), "team-result-card");
    expect(byKey(card, "team-result-title").props.text).toBe("Chair synthesis");
    expect(byKey(card, "team-result-excerpt").props.text).toBe("Pick route B");
    card.props.onPress();
    expect(env.host.state).toMatchObject({ teamView: "lab", labDetailId: "synthesis" });
  });

  it("keeps Studio setup closed by default and builds it on toggle", () => {
    const env = makeEnv({ effortMode: "balanced", brandSummary: { brandName: "Acme", hasProfile: true } });
    let tree = env.render();
    const setup = byKey(tree, "team-setup");
    expect(setup.kind).toBe("collapsible");
    expect(setup.props).toMatchObject({ open: false, title: "Team setup", w: "full", minW: 0 });
    for (const key of ["team-effort-col", "team-health-card", "team-roles-col", "team-env-col"]) expect(byKey(tree, key), key).toBeUndefined();
    setup.props.onToggle({ open: true });
    tree = env.render();
    expect(byKey(tree, "team-setup").props.open).toBe(true);
    for (const key of ["team-effort-col", "team-health-card", "team-roles-col", "team-env-col"]) expect(byKey(tree, key), key).toBeTruthy();
  });

  it("renders without side effects", () => {
    const env = makeEnv({
      workerDetails: [worker("a", "running"), worker("b", "completed", { resultExcerpt: "Done" })],
      teamSections: { setup: true, roles: true }, teamSelection: { kind: "worker", id: "a" },
      activity: events("2026-12-26T09:00:00Z", "2026-12-26T09:01:00Z", "2026-12-26T09:02:00Z")
    });
    const before = JSON.stringify(env.host.state);
    env.render();
    env.render(900);
    expect(env.calls).toEqual({ fired: 0, effects: [] });
    expect(JSON.stringify(env.host.state)).toBe(before);
  });

  it("places every Rune UI node at most once across all Team views at narrow and wide widths", () => {
    for (const teamView of ["overview", "graph", "timeline", "lab", "queue"]) {
      for (const width of [360, 640, 960]) {
        const env = makeEnv({
          teamView,
          refreshedAt: Date.parse("2026-12-26T10:05:00Z"),
          workerDetails: [
            worker("w1", "running", { startedAt: "2026-12-26T10:00:00Z", taskSummary: "Draft copy" }),
            worker("s1", "completed", {
              roleId: "creative-lab-seat", seatLabel: "Seat A", seatRound: "ideation", seatLens: "Bold",
              startedAt: "2026-12-26T10:00:10Z", endedAt: "2026-12-26T10:02:00Z", resultExcerpt: "Angle 1"
            })
          ],
          teamSelection: { kind: "worker", id: "w1" }
        });
        expect(() => env.render(width)).not.toThrow();
      }
    }
  });
});
