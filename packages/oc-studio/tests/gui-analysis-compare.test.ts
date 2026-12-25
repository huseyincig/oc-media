import { readFileSync, readdirSync } from "node:fs";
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
function makeUi(): any {
  const node = (kind: string) => (props: any, children?: any) => ({ kind, props: props || {}, children: children || [] });
  const ui: any = {
    text: (text: any, props?: any) => ({ kind: "text", props: { ...(props || {}), text }, children: [] }),
    icon: (name: any, props?: any) => ({ kind: "icon", props: { ...(props || {}), name }, children: [] }),
    hex: (value: any) => ({ color: String(value) }),
  };
  for (const kind of ["badge", "row", "col", "box", "frame", "button", "segmented", "divider", "field", "splitPane", "loader", "image", "video", "embed", "dropZone", "dragItem", "tabs", "markdown", "code", "slider"]) ui[kind] = node(kind);
  return ui;
}
function findAll(root: any, predicate: (node: any) => boolean, out: any[] = []): any[] {
  if (Array.isArray(root)) { root.forEach((entry) => findAll(entry, predicate, out)); return out; }
  if (!root || typeof root !== "object") return out;
  if (predicate(root)) out.push(root);
  findAll(root.children, predicate, out);
  return out;
}
const byKey = (root: any, key: string): any => findAll(root, (n) => n.props.key === key)[0];
const textsOf = (root: any): string => findAll(root, (n) => n.kind === "text" || n.kind === "badge" || n.kind === "button").map((n) => String(n.props.text)).join("\n");
const flush = () => new Promise((done) => setTimeout(done, 0));
const en = JSON.parse(readFileSync(join(guiDir, "locales", "en.json"), "utf8"));
const translate = (key: string, args?: Record<string, unknown>) =>
  String(en[key] ?? key).replace(/\{\{(\w+)\}\}/g, (match, name) => (args && name in args ? String(args[name]) : match));

function makeEnv(state: Record<string, unknown> = {}, files: Record<string, unknown> = {}) {
  const reads: string[] = [];
  const host: any = {
    state: { sessionId: "s1", assets: [], textPreviews: {}, activeProject: "all", ...state },
    editors: {},
    t: translate,
    fire: () => undefined,
    requestOpen: async () => ({ ok: true }),
    svc: () => ({}),
    thumbFor: (path: string) => ({ path }),
    progressiveImage: (path: string) => ({ path }),
    readTextPreview: async (path: string) => {
      reads.push(path);
      const body = files[path];
      host.state.textPreviews[path] = body === undefined
        ? { status: "error", ok: false, text: "", error: "missing" }
        : { status: "loaded", ok: true, text: typeof body === "string" ? body : JSON.stringify(body), truncated: false };
    },
  };
  const cache = new Map<string, unknown>();
  const ui = makeUi();
  const load = (entry: string) => loadGui(entry, { "@opencode/ui": ui }, cache);
  return { host, reads, load };
}
const asset = (path: string, extra: Record<string, unknown> = {}) => ({ path, kind: /\.json$/.test(path) ? "document" : /\.(mp4|mov)$/.test(path) ? "video" : /\.(mp3|wav)$/.test(path) ? "audio" : "image", ...extra });

async function summarize(previewPath: string, files: Record<string, unknown>, state: Record<string, unknown> = {}) {
  const assets = [previewPath, ...Object.keys(files)].filter(Boolean).map((path) => asset(path));
  const env = makeEnv({ assets, previewPath, ...state }, files);
  const mod = env.load("modules/preview-analysis.js");
  const render = () => mod.renderAnalysis(env.host, "s1", previewPath);
  const first = render();
  render();
  await flush();
  return { ...env, first, tree: render() };
}

