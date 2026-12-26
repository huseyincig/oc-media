import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";

const guiDir = join(dirname(fileURLToPath(import.meta.url)), "..", "gui-experimental");
function loadGui(entry: string, overrides: Record<string, unknown>, cache: Map<string, unknown>, fromDir: string = guiDir): any {
  const resolved = isAbsolute(entry) ? entry : resolve(fromDir, entry);
  if (cache.has(resolved)) return cache.get(resolved);
  const mod = { exports: {} as any };
  runInNewContext(readFileSync(resolved, "utf8"), {
    module: mod, exports: mod.exports, console, setTimeout, clearTimeout,
    require: (id: string) => {
      if (id in overrides) return overrides[id];
      if (id.startsWith(".")) return loadGui(id, overrides, cache, dirname(resolved));
      throw new Error(`Unexpected GUI require: ${id}`);
    },
  }, { filename: resolved });
  cache.set(resolved, mod.exports);
  return mod.exports;
}
const node = (kind: string) => (props: any, children?: any) => ({ kind, props: props || {}, children: children || [] });
const ui: any = { text: (text: any, props?: any) => ({ kind: "text", props: { ...(props || {}), text }, children: [] }) };
for (const kind of ["badge", "row", "col", "button"]) ui[kind] = node(kind);
const load = (entry: string) => loadGui(entry, { "@opencode/ui": ui }, new Map());

function findAll(root: any, predicate: (n: any) => boolean, out: any[] = []): any[] {
  if (Array.isArray(root)) { root.forEach((entry) => findAll(entry, predicate, out)); return out; }
  if (!root || typeof root !== "object") return out;
  if (predicate(root)) out.push(root);
  findAll(root.children, predicate, out);
  return out;
}
const locale = (name: string): Record<string, string> => JSON.parse(readFileSync(join(guiDir, "locales", name), "utf8"));
const en = locale("en.json");
const translate = (key: string, args?: Record<string, unknown>) =>
  String(en[key] ?? key).replace(/\{\{(\w+)\}\}/g, (match, name) => (args && name in args ? String(args[name]) : match));

const HERO = "projects/p1/exports/hero.png";
const REPORT = "projects/p1/qa/qa-report.json";

const SOURCE = "projects/p1/sources/hero.png";

function render(qa: unknown, body: Record<string, unknown> = { pass: true }, previewPath = HERO, extra: string[] = []) {
  const assets: any[] = [
    { path: HERO, kind: "image" },
    ...extra.map((path) => ({ path, kind: "image" })),
    { path: REPORT, kind: "document", ...(qa === undefined ? {} : { qa }) },
  ];
  const host = {
    state: {
      sessionId: "s1", assets, activeProject: "p1",
      textPreviews: { [REPORT]: { status: "loaded", ok: true, truncated: false, text: JSON.stringify(body) } },
    },
    t: translate,
  };
  const tree = load("modules/preview-analysis.js").renderAnalysis(host, "s1", previewPath);
  const badges: Array<{ text: string; variant: string }> = findAll(tree, (n) => n.kind === "badge").map((n) => ({ text: n.props.text, variant: n.props.variant }));
  const badge = (text: string) => badges.find((entry) => entry.text === text);
  const hints = findAll(tree, (n) => n.props.key === "preview-analysis-stale-qa");
  return { tree, badges, badge, hints };
}
const qaOf = (hashStatus: string, fileStatus?: string, path = HERO) => ({
  hashStatus, stale: hashStatus === "stale", files: fileStatus ? [{ path, hashStatus: fileStatus }] : [],
});
const plain = (value: unknown) => JSON.parse(JSON.stringify(value));

