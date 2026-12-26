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
    require: (id: string) => id === "@opencode/ui" ? ui : loadGui(id, ui, cache, dirname(resolved)),
  }, { filename: resolved });
  cache.set(resolved, mod.exports);
  return mod.exports;
}

function makeUi(): any {
  const node = (kind: string) => (props: any, children?: any) => ({ kind, props: props || {}, children: children || [] });
  const ui: any = {
    text: (text: any, props?: any) => ({ kind: "text", props: { ...(props || {}), text }, children: [] }),
    icon: (name: any, props?: any) => ({ kind: "icon", props: { ...(props || {}), name }, children: [] }),
    hex: (value: any) => ({ color: String(value) }),
  };
  for (const kind of ["badge", "row", "col", "button", "segmented", "divider", "field", "tabs", "loader", "image",
    "box", "frame", "dragItem", "canvas", "virtualList"]) ui[kind] = node(kind);
  return ui;
}

function findAll(root: any, predicate: (node: any) => boolean, out: any[] = []): any[] {
  if (!root || typeof root !== "object") return out;
  if (Array.isArray(root)) { root.forEach((entry) => findAll(entry, predicate, out)); return out; }
  if (predicate(root)) out.push(root);
  findAll(root.children, predicate, out);
  return out;
}
const byKey = (root: any, key: string): any => findAll(root, (n) => n.props?.key === key)[0];

function makeEnv(state: Record<string, any> = {}, extra: Record<string, any> = {}) {
  const ui = makeUi();
  const cache = new Map<string, unknown>();
  const host: any = {
    state: { sessionId: "s1", activeProject: "all", ...state },
    t: (key: string) => key,
    fire: () => undefined,
    openInspect: () => undefined,
    thumbFor: (path: string) => ({ path }),
    ...extra,
  };
  return { host, load: (entry: string) => loadGui(entry, ui, cache) };
}

const locale = (name: string): Record<string, string> =>
  JSON.parse(readFileSync(join(guiDir, "locales", `${name}.json`), "utf8"));
const ids = (items: any[]) => items.map((item) => item.id);

describe("worker lifecycle phase", () => {
  it("keeps a stalled worker Running/Active and shows the warning from health", () => {
    const env = makeEnv({ workerDetails: [{
      id: "w1", label: "Motion", roleId: "motion-designer", status: "stalled", phase: "tool", health: "stalled_warning",
    }] });
    const cards = env.load("modules/team-cards.js");
    const [worker] = cards.mergeWorkers(env.host.state);
    expect(worker.phase).toBe("running");
    expect(byKey(cards.workerTelemetryRow(env.host, worker, 0), "worker-health-0").props)
      .toMatchObject({ text: "Stalled", variant: "warning" });
    const graph = env.load("modules/team-taskgraph.js").renderTaskGraph(env.host, "s1", { width: 640 });
    expect(byKey(graph, "team-graph-node-motion-designer-dot").props.fill).toBe("accent");
    expect(byKey(graph, "team-graph-node-motion-designer-status").props.text).toBe("Running");
  });

  it("maps interrupted to failed and drops superseded fallback rows", () => {
    const env = makeEnv({
      workerDetails: [{ id: "w-int", roleId: "art-director", status: "interrupted" }],
      workerHistory: [{ id: "w-old", roleId: "copywriter", status: "superseded" }],
      activeWorkers: ["w-old"],
    });
    const merged = env.load("modules/team-cards.js").mergeWorkers(env.host.state);
    expect(ids(merged)).toEqual(["w-int"]);
    expect(merged[0].phase).toBe("failed");
    const graph = env.load("modules/team-taskgraph.js").renderTaskGraph(env.host, "s1", { width: 640 });
    expect(byKey(graph, "team-graph-node-art-director-dot").props.fill).toBe("status-danger");
  });

  it("revives only the newest non-terminal row of a busy reused child session", () => {
    const child = { id: "child", parentId: "s1", busy: true };
    const sessions = {
      Routed: () => ({ id: "s1", busy: true }),
      Get: (id: string) => id === "child" ? child : { id: "s1", busy: true },
      Open: () => [child],
    };
    const row = (id: string, status: string, minute: number, endedAt = "") =>
      ({ id, roleId: "copywriter", status, childSessionId: "child", startedAt: `2026-12-25T09:0${minute}:00Z`, endedAt });
    const env = makeEnv({
      workerDetails: [row("older-open", "idle", 1), row("newest-open", "idle", 2)],
      workerHistory: [
        row("done", "completed", 3), row("failed", "failed", 4), row("int", "interrupted", 5),
        row("ended", "running", 6, "2026-12-25T09:07:00Z"),
      ],
    }, { svc: (name: string) => name === "Sessions" ? sessions : null });
    const merged = env.load("modules/team-cards.js").mergeWorkers(env.host.state, env.host, "s1");
    expect(merged.filter((w: any) => w.liveRunning).map((w: any) => w.id)).toEqual(["newest-open"]);
    const phases = Object.fromEntries(merged.map((w: any) => [w.id, w.phase]));
    expect(phases).toMatchObject({ done: "completed", failed: "failed", int: "failed", "older-open": "idle" });
    expect(merged).toHaveLength(6);
  });

  it("hides the raw idle telemetry phase and translates starting/streaming", () => {
    const env = makeEnv();
    const cards = env.load("modules/team-cards.js");
    expect(cards.workerTelemetryRow(env.host, { phase: "completed", telemetryPhase: "idle" }, 0)).toBeNull();
    for (const [name, table] of [["en", locale("en")], ["tr", locale("tr")]] as const) {
      expect([name, table["team.worker.phase.starting"]]).toEqual([name, expect.any(String)]);
      expect([name, table["team.worker.phase.streaming"]]).toEqual([name, expect.any(String)]);
    }
  });

  it("preserves an explicit activity workerId", () => {
    const state = makeEnv().load("shell/studio-state.js");
    expect(state.normalizeActivity([{ label: "x", workerId: "w9", roleId: "copywriter" }])[0].workerId).toBe("w9");
  });
});