describe("Preview companion analysis", () => {
  it("returns null without loading anything when no companion artifact exists", async () => {
    const env = await summarize("projects/p1/exports/hero.png", {});
    expect(env.tree).toBeNull();
    expect(env.reads).toEqual([]);
  });

  it("loads beats JSON once, lazily, and shows only the measured values", async () => {
    const env = await summarize("projects/p1/assets/theme.mp3", {
      "projects/p1/beats/theme.json": { bpm: 123.96, beats: [0, 0.5, 1], downbeats: [0], sections: [{}, {}], loudness: { integrated: -14.2 }, silence: [{}] },
    });
    expect(env.first).toBeNull();
    expect(env.reads).toEqual(["projects/p1/beats/theme.json"]);
    const text = textsOf(env.tree);
    for (const part of ["124 BPM", "3 beats", "2 sections", "1 downbeats", "-14.2 LUFS", "1 silent ranges"]) expect(text).toContain(part);
    expect(text).not.toContain("Project report");
  });

  it("summarizes scene measurements", async () => {
    const env = await summarize("projects/p1/sources/ref.mp4", {
      "projects/p1/research/ref-scenes.json": { scenes: [{}, {}, {}], cuts: [1, 2], fps: 30, duration: 12.5 },
    });
    const text = textsOf(env.tree);
    for (const part of ["2 cuts", "3 scenes", "12.5 s", "30 fps"]) expect(text).toContain(part);
  });

  it("shows QA verdicts with bounded, redacted issue lines and never raw JSON", async () => {
    const env = await summarize("projects/p1/exports/hero.png", {
      "projects/p1/exports/hero-qa.json": {
        pass: false,
        findings: [{ message: "CTA overlaps safe zone api_key=sk-abcdefgh12345678 in /home/me/secret/hero.png" }, { message: "x".repeat(20) + " word".repeat(80) }, "Low contrast", "Fourth issue", { nested: { deep: 1 } }],
      },
    });
    const text = textsOf(env.tree);
    expect(text).toContain("Fail");
    expect(text).toContain("5 findings");
    expect(text).toContain("CTA overlaps safe zone");
    expect(text).toContain("+2 more");
    expect(text).not.toMatch(/sk-abcdefgh|\/home\/me|Fourth issue|nested|\{/);
    for (const line of findAll(env.tree, (n) => String(n.props.key).startsWith("preview-analysis-line-"))) expect(line.props.text.length).toBeLessThanOrEqual(130);
  });

  it("summarizes OCR text and diff reports without inventing a verdict", async () => {
    const env = await summarize("projects/p1/exports/hero.png", {
      "projects/p1/exports/hero-ocr.json": { text: "SUMMER SALE\n\n50% OFF" },
    });
    expect(textsOf(env.tree)).toContain("SUMMER SALE");
    expect(textsOf(env.tree)).not.toMatch(/Pass|Fail/);
    const diff = await summarize("projects/p1/exports/hero.png", { "projects/p1/exports/hero-diff.json": { pass: true, ssim: 0.98765, warnings: [] } });
    expect(textsOf(diff.tree)).toContain("Pass");
    expect(textsOf(diff.tree)).toContain("SSIM 0.988");
    const unscored = await summarize("projects/p1/exports/hero.png", { "projects/p1/exports/hero-diff.json": { ssim: 0.5 } });
    expect(textsOf(unscored.tree)).not.toMatch(/Pass|Fail/);
  });

  it("never attributes another file's or project's report, and labels project-wide ones", async () => {
    const other = await summarize("projects/p1/exports/hero.png", {
      "projects/p1/exports/banner-qa.json": { pass: true },
      "projects/p2/exports/hero-qa.json": { pass: false },
    });
    expect(other.tree).toBeNull();
    expect(other.reads).toEqual([]);
    const shared = await summarize("projects/p1/exports/hero.png", { "projects/p1/exports/qa-report.json": { pass: true } });
    expect(textsOf(shared.tree)).toContain("Project report");
    expect(textsOf(shared.tree)).toContain("qa-report.json");
  });

  it("shows the active project's newest reports when no file is selected", async () => {
    const env = await summarize("", { "projects/p1/beats/theme.json": { bpm: 90 } }, { activeProject: "p1" });
    expect(textsOf(env.tree)).toContain("90 BPM");
  });

  it("stays silent on unrecognized or unparsable JSON and states when a report is too large", async () => {
    expect((await summarize("projects/p1/exports/hero.png", { "projects/p1/exports/hero-qa.json": "not json" })).tree).toBeNull();
    expect((await summarize("projects/p1/exports/hero.png", { "projects/p1/exports/hero-qa.json": { unrelated: 1 } })).tree).toBeNull();
    const env = makeEnv({ assets: [asset("assets/theme.mp3"), asset("assets/theme-beats.json", { sizeBytes: 900000 })] });
    const tree = env.load("modules/preview-analysis.js").renderAnalysis(env.host, "s1", "assets/theme.mp3");
    expect(textsOf(tree)).toContain("too large");
    expect(env.reads).toEqual([]);
  });

  it("reloads a cached report when the file on disk changes", async () => {
    const files: Record<string, unknown> = { "projects/p1/exports/hero-qa.json": { pass: false } };
    const env = await summarize("projects/p1/exports/hero.png", files);
    const mod = env.load("modules/preview-analysis.js");
    files["projects/p1/exports/hero-qa.json"] = { pass: true };
    env.host.state.assets[1].modifiedAt = "2026-12-25T10:00:00Z";
    mod.renderAnalysis(env.host, "s1", "projects/p1/exports/hero.png");
    await flush();
    expect(textsOf(mod.renderAnalysis(env.host, "s1", "projects/p1/exports/hero.png"))).toContain("Pass");
  });

  it("follows the report convention: checked files, per-asset findings and scenes over raw measurements", async () => {
    const report = { pass: false, checked: ["exports/hero.png"], findings: [{ message: "Logo too small", asset: "exports/hero.png" }] };
    const files = { "projects/p1/qa/qa-report.json": report };
    expect(textsOf((await summarize("projects/p1/exports/hero.png", files)).tree)).toContain("hero.png: Logo too small");
    expect((await summarize("projects/p1/exports/other.png", files)).tree).toBeNull();
    const scenes = await summarize("projects/p1/sources/ref.mp4", {
      "projects/p1/research/measure.json": { fps: 24 },
      "projects/p1/research/scenes.json": { scenes: [{}, {}], fps: 30 },
    });
    expect(textsOf(scenes.tree)).toContain("2 scenes");
    expect(scenes.reads).toEqual(["projects/p1/research/scenes.json"]);
  });

  it("honours the real readTextPreview cap for reports under and over 64 KB", async () => {
    const small = JSON.stringify({ pass: false, findings: ["Logo clipped"], pad: "x".repeat(60 * 1024) });
    const large = JSON.stringify({ pass: false, findings: ["Logo clipped"], pad: "x".repeat(70 * 1024) });
    const run = async (body: string, sizeBytes?: number) => {
      const report = "projects/p1/qa/qa-report.json";
      const env = makeEnv({ assets: [asset("projects/p1/exports/hero.png"), asset(report, sizeBytes === undefined ? {} : { sizeBytes })] });
      let reads = 0;
      const actions = env.load("shell/media-actions.js").createMediaActions({
        svc: () => ({ ReadFileAsync: async () => { reads += 1; return { text: body, sizeBytes: body.length }; } }),
        t: translate, state: env.host.state, editors: {}, fire: () => undefined,
      });
      env.host.readTextPreview = actions.readTextPreview;
      const mod = env.load("modules/preview-analysis.js");
      const render = () => mod.renderAnalysis(env.host, "s1", "projects/p1/exports/hero.png");
      render();
      await flush();
      await flush();
      return { text: textsOf(render()), record: env.host.state.textPreviews[report], reads };
    };
    const under = await run(small, small.length);
    expect(under.record).toMatchObject({ status: "loaded", truncated: false });
    expect(under.text).toContain("Logo clipped");
    const truncated = await run(large);
    expect(truncated.record).toMatchObject({ status: "loaded", truncated: true });
    expect(truncated.text).toContain("too large");
    expect(truncated.text).not.toContain("Logo clipped");
    const declared = await run(large, large.length);
    expect(declared.text).toContain("too large");
    expect(declared.reads).toBe(0);
  });

  it("keeps a failed QA report visible beside newer OCR and diff reports", async () => {
    const files = {
      "projects/p1/qa/qa-report.json": { pass: false, findings: ["CTA outside safe zone"] },
      "projects/p1/qa/ocr-report.json": { text: "SUMMER SALE" },
      "projects/p1/qa/diff-report.json": { warnings: ["Frame 12 changed"] },
    };
    const assets = [
      asset("projects/p1/exports/hero.png"),
      ...Object.keys(files).map((path, index) => asset(path, { modifiedAt: `2026-12-2${index + 1}T00:00:00Z` })),
    ];
    const env = makeEnv({ assets }, files);
    const mod = env.load("modules/preview-analysis.js");
    const render = () => mod.renderAnalysis(env.host, "s1", "projects/p1/exports/hero.png");
    render();
    await flush();
    const tree = render();
    const text = textsOf(tree);
    for (const part of ["Fail", "CTA outside safe zone", "SUMMER SALE", "Frame 12 changed"]) expect(text).toContain(part);
    expect(tree.children.map((n: any) => n.props.key)).toEqual(["preview-analysis-qa", "preview-analysis-ocr", "preview-analysis-diff"]);
  });

  it("renders crafted JSON with hostile coercion hooks without throwing", async () => {
    const hostile = { toString: 0, valueOf: 0 };
    const env = await summarize("projects/p1/exports/hero.png", {
      "projects/p1/qa/qa-report.json": {
        status: hostile, verdict: hostile, checked: [{ toString: 0 }, "hero.png"],
        findings: [hostile, { message: hostile, asset: hostile }, { message: "Real issue", asset: hostile }],
        warnings: hostile, text: [hostile, { text: hostile }], ssim: hostile,
      },
    });
    expect(textsOf(env.tree)).toContain("Real issue");
    expect(textsOf(env.tree)).not.toMatch(/Pass|Fail/);
  });

  it("keeps the Preview tab rendering and logs when the analysis summary throws", () => {
    const logs: string[] = [];
    const boom = () => { throw new TypeError("bad report"); };
    for (const previewPath of ["projects/p1/exports/hero.png", ""]) {
      const env = makeEnv({ previewPath, assets: [asset("projects/p1/exports/hero.png")] });
      env.host.logError = (message: string) => { logs.push(message); };
      env.load("modules/preview-analysis.js").renderAnalysis = boom;
      expect(env.load("modules/preview-module.js").renderPreview({}, env.host, "s1")).toBeTruthy();
    }
    expect(logs).toHaveLength(2);
  });

  it("is wired into the Preview tab", () => {
    const env = makeEnv({
      previewPath: "projects/p1/exports/hero.png",
      assets: [asset("projects/p1/exports/hero.png"), asset("projects/p1/exports/hero-qa.json")],
      textPreviews: { "projects/p1/exports/hero-qa.json": { status: "loaded", ok: true, text: "{\"pass\":true}" } },
    });
    const tree = env.load("modules/preview-module.js").renderPreview({}, env.host, "s1");
    expect(byKey(tree, "preview-analysis")).toBeTruthy();
  });
});

describe("Compare creative quick pairs", () => {
  const pairsFor = (paths: string[], state: Record<string, unknown> = {}): string[] => {
    const env = makeEnv({ assets: paths.map((path) => asset(path)), ...state });
    const tree = env.load("modules/compare-module.js").renderCompare({}, env.host, "s1", { width: 600 });
    return findAll(tree, (n) => String(n.props.key).startsWith("compare-pair-")).map((n) => n.props.label);
  };

  it("pairs concept, option and variant siblings", () => {
    expect(pairsFor(["projects/p1/exports/concept-b.png", "projects/p1/exports/concept-a.png"])).toEqual(["concept-a.png ↔ concept-b.png"]);
    expect(pairsFor(["a/concept_2.png", "a/concept_1.png"])).toEqual(["concept_1.png ↔ concept_2.png"]);
    expect(pairsFor(["a/hero-option-a.png", "a/hero-option-b.png"])).toHaveLength(1);
    expect(pairsFor(["a/variant-a.mp4", "a/variant-b.mp4"])).toHaveLength(1);
    expect(pairsFor(["a/concept-a.png", "b/concept-b.png"])).toEqual([]);
    expect(pairsFor(["a/concept-a.png", "a/concept-b.mp4"])).toEqual([]);
    expect(pairsFor(["a/concepts.png", "a/optional.png"])).toEqual([]);
  });

  it("pairs before/after, original/final and diff/sbs renders within a project", () => {
    expect(pairsFor(["projects/p1/exports/hero-after.png", "projects/p1/sources/hero-before.png"])).toEqual(["hero-before.png ↔ hero-after.png"]);
    expect(pairsFor(["a/original.mp4", "a/final.mp4"])).toEqual(["original.mp4 ↔ final.mp4"]);
    expect(pairsFor(["a/hero-diff.png", "a/hero.png"])).toEqual(["hero.png ↔ hero-diff.png"]);
    expect(pairsFor(["a/diff.png", "a/sbs.png"])).toEqual(["diff.png ↔ sbs.png"]);
    expect(pairsFor(["projects/p1/before.png", "projects/p2/after.png"])).toEqual([]);
  });

  it("keeps version pairs first and respects the active project scope", () => {
    const labels = pairsFor(["a/x_v1.png", "a/x_v2.png", "a/concept-a.png", "a/concept-b.png"]);
    expect(labels).toEqual(["x_v1.png ↔ x_v2.png", "concept-a.png ↔ concept-b.png"]);
    expect(pairsFor(["projects/p2/concept-a.png", "projects/p2/concept-b.png"], { activeProject: "p1" })).toEqual([]);
  });
});

describe("Assets capture and icon routing", () => {
  const render = (paths: string[], folder: string, view = "list") => {
    const env = makeEnv({ assets: paths.map((path) => asset(path, path.endsWith(".svg") ? { assetRole: "master" } : {})), assetFolder: folder, assetView: view });
    return env.load("modules/assets-module.js").renderAssets({}, env.host, "s1", { width: 960 });
  };
  const shown = (tree: any) => findAll(tree, (n) => n.kind === "dragItem").map((n) => n.props.data);

  it("lists capture artifacts under Research", () => {
    const paths = ["projects/p1/capture/site/home.png", "capture/shot.png", "assets/captured.png"];
    expect(shown(render(paths, "research"))).toEqual(paths.slice(0, 2));
  });

  it("lists icons under Assets with an Icon badge and an SVG thumbnail", () => {
    const paths = ["assets/icons/lucide/star.svg", "shared-assets/icons/lucide/zap.svg", "projects/p1/icons/a.svg", "assets/logo.svg"];
    expect(shown(render(paths, "assets"))).toEqual(paths);
    expect(shown(render(paths, "masters"))).toEqual(["assets/logo.svg"]);
    for (const view of ["list", "grid", "cards"]) {
      const tree = render(paths, "all", view);
      expect(findAll(tree, (n) => n.props.key === "asset-icon-badge").map((n) => n.props.text)).toEqual(["Icon", "Icon", "Icon"]);
      expect(findAll(tree, (n) => n.kind === "image").length).toBe(3);
    }
  });
});

describe("GUI invariants", () => {
  it("keeps locale parity, approved Turkish wording and the line budget", () => {
    const trText = readFileSync(join(guiDir, "locales", "tr.json"), "utf8");
    expect(Object.keys(JSON.parse(trText)).sort()).toEqual(Object.keys(en).sort());
    expect(trText.toLocaleLowerCase("tr")).not.toContain("yarat");
    for (const file of readdirSync(join(guiDir, "modules"))) {
      const source = readFileSync(join(guiDir, "modules", file), "utf8");
      expect(source.toLocaleLowerCase("tr"), file).not.toContain("yarat");
      expect(source.trimEnd().split("\n").length, file).toBeLessThanOrEqual(file === "preview-analysis.js" ? 250 : 500);
    }
  });
});
