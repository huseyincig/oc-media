import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { readCappedText } from "../src/brand-summary.js";
import { listWorkspaceProjects } from "../src/client-workspace.js";
import { createDefaultConfig } from "../src/config.js";
import { readCreativeLabDecision } from "../src/creative-lab-record.js";
import { EffortStateManager } from "../src/effort-state.js";
import { OcStudioRpc } from "../src/rpc.js";
import { createServerHandlers } from "../src/server-handlers.js";

const tempDirs: string[] = [];
afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function workspace(files: Record<string, string> = {}): string {
  const root = mkdtempSync(join(tmpdir(), "oc-studio-lab-"));
  tempDirs.push(root);
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
  return root;
}

const read = (root: string, slug?: string) => readCreativeLabDecision(root, listWorkspaceProjects(root), slug);

describe("readCreativeLabDecision scope", () => {
  it("isolates project A from project B", () => {
    const root = workspace({ "projects/a/concepts.md": "# Alpha", "projects/b/concepts.md": "# Beta" });
    expect(read(root, "a")).toMatchObject({ projectId: "a", path: "projects/a/concepts.md", title: "Alpha" });
    expect(read(root, "b")).toMatchObject({ projectId: "b", path: "projects/b/concepts.md", title: "Beta" });
  });

  it("returns nothing without a slug when several projects exist", () => {
    const root = workspace({ "concepts.md": "# Root", "projects/a/concepts.md": "# A", "projects/b/brief.md": "b" });
    expect(read(root)).toBeUndefined();
  });

  it("uses the only project, or the root document when there are no projects", () => {
    expect(read(workspace({ "projects/a/concepts.md": "# A" }))?.path).toBe("projects/a/concepts.md");
    const flat = read(workspace({ "concepts.md": "# Root" }));
    expect(flat?.path).toBe("concepts.md");
    expect(flat).not.toHaveProperty("projectId");
  });

  it.each(["unknown", "__brand__", "all", "..", "../..", "a/../b", "/etc"])("rejects slug %s", (slug) => {
    const root = workspace({ "concepts.md": "# Root", "projects/a/concepts.md": "# A" });
    expect(read(root, slug)).toBeUndefined();
  });

  it("returns nothing for a missing or empty document", () => {
    expect(read(workspace())).toBeUndefined();
    expect(read(workspace({ "concepts.md": " \n " }))).toBeUndefined();
  });
});

describe("readCreativeLabDecision containment", () => {
  it("rejects a symlinked leaf, even when it points inside the workspace", () => {
    const outside = workspace({ "secret.md": "# Secret" });
    const root = workspace({ "projects/a/brief.md": "a", "projects/b/concepts.md": "# B" });
    symlinkSync(join(outside, "secret.md"), join(root, "projects/a/concepts.md"));
    expect(read(root, "a")).toBeUndefined();
    rmSync(join(root, "projects/a/concepts.md"));
    symlinkSync(join(root, "projects/b/concepts.md"), join(root, "projects/a/concepts.md"));
    expect(read(root, "a")).toBeUndefined();
  });

  it("rejects a symlinked parent even with a forged project list", () => {
    const outside = workspace({ "concepts.md": "# Secret" });
    const root = workspace({ "projects/a/brief.md": "a" });
    symlinkSync(outside, join(root, "projects/evil"));
    expect(readCreativeLabDecision(root, [{ id: "evil" }], "evil")).toBeUndefined();
  });

  it("caps the read at 32 KB and marks it truncated", () => {
    const small = read(workspace({ "concepts.md": "# T\nbody" }));
    expect(small).not.toHaveProperty("truncated");
    const late = `# T\n${"x".repeat(40_000)}\n## Recommendation\nLate`;
    const large = read(workspace({ "concepts.md": late }))!;
    expect(large.truncated).toBe(true);
    expect(large.hasRecommendation).toBe(false);
    expect(large.excerpt).toHaveLength(4000);
  });
});