describe("graph attempts per canonical role", () => {
  const attempt = (id: string, roleId: string, status: string, minute: number) =>
    ({ id, label: roleId, roleId, status, startedAt: `2026-12-25T09:0${minute}:00Z` });
  const graph = (state: Record<string, any>) => {
    const env = makeEnv(state);
    return env.load("modules/team-taskgraph.js").renderTaskGraph(env.host, "s1", { width: 640 });
  };
  const nodeKeys = (tree: any) => findAll(tree, (n) => /^team-graph-node-.*-status$/.test(String(n.props?.key)))
    .map((n) => n.props.key.slice("team-graph-node-".length, -"-status".length));

  it("renders one node per canonical role with an attempt count, keeping custom roles", () => {
    const tree = graph({
      workerHistory: [
        attempt("copy-1", "copywriter", "interrupted", 1), attempt("motion-1", "motion-designer", "completed", 2),
        attempt("qa-1", "brand-guardian", "failed", 3),
      ],
      workerDetails: [
        attempt("copy-2", "copywriter", "completed", 4), attempt("motion-2", "motion-designer", "running", 5),
        attempt("qa-2", "brand-guardian", "completed", 6), attempt("sound", "sound-lead", "running", 7),
      ],
    });
    expect(nodeKeys(tree)).toEqual(["director", "copywriter", "motion-designer", "brand-guardian", "custom-0"]);
    expect(byKey(tree, "team-graph-idle-roles").props.text).toBe("Idle: 2");
    for (const [role, status] of [["copywriter", "Completed"], ["motion-designer", "Running"], ["brand-guardian", "Completed"]]) {
      expect([role, byKey(tree, `team-graph-node-${role}-status`).props.text]).toEqual([role, status]);
      expect(byKey(tree, `team-graph-attempts-${role}`).props).toMatchObject({ text: "2×", variant: "subtle" });
    }
    expect(byKey(tree, "team-graph-node-custom-0-role").props.text).toBe("sound-lead");
    expect(byKey(tree, "team-graph-attempts-custom-0")).toBeUndefined();
    expect(byKey(tree, "team-graph-attempts-art-director")).toBeUndefined();
  });

  it("does not infer specialist status from activity text", () => {
    const tree = graph({ activity: [{ id: "a1", label: "note: copywriter failed yesterday" }] });
    expect(nodeKeys(tree)).toEqual(["director"]);
    expect(byKey(tree, "team-graph-node-director-dot").props.fill).not.toBe("status-danger");
    expect(byKey(tree, "team-graph-idle-roles").props.text).toBe("Idle: 5");
  });

  it("shows the newest finished attempt, and a running one over anything newer", () => {
    const failedLast = graph({ workerHistory: [attempt("a", "copywriter", "completed", 1), attempt("b", "copywriter", "failed", 2)] });
    expect(byKey(failedLast, "team-graph-node-copywriter-status").props.text).toBe("Failed");
    const stillRunning = graph({ workerDetails: [attempt("a", "copywriter", "running", 1), attempt("b", "copywriter", "completed", 2)] });
    expect(byKey(stillRunning, "team-graph-node-copywriter-status").props.text).toBe("Running");
  });
});

