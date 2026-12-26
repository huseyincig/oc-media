import { readFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";

// Graph, Timeline and Queue suites live in gui-graph, gui-timeline and gui-queue.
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
  const icon = (a: any, props?: any) => ({ kind: "icon", props: typeof a === "string" ? { ...(props || {}), name: a } : (a || {}), children: [] });
  const ui: any = {
    text: (text: any, props?: any) => ({ kind: "text", props: { ...(props || {}), text }, children: [] }),
    icon,
    hex: (value: any) => ({ color: String(value) })
  };
  for (const kind of ["badge", "row", "col", "button", "segmented", "divider", "tabs", "loader", "box", "virtualList", "canvas"]) ui[kind] = node(kind);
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

function makeHost(stateOverrides: Record<string, any> = {}) {
  const ui = makeUi();
  const cache = new Map<string, unknown>();
  const load = (entry: string) => loadGui(entry, { "@opencode/ui": ui }, cache);
  const calls = { fired: 0 };
  const host: any = {
    state: { sessionId: "s1", activeProject: "all", ...stateOverrides },
    t: (key: string) => key,
    fire: () => { calls.fired += 1; },
    openInspect: (target: any) => target,
    openSubagentSession: (id: any) => "tab:" + id,
    requestOpen: async (request: any) => ({ ok: true, normalizedPath: request.path })
  };
  return { host, ui, load, calls };
}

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
    const collapsed = team.renderTeam({}, env.host, "s1", { width: 640, height: 500 });
    expect(findKey(collapsed, "team-setup")).toBeTruthy();
    for (const key of ["team-effort-col", "team-health-card", "team-mcp-card", "team-roles-col"]) {
      expect(findKey(collapsed, key)).toBeUndefined();
    }
    env.host.state.teamSections = { setup: true, roles: true };
    const tree = team.renderTeam({}, env.host, "s1", { width: 640, height: 500 });
    const switcher = findKey(tree, "team-view-switcher");
    expect(switcher.kind).toBe("segmented");
    expect(switcher.props.value).toBe("overview");
    expect(switcher.props.items.map((item: any) => item.id)).toEqual(["overview", "graph", "timeline", "lab", "queue"]);
    expect(switcher.props.items.map((item: any) => item.label)).toEqual(["Overview", "Graph", "Timeline", "Creative Lab", "Queue"]);
    for (const key of ["team-status-card", "team-donut", "team-donut-canvas", "team-donut-total", "team-setup", "team-effort-col", "team-health-card", "team-workers-col", "team-roles-col", "team-roles-grid", "worker-label-0", "worker-inspect-0", "worker-subagent-0", "team-mcp-card", "team-mcp-grid", "team-tool-health-mcp"]) {
      expect([key, Boolean(findKey(tree, key))]).toEqual([key, true]);
    }
    expect(findKey(tree, "team-donut-total").props.text).toBe("1");
    for (const key of ["team-flow-card", "team-kpi-strip", "team-activity-list", "team-activity-col"]) {
      expect([key, findKey(tree, key)]).toEqual([key, undefined]);
    }
    expect(findKey(tree, "team-stale-badge")).toBeUndefined();
    expect(findKey(tree, "team-graph-col")).toBeUndefined();
  });

  it("switches between Overview, Graph, Timeline, Lab and Queue through state.teamView", () => {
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
    expect(findKey(tree, "team-status-card")).toBeUndefined();
    expect(findKey(tree, "team-setup")).toBeUndefined();

    findKey(tree, "team-view-switcher").props.onChange({ value: "timeline" });
    tree = team.renderTeam({}, env.host, "s1", { width: 640, height: 500 });
    expect(findKey(tree, "team-trajectory-col")).toBeTruthy();
    expect(findKey(tree, "team-graph-col")).toBeUndefined();

    findKey(tree, "team-view-switcher").props.onChange({ value: "lab" });
    tree = team.renderTeam({}, env.host, "s1", { width: 640, height: 500 });
    expect(findKey(tree, "team-lab-col")).toBeTruthy();
    expect(findKey(tree, "team-trajectory-col")).toBeUndefined();

    findKey(tree, "team-view-switcher").props.onChange({ value: "queue" });
    tree = team.renderTeam({}, env.host, "s1", { width: 640, height: 500 });
    expect(findKey(tree, "team-queue-col")).toBeTruthy();
    expect(findKey(tree, "team-lab-col")).toBeUndefined();

    findKey(tree, "team-view-switcher").props.onChange({ value: "overview" });
    tree = team.renderTeam({}, env.host, "s1", { width: 640, height: 500 });
    expect(findKey(tree, "team-status-card")).toBeTruthy();
    expect(findKey(tree, "team-queue-col")).toBeUndefined();
    env.host.state.teamView = "not-a-view";
    tree = team.renderTeam({}, env.host, "s1");
    expect(findKey(tree, "team-view-switcher").props.value).toBe("overview");
    expect(findKey(tree, "team-status-card")).toBeTruthy();
  });

  it("shows icon-only segments on narrow panes and text-only segments on medium ones", () => {
    const env = makeHost(teamState());
    const team = env.load("modules/team-module.js");
    const props = (width: number) => findKey(team.renderTeam({}, env.host, "s1", { width }), "team-view-switcher").props;
    expect(props(320)).toMatchObject({ w: "full", showLabels: false });
    expect(props(320).items.every((item: any) => item.icon && item.label)).toBe(true);
    expect(props(560).showLabels).toBe(true);
    expect(props(560).items.some((item: any) => item.icon)).toBe(false);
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
