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
  const calls = { fired: 0 };
  const host: any = {
    state: { sessionId: "s1", activeProject: "all", ...state },
    t: (key: string) => key,
    fire: () => { calls.fired += 1; },
    openInspect: (target: any) => target,
    openSubagentSession: () => undefined,
    ...extra
  };
  const load = (entry: string) => loadGui(entry, ui, cache);
  const render = (layout?: any) => load("modules/team-taskgraph.js").renderTaskGraph(host, "s1", layout);
  return { host, load, render, calls };
}

const layoutFor = (contentWidth: number, height = 700) => ({ width: contentWidth, contentWidth, height });
/** Interactive node cards only: pinned boxes inside the viewport. */
const cards = (tree: any) => findAll(tree, (n) => /^team-graph-node-/.test(String(n.props?.key)) && Boolean(n.props.pin));
const rectOf = (card: any) => ({ x: card.props.pin.left, y: card.props.pin.top, w: card.props.w, h: card.props.h });
const canvasOf = (tree: any) => findKey(tree, "team-graph-canvas");
const edgeShapes = (tree: any) => canvasOf(tree).props.shapes.filter((s: any) => s.kind === "path" && s.stroke !== "border-weak");
function edgeEnds(tree: any): Array<{ from: [number, number]; to: [number, number] }> {
  return edgeShapes(tree).flatMap((shape: any) => shape.d.split("M").filter((part: string) => part.trim()).map((part: string) => {
    const n = (part.match(/-?\d+(\.\d+)?/g) || []).map(Number);
    return { from: [n[0], n[1]] as [number, number], to: [n[n.length - 2], n[n.length - 1]] as [number, number] };
  }));
}
const near = (a: number, b: number) => Math.abs(a - b) <= 0.11;
const isSidePort = (p: [number, number], r: ReturnType<typeof rectOf>) => near(p[1], r.y + r.h / 2) && (near(p[0], r.x) || near(p[0], r.x + r.w));
const isBottomPort = (p: [number, number], r: ReturnType<typeof rectOf>) => near(p[1], r.y + r.h) && p[0] >= r.x && p[0] <= r.x + r.w;
const overlaps = (a: any, b: any) => a.x < b.x + b.w - 0.01 && b.x < a.x + a.w - 0.01 && a.y < b.y + b.h - 0.01 && b.y < a.y + a.h - 0.01;
const cost = (shapes: any[]) => shapes.reduce((sum, s) => sum + (s.kind === "path" ? Math.max(8, s.d.length / 8) : s.kind === "arc" ? 32 : 1), 0);

const graphState = () => ({
  appliedModel: "anthropic/claude-sonnet",
  roles: [{ id: "creative-director", label: "Creative Director" }, { id: "video-editor", label: "Video Edit", custom: true }],
  workerDetails: [
    { id: "w-copy", label: "Copy Bot", roleId: "copywriter", status: "running", taskSummary: "Write hero copy", childSessionId: "child-copy", startedAt: "2026-12-25T09:00:00Z", durationMs: 8000 },
    { id: "w-art", label: "Art Lead", roleId: "art-director", status: "failed", durationMs: 4200 },
    { id: "w-strategy", label: "Brand Strategy", roleId: "brand-strategist", status: "completed" },
    { id: "w-qa", label: "QA Review", roleId: "brand-guardian", status: "running" },
    { id: "w-sound", label: "Sound Lead", roleId: "sound-designer", status: "running" },
    { id: "w-seat-a", label: "Seat A", roleId: "creative-lab-seat", seatLabel: "Seat A", seatRound: "ideation", status: "completed" },
    { id: "w-seat-b", label: "Seat B", roleId: "creative-lab-seat", seatLabel: "Seat B", seatRound: "critique", status: "running" }
  ]
});