describe("normalizeQa", () => {
  const normalizeQa = (value: unknown) => plain(load("shell/qa-status.js").normalizeQa(value));

  it("preserves a valid payload", () => {
    const valid = {
      hashStatus: "stale", stale: true,
      files: [
        { path: HERO, hashStatus: "match" }, { path: "exports/a.png", hashStatus: "changed" },
        { path: "exports/b.png", hashStatus: "missing" }, { path: "exports/c.png", hashStatus: "unchecked" },
      ],
    };
    expect(normalizeQa(valid)).toEqual(valid);
    for (const hashStatus of ["verified", "stale", "unverified", "unavailable"]) expect(normalizeQa({ hashStatus })?.hashStatus).toBe(hashStatus);
  });

  it("strips invalid enums and paths", () => {
    const result = normalizeQa({
      hashStatus: "verified", stale: "false", extra: "x",
      files: [
        null, "exports/x.png", { path: "", hashStatus: "match" }, { path: "  ", hashStatus: "match" }, { path: 7, hashStatus: "match" },
        { path: "../secret.png", hashStatus: "match" }, { path: "a\u0000b", hashStatus: "match" },
        { path: "exports/y.png", hashStatus: "ok" }, { path: "exports\\z.png", hashStatus: "match", sha256: "abc" },
      ],
    });
    expect(result).toEqual({ hashStatus: "verified", stale: false, files: [{ path: "exports/z.png", hashStatus: "match" }] });
  });

  it("returns null when absent or malformed", () => {
    for (const value of [undefined, null, "stale", 3, [], {}, { hashStatus: "fresh" }, { hashStatus: "toString" }]) expect(normalizeQa(value)).toBeNull();
  });

  it("is applied to asset rows without changing unannotated rows", () => {
    const state = load("shell/studio-state.js");
    const [annotated, legacy, broken] = state.normalizeAssetRows([
      { path: REPORT, qa: { hashStatus: "verified", stale: false, files: [] } },
      { path: HERO },
      { path: "projects/p1/qa/ocr-report.json", qa: { hashStatus: "nope" } },
    ]);
    expect(plain(annotated.qa)).toEqual({ hashStatus: "verified", stale: false, files: [] });
    expect("qa" in legacy).toBe(false);
    expect("qa" in broken).toBe(false);
  });
});

