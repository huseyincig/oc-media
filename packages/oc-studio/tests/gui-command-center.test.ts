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
  canvas?: boolean;
  surface?: boolean;
  virtualList?: boolean;
}

function makeUi(options: UiOptions = {}): any {
  const node = (kind: string) => (props: any, children?: any) => {
    if (kind === "surface") return { kind, props: props || {}, children: [], fallback: children || null };
    return { kind, props: props || {}, children: children || [] };
  };
  const icon = (a: any, props?: any) => ({ kind: "icon", props: typeof a === "string" ? { ...(props || {}), name: a } : (a || {}), children: [] });
  const ui: any = {
    text: (text: any, props?: any) => ({ kind: "text", props: { ...(props || {}), text }, children: [] }),
    icon,
    hex: (value: any) => ({ color: String(value) })
  };
  const kinds = [
    "badge", "row", "col", "button", "segmented", "divider", "field", "splitPane", "tabs", "loader", "image",
    "video", "embed", "dropZone", "box", "frame", "dragItem", "panelSidebar", "slider",
    "openInButton", "settingsRow", "markdown", "code"
  ];
  if (options.canvas !== false) kinds.push("canvas");
  if (options.virtualList !== false) kinds.push("virtualList");
  if (options.surface !== false) kinds.push("surface");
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
const findNode = (root: any, predicate: (node: any) => boolean): any => findAll(root, predicate)[0];
const byKey = (root: any, key: string): any => findNode(root, (node) => node && node.props && node.props.key === key);
const findKey = (root: any, key: string): any => byKey(root, key);

function makeHost(stateOverrides: Record<string, any> = {}, uiOptions: UiOptions = {}, extraHost: Record<string, any> = {}) {
  const ui = makeUi(uiOptions);
  const cache = new Map<string, unknown>();
  const load = (entry: string) => loadGui(entry, { "@opencode/ui": ui }, cache);
  const calls = { inspect: [] as any[], subagent: [] as any[], open: [] as any[], fired: 0 };
  const host: any = {
    state: { sessionId: "s1", activeProject: "all", ...stateOverrides },
    t: (key: string) => key,
    fire: () => { calls.fired += 1; },
    openInspect: (target: any) => { calls.inspect.push(target); return target; },
    openSubagentSession: (id: any) => { calls.subagent.push(id); return "tab:" + id; },
    requestOpen: async (request: any) => { calls.open.push(request); return { ok: true, normalizedPath: request.path }; },
    ...extraHost
  };
  return { host, ui, load, calls };
}

const localClock = (iso: string) => new Date(iso).toTimeString().slice(0, 8);

describe("OC-Studio Agency Command Center — interactive taskgraph", () => {
  const graphState = () => ({
    sessionId: "s1",
    appliedModel: "anthropic/claude-sonnet",
    resolvedDirectorVariant: "high",
    effortMode: "balanced",
    roles: [
      { id: "creative-director", label: "Creative Director" },
      { id: "video-editor", label: "Video Edit", custom: true }
    ],
    workerDetails: [
      { id: "w-copy", label: "Copy Bot", roleId: "copywriter", status: "running", model: "openai/gpt-5", variant: "high", taskSummary: "Write hero copy", childSessionId: "child-copy", startedAt: "2026-12-25T09:00:00Z", updatedAt: "2026-12-25T09:00:08Z" },
      { id: "w-art", label: "Art Lead", roleId: "art-director", status: "failed", model: "google/gemini", durationMs: 4200, taskSummary: "Key visual" },
      { id: "w-strategy", label: "Brand Strategy", roleId: "brand-strategist", status: "completed", model: "openai/gpt-5", variant: "medium", startedAt: "2026-12-25T09:00:00Z", endedAt: "2026-12-25T09:01:05Z" }
    ],
    workerHistory: [
      { id: "w-motion", label: "Motion Cut", roleId: "motion-designer", status: "completed", durationMs: 12500, startedAt: "2026-12-25T09:02:00Z", endedAt: "2026-12-25T09:02:12.5Z" },
      { id: "w-qa", label: "QA Review", roleId: "brand-guardian", status: "running", childSessionID: "child-qa", durationMs: 3000 },
      { id: "w-custom", label: "Sound Lead", roleId: "sound-designer", status: "running", model: "elevenlabs/v3", durationMs: 900 }
    ],
    activeWorkers: [{ id: "w-copy", label: "Copy Bot" }]
  });

  it("renders Director root, canonical specialists, QA and custom workers with semantic status colors and badges", () => {
    const env = makeHost(graphState());
    const taskgraph = env.load("modules/team-taskgraph.js");
    const tree = taskgraph.renderTaskGraph(env.host, "s1", { width: 700, height: 500 });
    expect(findKey(tree, "team-graph-col").props).toMatchObject({ fill: "surface-1", border: "border-weak", radius: 10, pad: 10 });
    expect(findKey(tree, "team-graph-surface")).toBeUndefined();
    expect(findKey(tree, "team-graph-caption-director-text").props.text).toBe("Creative Director");
    expect(findKey(tree, "team-graph-caption-specialists-text").props.text).toBe("Specialists (parallel)");
    expect(findKey(tree, "team-graph-caption-qa-text").props.text).toBe("Brand Guardian QA");
    expect(findKey(tree, "team-graph-node-director-label").props.text).toBe("Director");
    expect(findKey(tree, "team-graph-effort-director").props.text).toBe("Effort: balanced");
    expect(findKey(tree, "team-graph-active-summary").props.text).toBe("3 active");
    expect(findKey(tree, "team-graph-node-copywriter-task").props.text).toBe("Write hero copy");
    expect(findKey(tree, "team-graph-node-brand-strategist-label").props.text).toBe("Strategy");
    expect(findKey(tree, "team-graph-node-copywriter-label").props.text).toBe("Copy");
    expect(findKey(tree, "team-graph-node-art-director-label").props.text).toBe("Art");
    expect(findKey(tree, "team-graph-node-motion-designer-label").props.text).toBe("Motion");
    expect(findKey(tree, "team-graph-node-brand-guardian-label").props.text).toBe("Brand QA");
    expect(findKey(tree, "team-graph-node-custom-0-label").props.text).toBe("Sound Lead");
    expect(findKey(tree, "team-graph-node-custom-role-0-label").props.text).toBe("Video Edit");
    expect(findKey(tree, "team-graph-node-custom-role-0").props).toMatchObject({ fill: "surface-2", border: "border-weak" });

    expect(findKey(tree, "team-graph-node-copywriter").props).toMatchObject({ fill: "accent-subtle", border: "accent" });
    expect(findKey(tree, "team-graph-node-copywriter-dot").props.fill).toBe("accent");
    expect(findKey(tree, "team-graph-node-brand-strategist").props).toMatchObject({ fill: "status-success-bg", border: "status-success" });
    expect(findKey(tree, "team-graph-node-art-director").props).toMatchObject({ fill: "status-danger-bg", border: "status-danger" });
    expect(findKey(tree, "team-graph-node-motion-designer-dot").props.fill).toBe("status-success");

    expect(findKey(tree, "team-graph-model-copywriter").props.text).toBe("openai/gpt-5");
    expect(findKey(tree, "team-graph-variant-copywriter").props.text).toBe("high");
    expect(findKey(tree, "team-graph-model-director").props.text).toBe("anthropic/claude-sonnet");
    expect(findKey(tree, "team-graph-variant-director").props.text).toBe("high");
    expect(findKey(tree, "team-graph-model-custom-0").props.text).toBe("elevenlabs/v3");
    expect(findKey(tree, "team-graph-duration-copywriter").props.text).toBe("8s");
    expect(findKey(tree, "team-graph-duration-brand-strategist").props.text).toBe("1m 5s");
    expect(findKey(tree, "team-graph-duration-art-director").props.text).toBe("4.2s");
    expect(findKey(tree, "team-graph-duration-motion-designer").props.text).toBe("12.5s");

    const leftCanvas = findKey(tree, "team-graph-wires-left");
    const rightCanvas = findKey(tree, "team-graph-wires-right");
    expect(leftCanvas.kind).toBe("canvas");
    expect(rightCanvas.kind).toBe("canvas");
    expect(findKey(tree, "team-graph-director-col").props).toMatchObject({ w: 140, minW: 140 });
    expect(findKey(tree, "team-graph-qa-col").props).toMatchObject({ w: 140, minW: 140 });
    expect(findKey(tree, "team-graph-stage").props.gap).toBe(6);
    expect(findKey(tree, "team-graph-specialists-col").props).toMatchObject({ minW: 190, grow: 1, shrink: true });
    expect(leftCanvas.props.w).toBe(16);
    expect(rightCanvas.props.w).toBe(16);
    const paths = leftCanvas.props.shapes.filter((shape: any) => shape.kind === "path");
    expect(paths).toHaveLength(6);
    expect(paths.map((shape: any) => shape.stroke)).toEqual(expect.arrayContaining(["accent", "status-success", "status-danger"]));
    for (const shape of paths) expect(shape.d).toContain(" C ");
    expect(rightCanvas.props.shapes.some((shape: any) => shape.kind === "path" && shape.stroke === "accent")).toBe(true);
  });

  it("wires Inspect and Session card actions to the host", () => {
    const env = makeHost(graphState());
    const tree = env.load("modules/team-taskgraph.js").renderTaskGraph(env.host, "s1");
    findKey(tree, "team-graph-inspect-copywriter").props.onPress();
    expect(env.calls.inspect[0]).toEqual({ kind: "worker", workerId: "w-copy", label: "Copy Bot" });
    findKey(tree, "team-graph-session-copywriter").props.onPress();
    expect(env.calls.subagent).toEqual(["child-copy"]);
    findKey(tree, "team-graph-session-brand-guardian").props.onPress();
    expect(env.calls.subagent).toEqual(["child-copy", "child-qa"]);
    findKey(tree, "team-graph-inspect-art-director").props.onPress();
    expect(env.calls.inspect[1]).toEqual({ kind: "worker", workerId: "w-art", label: "Art Lead" });
  });

  it("clamps zoom controls, resets zoom with Fit and omits the detached surface strip", () => {
    const env = makeHost(graphState());
    const taskgraph = env.load("modules/team-taskgraph.js");
    let tree = taskgraph.renderTaskGraph(env.host, "s1", { width: 700 });
    expect(findKey(tree, "team-graph-surface")).toBeUndefined();
    expect(findKey(tree, "team-graph-zoom-value").props.text).toBe("100%");
    findKey(tree, "team-graph-zoom-in").props.onPress();
    findKey(tree, "team-graph-zoom-in").props.onPress();
    expect(env.host.state.teamGraphZoom).toBeCloseTo(1.2, 5);
    tree = taskgraph.renderTaskGraph(env.host, "s1", { width: 700 });
    expect(findKey(tree, "team-graph-zoom-value").props.text).toBe("120%");
    expect(findKey(tree, "team-graph-transform").props).toMatchObject({ scale: 1.2, offset: { x: 0, y: 0 } });
    for (let i = 0; i < 20; i += 1) findKey(tree, "team-graph-zoom-in").props.onPress();
    expect(env.host.state.teamGraphZoom).toBe(1.6);
    for (let i = 0; i < 30; i += 1) findKey(tree, "team-graph-zoom-out").props.onPress();
    expect(env.host.state.teamGraphZoom).toBe(0.5);

    env.host.state.teamGraphZoom = 1.3;
    tree = taskgraph.renderTaskGraph(env.host, "s1", { width: 700 });
    expect(findKey(tree, "team-graph-transform").props).toMatchObject({ scale: 1.3, offset: { x: 0, y: 0 } });
    findKey(tree, "team-graph-fit").props.onPress();
    expect(env.host.state).toMatchObject({ teamGraphZoom: 1 });
    tree = taskgraph.renderTaskGraph(env.host, "s1", { width: 700 });
    expect(findKey(tree, "team-graph-transform").props).toMatchObject({ scale: 1, offset: { x: 0, y: 0 } });
  });

  it("folds completed workers cleanly with the Fold done toggle and reports folded counts", () => {
    const env = makeHost(graphState());
    const taskgraph = env.load("modules/team-taskgraph.js");
    let tree = taskgraph.renderTaskGraph(env.host, "s1");
    const fold = findKey(tree, "team-graph-fold-done");
    expect(fold.props).toMatchObject({ text: "Fold done", pressed: false });
    fold.props.onPress();
    expect(env.host.state.teamGraphFoldDone).toBe(true);
    tree = taskgraph.renderTaskGraph(env.host, "s1");
    expect(findKey(tree, "team-graph-node-brand-strategist")).toBeUndefined();
    expect(findKey(tree, "team-graph-node-motion-designer")).toBeUndefined();
    expect(findKey(tree, "team-graph-node-copywriter")).toBeTruthy();
    expect(findKey(tree, "team-graph-node-director")).toBeTruthy();
    expect(findKey(tree, "team-graph-folded-count").props.text).toBe("2 completed folded");
    expect(findKey(tree, "team-graph-fold-done").props.pressed).toBe(true);
    findKey(tree, "team-graph-fold-done").props.onPress();
    expect(env.host.state.teamGraphFoldDone).toBe(false);
    tree = taskgraph.renderTaskGraph(env.host, "s1");
    expect(findKey(tree, "team-graph-node-brand-strategist")).toBeTruthy();
    expect(findKey(tree, "team-graph-folded-count")).toBeUndefined();
  });

  it("stacks readable vertical pipeline stages on narrow panels and uses spacious columns on wide panels", () => {
    const env = makeHost(graphState(), { surface: false, canvas: false });
    const taskgraph = env.load("modules/team-taskgraph.js");
    const tree = taskgraph.renderTaskGraph(env.host, "s1", { width: 420, isCompact: true });
    expect(findKey(tree, "team-graph-surface")).toBeUndefined();
    expect(findKey(tree, "team-graph-surface-fallback")).toBeUndefined();
    expect(findKey(tree, "team-graph-wires-left")).toBeUndefined();
    expect(findKey(tree, "team-graph-node-copywriter-label").props).toMatchObject({ truncate: true, minW: 0 });
    expect(findKey(tree, "team-graph-stage").kind).toBe("col");
    expect(findKey(tree, "team-graph-director-col").props).toMatchObject({ w: "full", minW: 0 });
    expect(findKey(tree, "team-graph-specialists-col").props).toMatchObject({ w: "full", minW: 0 });
    expect(findKey(tree, "team-graph-qa-col").props).toMatchObject({ w: "full", minW: 0 });
    expect(findKey(tree, "team-graph-connector-1").kind).toBe("col");
    expect(findKey(tree, "team-graph-connector-2").kind).toBe("col");
    expect(findKey(tree, "team-graph-connector-1-arrow").props.text).toBe("↓");
    const stage = findKey(tree, "team-graph-stage");
    const order = stage.children.map((child: any) => child.props.key);
    expect(order).toEqual(["team-graph-director-col", "team-graph-connector-1", "team-graph-specialists-col", "team-graph-connector-2", "team-graph-qa-col"]);
    const wide = taskgraph.renderTaskGraph(env.host, "s1", { width: 700, isCompact: false });
    expect(findKey(wide, "team-graph-col")).toBeTruthy();
    expect(findKey(wide, "team-graph-stage").kind).toBe("row");
    expect(findKey(wide, "team-graph-director-col").props).toMatchObject({ w: 140, minW: 140 });
    expect(findKey(wide, "team-graph-specialists-col").props).toMatchObject({ minW: 190, grow: 1 });
    expect(findKey(wide, "team-graph-qa-col").props).toMatchObject({ w: 140, minW: 140 });
    expect(findKey(wide, "team-graph-node-brand-guardian-label").props.text).toBe("Brand QA");
    expect(findKey(wide, "team-graph-empty-hint")).toBeUndefined();
    const canvasEnv = makeHost(graphState());
    const canvasNarrow = canvasEnv.load("modules/team-taskgraph.js").renderTaskGraph(canvasEnv.host, "s1", { width: 640 });
    expect(findKey(canvasNarrow, "team-graph-stage").kind).toBe("col");
    expect(findKey(canvasNarrow, "team-graph-wires-left")).toBeUndefined();
    expect(findKey(canvasNarrow, "team-graph-connector-1-canvas").kind).toBe("canvas");
  });

  it("shows an honest empty-workers hint while keeping canonical agency nodes", () => {
    const env = makeHost({ workerDetails: [], workerHistory: [], activeWorkers: [] });
    const tree = env.load("modules/team-taskgraph.js").renderTaskGraph(env.host, "s1");
    expect(findKey(tree, "team-graph-node-brand-strategist-label").props.text).toBe("Strategy");
    expect(findKey(tree, "team-graph-empty-hint").props.text).toContain("No delegated workers yet");
    expect(findKey(tree, "team-graph-inspect-copywriter")).toBeUndefined();
  });
});

describe("OC-Studio Agency Command Center — production trajectory", () => {
  const trajectoryState = () => ({
    sessionId: "s1",
    activeProject: "all",
    workerDetails: [
      { id: "w-dir", label: "Creative Director", roleId: "creative-director", status: "active", startedAt: "2026-12-25T09:00:00Z", taskSummary: "Brief kickoff", durationMs: 30000, model: "openai/gpt-5", variant: "high" },
      { id: "w-copy", label: "Copy Bot", roleId: "copywriter", status: "completed", startedAt: "2026-12-25T09:01:00Z", endedAt: "2026-12-25T09:01:30Z", taskSummary: "Write copy", childSessionId: "child-copy", model: "openai/gpt-5", variant: "high" }
    ],
    workerHistory: [
      { id: "w-qa", label: "Brand QA", roleId: "brand-guardian", status: "completed", startedAt: "2026-12-25T09:06:00Z", endedAt: "2026-12-25T09:06:40Z", taskSummary: "Check palette" }
    ],
    activity: [
      { id: "a-tool", kind: "tool", label: "MCP palette synced", timestamp: "2026-12-25T09:02:00Z" },
      { id: "a-deleg", kind: "delegation", label: "Delegated hero copy", roleId: "copywriter", timestamp: "2026-12-25T09:00:30Z" },
      { id: "a-export", kind: "export", label: "Exported hero", path: "assets/hero.png", timestamp: "2026-12-25T09:05:00Z" },
      { id: "a-untimed", kind: "info", label: "Note without timestamp" }
    ]
  });

  const itemOrder = (tree: any) => findKey(tree, "team-trajectory-timeline").children.map((row: any) => row.props.key.replace("team-trajectory-row-", ""));

  it("renders one chronological vertical rail with local time, cards and proportional duration bars", () => {
    const env = makeHost(trajectoryState());
    const trajectory = env.load("modules/team-trajectory.js");
    const events = trajectory.collectEvents(env.host.state);
    expect(events.map((event: any) => event.kind)).toContain("worker");
    expect(events.some((event: any) => event.label === "Note without timestamp")).toBe(false);
    const window = trajectory.timeWindow(events);
    expect(new Date(window.minTs).toISOString()).toBe("2026-12-25T09:00:00.000Z");
    expect(new Date(window.maxTs).toISOString()).toBe("2026-12-25T09:06:40.000Z");

    const tree = trajectory.renderTrajectory(env.host, "s1", { width: 640, height: 500 });
    expect(findKey(tree, "team-trajectory-col").props).toMatchObject({ fill: "surface-1", border: "border-weak", radius: 10, pad: 10 });
    expect(findKey(tree, "team-trajectory-count").props.text).toBe("6 events");
    expect(findKey(tree, "team-trajectory-window").props.text).toBe(`${localClock("2026-12-25T09:00:00Z")} → ${localClock("2026-12-25T09:06:40Z")} · 6m 40s`);

    expect(itemOrder(tree)).toEqual(["worker-w-dir", "activity-a-deleg", "worker-w-copy", "activity-a-tool", "activity-a-export", "worker-w-qa"]);
    expect(findAll(tree, (node: any) => node.props.scrollX)).toEqual([]);
    expect(findKey(tree, "team-trajectory-row-worker-w-dir").props).toMatchObject({ gap: 8, align: "stretch" });
    expect(findKey(tree, "team-trajectory-rail-worker-w-dir").props.w).toBe(18);
    expect(findKey(tree, "team-trajectory-dot-worker-w-dir").props).toMatchObject({ w: 10, h: 10, fill: "accent" });
    expect(findKey(tree, "team-trajectory-dot-activity-a-tool").props).toMatchObject({ w: 8, h: 8, fill: "status-warning" });
    expect(findKey(tree, "team-trajectory-stem-activity-a-export").props).toMatchObject({ w: 2, grow: 1, fill: "border-weak" });
    expect(findKey(tree, "team-trajectory-stem-worker-w-qa")).toBeUndefined();
    expect(findKey(tree, "team-trajectory-event-worker-w-copy").props).toMatchObject({
      fill: "surface-2", border: "border-weak", radius: 8, pad: 8, focusable: true, role: "button"
    });
    expect(findKey(tree, "team-trajectory-time-worker-w-copy").props.text).toBe(localClock("2026-12-25T09:01:00Z"));
    expect(findKey(tree, "team-trajectory-lane-worker-w-copy").props.text).toBe("copywriter");
    expect(findKey(tree, "team-trajectory-duration-worker-w-dir").props.text).toBe("Running");
    expect(findKey(tree, "team-trajectory-duration-worker-w-copy").props.text).toBe("30s");

    expect(findKey(tree, "team-trajectory-bar-worker-w-dir").props).toMatchObject({ w: "full", h: 4, radius: 2, fill: "accent" });
    expect(findKey(tree, "team-trajectory-track-worker-w-copy").props).toMatchObject({ h: 4, radius: 2, fill: "surface-1" });
    expect(findKey(tree, "team-trajectory-bar-worker-w-copy").props).toMatchObject({ w: "75%", fill: "status-success" });
    expect(findKey(tree, "team-trajectory-bar-worker-w-qa").props.w).toBe("100%");
    expect(findKey(tree, "team-trajectory-bar-activity-a-export")).toBeUndefined();
    expect(findKey(tree, "team-trajectory-hint")).toBeTruthy();
  });

  it("filters the stream with All, Workers and Milestones pills", () => {
    const env = makeHost(trajectoryState());
    const trajectory = env.load("modules/team-trajectory.js");
    let tree = trajectory.renderTrajectory(env.host, "s1", { width: 320, isCompact: true });
    const filter = findKey(tree, "team-trajectory-filter");
    expect(filter.props).toMatchObject({ value: "all", variant: "pill" });
    expect(filter.props.items.map((item: any) => [item.id, item.label, item.badge])).toEqual([["all", "All", "6"], ["workers", "Workers", "3"], ["milestones", "Milestones", "3"]]);
    expect(findKey(tree, "team-trajectory-zoom")).toBeUndefined();

    filter.props.onChange({ value: "workers" });
    expect(env.host.state.teamTrajectoryFilter).toBe("workers");
    tree = trajectory.renderTrajectory(env.host, "s1");
    expect(itemOrder(tree)).toEqual(["worker-w-dir", "worker-w-copy", "worker-w-qa"]);

    env.host.state.teamTrajectorySelected = "worker-w-copy";
    findKey(tree, "team-trajectory-filter").props.onChange({ value: "milestones" });
    tree = trajectory.renderTrajectory(env.host, "s1");
    expect(itemOrder(tree)).toEqual(["activity-a-deleg", "activity-a-tool", "activity-a-export"]);
    expect(findKey(tree, "team-trajectory-detail")).toBeUndefined();

    env.host.state.activity = [];
    tree = trajectory.renderTrajectory(env.host, "s1");
    expect(findKey(tree, "team-trajectory-timeline")).toBeUndefined();
    expect(findKey(tree, "team-trajectory-filter-empty").props.text).toBe("No events in this filter yet.");
  });

  it("falls back to server worker state for Director when Sessions.Get is unavailable", () => {
    const env = makeHost({
      workerDetails: [{ id: "w-copy", label: "Copy Bot", roleId: "copywriter", status: "completed" }],
      workerHistory: [],
      activeWorkers: []
    });
    const tree = env.load("modules/team-taskgraph.js").renderTaskGraph(env.host, "s1", { width: 700 });
    expect(findKey(tree, "team-graph-node-copywriter-status").props.text).toBe("Completed");
    expect(findKey(tree, "team-graph-node-director-status").props.text).toBe("Completed");
  });

  it("keeps Director running while the root session is busy even when all specialists completed", () => {
    let rootBusy = true;
    const sessions = {
      Routed: () => ({ id: "root-1", busy: rootBusy }),
      Get: (id: string) => id === "root-1" ? { id: "root-1", busy: rootBusy } : null,
      Open: () => []
    };
    const env = makeHost({
      sessionId: "root-1",
      workerDetails: [
        { id: "w-copy", label: "Copy Bot", roleId: "copywriter", status: "completed", startedAt: "2026-12-25T09:00:00Z", endedAt: "2026-12-25T09:00:10Z" },
        { id: "w-strategy", label: "Brand Strategy", roleId: "brand-strategist", status: "completed", startedAt: "2026-12-25T09:00:00Z", endedAt: "2026-12-25T09:00:05Z" }
      ],
      workerHistory: [],
      activeWorkers: []
    }, {}, { svc: (name: string) => name === "Sessions" ? sessions : null });
    const taskgraph = env.load("modules/team-taskgraph.js");
    let tree = taskgraph.renderTaskGraph(env.host, "root-1", { width: 700 });
    expect(findKey(tree, "team-graph-node-copywriter-status").props.text).toBe("Completed");
    expect(findKey(tree, "team-graph-node-brand-strategist-status").props.text).toBe("Completed");
    expect(findKey(tree, "team-graph-node-director-status").props.text).toBe("Running");

    rootBusy = false;
    tree = taskgraph.renderTaskGraph(env.host, "root-1", { width: 700 });
    expect(findKey(tree, "team-graph-node-director-status").props.text).toBe("Completed");
  });

  it("reconciles live busy child sessions into Running graph nodes and timeline rows", () => {
    const open = [
      { id: "root-1", parentId: "", busy: true },
      { id: "child-live", parentId: "root-1", busy: true, agent: "motion-designer", title: "Live Motion" },
      { id: "child-done", parentId: "root-1", busy: false, agent: "copywriter", title: "Done Copy" },
      { id: "child-other", parentId: "root-other", busy: true, agent: "art-director", title: "Other Campaign" }
    ];
    const sessions = {
      Routed: () => ({ id: "root-1", busy: true }),
      Get: (id: string) => open.find((session) => session.id === id) || null,
      Open: () => open
    };
    const env = makeHost({
      sessionId: "root-1",
      workerDetails: [
        {
          id: "w-copy", label: "Copy Bot", roleId: "copywriter", status: "completed",
          startedAt: "2026-12-25T09:00:00Z", endedAt: "2026-12-25T09:00:10Z"
        }
      ],
      workerHistory: [],
      activeWorkers: []
    }, {}, { svc: (name: string) => name === "Sessions" ? sessions : null });
    const taskgraph = env.load("modules/team-taskgraph.js");
    const graphTree = taskgraph.renderTaskGraph(env.host, "root-1", { width: 700 });
    expect(findKey(graphTree, "team-graph-node-director-status").props.text).toBe("Running");
    expect(findKey(graphTree, "team-graph-node-motion-designer-status").props.text).toBe("Running");
    expect(findKey(graphTree, "team-graph-node-motion-designer-worker").props.text).toBe("Live Motion");
    expect(findKey(graphTree, "team-graph-node-copywriter-status").props.text).toBe("Completed");
    expect(findKey(graphTree, "team-graph-attempts-copywriter").props.text).toBe("2×");
    expect(findKey(graphTree, "team-graph-node-custom-0")).toBeUndefined();
    expect(findAll(graphTree, (node: any) => node.props && node.props.text === "Other Campaign")).toHaveLength(0);

    const trajectory = env.load("modules/team-trajectory.js");
    const ganttTree = trajectory.renderTrajectory(env.host, "root-1", { width: 640 });
    expect(findKey(ganttTree, "team-trajectory-label-worker-child-done").props.text).toBe("Done Copy");
    expect(findKey(ganttTree, "team-trajectory-bar-worker-child-live")).toBeUndefined();
    const liveCard = findKey(ganttTree, "team-trajectory-event-worker-child-live");
    expect(liveCard.props).toMatchObject({ focusable: true, role: "button" });
    expect(findKey(ganttTree, "team-trajectory-duration-worker-child-live").props.text).toBe("Running");
    expect(findKey(ganttTree, "team-trajectory-label-worker-child-live").props.text).toBe("Live Motion");
    expect(findKey(ganttTree, "team-trajectory-duration-worker-child-done").props.text).toBe("Unstarted · idle");
    expect(findKey(ganttTree, "team-trajectory-row-worker-child-other")).toBeUndefined();
    expect(findKey(ganttTree, "team-trajectory-duration-worker-w-copy").props.text).toBe("10s");
    liveCard.props.onPress();
    expect(env.host.state.teamTrajectorySelected).toBe("worker-child-live");
    const selectedTree = trajectory.renderTrajectory(env.host, "root-1", { width: 640 });
    expect(findKey(selectedTree, "team-trajectory-detail").props).toBeTruthy();
    expect(findKey(selectedTree, "team-trajectory-detail-range").props.text).toBe("Running → Running");
  });

  it("overrides an unfinished worker while its child is busy and downgrades it when busy flips false", () => {
    let childBusy = true;
    const sessions = {
      Routed: () => ({ id: "root-1", busy: false }),
      Get: (id: string) => id === "child-busy"
        ? { id: "child-busy", parentId: "root-1", busy: childBusy }
        : (id === "root-1" ? { id: "root-1", busy: false } : null),
      Open: () => []
    };
    const env = makeHost({
      sessionId: "root-1",
      workerDetails: [{
        id: "w-copy", label: "Copy Bot", roleId: "copywriter", status: "running",
        childSessionId: "child-busy", startedAt: "2026-12-25T09:00:00Z", durationMs: 20000
      }],
      workerHistory: [],
      activeWorkers: []
    }, {}, { svc: (name: string) => name === "Sessions" ? sessions : null });
    const taskgraph = env.load("modules/team-taskgraph.js");
    let graphTree = taskgraph.renderTaskGraph(env.host, "root-1", { width: 700 });
    expect(findKey(graphTree, "team-graph-node-copywriter-status").props.text).toBe("Running");
    expect(findKey(graphTree, "team-graph-node-director-status").props.text).toBe("Running");
    const trajectory = env.load("modules/team-trajectory.js");
    let ganttTree = trajectory.renderTrajectory(env.host, "root-1", { width: 640 });
    expect(findKey(ganttTree, "team-trajectory-duration-worker-w-copy").props.text).toBe("Running");
    expect(findKey(ganttTree, "team-trajectory-bar-worker-w-copy").props.fill).toBe("accent");

    childBusy = false;
    const teamCards = env.load("modules/team-cards.js");
    const merged = teamCards.mergeWorkers(env.host.state, env.host, "root-1");
    expect(merged.find((worker: any) => worker.id === "w-copy")).toMatchObject({ phase: "completed", status: "completed", liveRunning: false });
    graphTree = taskgraph.renderTaskGraph(env.host, "root-1", { width: 700 });
    expect(findKey(graphTree, "team-graph-node-copywriter-status").props.text).toBe("Completed");
    expect(findKey(graphTree, "team-graph-node-director-status").props.text).toBe("Completed");
    ganttTree = trajectory.renderTrajectory(env.host, "root-1", { width: 640 });
    expect(findKey(ganttTree, "team-trajectory-duration-worker-w-copy").props.text).toBe("20s");
    expect(findKey(ganttTree, "team-trajectory-bar-worker-w-copy").props.fill).toBe("status-success");
  });

  it("keeps Overview Flow Director active while the root session is busy", () => {
    const sessions = {
      Routed: () => ({ id: "root-1", busy: true }),
      Get: (id: string) => id === "root-1" ? { id: "root-1", busy: true } : null,
      Open: () => []
    };
    const env = makeHost({
      sessionId: "root-1",
      workerDetails: [
        { id: "w-copy", label: "Copy Bot", roleId: "copywriter", status: "completed", startedAt: "2026-12-25T09:00:00Z", endedAt: "2026-12-25T09:00:10Z" }
      ],
      workerHistory: [],
      activeWorkers: []
    }, {}, { svc: (name: string) => name === "Sessions" ? sessions : null });
    const flow = env.load("modules/team-flow-canvas.js").renderAgencyFlow(env.host, env.host.state, false);
    expect(findKey(flow, "team-flow-director")).toMatchObject({ kind: "row", props: expect.objectContaining({ fill: "accent-subtle", border: "accent" }) });
    expect(findKey(flow, "team-flow-director-dot").props.fill).toBe("accent");
    expect(findKey(flow, "team-flow-copywriter-dot").props.fill).toBe("status-success");
  });

  it("selects worker and milestone cards into the rich detail card with Preview, Subagent and Inspect actions", async () => {
    const env = makeHost(trajectoryState());
    const trajectory = env.load("modules/team-trajectory.js");
    let tree = trajectory.renderTrajectory(env.host, "s1");
    const exportPill = findKey(tree, "team-trajectory-event-activity-a-export");
    expect(exportPill.kind).toBe("col");
    expect(exportPill.props).toMatchObject({ focusable: true, role: "button", cursor: "pointer" });
    expect(typeof exportPill.props.onPress).toBe("function");
    await exportPill.props.onPress();
    expect(env.host.state.teamTrajectorySelected).toBe("activity-a-export");
    expect(env.calls.open[0]).toBeUndefined();
    tree = trajectory.renderTrajectory(env.host, "s1");
    expect(findKey(tree, "team-trajectory-detail")).toBeTruthy();
    expect(findKey(tree, "team-trajectory-detail-path").props.text).toBe("assets/hero.png");
    expect(findKey(tree, "team-trajectory-detail-lane").props.text).toBe("Exports");
    await findKey(tree, "team-trajectory-detail-open").props.onPress();
    expect(env.calls.open[0]).toEqual({ sessionId: "s1", path: "assets/hero.png", mode: "studio" });

    expect(findKey(tree, "team-trajectory-event-activity-a-export").props).toMatchObject({ fill: "accent-subtle", border: "accent" });
    expect(findKey(tree, "team-trajectory-chips-activity-a-export")).toBeTruthy();
    await findKey(tree, "team-trajectory-chip-open-activity-a-export").props.onPress();
    expect(env.calls.open[1]).toEqual(env.calls.open[0]);

    findKey(tree, "team-trajectory-event-worker-w-copy").props.onPress();
    expect(env.calls.inspect[0]).toBeUndefined();
    expect(env.host.state.teamTrajectorySelected).toBe("worker-w-copy");
    tree = trajectory.renderTrajectory(env.host, "s1");
    expect(findKey(tree, "team-trajectory-detail-range").props.text).toBe(`${localClock("2026-12-25T09:01:00Z")} → ${localClock("2026-12-25T09:01:30Z")}`);
    expect(findKey(tree, "team-trajectory-detail-range-label").props.text).toBe("Start → End");
    expect(findKey(tree, "team-trajectory-detail-model").props.text).toBe("openai/gpt-5");
    expect(findKey(tree, "team-trajectory-detail-variant").props.text).toBe("high");
    expect(findKey(tree, "team-trajectory-detail-duration").props.text).toBe("30s");
    expect(findKey(tree, "team-trajectory-detail-status").props.text).toBe("completed");
    findKey(tree, "team-trajectory-detail-inspect").props.onPress();
    expect(env.calls.inspect[0]).toEqual({ kind: "worker", workerId: "w-copy", label: "Copy Bot" });
    findKey(tree, "team-trajectory-detail-subagent").props.onPress();
    expect(env.calls.subagent).toEqual(["child-copy"]);

    findKey(tree, "team-trajectory-event-worker-w-dir").props.onPress();
    tree = trajectory.renderTrajectory(env.host, "s1");
    expect(findKey(tree, "team-trajectory-detail-range").props.text).toBe(`${localClock("2026-12-25T09:00:00Z")} → Running`);
    expect(findKey(tree, "team-trajectory-detail-duration").props.text).toBe("Running");

    const delegationPill = findKey(tree, "team-trajectory-event-activity-a-deleg");
    delegationPill.props.onPress();
    expect(env.calls.inspect[1]).toBeUndefined();
    expect(env.host.state.teamTrajectorySelected).toBe("activity-a-deleg");
    tree = trajectory.renderTrajectory(env.host, "s1");
    findKey(tree, "team-trajectory-detail-inspect").props.onPress();
    expect(env.calls.inspect[1]).toEqual({ kind: "worker", workerId: "copywriter", label: "Delegated hero copy" });
    tree = trajectory.renderTrajectory(env.host, "s1");
    findKey(tree, "team-trajectory-detail-clear").props.onPress();
    expect(env.host.state.teamTrajectorySelected).toBe("");
    tree = trajectory.renderTrajectory(env.host, "s1");
    expect(findKey(tree, "team-trajectory-detail")).toBeUndefined();
    expect(findKey(tree, "team-trajectory-hint")).toBeTruthy();
  });

  it("never draws bars for untimed workers and keeps their badges honest", () => {
    const env = makeHost({
      workerDetails: [{ id: "w1", label: "Untimed Worker", roleId: "copywriter", status: "running" }],
      workerHistory: [
        { id: "w2", label: "Bad Timestamp", roleId: "art-director", startedAt: "not-a-date" },
        { id: "w3", label: "Idle Fallback", roleId: "motion-designer", status: "idle" }
      ],
      activity: [{ id: "a1", kind: "export", label: "Untimed export", path: "assets/none.png" }]
    });
    const trajectory = env.load("modules/team-trajectory.js");
    expect(trajectory.collectEvents(env.host.state)).toEqual([]);
    const tree = trajectory.renderTrajectory(env.host, "s1");
    expect(findKey(tree, "team-trajectory-empty")).toBeUndefined();
    expect(findKey(tree, "team-trajectory-count").props.text).toBe("3 events");
    expect(findKey(tree, "team-trajectory-window")).toBeUndefined();
    for (const id of ["worker-w1", "worker-w2", "worker-w3"]) {
      expect(typeof findKey(tree, "team-trajectory-event-" + id).props.onPress).toBe("function");
      expect(findKey(tree, "team-trajectory-time-" + id)).toBeUndefined();
      expect(findKey(tree, "team-trajectory-track-" + id)).toBeUndefined();
      expect(findKey(tree, "team-trajectory-bar-" + id)).toBeUndefined();
    }
    expect(findKey(tree, "team-trajectory-duration-worker-w1").props.text).toBe("Running");
    expect(findKey(tree, "team-trajectory-duration-worker-w3").props.text).toBe("Unstarted · idle");

    const emptyEnv = makeHost({ workerDetails: [], workerHistory: [], activeWorkers: [], activity: [] });
    const empty = trajectory.renderTrajectory(emptyEnv.host, "s1");
    expect(findKey(empty, "team-trajectory-empty")).toBeTruthy();
    expect(findKey(empty, "team-trajectory-empty-text").props.text).toBe("No timestamped production events yet.");
    expect(findKey(empty, "team-trajectory-count").props.text).toBe("0 events");
    expect(findKey(empty, "team-trajectory-filter")).toBeUndefined();
    expect(findKey(empty, "team-trajectory-row-worker-w1")).toBeUndefined();
  });
});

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

  it("shows four tabbed lanes with live counts, virtualList rows and Inspect/Open Session actions", async () => {
    const env = makeHost(queueState());
    const queue = env.load("modules/team-queue.js");
    let tree = queue.renderQueue(env.host, "s1", { width: 640, height: 500 });
    expect(findKey(tree, "team-queue-col").props).toMatchObject({ fill: "surface-1", border: "border-weak", radius: 10, pad: 10 });
    const tabs = findKey(tree, "team-queue-tabs");
    expect(tabs.kind).toBe("tabs");
    expect(tabs.props.value).toBe("running");
    expect(tabs.props.items.map((item: any) => item.id)).toEqual(["running", "review", "attention", "done"]);
    expect(tabs.props.items.map((item: any) => item.label)).toEqual(["Running", "Review / QA", "Attention", "Done"]);
    expect(tabs.props.items.map((item: any) => item.badge)).toEqual(["1", "1", "2", "3"]);
    const list = findKey(tree, "team-queue-list");
    expect(list.kind).toBe("virtualList");
    expect(list.props).toMatchObject({ count: 1, scrollY: true, maxH: 320 });
    const row = list.props.renderRow(0);
    expect(findKey(row, "queue-item-0").props).toMatchObject({ fill: "surface-2", border: "border-weak", radius: 8, pad: 8 });
    expect(findKey(row, "queue-label-0").props.text).toBe("Copy Bot");
    expect(findKey(row, "queue-role-0").props.text).toBe("copywriter");
    expect(findKey(row, "queue-status-0").props.text).toBe("running");
    expect(findKey(row, "queue-model-0").props.text).toBe("openai/gpt-5");
    expect(findKey(row, "queue-variant-0").props.text).toBe("high");
    expect(findKey(row, "queue-duration-0").props.text).toBe("4.2s");
    expect(findKey(row, "queue-task-0").props.text).toBe("Write hero copy");
    findKey(row, "queue-inspect-0").props.onPress();
    expect(env.calls.inspect[0]).toEqual({ kind: "worker", workerId: "w-run", label: "Copy Bot" });
    findKey(row, "queue-session-0").props.onPress();
    expect(env.calls.subagent).toEqual(["child-run"]);

    tabs.props.onChange({ value: "done" });
    expect(env.host.state.teamQueueLane).toBe("done");
    tree = queue.renderQueue(env.host, "s1");
    const doneList = findKey(tree, "team-queue-list");
    expect(doneList.props.count).toBe(3);
    const activityRow = doneList.props.renderRow(2);
    expect(findKey(activityRow, "queue-label-2").props.text).toBe("Exported hero");
    expect(findKey(activityRow, "queue-role-2").props.text).toBe("export");
    expect(findKey(activityRow, "queue-status-2").props.text).toBe("done");
    await findKey(activityRow, "queue-preview-2").props.onPress();
    expect(env.calls.open[0]).toEqual({ sessionId: "s1", path: "assets/hero.png", mode: "studio" });

    findKey(tree, "team-queue-tabs").props.onChange({ value: "attention" });
    tree = queue.renderQueue(env.host, "s1");
    expect(findKey(tree, "team-queue-list").props.count).toBe(2);
    expect(findKey(findKey(tree, "team-queue-list").props.renderRow(0), "queue-status-0").props.text).toBe("failed");
    findKey(tree, "team-queue-tabs").props.onChange({ value: "review" });
    tree = queue.renderQueue(env.host, "s1");
    expect(findKey(tree, "team-queue-list").props.count).toBe(1);
    expect(findKey(findKey(tree, "team-queue-list").props.renderRow(0), "queue-label-0").props.text).toBe("Brand QA");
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
    expect(findKey(findKey(tree, "team-queue-list").props.renderRow(0), "queue-label-0").props.text).toBe("Copy Bot");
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
});

describe("OC-Studio Agency Command Center — Team view switching", () => {
  const teamState = () => ({
    sessionId: "s1",
    workspaceRoot: "/ws",
    activeProject: "all",
    roles: [{ id: "creative-director", label: "Creative Director", custom: false }],
    workerDetails: [{ id: "w1", label: "Copy Bot", roleId: "copywriter", status: "running", childSessionId: "child-1", startedAt: "2026-12-25T09:00:00Z", taskSummary: "Write hero copy" }],
    activeWorkers: [{ id: "w1", label: "Copy Bot" }],
    activity: [{ id: "a1", kind: "export", label: "Exported hero", path: "assets/hero.png", timestamp: "2026-12-25T09:05:00Z" }],
    toolHealth: { stale: false, configLoaded: 2, mcpServers: [{ name: "oc-studio", status: "connected" }] }
  });

  it("keeps the default Overview view and all preserved Team sections intact", () => {
    const env = makeHost(teamState());
    const team = env.load("modules/team-module.js");
    env.host.state.brandSummary = { hasProfile: true, profilePath: "brand/profile.md" };
    env.host.state.teamSections = { roles: true };
    const tree = team.renderTeam({}, env.host, "s1", { width: 640, height: 500 });
    const switcher = findKey(tree, "team-view-switcher");
    expect(switcher.kind).toBe("segmented");
    expect(switcher.props.value).toBe("overview");
    expect(switcher.props.items.map((item: any) => item.id)).toEqual(["overview", "graph", "timeline", "queue"]);
    expect(switcher.props.items.map((item: any) => item.label)).toEqual(["Overview", "Graph", "Timeline", "Queue"]);
    for (const key of ["team-effort-col", "team-health-card", "team-workers-col", "team-activity-col", "team-roles-col", "team-roles-grid", "worker-label-0", "worker-inspect-0", "worker-subagent-0", "team-activity-list", "team-kpi-strip", "team-mcp-card", "team-mcp-grid", "team-tool-health-mcp", "team-flow-card"]) {
      expect(findKey(tree, key)).toBeTruthy();
    }
    expect(findKey(tree, "team-stale-badge")).toBeUndefined();
    expect(findKey(tree, "team-graph-col")).toBeUndefined();
  });

  it("switches between Overview, Graph, Timeline and Queue through state.teamView", () => {
    const env = makeHost(teamState());
    const team = env.load("modules/team-module.js");
    let tree = team.renderTeam({}, env.host, "s1", { width: 640, height: 500 });
    const firedBefore = env.calls.fired;
    findKey(tree, "team-view-switcher").props.onChange({ value: "graph" });
    expect(env.host.state.teamView).toBe("graph");
    expect(env.calls.fired).toBeGreaterThan(firedBefore);
    tree = team.renderTeam({}, env.host, "s1", { width: 640, height: 500 });
    expect(findKey(tree, "team-view-switcher").props.value).toBe("graph");
    expect(findKey(tree, "team-graph-col")).toBeTruthy();
    expect(findKey(tree, "team-effort-col")).toBeUndefined();
    expect(findKey(tree, "team-flow-card")).toBeUndefined();

    findKey(tree, "team-view-switcher").props.onChange({ value: "timeline" });
    tree = team.renderTeam({}, env.host, "s1", { width: 640, height: 500 });
    expect(findKey(tree, "team-trajectory-col")).toBeTruthy();
    expect(findKey(tree, "team-graph-col")).toBeUndefined();

    findKey(tree, "team-view-switcher").props.onChange({ value: "queue" });
    tree = team.renderTeam({}, env.host, "s1", { width: 640, height: 500 });
    expect(findKey(tree, "team-queue-col")).toBeTruthy();
    expect(findKey(tree, "team-trajectory-col")).toBeUndefined();

    findKey(tree, "team-view-switcher").props.onChange({ value: "overview" });
    tree = team.renderTeam({}, env.host, "s1", { width: 640, height: 500 });
    expect(findKey(tree, "team-effort-col")).toBeTruthy();
    expect(findKey(tree, "team-queue-col")).toBeUndefined();
    env.host.state.teamView = "not-a-view";
    tree = team.renderTeam({}, env.host, "s1");
    expect(findKey(tree, "team-view-switcher").props.value).toBe("overview");
    expect(findKey(tree, "team-effort-col")).toBeTruthy();
  });

  it("shows an honest Stale badge in the Team header without hiding existing content", () => {
    const env = makeHost({ ...teamState(), stale: true });
    const team = env.load("modules/team-module.js");
    let tree = team.renderTeam({}, env.host, "s1");
    expect(findKey(tree, "team-stale-badge").props).toMatchObject({ text: "Stale", variant: "warning", icon: "warning" });
    expect(findKey(tree, "team-workers-col")).toBeTruthy();
    env.host.state.stale = false;
    tree = team.renderTeam({}, env.host, "s1");
    expect(findKey(tree, "team-stale-badge")).toBeUndefined();
  });
});

describe("OC-Studio Agency Command Center — worker liveness telemetry", () => {
  const telemetryState = () => ({
    sessionId: "s1",
    activeProject: "all",
    roles: [{ id: "creative-director", label: "Creative Director" }],
    workerDetails: [
      {
        id: "w-think", label: "Thinker", roleId: "copywriter", status: "running",
        phase: "thinking", health: "healthy", reasoningChars: 12400, outputChars: 0,
        toolCount: 0, lastTool: "", lastEventAt: "2026-12-25T09:05:00Z"
      },
      {
        id: "w-tool", label: "Tooler", roleId: "art-director", status: "running",
        phase: "tool", lastTool: "oc_gimp", toolCount: 5, outputChars: 0
      },
      {
        id: "w-zero", label: "Zero Worker", roleId: "brand-guardian", status: "running",
        phase: "thinking", reasoningChars: 0, outputChars: 0, toolCount: 0
      },
      { id: "w-plain", label: "Plain Worker", roleId: "motion-designer", status: "running" }
    ],
    activeWorkers: []
  });

  it("renders compact live thinking/tool telemetry without inventing zero counters", () => {
    const env = makeHost(telemetryState());
    const team = env.load("modules/team-module.js");
    const tree = team.renderTeam({}, env.host, "s1", { width: 640, height: 500 });

    expect(findKey(tree, "worker-telemetry-0")).toBeTruthy();
    expect(findKey(tree, "worker-live-0").props.text).toBe("thinking · 12.4k chars");
    expect(findKey(tree, "worker-last-event-0").props.text).toBe("last event 2026-12-25T09:05:00Z");
    expect(findKey(tree, "worker-health-0")).toBeUndefined();

    expect(findKey(tree, "worker-telemetry-1")).toBeTruthy();
    expect(findKey(tree, "worker-live-1").props.text).toBe("tool: oc_gimp · 5 tools");

    expect(findKey(tree, "worker-live-2").props.text).toBe("thinking");
    expect(findKey(tree, "worker-stall-reason-2")).toBeUndefined();

    expect(findKey(tree, "worker-telemetry-3")).toBeUndefined();
    expect(findKey(tree, "worker-live-3")).toBeUndefined();

    const cards = env.load("modules/team-cards.js");
    const merged = cards.mergeWorkers(env.host.state, env.host, "s1");
    expect(merged.find((worker: any) => worker.id === "w-think")).toMatchObject({
      phase: "running", telemetryPhase: "thinking", health: "healthy", stallReason: "",
      reasoningChars: 12400, outputChars: 0, toolCount: 0, lastTool: "", lastEventAt: "2026-12-25T09:05:00Z"
    });
    expect(merged.find((worker: any) => worker.id === "w-tool")).toMatchObject({
      phase: "running", telemetryPhase: "tool", lastTool: "oc_gimp", toolCount: 5
    });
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

  it("shows Stalled, Loop detected and Interrupted badges with stall reasons and semantic status variants", () => {
    const env = makeHost({
      sessionId: "s1",
      activeProject: "all",
      workerDetails: [
        {
          id: "w-stall", label: "Stalled Worker", roleId: "copywriter", status: "stalled",
          phase: "thinking", health: "stalled_warning", stallReason: "no output for 90s", reasoningChars: 500
        },
        {
          id: "w-loop", label: "Loop Worker", roleId: "art-director", status: "running",
          phase: "tool", health: "loop_detected", stallReason: "repeated tool call", lastTool: "oc_gimp", toolCount: 9
        },
        {
          id: "w-int-loop", label: "Interrupted Loop", roleId: "brand-strategist", status: "running",
          phase: "shell", health: "interrupted_loop", stallReason: "watchdog interrupted loop"
        },
        {
          id: "w-int", label: "Interrupted Worker", roleId: "brand-guardian", status: "interrupted",
          phase: "compacting", health: "interrupted_stall", stallReason: "watchdog interrupted stall"
        }
      ],
      activeWorkers: []
    });
    const team = env.load("modules/team-module.js");
    const tree = team.renderTeam({}, env.host, "s1", { width: 640, height: 500 });

    expect(findKey(tree, "worker-health-0").props).toMatchObject({ text: "Stalled", variant: "warning" });
    expect(findKey(tree, "worker-stall-reason-0").props.text).toBe("no output for 90s");
    expect(findKey(tree, "worker-status-0").props).toMatchObject({ text: "stalled", variant: "warning" });
    expect(findKey(tree, "worker-live-0").props.text).toBe("thinking · 500 chars");

    expect(findKey(tree, "worker-health-1").props).toMatchObject({ text: "Loop detected", variant: "warning" });
    expect(findKey(tree, "worker-stall-reason-1").props.text).toBe("repeated tool call");
    expect(findKey(tree, "worker-live-1").props.text).toBe("tool: oc_gimp · 9 tools");

    expect(findKey(tree, "worker-health-2").props).toMatchObject({ text: "Interrupted", variant: "danger" });
    expect(findKey(tree, "worker-stall-reason-2").props.text).toBe("watchdog interrupted loop");
    expect(findKey(tree, "worker-live-2").props.text).toBe("shell");

    expect(findKey(tree, "worker-health-3").props).toMatchObject({ text: "Interrupted", variant: "danger" });
    expect(findKey(tree, "worker-stall-reason-3").props.text).toBe("watchdog interrupted stall");
    expect(findKey(tree, "worker-status-3").props).toMatchObject({ text: "interrupted", variant: "danger" });
    expect(findKey(tree, "worker-live-3").props.text).toBe("compacting");
  });
});