describe("queue lane honesty", () => {
  it.each([
    ["copywriter", "completed", "healthy", "done"], ["copywriter", "failed", "healthy", "attention"],
    ["copywriter", "interrupted", "healthy", "attention"], ["copywriter", "stalled", "stalled_warning", "attention"],
    ["brand-guardian", "running", "healthy", "review"], ["brand-guardian", "completed", "healthy", "done"],
    ["brand-guardian", "failed", "healthy", "attention"], ["brand-guardian", "interrupted", "healthy", "attention"],
  ])("files a %s with status %s and health %s under %s only", (roleId, status, health, lane) => {
    const env = makeEnv({ workerDetails: [{ id: "w", roleId, status, health }] });
    const lanes = env.load("modules/team-queue.js").collectQueue(env.host.state);
    expect(Object.keys(lanes).filter((name) => lanes[name].length)).toEqual([lane]);
  });

  const lanesFor = (state: Record<string, any>) => {
    const env = makeEnv(state);
    return env.load("modules/team-queue.js").collectQueue(env.host.state);
  };

  it("never files an idle worker under Review / QA or Running", () => {
    const lanes = lanesFor({ workerDetails: [
      { id: "w-idle", roleId: "copywriter", status: "idle" },
      { id: "w-qa", roleId: "brand-guardian", status: "idle" },
    ] });
    expect(lanes.review).toHaveLength(0);
    expect(lanes.running).toHaveLength(0);
  });

  it("still counts a lane-less idle worker as known when deduplicating its history", () => {
    const lanes = lanesFor({
      workerDetails: [{ id: "w-idle", roleId: "copywriter", status: "idle" }],
      activity: [{ id: "a1", kind: "delegation", label: "Delegated to copywriter", roleId: "copywriter", status: "running" }],
    });
    expect(lanes.running).toHaveLength(0);
  });

  it("keeps a failed delegation whose worker row is gone despite an older same-role worker", () => {
    const lanes = lanesFor({
      workerHistory: [{ id: "w-old", label: "copywriter", roleId: "copywriter", status: "completed" }],
      activity: [
        { id: "a-fail", kind: "delegation", label: "Delegation failed: copywriter", roleId: "copywriter", workerId: "w-evicted", status: "failed" },
        { id: "a-done", kind: "delegation", label: "Delegation completed: copywriter — fixed the error", roleId: "copywriter", status: "completed" },
      ],
    });
    expect(ids(lanes.attention)).toEqual(["a-fail"]);
    expect(ids(lanes.done)).toEqual(["w-old"]);
  });

  it("does not duplicate lifecycle delegation entries of known workers in any lane", () => {
    const entry = (id: string, label: string, roleId: string, status: string) =>
      ({ id, kind: "delegation", label, roleId, workerId: roleId, status });
    const lanes = lanesFor({
      workerHistory: [
        { id: "w-strategy", label: "brand-strategist", roleId: "brand-strategist", status: "completed" },
        { id: "w-art", label: "art-director", roleId: "art-director", status: "interrupted" },
      ],
      activity: [
        entry("a1", "Delegation completed: brand-strategist", "brand-strategist", "completed"),
        entry("a2", "Delegated to brand-strategist", "brand-strategist", "running"),
        entry("a3", "Delegation interrupted: art-director", "art-director", "interrupted"),
        { id: "a4", kind: "worker", label: "Delegation failed: art-director" },
      ],
    });
    expect(ids(lanes.done)).toEqual(["w-strategy"]);
    expect(ids(lanes.attention)).toEqual(["w-art"]);
    expect(lanes.running).toHaveLength(0);
  });

  it("derives Attention from live health, not from healed watchdog nudges", () => {
    const nudge = { id: "n1", kind: "delegation", label: "Watchdog nudge (loop detected): motion-designer", roleId: "motion-designer" };
    const activity = [nudge, { id: "e1", kind: "failed", label: "Render failed" }];
    const worker = { id: "w1", roleId: "motion-designer", status: "running", health: "healthy" };
    const healed = lanesFor({ workerDetails: [worker], activity });
    expect(ids(healed.attention)).toEqual(["e1"]);
    expect(ids(healed.running)).toEqual(["w1"]);

    for (const health of ["stalled_warning", "loop_detected", "interrupted_loop"]) {
      const live = lanesFor({ workerDetails: [{ ...worker, health }], activity });
      expect([health, ids(live.attention)]).toEqual([health, ["w1", "e1"]]);
      expect(live.running).toHaveLength(0);
    }
    const finished = lanesFor({ workerDetails: [{ ...worker, status: "completed", health: "loop_detected" }] });
    expect(ids(finished.done)).toEqual(["w1"]);
    expect(lanesFor({ activity: [nudge] }).attention).toHaveLength(0);
  });
});

