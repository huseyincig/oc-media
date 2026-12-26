import { readdirSync, readFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";

const guiDir = join(dirname(fileURLToPath(import.meta.url)), "..", "gui-experimental");
const locale = (name: string): Record<string, string> => JSON.parse(readFileSync(join(guiDir, "locales", name + ".json"), "utf8"));
const locales = { en: locale("en"), tr: locale("tr") };

function makeUi(): any {
  const node = (kind: string) => (props: any, children?: any) => ({ kind, props: props || {}, children: children || [] });
  const ui: any = {
    text: (text: any, props?: any) => ({ kind: "text", props: { ...(props || {}), text }, children: [] }),
    icon: (name: any, props?: any) => ({ kind: "icon", props: { ...(props || {}), name }, children: [] })
  };
  for (const kind of ["badge", "row", "col", "button", "segmented", "box", "tabs", "canvas", "virtualList", "shimmer"]) ui[kind] = node(kind);
  ui.virtualList = (props: any) => ({
    kind: "virtualList", props, children: Array.from({ length: props.count }, (_, i) => props.renderRow(i))
  });
  return ui;
}

function loader(ui: any) {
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
  return load;
}

function findAll(root: any, predicate: (node: any) => boolean, out: any[] = []): any[] {
  if (!root) return out;
  if (Array.isArray(root)) { root.forEach((entry) => findAll(entry, predicate, out)); return out; }
  if (typeof root !== "object") return out;
  if (predicate(root)) out.push(root);
  findAll(root.children, predicate, out);
  return out;
}
const texts = (root: any): string[] => findAll(root, (n) => n.kind === "text" || n.kind === "badge" || n.kind === "button")
  .map((n) => String(n.props.text || ""));

const LENS = "Contrarian cultural angle that questions every category convention and keeps going far past a narrow sidebar";
const MODEL = "provider-with-long-name/model-with-an-extremely-long-identifier-2026";
const PRODUCTION = ["Art Director", "Copywriter", "Art Direktör", "Reklam Yazarı", "creative-lab-seat", "art-director", "copywriter"];

function rawSeat(extra: Record<string, unknown> = {}) {
  return {
    id: "w-seat-a", roleId: "creative-lab-seat", label: "Seat A", status: "running", model: MODEL,
    seatLabel: "Seat A", seatRound: "ideation", seatLens: LENS, startedAt: "2026-12-26T09:00:00Z", ...extra
  };
}

function setup(lang: "en" | "tr", rows: any[] = [rawSeat()]) {
  const ui = makeUi(), load = loader(ui);
  const studioState = load("shell/studio-state.js");
  const workers = studioState.normalizeWorkerDetails(rows);
  const state: any = { sessionId: "s1", workerDetails: workers, workerHistory: [], activeWorkers: [], activity: [], roles: [] };
  const host: any = { state, t: (key: string) => locales[lang][key] || key, fire: () => undefined };
  return { load, state, host };
}

const surfaces: Record<string, (env: ReturnType<typeof setup>) => any> = {
  overview: ({ load, host }) => load("modules/team-module.js").renderTeam({}, host, "s1", { width: 320, isCompact: true }),
  inspect: ({ load, host }) => load("modules/instance-tabs.js").buildInspectPanelSpec(host, null, {}).render({}, { instance: "worker:w-seat-a", sessionId: "s1" }),
  queue: ({ load, host }) => load("modules/team-queue.js").renderQueue(host, "s1", { width: 320 }),
  graph: ({ load, host }) => load("modules/team-taskgraph.js").renderTaskGraph(host, "s1", { width: 320, isCompact: true }),
  timeline: ({ load, host }) => load("modules/team-trajectory.js").renderTrajectory(host, "s1"),
  timelineDetail: ({ load, host, state }) => {
    state.teamTrajectorySelected = "worker-w-seat-a";
    const tree = load("modules/team-trajectory.js").renderTrajectory(host, "s1");
    return findAll(tree, (n) => n.props.key === "team-trajectory-detail");
  }
};

const expected = {
  en: { role: "Creative Lab Seat", ideation: "Ideation", critique: "Critique", lens: "Lens" },
  tr: { role: "Kreatif Lab Katılımcısı", ideation: "Fikir geliştirme", critique: "Eleştiri", lens: "Bakış açısı" }
};

describe("Creative Lab seat GUI", () => {
  for (const lang of ["en", "tr"] as const) {
    for (const [name, render] of Object.entries(surfaces)) {
      it(`renders seat identity, round, lens and model on ${name} (${lang})`, () => {
        const env = setup(lang), tree = render(env), all = texts(tree);
        const words = expected[lang];
        expect(all.some((text) => text.includes("Seat A"))).toBe(true);
        expect(all).toContain(words.role);
        expect(all).toContain(words.ideation);
        const lens = findAll(tree, (n) => n.kind === "text" && String(n.props.text).startsWith(words.lens + ": "))[0];
        expect(lens.props).toMatchObject({ truncate: true });
        const box = findAll(tree, (n) => n.kind === "box" && n.children.includes(lens))[0];
        expect(box.props).toMatchObject({ shrink: true, minW: 0, clip: true });
        const model = findAll(tree, (n) => n.kind === "badge" && n.props.label === MODEL)[0];
        expect(model.props.text.length).toBeLessThanOrEqual(28);
        for (const wrong of PRODUCTION) expect(all).not.toContain(wrong);
      });
    }
  }

  it("shows the critique round", () => {
    const env = setup("tr", [rawSeat({ seatRound: "critique" })]);
    expect(texts(surfaces.queue!(env))).toContain("Eleştiri");
  });

  it("caps oversized seat fields and drops unknown rounds", () => {
    const { state } = setup("en", [rawSeat({ seatLens: "x".repeat(900), seatLabel: "y".repeat(200), seatRound: "bogus" })]);
    const worker = state.workerDetails[0];
    expect(worker.seatLens.length).toBeLessThanOrEqual(200);
    expect(worker.seatLabel.length).toBeLessThanOrEqual(40);
    expect(worker.seatRound).toBeUndefined();
  });

  it("never titles a seat with the raw role id", () => {
    const env = setup("en", [{ id: "w-seat-a", roleId: "creative-lab-seat", label: "creative-lab-seat", status: "running" }]);
    for (const render of [surfaces.overview!, surfaces.graph!]) expect(texts(render(env))).not.toContain("creative-lab-seat");
  });

  it("shows one seat count row in the flow canvas only when seats exist", () => {
    for (const lang of ["en", "tr"] as const) {
      for (const compact of [true, false]) {
        const env = setup(lang, [rawSeat(), rawSeat({ id: "w-seat-b", label: "Seat B", seatLabel: "Seat B" })]);
        const flow = env.load("modules/team-flow-canvas.js");
        const tree = flow.renderAgencyFlow(env.host, env.state, compact);
        const label = expected[lang].role + " ×2";
        expect(texts(tree).filter((text) => text === label)).toHaveLength(1);
        const empty = setup(lang, [{ id: "w1", roleId: "copywriter", label: "Copy Bot", status: "running" }]);
        const plain = empty.load("modules/team-flow-canvas.js").renderAgencyFlow(empty.host, empty.state, compact);
        expect(texts(plain).some((text) => text.includes("×") || text.includes(expected[lang].role))).toBe(false);
        expect(texts(plain)).toContain(locales[lang]["team.graph.copy"]);
      }
    }
  });

  it("localizes the seat role in the Assets producing strip", () => {
    const { load } = setup("en");
    expect(load("rpc-helpers.js").ROLE_I18N_KEYS["creative-lab-seat"]).toBe("role.creativeLabSeat");
  });

  it("keeps EN/TR locale parity without forbidden Turkish roots", () => {
    expect(Object.keys(locales.tr).sort()).toEqual(Object.keys(locales.en).sort());
    for (const lang of ["en", "tr"] as const) {
      const words = expected[lang];
      expect(locales[lang]).toMatchObject({
        "role.creativeLabSeat": words.role, "team.seat.round.ideation": words.ideation,
        "team.seat.round.critique": words.critique, "team.seat.lens": words.lens
      });
    }
    const files = readdirSync(guiDir, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile());
    for (const file of files) {
      const path = join(file.parentPath, file.name);
      expect(readFileSync(path, "utf8").toLocaleLowerCase("tr"), path).not.toContain("yarat");
    }
  });
});