describe("readCreativeLabDecision hardening", () => {
  it.each([5_000, 10_000])("marks a %s byte document whose excerpt was cut as truncated", (size) => {
    const record = read(workspace({ "concepts.md": "x".repeat(size) }))!;
    expect(record.excerpt).toHaveLength(4000);
    expect(record.truncated).toBe(true);
  });

  it("judges truncation by the recommendation section, not the whole file", () => {
    const short = read(workspace({ "concepts.md": `${"x".repeat(6_000)}\n## Recommendation\nPick B.` }))!;
    expect(short).not.toHaveProperty("truncated");
    const long = read(workspace({ "concepts.md": `## Recommendation\n${"y".repeat(5_000)}` }))!;
    expect(long.truncated).toBe(true);
  });

  it("applies project containment to Windows-style separators", () => {
    const escapes = ["..\\b\\exports\\other.png", "..\\..\\other\\img.png"];
    const root = workspace({
      "projects/a/concepts.md": [...escapes, "exports\\hero.png"].map((path) => `![x](${path})`).join("\n"),
      "projects/a/exports/hero.png": "x",
      "projects/b/exports/other.png": "x",
      // Literal POSIX file names that would satisfy an unnormalized lookup.
      ...Object.fromEntries(escapes.map((path) => [`projects/a/${path}`, "x"])),
    });
    expect(read(root, "a")!.mediaPaths).toEqual(["projects/a/exports/hero.png"]);
  });

  it("strips bidi, format and line separator characters from title and excerpt", () => {
    const record = read(workspace({ "concepts.md": "# Ti\u202Etle\u2028\nbo\u200Bdy\u2066\u2029" }))!;
    expect(record.title).toBe("Title");
    expect(record.excerpt).toBe("# Title\nbody");
  });
});

describe("readCappedText", () => {
  it("reads regular files and refuses a symlinked leaf", () => {
    const root = workspace({ "kit.json": "{}" });
    symlinkSync(join(root, "kit.json"), join(root, "link.json"));
    expect(readCappedText(join(root, "kit.json"), 10)).toBe("{}");
    expect(readCappedText(join(root, "link.json"), 10)).toBeUndefined();
  });
});

describe("readCreativeLabDecision content", () => {
  it.each(["Recommendation", "Öneri"])("prefers the ## %s section", (heading) => {
    const record = read(workspace({ "concepts.md": `# Lab\nintro\n## ${heading}\nPick B.\n### Why\nReach.\n## Next\nlater` }))!;
    expect(record.hasRecommendation).toBe(true);
    expect(record.excerpt).toBe(`## ${heading}\nPick B.\n### Why\nReach.`);
    expect(record.title).toBe("Lab");
    expect(Number.isNaN(Date.parse(record.updatedAt))).toBe(false);
  });

  it("falls back to the start of the document and caps the title", () => {
    const record = read(workspace({ "concepts.md": `# ${"t".repeat(300)}\nbody` }))!;
    expect(record.hasRecommendation).toBe(false);
    expect(record.excerpt.startsWith("# t")).toBe(true);
    expect(record.title).toHaveLength(160);
  });

  it("keeps only existing, non-empty image and video files of the same project", () => {
    const names = Array.from({ length: 8 }, (_, index) => `exports/n${index}.png`);
    const root = workspace({
      "projects/a/concepts.md": [
        "![hero](exports/hero.png)",
        "[cut](<exports/my cut.mp4>)",
        "`projects/a/exports/logo.svg` `projects/b/exports/other.png` [b](../b/exports/other.png)",
        "[gone](exports/gone.png) [empty](exports/empty.png) [doc](brief.md) [url](https://x.test/a.png)",
        "[link](exports/link.png)",
        "Produced files:",
        "- exports/logo.svg",
        ...names.map((name) => `- ${name}`),
      ].join("\n"),
      "projects/a/brief.md": "x",
      "projects/a/exports/hero.png": "x",
      "projects/a/exports/my cut.mp4": "x",
      "projects/a/exports/logo.svg": "x",
      "projects/a/exports/empty.png": "",
      "projects/b/exports/other.png": "x",
      ...Object.fromEntries(names.map((name) => [`projects/a/${name}`, "x"])),
    });
    symlinkSync(join(root, "projects/b/exports/other.png"), join(root, "projects/a/exports/link.png"));
    const paths = read(root, "a")!.mediaPaths!;
    // Linked files first, then declared deliverables, capped at six.
    expect(paths).toEqual(
      ["hero.png", "my cut.mp4", "logo.svg", "n0.png", "n1.png", "n2.png"].map((name) => `projects/a/exports/${name}`),
    );
  });
});