describe("run graph model", () => {
  const model = (state: Record<string, any>) => {
    const env = makeHost(state);
    return env.load("modules/team-graph-model.js").buildRunGraph(env.host, env.host.state, "s1");
  };

  it("builds one node per used role, one per Lab seat, and never invents Specialist -> QA edges", () => {
    const graph = model(graphState());
    expect(graph.nodes.map((n: any) => n.key)).toEqual([
      "director", "brand-strategist", "copywriter", "art-director", "brand-guardian", "custom-0", "seat-w-seat-a", "seat-w-seat-b"
    ]);
    expect(graph.edges.map((e: any) => e.from)).toEqual(Array(7).fill("director"));
    // motion-designer and the unused custom role are idle
    expect(graph.idleRoleCount).toBe(2);
  });

  it("uses the latest run per role with an attempt count", () => {
    const graph = model({ workerDetails: [
      { id: "c1", roleId: "copywriter", status: "failed", startedAt: "2026-12-25T09:00:00Z" },
      { id: "c2", roleId: "copywriter", status: "completed", startedAt: "2026-12-25T09:05:00Z" }
    ] });
    const node = graph.nodes.find((n: any) => n.key === "copywriter");
    expect([node.worker.id, node.attemptCount]).toEqual(["c2", 2]);
  });

  it("resolves edges from recorded parentId (worker id, then child session) and breaks cycles", () => {
    const graph = model({ workerDetails: [
      { id: "a", roleId: "art-director", status: "running", childSessionId: "ses-a" },
      { id: "b", roleId: "copywriter", status: "running", parentId: "a" },
      { id: "c", roleId: "motion-designer", status: "running", parentId: "ses-a" },
      { id: "d", roleId: "brand-strategist", status: "running", parentId: "e" },
      { id: "e", roleId: "brand-guardian", status: "running", parentId: "d" },
      { id: "f", roleId: "sound", status: "running", parentId: "unknown" }
    ] });
    const parent = Object.fromEntries(graph.edges.map((e: any) => [e.to, e.from]));
    expect(parent).toMatchObject({ copywriter: "art-director", "motion-designer": "art-director", "art-director": "director", "custom-0": "director" });
    expect([parent["brand-strategist"], parent["brand-guardian"]]).toContain("director");
  });

  it("shows only an idle Director when nothing ran", () => {
    const graph = model({ roles: [] });
    expect(graph.nodes.map((n: any) => [n.key, n.phase])).toEqual([["director", "idle"]]);
    expect(graph.idleRoleCount).toBe(5);
    expect(graph.empty).toBe(true);
  });
});