describe("bounded Assets page windows", () => {
  const assets = Array.from({ length: 70 }, (_, i) => ({ path: `assets/shot-${i}.png`, kind: "image", label: `Shot ${i}` }));
  const editor = () => {
    let text = "";
    return { Text: () => text, SetText: (value: string) => { text = value; }, Version: () => text.length };
  };
  const setup = (view: string, width = 700) => {
    const env = makeEnv({ assets, assetView: view, assetKind: "all", assetFolder: "all" }, { editors: { search: editor() } });
    const mod = env.load("modules/assets-module.js");
    const render = () => mod.renderAssets({}, env.host, "s1", { width, isCompact: width < 380 });
    return { env, render };
  };
  const images = (tree: any) => findAll(tree, (n) => n.kind === "image").map((n) => n.props.image.path);

  it.each([["list", 30, 3], ["grid", 24, 3], ["cards", 12, 6]] as const)(
    "pages the %s view in fixed windows of %i", (view, size, pages) => {
      const { env, render } = setup(view);
      let tree = render();
      expect(images(tree)).toHaveLength(size);
      expect(findAll(tree, (n) => n.kind === "virtualList")).toHaveLength(0);
      expect(byKey(tree, "assets-page-label").props.text).toBe(`Page 1 / ${pages}`);
      expect(byKey(tree, "assets-page-prev").props.disabled).toBe(true);
      byKey(tree, "assets-page-next").props.onPress();
      tree = render();
      expect(images(tree)).toHaveLength(size);
      expect(images(tree)[0]).toBe(`assets/shot-${size}.png`);
      for (let i = 0; i < pages; i += 1) { byKey(tree, "assets-page-next")?.props.onPress(); tree = render(); }
      expect(byKey(tree, "assets-page-next").props.disabled).toBe(true);
      expect(images(tree)).toHaveLength(70 - size * (pages - 1));
      byKey(tree, "assets-page-prev").props.onPress();
      expect(byKey(render(), "assets-page-label").props.text).toBe(`Page ${pages - 1} / ${pages}`);
      expect(env.host.state.assetPage).toBe(pages - 2);
    });

  it.each([
    ["kind", (env: any) => { env.host.state.assetKind = "image"; }],
    ["folder", (env: any) => { env.host.state.assetFolder = "assets"; }],
    ["project", (env: any) => { env.host.state.activeProject = "p1"; env.host.state.assets = assets.map((a) => ({ ...a, path: "projects/p1/" + a.path })); }],
    ["search", (env: any) => { env.host.editors.search.SetText("shot"); }],
    ["view", (env: any) => { env.host.state.assetView = "grid"; }],
  ])("returns to page 1 after a %s change, also when changed back", (_name, change) => {
    const { env, render } = setup("list");
    byKey(render(), "assets-page-next").props.onPress();
    const before = { ...env.host.state };
    change(env);
    expect(byKey(render(), "assets-page-label").props.text).toMatch(/^Page 1 /);
    Object.assign(env.host.state, before, { assetPage: env.host.state.assetPage, assetPageKey: env.host.state.assetPageKey });
    env.host.editors.search.SetText("");
    expect(byKey(render(), "assets-page-label").props.text).toBe("Page 1 / 3");
  });

  it("clears the page on session reset", () => {
    const { env, render } = setup("list");
    byKey(render(), "assets-page-next").props.onPress();
    env.load("shell/studio-session-reset.js").resetSessionFields(env.host.state, {});
    expect(env.host.state).toMatchObject({ assetPage: 0, assetPageKey: "" });
  });

  it.each(["list", "grid", "cards"])("clips the %s footer text at 320px", (view) => {
    const tree = setup(view, 320).render();
    expect(byKey(tree, "assets-pager").props).toMatchObject({ w: "full", minW: 0 });
    expect(byKey(tree, "assets-page-label-box").props).toMatchObject({ grow: 1, shrink: true, minW: 0, clip: true });
    expect(byKey(tree, "assets-page-label").props.truncate).toBe(true);
  });

  it("states how many assets are loaded when the server total is larger", () => {
    const { env, render } = setup("grid");
    env.host.state.assetsTotalCount = 250;
    expect(byKey(render(), "assets-page-loaded").props.text).toBe("Showing first 70 of 250 assets");
  });

  it("keeps EN/TR locale keys identical", () => {
    const en = locale("en"), tr = locale("tr");
    expect(Object.keys(tr).sort()).toEqual(Object.keys(en).sort());
    for (const key of ["assets.prevPage", "assets.nextPage", "assets.pageOf"]) expect(en[key]).toBeTruthy();
    expect(Object.values(tr).join(" ").toLocaleLowerCase("tr")).not.toContain("yarat");
  });
});
