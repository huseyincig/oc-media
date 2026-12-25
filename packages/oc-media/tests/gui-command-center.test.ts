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

function makeHost(stateOverrides: Record<string, any> = {}, uiOptions: UiOptions = {}) {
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
    requestOpen: async (request: any) => { calls.open.push(request); return { ok: true, normalizedPath: request.path }; }
  };
  return { host, ui, load, calls };
}

describe("OC-Media Agency Command Center — interactive taskgraph", () => {
  const graphState = () => ({
    sessionId: "s1",
    appliedModel: "anthropic/claude-sonnet",
    resolvedDirectorVariant: "high",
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
    const tree = taskgraph.renderTaskGraph(env.host, "s1", { width: 640, height: 500 });
    expect(findKey(tree, "team-graph-col").props).toMatchObject({ fill: "surface-1", border: "border-weak", radius: 10, pad: 10 });
    expect(findKey(tree, "team-graph-surface").kind).toBe("surface");
    expect(findKey(tree, "team-graph-node-director-label").props.text).toBe("Director");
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
    expect(findKey(tree, "team-graph-director-col").props.w).toBe(90);
    expect(findKey(tree, "team-graph-qa-col").props.w).toBe(94);
    expect(findKey(tree, "team-graph-stage").props.gap).toBe(3);
    expect(findKey(tree, "team-graph-specialists-col").props).toMatchObject({ minW: 0, shrink: true });
    expect(leftCanvas.props.w).toBe(20);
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

  it("clamps pan/zoom controls, handles surface gesture panning and resets with Fit", () => {
    const env = makeHost(graphState());
    const taskgraph = env.load("modules/team-taskgraph.js");
    let tree = taskgraph.renderTaskGraph(env.host, "s1");
    expect(findKey(tree, "team-graph-zoom-value").props.text).toBe("100%");
    findKey(tree, "team-graph-zoom-in").props.onPress();
    findKey(tree, "team-graph-zoom-in").props.onPress();
    expect(env.host.state.teamGraphZoom).toBeCloseTo(1.2, 5);
    tree = taskgraph.renderTaskGraph(env.host, "s1");
    expect(findKey(tree, "team-graph-zoom-value").props.text).toBe("120%");
    expect(findKey(tree, "team-graph-transform").props).toMatchObject({ scale: 1.2, offset: { x: 0, y: 0 } });
    for (let i = 0; i < 20; i += 1) findKey(tree, "team-graph-zoom-in").props.onPress();
    expect(env.host.state.teamGraphZoom).toBe(1.6);
    for (let i = 0; i < 30; i += 1) findKey(tree, "team-graph-zoom-out").props.onPress();
    expect(env.host.state.teamGraphZoom).toBe(0.5);

    tree = taskgraph.renderTaskGraph(env.host, "s1");
    const surface = findKey(tree, "team-graph-surface");
    surface.props.onPointerDown({ x: 100, y: 50 });
    surface.props.onPointerMove({ x: 120, y: 70 });
    expect(env.host.state).toMatchObject({ teamGraphPanX: 20, teamGraphPanY: 20 });
    surface.props.onPointerUp({});
    surface.props.onPointerMove({ x: 500, y: 500 });
    expect(env.host.state).toMatchObject({ teamGraphPanX: 20, teamGraphPanY: 20 });
    tree = taskgraph.renderTaskGraph(env.host, "s1");
    expect(findKey(tree, "team-graph-pan-value").props.text).toBe("Pan 20, 20");
    expect(findKey(tree, "team-graph-transform").props.offset).toEqual({ x: 20, y: 20 });
    findKey(tree, "team-graph-surface").props.onScroll({ dx: 5, dy: -5 });
    expect(env.host.state).toMatchObject({ teamGraphPanX: 15, teamGraphPanY: 25 });
    findKey(tree, "team-graph-surface").props.onScroll({ ctrl: true, dy: -1 });
    expect(env.host.state.teamGraphZoom).toBeCloseTo(0.6, 5);
    findKey(tree, "team-graph-fit").props.onPress();
    expect(env.host.state).toMatchObject({ teamGraphZoom: 1, teamGraphPanX: 0, teamGraphPanY: 0 });
    tree = taskgraph.renderTaskGraph(env.host, "s1");
    expect(findKey(tree, "team-graph-pan-value")).toBeUndefined();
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

  it("falls back to ui.col when ui.surface is unavailable and keeps zero-truncation layout at 420–700px", () => {
    const env = makeHost(graphState(), { surface: false, canvas: false });
    const taskgraph = env.load("modules/team-taskgraph.js");
    const tree = taskgraph.renderTaskGraph(env.host, "s1", { width: 420, isCompact: true });
    expect(findKey(tree, "team-graph-surface")).toBeUndefined();
    expect(findKey(tree, "team-graph-surface-fallback").kind).toBe("col");
    expect(findKey(tree, "team-graph-wires-left")).toBeUndefined();
    expect(findKey(tree, "team-graph-node-copywriter-label").props).toMatchObject({ truncate: true, minW: 0 });
    expect(findKey(tree, "team-graph-director-col").props.minW).toBe(0);
    expect(findKey(tree, "team-graph-specialists-col").props).toMatchObject({ minW: 0, shrink: true });
    const wide = taskgraph.renderTaskGraph(env.host, "s1", { width: 700, isCompact: false });
    expect(findKey(wide, "team-graph-col")).toBeTruthy();
    expect(findKey(wide, "team-graph-node-brand-guardian-label").props.text).toBe("Brand QA");
    expect(findKey(wide, "team-graph-empty-hint")).toBeUndefined();
  });

  it("shows an honest empty-workers hint while keeping canonical agency nodes", () => {
    const env = makeHost({ workerDetails: [], workerHistory: [], activeWorkers: [] });
    const tree = env.load("modules/team-taskgraph.js").renderTaskGraph(env.host, "s1");
    expect(findKey(tree, "team-graph-node-brand-strategist-label").props.text).toBe("Strategy");
    expect(findKey(tree, "team-graph-empty-hint").props.text).toContain("No delegated workers yet");
    expect(findKey(tree, "team-graph-inspect-copywriter")).toBeUndefined();
  });
});

describe("OC-Media Agency Command Center — production trajectory", () => {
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

  it("groups real events into five swimlanes with an honest time window and canvas grid", () => {
    const env = makeHost(trajectoryState());
    const trajectory = env.load("modules/team-trajectory.js");
    const events = trajectory.collectEvents(env.host.state);
    expect(events.map((event: any) => event.kind)).toContain("worker");
    expect(events.some((event: any) => event.label === "Note without timestamp")).toBe(false);
    const window = trajectory.timeWindow(events);
    expect(new Date(window.minTs).toISOString()).toBe("2026-12-25T09:00:00.000Z");
    expect(new Date(window.maxTs).toISOString()).toBe("2026-12-25T09:06:00.000Z");

    const tree = trajectory.renderTrajectory(env.host, "s1", { width: 640, height: 500 });
    expect(findKey(tree, "team-trajectory-col").props).toMatchObject({ fill: "surface-1", border: "border-weak", radius: 10, pad: 10 });
    expect(findKey(tree, "team-trajectory-count").props.text).toBe("6 events");
    expect(findKey(tree, "team-trajectory-window-start").props.text).toBe("09:00:00");
    expect(findKey(tree, "team-trajectory-window-end").props.text).toBe("09:06:00");
    expect(findKey(tree, "team-trajectory-window-span").props.text).toBe("Span: 6m");
    for (const lane of ["director", "specialists", "tools", "exports", "qa"]) {
      expect(findKey(tree, "team-trajectory-lane-" + lane)).toBeTruthy();
    }
    expect(findKey(tree, "team-trajectory-lane-count-director").props.text).toBe("1");
    expect(findKey(tree, "team-trajectory-lane-count-specialists").props.text).toBe("2");
    expect(findKey(tree, "team-trajectory-lane-count-tools").props.text).toBe("1");
    expect(findKey(tree, "team-trajectory-lane-count-exports").props.text).toBe("1");
    expect(findKey(tree, "team-trajectory-lane-count-qa").props.text).toBe("1");
    const grid = findKey(tree, "team-trajectory-grid");
    expect(grid.kind).toBe("canvas");
    expect(grid.props).toMatchObject({ w: 256, h: 66, viewBox: [256, 66] });
    expect(grid.props.shapes.filter((shape: any) => shape.kind === "line").length).toBeGreaterThanOrEqual(9);
    expect(grid.props.shapes.filter((shape: any) => shape.kind === "circle")).toHaveLength(6);
    expect(findKey(tree, "team-trajectory-hint")).toBeTruthy();
    const timeline = findKey(tree, "team-trajectory-timeline");
    const gridCol = findKey(tree, "team-trajectory-grid-col");
    const lanesCol = findKey(tree, "team-trajectory-lanes");
    expect(gridCol.kind).toBe("col");
    expect(lanesCol.kind).toBe("col");
    expect(findKey(gridCol, "team-trajectory-grid")).toBeTruthy();
    expect(findKey(lanesCol, "team-trajectory-grid")).toBeUndefined();
    expect(timeline.children.indexOf(gridCol)).toBeLessThan(timeline.children.indexOf(lanesCol));
    expect(findAll(lanesCol, (n: any) => /^team-trajectory-lane-(director|specialists|tools|exports|qa)$/.test(String(n.props.key)))).toHaveLength(5);
    env.host.t = (key: string) => key === "team.trajectory.span" ? "Span: " : key;
    const localized = trajectory.renderTrajectory(env.host, "s1", { width: 640, height: 500 });
    expect(findKey(localized, "team-trajectory-window-span").props.text).toBe("Span: 6m");
  });

  it("switches 1x/2x/4x trajectory zoom and scales the canvas grid", () => {
    const env = makeHost(trajectoryState());
    const trajectory = env.load("modules/team-trajectory.js");
    let tree = trajectory.renderTrajectory(env.host, "s1");
    const zoom = findKey(tree, "team-trajectory-zoom");
    expect(zoom.props).toMatchObject({ value: "1x", showLabels: true });
    zoom.props.onChange({ value: "2x" });
    expect(env.host.state.teamTrajectoryZoom).toBe(2);
    tree = trajectory.renderTrajectory(env.host, "s1");
    expect(findKey(tree, "team-trajectory-zoom").props.value).toBe("2x");
    expect(findKey(tree, "team-trajectory-grid").props.w).toBe(512);
    findKey(tree, "team-trajectory-zoom").props.onChange({ value: "4x" });
    expect(env.host.state.teamTrajectoryZoom).toBe(4);
    tree = trajectory.renderTrajectory(env.host, "s1");
    expect(findKey(tree, "team-trajectory-grid").props.w).toBe(1024);
    expect(findKey(tree, "team-trajectory-timeline").props.scrollX).toBe(true);
    findKey(tree, "team-trajectory-zoom").props.onChange({ value: "9x" });
    expect(env.host.state.teamTrajectoryZoom).toBe(1);
  });

  it("opens deliverable path events in Preview and worker/delegation events in Inspect with inline details", async () => {
    const env = makeHost(trajectoryState());
    const trajectory = env.load("modules/team-trajectory.js");
    let tree = trajectory.renderTrajectory(env.host, "s1");
    const exportPill = findKey(tree, "team-trajectory-event-activity-a-export");
    expect(exportPill.kind).toBe("box");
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

    const copyPill = findKey(tree, "team-trajectory-event-worker-w-copy");
    copyPill.props.onPress();
    expect(env.calls.inspect[0]).toBeUndefined();
    expect(env.host.state.teamTrajectorySelected).toBe("worker-w-copy");
    tree = trajectory.renderTrajectory(env.host, "s1");
    expect(findKey(tree, "team-trajectory-detail-model").props.text).toBe("openai/gpt-5");
    expect(findKey(tree, "team-trajectory-detail-variant").props.text).toBe("high");
    expect(findKey(tree, "team-trajectory-detail-duration").props.text).toBe("30s");
    findKey(tree, "team-trajectory-detail-inspect").props.onPress();
    expect(env.calls.inspect[0]).toEqual({ kind: "worker", workerId: "w-copy", label: "Copy Bot" });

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

  it("renders a clean empty state and never fabricates events without real timestamps", () => {
    const env = makeHost({
      workerDetails: [{ id: "w1", label: "Untimed Worker", roleId: "copywriter", status: "running" }],
      workerHistory: [{ id: "w2", label: "Bad Timestamp", roleId: "art-director", startedAt: "not-a-date" }],
      activity: [{ id: "a1", kind: "export", label: "Untimed export", path: "assets/none.png" }]
    });
    const trajectory = env.load("modules/team-trajectory.js");
    expect(trajectory.collectEvents(env.host.state)).toEqual([]);
    const tree = trajectory.renderTrajectory(env.host, "s1");
    expect(findKey(tree, "team-trajectory-empty")).toBeTruthy();
    expect(findKey(tree, "team-trajectory-empty-text").props.text).toBe("No timestamped production events yet.");
    expect(findKey(tree, "team-trajectory-count").props.text).toBe("0 events");
    expect(findKey(tree, "team-trajectory-grid")).toBeUndefined();
    expect(findKey(tree, "team-trajectory-lane-director")).toBeUndefined();
  });
});

describe("OC-Media Agency Command Center — status queue", () => {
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

describe("OC-Media Agency Command Center — Team view switching", () => {
  const teamState = () => ({
    sessionId: "s1",
    workspaceRoot: "/ws",
    activeProject: "all",
    roles: [{ id: "creative-director", label: "Creative Director", custom: false }],
    workerDetails: [{ id: "w1", label: "Copy Bot", roleId: "copywriter", status: "running", childSessionId: "child-1", startedAt: "2026-12-25T09:00:00Z", taskSummary: "Write hero copy" }],
    activeWorkers: [{ id: "w1", label: "Copy Bot" }],
    activity: [{ id: "a1", kind: "export", label: "Exported hero", path: "assets/hero.png", timestamp: "2026-12-25T09:05:00Z" }],
    toolHealth: { stale: false, configLoaded: 2, mcpServers: [{ name: "oc-media", status: "connected" }] }
  });

  it("keeps the default Overview view and all preserved Team sections intact", () => {
    const env = makeHost(teamState());
    const team = env.load("modules/team-module.js");
    const tree = team.renderTeam({}, env.host, "s1", { width: 640, height: 500 });
    const switcher = findKey(tree, "team-view-switcher");
    expect(switcher.kind).toBe("segmented");
    expect(switcher.props.value).toBe("overview");
    expect(switcher.props.items.map((item: any) => item.id)).toEqual(["overview", "graph", "timeline", "queue"]);
    expect(switcher.props.items.map((item: any) => item.label)).toEqual(["Overview", "Graph", "Timeline", "Queue"]);
    for (const key of ["team-effort-col", "team-health-card", "team-workers-col", "team-activity-col", "team-roles-col", "team-roles-grid", "worker-label-0", "worker-inspect-0", "worker-subagent-0", "team-activity-list", "team-tool-health-mcp", "team-flow-card"]) {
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
