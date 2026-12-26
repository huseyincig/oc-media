import { readFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";

const guiDir = join(dirname(fileURLToPath(import.meta.url)), "..", "gui-experimental");
const en: Record<string, string> = JSON.parse(readFileSync(join(guiDir, "locales", "en.json"), "utf8"));
const tr: Record<string, string> = JSON.parse(readFileSync(join(guiDir, "locales", "tr.json"), "utf8"));

function makeUi(): any {
  const node = (kind: string) => (props: any, children?: any) => ({ kind, props: props || {}, children: children || [] });
  const ui: any = {
    text: (text: any, props?: any) => ({ kind: "text", props: { ...(props || {}), text }, children: [] }),
    icon: (name: any, props?: any) => ({ kind: "icon", props: { ...(props || {}), name }, children: [] })
  };
  for (const kind of ["badge", "row", "col", "button", "box", "virtualList"]) ui[kind] = node(kind);
  return ui;
}

function findAll(root: any, predicate: (node: any) => boolean, out: any[] = []): any[] {
  if (!root) return out;
  if (Array.isArray(root)) { root.forEach((entry) => findAll(entry, predicate, out)); return out; }
  if (typeof root !== "object") return out;
  if (predicate(root)) out.push(root);
  findAll(root.children, predicate, out);
  if (root.kind === "virtualList") for (let i = 0; i < root.props.count; i += 1) findAll(root.props.renderRow(i), predicate, out);
  return out;
}
const byKey = (root: any, key: string): any => findAll(root, (n) => n.props && n.props.key === key)[0];
const texts = (root: any): string[] => findAll(root, (n) => ["text", "badge", "button"].includes(n.kind)).map((n) => String(n.props.text || ""));

function setup(state: Record<string, any> = {}, locale: Record<string, string> = en) {
  const ui = makeUi();
  const cache = new Map<string, any>();
  const load = (entry: string, fromDir: string = guiDir): any => {
    const resolved = isAbsolute(entry) ? entry : resolve(fromDir, entry);
    if (cache.has(resolved)) return cache.get(resolved);
    const mod = { exports: {} as any };
    runInNewContext(readFileSync(resolved, "utf8"), {
      module: mod, exports: mod.exports, console, setTimeout, clearTimeout,
      require: (id: string) => {
        if (id === "@opencode/ui") return ui;
        if (id.startsWith(".")) return load(id, dirname(resolved));
        throw new Error(`Unexpected GUI require: ${id}`);
      }
    }, { filename: resolved });
    cache.set(resolved, mod.exports);
    return mod.exports;
  };
  const calls = { open: [] as any[], inspect: [] as any[], subagent: [] as any[], fired: 0, thumbs: 0 };
  const host: any = {
    state: { sessionId: "s1", activeProject: "all", projects: [], workerDetails: [], workerHistory: [], activeWorkers: [], activity: [], labDetailId: "", labReturnId: "", creativeLabDecision: null, ...state },
    t: (key: string) => locale[key] || key,
    fire: () => { calls.fired += 1; },
    thumbFor: () => { calls.thumbs += 1; return null; },
    requestOpen: async (request: any) => { calls.open.push(request); },
    openInspect: (target: any) => { calls.inspect.push(target); },
    openSubagentSession: (id: string) => { calls.subagent.push(id); }
  };
  const lab = load("modules/team-lab.js");
  const render = (width = 320) => lab.renderLab(host, "s1", { width, contentWidth: width });
  return { host, load, lab, render, calls };
}

const seat = (id: string, extra: Record<string, unknown> = {}) => ({
  id, roleId: "creative-lab-seat", label: id, seatLabel: id, status: "completed", model: "openai/gpt-5", variant: "high",
  seatRound: "ideation", seatLens: "Contrarian lens", startedAt: "2026-12-26T09:00:00Z", endedAt: "2026-12-26T09:00:12Z",
  childSessionId: "child-" + id, ...extra
});

const decision = {
  projectId: "p1", path: "projects/p1/concepts.md", title: "Spring concepts", updatedAt: "2026-12-26T10:00:00Z",
  excerpt: "Route B carries the idea. " + "x".repeat(600), hasRecommendation: true, truncated: true,
  mediaPaths: ["projects/p1/a.png", "projects/p1/b.mp4"]
};

const cardKeys = (tree: any) => findAll(tree, (n) => n.kind === "col" && /^team-lab-seat-[^-]+$/.test(String(n.props.key)))
  .map((n) => n.props.key.slice("team-lab-seat-".length));

describe("Creative Lab grid", () => {
  it("picks 1, 2 or 3 columns from the content width", () => {
    const { lab } = setup();
    expect([0, 439, 440, 779, 780, 1400].map(lab.labColumns)).toEqual([1, 1, 2, 2, 3, 3]);
  });

  it("orders seats by round, then start time", () => {
    const env = setup({ workerDetails: [
      seat("none", { seatRound: undefined, startedAt: "2026-12-26T08:00:00Z" }),
      seat("crit", { seatRound: "critique" }),
      seat("late", { startedAt: "2026-12-26T09:30:00Z" }),
      seat("early")
    ] });
    expect(cardKeys(env.render())).toEqual(["early", "late", "crit", "none"]);
  });

  it("chunks rows by column count and scrolls the returned seat into view", () => {
    const rows = ["a", "b", "c", "d", "e"].map((id, i) => seat(id, { startedAt: `2026-12-26T09:0${i}:00Z` }));
    const env = setup({ workerDetails: rows, labReturnId: "d" });
    const list = byKey(env.render(800), "team-lab-seats");
    expect(list.props).toMatchObject({ count: 2, scrollY: false, scrollToIndex: 1 });
    expect(byKey(env.render(500), "team-lab-seats").props).toMatchObject({ count: 3, scrollToIndex: 1 });
    expect(byKey(env.render(320), "team-lab-seats").props).toMatchObject({ count: 5, scrollToIndex: 3 });
    expect(byKey(env.render(320), "team-lab-seat-d").props).toMatchObject({ fill: "surface-selected", border: "border-strong" });
    expect(byKey(env.render(320), "team-lab-seat-a").props).toMatchObject({ fill: "surface-2", border: "border-weak", radius: 8, pad: 8, w: "full", minW: 0, clip: true });
  });

  it("shows live phase, clipped excerpt, or an honest missing-result line", () => {
    const env = setup({ workerDetails: [
      seat("run", { status: "running", endedAt: "", telemetryPhase: "thinking", phase: "thinking" }),
      seat("done", { resultExcerpt: "Idea " + "y".repeat(500) }),
      seat("bare")
    ] });
    const tree = env.render();
    expect(byKey(tree, "team-lab-preview-run").props.text).toBe("thinking");
    expect(byKey(tree, "team-lab-preview-done").props.text.length).toBeLessThanOrEqual(180);
    expect(byKey(tree, "team-lab-preview-bare").props.text).toBe("Result: Not reported");
    expect(byKey(tree, "team-lab-duration-done").props.text).toBe("12s");
    expect(byKey(tree, "team-lab-duration-run")).toBeUndefined();
    expect(byKey(tree, "team-lab-status-run").props.text).toBe("Running");
    expect(byKey(tree, "team-lab-note").props.text).toBe(en["team.lab.historyNote"]);
  });

  it("renders an untracked live seat child that has no result excerpt", () => {
    const env = setup();
    const child = { id: "childlive", parentId: "s1", agent: "creative-lab-seat", title: "Live seat", busy: true };
    const sessions = { Get: () => null, Routed: () => ({ id: "s1", busy: true }), Open: () => [child] };
    env.host.svc = (name: string) => (name === "Sessions" ? sessions : null);
    expect(cardKeys(env.render())).toHaveLength(1);
    const merged = env.load("modules/team-cards.js").mergeWorkers(env.host.state, env.host, "s1");
    expect(merged[0]).toMatchObject({ resultExcerpt: "", failureClass: "" });
  });

  it("states plainly when no seat ran and fabricates no synthesis", () => {
    const tree = setup({ workerDetails: [{ id: "w", roleId: "copywriter", status: "running" }] }).render();
    expect(byKey(tree, "team-lab-empty").props.text).toBe(en["team.lab.noResult"]);
    expect(byKey(tree, "team-lab-seats")).toBeUndefined();
    expect(byKey(tree, "team-lab-decision")).toBeUndefined();
    expect(byKey(tree, "team-lab-select-project")).toBeUndefined();
  });

  it("asks for a project only when several exist and none is selected", () => {
    const projects = [{ id: "p1" }, { id: "p2" }];
    expect(byKey(setup({ projects }).render(), "team-lab-select-project").props.text).toBe(en["team.lab.selectProject"]);
    expect(byKey(setup({ projects, activeProject: "p1" }).render(), "team-lab-select-project")).toBeUndefined();
    expect(byKey(setup({ projects, creativeLabDecision: decision }).render(), "team-lab-select-project")).toBeUndefined();
  });

  it("puts the Chair synthesis above the seats and opens it", () => {
    const env = setup({ workerDetails: [seat("a")], creativeLabDecision: decision });
    const tree = env.render();
    const keys = findAll(tree, (n) => ["team-lab-decision", "team-lab-seats"].includes(n.props.key)).map((n) => n.props.key);
    expect(keys).toEqual(["team-lab-decision", "team-lab-seats"]);
    expect(byKey(tree, "team-lab-decision-title").props.text).toBe("Chair synthesis");
    expect(byKey(tree, "team-lab-decision-recommendation").props.text).toBe("Recommendation");
    expect(byKey(tree, "team-lab-decision-media").props.text).toBe("Related media: 2");
    expect(byKey(tree, "team-lab-decision-excerpt").props.text.length).toBeLessThanOrEqual(240);
    byKey(tree, "team-lab-decision").props.onPress();
    expect(env.host.state).toMatchObject({ labDetailId: "synthesis", labReturnId: "synthesis" });
  });
});

describe("Creative Lab detail", () => {
  it("shows the full seat result and returns to the same seat", () => {
    const full = "Full idea " + "z".repeat(900);
    const env = setup({ workerDetails: [seat("a"), seat("b", { resultExcerpt: full, effort: "deep", toolCount: 3, lastTool: "read" })] });
    byKey(env.render(), "team-lab-seat-b").props.onPress();
    expect(env.host.state).toMatchObject({ labDetailId: "b", labReturnId: "b" });
    const tree = env.render();
    expect(byKey(tree, "team-lab-seats")).toBeUndefined();
    expect(byKey(tree, "team-lab-detail-result").props.text).toBe(full);
    expect(texts(tree)).toEqual(expect.arrayContaining(["Contrarian lens", "openai/gpt-5", "high", "deep", "12s", "3", "read", "Ideation"]));
    byKey(tree, "team-lab-detail-session").props.onPress();
    byKey(tree, "team-lab-detail-inspect").props.onPress();
    expect(env.calls.subagent).toEqual(["child-b"]);
    expect(env.calls.inspect[0]).toMatchObject({ kind: "worker", workerId: "b" });
    byKey(tree, "team-lab-back").props.onPress();
    expect(env.host.state).toMatchObject({ labDetailId: "", labReturnId: "b" });
    expect(byKey(env.render(), "team-lab-seats").props.scrollToIndex).toBe(1);
  });

  it("falls back to the grid when the seat vanished", () => {
    const tree = setup({ workerDetails: [seat("a")], labDetailId: "gone" }).render();
    expect(byKey(tree, "team-lab-back")).toBeUndefined();
    expect(byKey(tree, "team-lab-seat-a")).toBeTruthy();
    expect(byKey(setup({ labDetailId: "synthesis" }).render(), "team-lab-back")).toBeUndefined();
  });

  it("opens the document and media on demand without touching state or thumbnails in render", () => {
    const env = setup({ workerDetails: [seat("a")], creativeLabDecision: decision, labDetailId: "synthesis" });
    const before = JSON.stringify(env.host.state);
    const tree = env.render();
    env.render(900);
    expect(JSON.stringify(env.host.state)).toBe(before);
    expect(env.calls).toMatchObject({ thumbs: 0, fired: 0, open: [] });
    expect(findAll(tree, (n) => n.kind === "image")).toHaveLength(0);
    expect(byKey(tree, "team-lab-detail-excerpt").props.text).toBe(decision.excerpt);
    expect(byKey(tree, "team-lab-detail-truncated").props.text).toBe(en["team.lab.truncated"]);
    byKey(tree, "team-lab-open-document").props.onPress();
    byKey(tree, "team-lab-media-1").props.onPress();
    expect(env.calls.open).toEqual([
      { sessionId: "s1", path: "projects/p1/concepts.md", mode: "studio" },
      { sessionId: "s1", path: "projects/p1/b.mp4", mode: "studio" }
    ]);
    expect(env.calls.thumbs).toBe(0);
  });

  it("localizes the synthesis title in Turkish", () => {
    const tree = setup({ creativeLabDecision: decision }, tr).render();
    expect(byKey(tree, "team-lab-decision-title").props.text).toBe(tr["team.lab.synthesis"]);
  });
});