describe("flow graph rendering", () => {
  it.each([320, 400, 640, 960])("lays out without overlaps and lands edges on card ports at %ipt", (width) => {
    const env = makeHost(graphState());
    const tree = env.render(layoutFor(width));
    const list = cards(tree);
    expect(list).toHaveLength(8);
    const rects = list.map(rectOf);
    for (let i = 0; i < rects.length; i += 1) {
      for (let j = i + 1; j < rects.length; j += 1) expect(overlaps(rects[i], rects[j])).toBe(false);
    }
    const ends = edgeEnds(tree);
    expect(ends).toHaveLength(7);
    const director = rectOf(findKey(tree, "team-graph-node-director"));
    const children = rects.filter((r) => r.x !== director.x || r.y !== director.y);
    for (const edge of ends) {
      expect(isBottomPort(edge.from, director) || isSidePort(edge.from, director)).toBe(true);
      expect(children.filter((r) => isSidePort(edge.to, r))).toHaveLength(1);
    }
    expect(new Set(ends.map((e) => e.to.join())).size).toBe(7);
  });

  it.each([320, 400, 640, 960])("Fit keeps the graph inside the viewport unless clamped at 0.45 (%ipt)", (width) => {
    const env = makeHost(graphState());
    const tree = env.render(layoutFor(width, 900));
    const view = canvasOf(tree).props;
    expect(view.viewBox).toEqual([view.w, view.h]);
    expect(view.w).toBeLessThanOrEqual(width);
    const scale = parseInt(findKey(tree, "team-graph-zoom-value").props.text, 10) / 100;
    expect(scale).toBeGreaterThanOrEqual(0.45);
    expect(scale).toBeLessThanOrEqual(1.35);
    if (scale > 0.45) {
      for (const r of cards(tree).map(rectOf)) {
        expect(r.x).toBeGreaterThanOrEqual(0);
        expect(r.y).toBeGreaterThanOrEqual(0);
        expect(r.x + r.w).toBeLessThanOrEqual(view.w + 0.1);
        expect(r.y + r.h).toBeLessThanOrEqual(view.h + 0.1);
      }
    }
  });

  it("uses one column below 300, two columns below 560 with gutter wiring, then left-to-right layers", () => {
    const env = makeHost(graphState());
    const columns = (width: number) => {
      const tree = env.render(layoutFor(width, 900));
      return new Set(cards(tree).filter((c) => c.props.key !== "team-graph-node-director").map((c) => c.props.pin.left));
    };
    expect(columns(290).size).toBe(1);
    expect(columns(400).size).toBe(2);
    const narrow = env.render(layoutFor(400, 900));
    const director = rectOf(findKey(narrow, "team-graph-node-director"));
    const rects = cards(narrow).map(rectOf).filter((r) => r.y !== director.y);
    const gutterX = canvasOf(narrow).props.w / 2;
    for (const r of rects) expect(r.x + r.w < gutterX || r.x > gutterX).toBe(true);
    const wide = env.render(layoutFor(640, 900));
    const root = rectOf(findKey(wide, "team-graph-node-director"));
    for (const card of cards(wide).filter((c) => c.props.key !== "team-graph-node-director")) {
      expect(card.props.pin.left).toBeGreaterThan(root.x + root.w);
    }
  });

  it("frames Lab seats, shows custom roles, and caps the viewport height", () => {
    const env = makeHost(graphState());
    const tree = env.render(layoutFor(640, 900));
    expect(canvasOf(tree).props.shapes.filter((s: any) => s.kind === "rect")).toHaveLength(1);
    expect(findKey(tree, "team-graph-lab-label").children[0].props.text).toBe("Creative Lab");
    expect(findKey(tree, "team-graph-node-custom-0-label").props.text).toBe("Sound Lead");
    expect(findKey(tree, "team-graph-node-seat-w-seat-a-label").props.text).toBe("Seat A");
    expect(findKey(tree, "team-graph-idle-roles").props.text).toBe("Idle: 2");
    expect(canvasOf(tree).props.h).toBe(560);
    expect(canvasOf(env.render({ contentWidth: 640 })).props.h).toBe(380);
    expect(findKey(tree, "team-graph-viewport").props).toMatchObject({ clip: true, minW: 0 });
  });

  it("keeps canvas within budget for 30 workers", () => {
    const env = makeHost({ workerDetails: Array.from({ length: 30 }, (_, i) => ({
      id: "w" + i, roleId: i % 2 ? "creative-lab-seat" : "role-" + i, status: ["running", "completed", "failed"][i % 3]
    })) });
    for (const width of [320, 960]) {
      const shapes = canvasOf(env.render(layoutFor(width))).props.shapes;
      expect(shapes.length).toBeLessThanOrEqual(150);
      expect(cost(shapes)).toBeLessThanOrEqual(6000);
    }
  });

  it("bounds rendered nodes and summarizes the overflow", () => {
    const rows: any[] = Array.from({ length: 300 }, (_, i) => ({ id: "w" + i, roleId: "role-" + i, status: "completed" }));
    rows.push({ id: "parent", roleId: "parent-role", status: "completed" });
    rows.push({ id: "late", roleId: "late-role", status: "running", parentId: "parent" });
    const env = makeHost({ workerDetails: rows });
    for (const width of [320, 960]) {
      const tree = env.render(layoutFor(width));
      expect(cards(tree)).toHaveLength(60);
      const labels = cards(tree).map((c) => String(c.props.label));
      expect(labels.some((label) => label.startsWith("late "))).toBe(true);
      expect(labels.some((label) => label.startsWith("parent "))).toBe(true);
      expect(edgeEnds(tree)).toHaveLength(59);
      expect(findKey(tree, "team-graph-overflow").props.text).toBe("+243 more not shown");
    }
  });

  it("zooms, pans and resets to Fit without paint-only transforms", () => {
    const env = makeHost(graphState());
    let tree = env.render(layoutFor(640));
    expect(env.host.state.teamGraphCamera).toBeUndefined();
    const fitted = findKey(tree, "team-graph-zoom-value").props.text;
    findKey(tree, "team-graph-zoom-in").props.onPress();
    tree = env.render(layoutFor(640));
    expect(parseInt(findKey(tree, "team-graph-zoom-value").props.text, 10)).toBeGreaterThan(parseInt(fitted, 10));
    expect(findAll(tree, (n) => n.props.scale !== undefined)).toEqual([]);

    const before = rectOf(findKey(tree, "team-graph-node-director"));
    const canvas = canvasOf(tree).props;
    canvas.onPointerDown({ x: 10, y: 10, button: "left", buttons: 1 });
    canvas.onPointerMove({ x: 11, y: 10, buttons: 1 });
    expect(rectOf(findKey(env.render(layoutFor(640)), "team-graph-node-director"))).toEqual(before);
    canvas.onPointerMove({ x: 40, y: 30, buttons: 1 });
    const after = rectOf(findKey(env.render(layoutFor(640)), "team-graph-node-director"));
    expect([after.x - before.x, after.y - before.y].map(Math.round)).toEqual([30, 20]);
    canvas.onPointerMove({ x: 90, y: 90, buttons: 0 });
    expect(env.host.state.teamGraphDrag).toBeNull();

    canvas.onPointerDown({ x: 0, y: 0, button: "left", buttons: 1 });
    canvas.onPointerMove({ x: 99999, y: 99999, buttons: 1 });
    tree = env.render(layoutFor(640));
    const view = canvasOf(tree).props;
    const rects = cards(tree).map(rectOf);
    expect(Math.min(...rects.map((r) => r.x))).toBeLessThanOrEqual(view.w - 47.9);
    expect(Math.min(...rects.map((r) => r.y))).toBeLessThanOrEqual(view.h - 47.9);

    findKey(tree, "team-graph-fit").props.onPress();
    expect(env.host.state.teamGraphCamera).toBeNull();
  });

  it("hides metadata below 0.7 scale but keeps label and status readable", () => {
    const env = makeHost(graphState());
    env.host.state.teamGraphCamera = { scale: 0.5, x: 0, y: 0 };
    const tree = env.render(layoutFor(640));
    expect(findKey(tree, "team-graph-node-copywriter-worker")).toBeUndefined();
    expect(findKey(tree, "team-graph-node-copywriter-status").props.text).toBe("Running");
    for (const text of findAll(tree, (n) => n.kind === "text")) expect(text.props.size ?? 12).toBeGreaterThanOrEqual(10);
  });

  it("selects a node and renders the inspector beside or below the graph", () => {
    const env = makeHost(graphState());
    findKey(env.render(layoutFor(960)), "team-graph-node-copywriter").props.onPress();
    expect(env.host.state.teamSelection).toEqual({ kind: "worker", id: "w-copy" });
    const wide = env.render(layoutFor(960));
    expect(findKey(wide, "team-inspector-side").props.w).toBe(300);
    expect(canvasOf(wide).props.w).toBeLessThanOrEqual(960 - 300);
    const narrow = env.render(layoutFor(400));
    expect(findKey(narrow, "team-inspector")).toBeTruthy();
    expect(findKey(narrow, "team-inspector-side")).toBeUndefined();
  });

  it("folds completed leaves and reports the count", () => {
    const env = makeHost(graphState());
    let tree = env.render(layoutFor(640));
    findKey(tree, "team-graph-fold-done").props.onPress();
    tree = env.render(layoutFor(640));
    expect(findKey(tree, "team-graph-node-brand-strategist")).toBeUndefined();
    expect(findKey(tree, "team-graph-node-copywriter")).toBeTruthy();
    expect(findKey(tree, "team-graph-folded-count").props.text).toBe("2 completed folded");
    expect(findKey(tree, "team-graph-fold-done").props.pressed).toBe(true);
  });

  it("states that no workers ran", () => {
    const tree = makeHost().render(layoutFor(400));
    expect(cards(tree)).toHaveLength(1);
    expect(findKey(tree, "team-graph-empty-hint").props.text).toBe("No delegated workers in this session.");
  });

  it("keeps Director running while the root session is busy even when all specialists completed", () => {
    let rootBusy = true;
    const sessions = {
      Routed: () => ({ id: "s1", busy: rootBusy }),
      Get: (id: string) => (id === "s1" ? { id: "s1", busy: rootBusy } : null),
      Open: () => []
    };
    const env = makeHost({ workerDetails: [{ id: "w-copy", roleId: "copywriter", status: "completed" }] },
      { svc: (name: string) => (name === "Sessions" ? sessions : null) });
    expect(findKey(env.render(layoutFor(640)), "team-graph-node-director-status").props.text).toBe("Running");
    rootBusy = false;
    expect(findKey(env.render(layoutFor(640)), "team-graph-node-director-status").props.text).toBe("Completed");
  });
});
