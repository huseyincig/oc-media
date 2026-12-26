import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));
const load = (name: string) => import(pathToFileURL(join(repoRoot, "scripts", `${name}.mjs`)).href);

const prompts = await load("check-prompt-budget");
const pack = await load("check-package");
const secrets = await load("check-secrets");
const repo = await load("check-repository");

const tempDirs: string[] = [];
afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function fixture(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "oc-gates-"));
  tempDirs.push(root);
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

function capture() {
  const chunks: string[] = [];
  return { write: (text: string) => void chunks.push(text), text: () => chunks.join("") };
}

describe("prompt budget gate", () => {
  const budgets = { prompts: { "a.md": 10, "b.md": 10 }, total: 15, schema: 60 };
  const schema = 'export const OC_DELEGATE_INPUT_SCHEMA = {\n  type: "object",\n} as const;\n';
  const base = {
    "packages/oc-studio/prompts/a.md": "a".repeat(20),
    "packages/oc-studio/prompts/b.md": "b".repeat(21),
    "packages/oc-studio/src/delegation.ts": schema,
  };
  const run = (files: Record<string, string>) => prompts.checkPromptBudgets({ root: fixture(files), budgets });

  it("passes within budget and rounds tokens up", () => {
    const result = run(base);
    expect(result).toMatchObject({ ok: true, totalTokens: 11, totalCap: 15, errors: [] });
    expect(result.schemaChars).toBeGreaterThan(0);
    expect(result.rows.map((row: { tokens: number }) => row.tokens)).toEqual([5, 6]);
  });

  it.each([
    ["per-role cap", { "packages/oc-studio/prompts/a.md": "a".repeat(41) }, /a\.md.*11 > 10/],
    ["total cap", {
      "packages/oc-studio/prompts/a.md": "a".repeat(40), "packages/oc-studio/prompts/b.md": "b".repeat(40),
    }, /total.*20 > 15/],
    ["extra prompt", { "packages/oc-studio/prompts/extra.md": "x" }, /unbudgeted.*extra\.md/],
    ["oversized schema", {
      "packages/oc-studio/src/delegation.ts": schema.replace("object", "o".repeat(80)),
    }, /schema.*> 60/],
    ["missing schema", { "packages/oc-studio/src/delegation.ts": "export {};" }, /OC_DELEGATE_INPUT_SCHEMA/],
  ])("fails on %s", (_name, override, expected) => {
    const result = run({ ...base, ...override });
    expect(result.ok).toBe(false);
    expect(result.errors.join("\n")).toMatch(expected);
  });

  it("fails on a missing budgeted prompt", () => {
    const { "packages/oc-studio/prompts/b.md": _omitted, ...rest } = base;
    expect(run(rest).errors.join("\n")).toMatch(/missing.*b\.md/);
  });

  it("passes on this repository with --json", () => {
    const out = capture();
    expect(prompts.main(["--json"], { write: out.write })).toBe(0);
    expect(JSON.parse(out.text())).toMatchObject({ ok: true, totalCap: 17750 });
  });
});