type Schema = {
  type?: string; properties?: Record<string, Schema>; required?: readonly string[];
  additionalProperties?: boolean | Schema; items?: Schema; enum?: readonly unknown[];
};

function violations(value: unknown, schema: Schema, at = "$"): string[] {
  if (schema.enum && !schema.enum.includes(value)) return [`${at}: enum`];
  if (schema.type === "array") {
    if (!Array.isArray(value)) return [`${at}: not an array`];
    return value.flatMap((item, index) => violations(item, schema.items ?? {}, `${at}[${index}]`));
  }
  if (schema.type !== "object") {
    return !schema.type || typeof value === schema.type || (schema.type === "integer" && Number.isInteger(value))
      ? [] : [`${at}: not a ${schema.type}`];
  }
  const record = value as Record<string, unknown>;
  const missing = (schema.required ?? []).filter((key) => record[key] === undefined).map((key) => `${at}.${key}: missing`);
  return [...missing, ...Object.entries(record).flatMap(([key, item]) => {
    const child = schema.properties?.[key];
    if (child) return violations(item, child, `${at}.${key}`);
    return schema.additionalProperties === false ? [`${at}.${key}: unexpected`] : [];
  })];
}

describe("getState creative lab decision", () => {
  function handlers(root: string) {
    const config = createDefaultConfig();
    return createServerHandlers({
      ctx: { session: { get: async () => ({}) } } as never,
      config,
      loaded: { config, warnings: [], configPaths: { global: "/g.json", loaded: [] }, globalPath: "/g.json", loadedPaths: [] },
      effortState: new EffortStateManager(),
      getModelCatalog: async () => [],
      workspaceDir: root,
      emitState: async () => undefined,
      emitPreview: async () => undefined,
    });
  }

  it("returns the scoped decision and matches the closed output schema", async () => {
    const root = workspace({
      "projects/a/concepts.md": "# A\n![x](x.png)\n## Recommendation\nGo.",
      "projects/a/x.png": "x",
      "projects/b/concepts.md": "# B",
    });
    const schema = OcStudioRpc.methods.getState.output as unknown as Schema;
    const state = await handlers(root).getState({ sessionID: "s1", projectSlug: "a" });
    expect(state.creativeLabDecision).toMatchObject({ projectId: "a", mediaPaths: ["projects/a/x.png"] });
    expect(violations(state, schema)).toEqual([]);
    const extra = { ...state, creativeLabDecision: { ...state.creativeLabDecision, surprise: 1 } };
    expect(violations(extra, schema)).toEqual(["$.creativeLabDecision.surprise: unexpected"]);
    expect(await handlers(root).getState({ sessionID: "s1" })).not.toHaveProperty("creativeLabDecision");
  });

  it("accepts an optional projectSlug in the closed input schema", () => {
    const schema = OcStudioRpc.methods.getState.input as unknown as Schema;
    expect(violations({ sessionID: "s1", projectSlug: "a" }, schema)).toEqual([]);
    expect(violations({ sessionID: "s1" }, schema)).toEqual([]);
  });
});