describe("QA report proof status", () => {
  const expectStale = (view: ReturnType<typeof render>) => {
    expect(view.badges.filter((entry) => entry.variant === "success")).toEqual([]);
    expect(view.badge("Pass")).toBeUndefined();
    expect(view.badge("Outdated")?.variant).toBe("warning");
    expect(view.hints).toHaveLength(1);
    expect(view.hints[0].props).toMatchObject({ w: "full", minW: 0, clip: true });
    expect(view.hints[0].children[0].props).toMatchObject({ text: en["preview.analysis.staleHint"], wrap: true, minW: 0 });
  };

  it("demotes a stale pass", () => {
    expectStale(render(qaOf("stale")));
    expectStale(render({ hashStatus: "verified", stale: true, files: [] }));
  });

  it("uses the selected file's status over the aggregate", () => {
    expectStale(render(qaOf("verified", "changed")));
    expectStale(render(qaOf("verified", "missing", "exports/hero.png")));
    expect(render(qaOf("stale", "match")).badge("Pass")?.variant).toBe("success");
    expect(render(qaOf("verified", "unchecked")).badge("Not verified")).toBeTruthy();
  });

  const expectUnproven = (view: ReturnType<typeof render>) => {
    expect(view.badges.filter((entry) => entry.variant === "success")).toEqual([]);
    expect(view.badge("Hashes match")).toBeUndefined();
  };

  it("never lets a file without its own entry inherit the aggregate", () => {
    for (const aggregate of ["verified", "stale"]) {
      const view = render(qaOf(aggregate, "match", "exports/hero.png"), { pass: true }, SOURCE, [SOURCE]);
      expectUnproven(view);
      expect(view.badge("Pass")?.variant).toBe("subtle");
      expect(view.badge("Not verified")).toBeTruthy();
    }
  });

  it("matches checked entries by full path, not by file name", () => {
    const qa = qaOf("verified", "match");
    for (const entry of [HERO, "exports/hero.png", "../exports/hero.png"]) {
      const view = render(qa, { pass: true, checked: [entry] }, SOURCE, [SOURCE]);
      expectUnproven(view);
      expect(view.tree).toBeNull();
    }
    for (const entry of [HERO, "exports/hero.png", "exports\\hero.png", "./exports/hero.png"]) {
      expect(render(qa, { pass: true, checked: [entry] }, HERO, [SOURCE]).badge("Pass")?.variant).toBe("success");
    }
  });

  it("accepts a bare checked name only when one listed file in the project has it", () => {
    const body = { pass: true, checked: ["hero.png"] };
    expect(render(undefined, body).badge("Pass")).toBeTruthy();
    expect(render(undefined, body, SOURCE, [SOURCE]).tree).toBeNull();
    expect(render(undefined, body, HERO, [SOURCE]).tree).toBeNull();
    expect(render(undefined, body, HERO, ["projects/p2/exports/hero.png"]).badge("Pass")).toBeTruthy();
    expectUnproven(render(qaOf("verified", "match", "hero.png"), body));
  });

  it("uses the aggregate when no file or the report itself is selected", () => {
    for (const previewPath of ["", REPORT]) {
      const view = render(qaOf("verified", "match"), { pass: true, checked: ["exports/hero.png"] }, previewPath);
      expect(view.badge("Pass")?.variant).toBe("success");
      expect(view.badge("Hashes match")).toBeTruthy();
    }
  });

  it("falls back to the aggregate when the report itself is previewed", () => {
    expectStale(render(qaOf("stale", "match"), { pass: true }, REPORT));
    expectStale(render(qaOf("stale"), { pass: true }, ""));
  });

  it("keeps a stale failure as a failure and still marks it outdated", () => {
    const view = render(qaOf("stale"), { pass: false });
    expect(view.badge("Fail")?.variant).toBe("warning");
    expect(view.badge("Outdated")?.variant).toBe("warning");
    expect(view.hints).toHaveLength(1);
  });

  it("renders an unproven pass as subtle and not verified", () => {
    for (const hashStatus of ["unverified", "unavailable"]) {
      const view = render(qaOf(hashStatus), { pass: true, checked: ["exports/hero.png"] });
      expect(view.badge("Pass")?.variant).toBe("subtle");
      expect(view.badge("Not verified")).toBeTruthy();
      expect(view.hints).toEqual([]);
    }
  });

  it("keeps a verified pass green", () => {
    const view = render(qaOf("verified", "match"));
    expect(view.badge("Pass")?.variant).toBe("success");
    expect(view.badge("Hashes match")).toBeTruthy();
    expect(view.hints).toEqual([]);
  });

  it("shows the technical result as its own badge", () => {
    const technical = (status: string, qa: unknown = qaOf("verified")) => render(qa, { pass: true, technical: { status } });
    expect(technical("pass").badge("Technical: pass")?.variant).toBe("success");
    expect(technical("fail").badge("Technical: fail")?.variant).toBe("warning");
    expect(technical("incomplete").badge("Technical: incomplete")?.variant).toBe("warning");
    expect(technical("pass", qaOf("stale")).badge("Technical: pass")?.variant).toBe("subtle");
    expect(technical("pass", qaOf("unverified")).badge("Technical: pass")?.variant).toBe("subtle");
    expect(technical("bogus").badges.some((entry) => entry.text.startsWith("Technical"))).toBe(false);
    expect(render(undefined, { technical: { status: "fail" } }).badge("Technical: fail")).toBeTruthy();
  });

  it("preserves legacy rendering when the server sends no qa annotation", () => {
    const view = render(undefined);
    expect(view.badge("Pass")?.variant).toBe("success");
    for (const text of ["Outdated", "Not verified", "Hashes match"]) expect(view.badge(text)).toBeUndefined();
    expect(view.hints).toEqual([]);
  });
});

describe("QA status locales", () => {
  it("keeps EN/TR parity, the agreed wording and no forbidden Turkish root", () => {
    const trLocale = locale("tr.json");
    expect(Object.keys(trLocale).sort()).toEqual(Object.keys(en).sort());
    const expected: Record<string, [string, string]> = {
      technicalPass: ["Technical: pass", "Teknik: geçti"],
      technicalFail: ["Technical: fail", "Teknik: kaldı"],
      technicalIncomplete: ["Technical: incomplete", "Teknik: eksik"],
      stale: ["Outdated", "Güncel değil"],
      unverified: ["Not verified", "Doğrulanmadı"],
      verified: ["Hashes match", "Dosya özeti eşleşti"],
      staleHint: ["Changed since this check. Run QA again.", "Kontrolden sonra değişti. Kalite kontrolünü yineleyin."],
    };
    for (const [key, [english, turkish]] of Object.entries(expected)) {
      expect(en[`preview.analysis.${key}`]).toBe(english);
      expect(trLocale[`preview.analysis.${key}`]).toBe(turkish);
    }
    const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true })
      .flatMap((entry) => (entry.isDirectory() ? walk(join(dir, entry.name)) : [join(dir, entry.name)]));
    expect(existsSync(guiDir)).toBe(true);
    for (const file of walk(guiDir)) expect(readFileSync(file, "utf8").toLocaleLowerCase("tr"), file).not.toContain("yarat");
  });
});