describe("package gate", () => {
  const manifest = {
    version: "0.1.0",
    publishConfig: { access: "public" },
    exports: { ".": { types: "./dist/index.d.ts", default: "./dist/index.js" } },
    bin: { tool: "./dist/index.js" },
    files: ["dist"],
  };
  const toml = 'contract = "1.23"\nentry = "init.js"\nversion = "0.1.0"\n[[stores]]\nname = "x"\n';
  const valid: Record<string, string> = {
    "package.json": JSON.stringify(manifest),
    "CHANGELOG.md": "",
    "examples/oc-studio.opencode-go.json": "{}",
    "dist/index.js": "",
    "dist/index.d.ts": "",
    "upstream-manifest.json": '{"schemaVersion":1}',
    "gui-experimental/plugin.toml": toml,
    "gui-experimental/init.js": "",
    ...Object.fromEntries(["inkscape", "gimp", "krita", "pixabay"].map((id) => [`mcps/oc-${id}/dist/index.js`, ""])),
  };
  const errorsFor = (files: Record<string, string>) => pack.checkPackage(fixture(files)).errors.join("\n");

  it("passes a complete package", () => {
    expect(pack.checkPackage(fixture(valid))).toMatchObject({ ok: true, errors: [] });
  });

  it.each(["dist/index.d.ts", "mcps/oc-krita/dist/index.js", "gui-experimental/init.js"])("fails without %s", (path) => {
    const { [path]: _omitted, ...rest } = valid;
    expect(errorsFor(rest)).toContain(path);
  });

  it.each([
    ["escaping target", { bin: "../outside.js" }, /outside\.js/],
    ["glob in files", { files: ["dist/*.js"] }, /glob/],
    ["missing nested condition", { exports: { "./x": { node: { default: "./dist/gone.js" } } } }, /gone\.js/],
  ])("rejects %s", (_name, override, expected) => {
    expect(errorsFor({ ...valid, "package.json": JSON.stringify({ ...manifest, ...override }) })).toMatch(expected);
  });

  it("rejects a target that leaves the package through a symlink", () => {
    const outside = fixture({ "secret.js": "" });
    const root = fixture({ ...valid, "package.json": JSON.stringify({ ...manifest, bin: "./link.js" }) });
    symlinkSync(join(outside, "secret.js"), join(root, "link.js"));
    expect(pack.checkPackage(root).errors.join("\n")).toMatch(/link\.js.*escapes/);
  });

  it.each([
    ["gui-experimental/plugin.toml", 'contract = "1.22"\nentry = "init.js"\n', /contract/],
    ["gui-experimental/plugin.toml", 'contract = "1.23"\n[x]\nentry = "init.js"\n', /entry/],
    ["upstream-manifest.json", "{", /upstream-manifest/],
    ["upstream-manifest.json", '{"schemaVersion":2}', /schemaVersion/],
  ])("rejects a bad %s", (path, text, expected) => {
    expect(errorsFor({ ...valid, [path]: text })).toMatch(expected);
  });
});

describe("secret gate", () => {
  const body = "a1B2c3D4".repeat(10);
  const samples: Array<[string, string]> = [
    ["private-key", `-----BEGIN ${"RSA PRIVATE"} KEY-----`],
    ["github-token", `ghp${"_"}${body.slice(0, 36)}`],
    ["github-token", `github_pat${"_"}${body.slice(0, 60)}`],
    ["ai-provider-key", `sk${"-"}${body.slice(0, 32)}`],
    ["ai-provider-key", `sk${"-ant-"}${body.slice(0, 40)}`],
    ["aws-access-key", `AK${"IA"}${"Q1W2E3R4T5Y6U7I8"}`],
    ["google-api-key", `AI${"za"}${body.slice(0, 35)}`],
    ["slack-token", `xox${"b-"}${body.slice(0, 24)}`],
    ["pixabay-key", `PIXABAY_API${"_KEY"}="12345678-${"abcdef12".repeat(3)}"`],
    ["pixabay-key", `https://pixabay.com/api/?key${"="}12345678-${"abcdef12".repeat(3)}`],
  ];

  it.each(samples)("detects %s", (pattern, sample) => {
    expect(secrets.scanText(`first\nvalue: ${sample}\n`)).toEqual([{ line: 2, pattern }]);
  });

  it("ignores placeholders only when the value itself is one", () => {
    const real = `ghp${"_"}${body.slice(0, 36)}`;
    for (const marker of ["EXAMPLE", "PLACEHOLDER", "REDACTED", "x".repeat(8), "0".repeat(8)]) {
      expect(secrets.scanText(`ghp${"_"}${marker}${body.slice(0, 36)}`)).toEqual([]);
    }
    expect(secrets.scanText(`EXAMPLE ${real}`)).toHaveLength(1);
  });

  it("ignores look-alikes", () => {
    expect(secrets.scanText(`task-${body.slice(0, 40)} sk${"-"}${"a-b-".repeat(10)}`)).toEqual([]);
  });

  it("scans tracked dist files, skips node_modules/binary/oversized/symlinks/missing and never echoes a value", () => {
    const secret = `ghp${"_"}${body.slice(0, 36)}`;
    const root = fixture({
      "src/a.ts": `\n${secret}\n`,
      "dist/a.js": secret,
      "pkg/node_modules/a.js": secret,
      "bin.dat": `\0${secret}`,
      "big.txt": `${secret}${" ".repeat(2 * 1024 * 1024)}`,
    });
    symlinkSync(join(root, "src/a.ts"), join(root, "link.ts"));
    const files = ["src/a.ts", "dist/a.js", "pkg/node_modules/a.js", "bin.dat", "big.txt", "link.ts", "gone.ts"];
    expect(secrets.scanFiles(root, files)).toEqual([
      { path: "src/a.ts", line: 2, pattern: "github-token" },
      { path: "dist/a.js", line: 1, pattern: "github-token" },
    ]);

    for (const argv of [[], ["--json"]]) {
      const out = capture();
      expect(secrets.main(argv, { root, files, write: out.write })).toBe(1);
      expect(out.text()).toContain("github-token");
      expect(out.text()).not.toContain(secret);
      expect(out.text()).not.toContain(body.slice(0, 8));
    }
  });

  it("lists tracked files and passes on this repository", () => {
    expect(secrets.listTrackedFiles(repoRoot)).toContain("AGENTS.md");
    expect(secrets.main([], { write: () => {} })).toBe(0);
  });
});

describe("repository gate", () => {
  // Assembled so the forbidden root never appears in this file.
  const forbidden = ["Yar", "atıcı"].join("");

  it.each([
    "a.bak", "a.ts.bak2", "a.orig", "a.rej", ".a.swp", "x/.DS_Store", "Thumbs.db", ".env", "x/.env.local",
    ".ENV", "x/.ENV.local", ".agentworks/state.json", ".AgentWorks/state.json", "a.tgz", "a.tar.gz", "a.zip", "packages/x/AGENTS.md",
  ])("rejects %s", (path) => {
    expect(repo.checkPaths([path])).toHaveLength(1);
  });

  it("allows ordinary paths", () => {
    expect(repo.checkPaths(["AGENTS.md", ".env.example", "src/index.ts", "a.gz.md"])).toEqual([]);
  });

  it("rejects the forbidden Turkish root in any case", () => {
    const errors = repo.checkTerminology([
      { path: "a.md", text: `ok\n${forbidden.toLocaleUpperCase("tr")}` },
      { path: "b.md", text: "Kreatif" },
    ]);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("a.md:2");
  });

  it("requires identical locale keys", () => {
    expect(repo.checkLocaleParity({ a: "1", n: { b: "2" } }, { a: "x", n: { b: "y" } })).toEqual([]);
    const errors = repo.checkLocaleParity({ a: "1", only: "2" }, { a: "x", extra: "y" }).join("\n");
    expect(errors).toMatch(/tr\.json.*only/);
    expect(errors).toMatch(/en\.json.*extra/);
  });

  it("checks the tracked files of a repository", () => {
    const locales = "packages/oc-studio/gui-experimental/locales";
    const root = fixture({
      [`${locales}/en.json`]: '{"a":"1","b":"2"}',
      [`${locales}/tr.json`]: '{"a":"1"}',
      "packages/oc-studio/skills/s.md": forbidden,
      "docs/outside-scope.txt": "",
      "packages/other/outside-scope.md": forbidden,
      "old.bak": "",
      "nested/AGENTS.md": "",
      "untracked.orig": "",
    });
    execFileSync("git", ["init", "-q"], { cwd: root });
    execFileSync("git", ["add", "packages", "docs", "old.bak", "nested"], { cwd: root });
    const { ok, errors } = repo.checkRepository(root);
    expect(ok).toBe(false);
    expect(errors).toHaveLength(4);
    for (const part of ["old.bak", "nested/AGENTS.md", "skills/s.md:1", "missing key b"]) {
      expect(errors.join("\n")).toContain(part);
    }
  });

  it("passes on this repository", () => {
    expect(repo.checkRepository(repoRoot).errors).toEqual([]);
  });
});
