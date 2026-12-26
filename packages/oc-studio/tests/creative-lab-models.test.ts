import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { createDefaultConfig, loadConfig } from "../src/config.js";
import type { OcStudioConfig } from "../src/config.js";
import { normalizeCreativeLabConfig } from "../src/creative-lab-config.js";
import { bareModelKey, buildCouncilPool, formatCouncilSummary, usableCouncilPool } from "../src/creative-lab-models.js";

const packageRoot = fileURLToPath(new URL("../", import.meta.url));
const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function makeConfig(roles: OcStudioConfig["roles"], models?: string[]): OcStudioConfig {
  const config = { ...createDefaultConfig(), roles };
  if (models) config.global.creativeLab = { models };
  return config;
}

describe("global.creativeLab normalization", () => {
  it("keeps valid refs, warns on and skips invalid ones, and caps the list at 8", () => {
    const warnings: string[] = [];
    const invalid = ["gpt", "p/", "/m", "p/m#", "p/m m", "p/a;b", 7, null];
    expect(normalizeCreativeLabConfig({ models: [" p/a ", "p/b/c#high", ...invalid] }, undefined, warnings))
      .toEqual({ models: ["p/a", "p/b/c#high"] });
    expect(warnings).toHaveLength(invalid.length);

    const many = Array.from({ length: 10 }, (_, index) => `p/m${index}`);
    warnings.length = 0;
    expect(normalizeCreativeLabConfig({ models: many }, undefined, warnings).models).toEqual(many.slice(0, 8));
    expect(warnings).toHaveLength(2);
  });

  it("preserves the previous layer for invalid shapes and replaces it for a new list", () => {
    const base = { models: ["p/a"] };
    const warnings: string[] = [];
    expect(normalizeCreativeLabConfig("x", base, warnings)).toEqual(base);
    expect(normalizeCreativeLabConfig({ models: "p/b" }, base, warnings)).toEqual(base);
    expect(warnings).toHaveLength(2);
    expect(normalizeCreativeLabConfig({}, base, warnings)).toEqual(base);
    expect(normalizeCreativeLabConfig({ models: [] }, base, warnings)).toEqual({ models: [] });
  });

  it("merges variantsByModel per model and keeps it across a models-only layer", () => {
    const warnings: string[] = [];
    const first = normalizeCreativeLabConfig(
      { variantsByModel: { " Go/Hy4 ": { balanced: "high", other: "x" }, "go/a": { low: "low" } } },
      { models: ["p/a"] },
      warnings,
    );
    expect(first).toEqual({
      models: ["p/a"],
      variantsByModel: { "go/hy4": { balanced: "high" }, "go/a": { low: "low" } },
    });
    const second = normalizeCreativeLabConfig({ variantsByModel: { "GO/A": { deep: "max" } } }, first, warnings);
    expect(second.variantsByModel).toEqual({ "go/hy4": { balanced: "high" }, "go/a": { deep: "max" } });
    expect(normalizeCreativeLabConfig({ models: ["p/b"] }, second, warnings)).toEqual({
      models: ["p/b"],
      variantsByModel: second.variantsByModel,
    });
    expect(warnings).toEqual([]);
  });

  it("warns on invalid variantsByModel entries and caps it at 8 models", () => {
    const warnings: string[] = [];
    const base = { variantsByModel: { "p/keep": { low: "low" } } };
    expect(normalizeCreativeLabConfig({ variantsByModel: [] }, base, warnings)).toEqual(base);
    expect(normalizeCreativeLabConfig({ variantsByModel: { bare: {}, "p/m#v": {}, "p/n": "high" } }, base, warnings))
      .toEqual(base);
    expect(warnings).toHaveLength(4);
    const many = Object.fromEntries(Array.from({ length: 10 }, (_, index) => [`p/m${index}`, { low: "low" }]));
    warnings.length = 0;
    const capped = normalizeCreativeLabConfig({ variantsByModel: many }, {}, warnings);
    expect(Object.keys(capped.variantsByModel!)).toHaveLength(8);
    expect(warnings).toHaveLength(2);
  });

  it("is wired into loadConfig layering", () => {
    const workspaceDir = mkdtempSync(join(tmpdir(), "oc-lab-config-"));
    const userConfigDir = mkdtempSync(join(tmpdir(), "oc-lab-user-"));
    tempDirs.push(workspaceDir, userConfigDir);
    mkdirSync(join(workspaceDir, ".opencode"), { recursive: true });
    writeFileSync(join(userConfigDir, "oc-studio.json"), JSON.stringify({ global: { creativeLab: { models: ["p/a"] } } }));
    writeFileSync(
      join(workspaceDir, ".opencode", "oc-studio.json"),
      JSON.stringify({ global: { creativeLab: { models: ["p/b", "bad"] } } }),
    );
    const loaded = loadConfig({ workspaceDir, packageRoot, userConfigDir });
    expect(loaded.config.global.creativeLab).toEqual({ models: ["p/b"] });
    expect(loaded.warnings).toEqual([expect.stringContaining("creativeLab")]);
  });
});

describe("council model pool", () => {
  it("compares models by lowercased provider/model without the variant", () => {
    expect(bareModelKey("OpenAI/GPT-x#high")).toBe("openai/gpt-x");
  });

  it("lets a non-empty configured list replace the derived pool in user order", () => {
    const config = makeConfig({ copywriter: { model: "p/role" } }, ["z/z#high", "a/a", "Z/z#low"]);
    expect(buildCouncilPool(config, new Map())).toEqual(["z/z#high", "a/a"]);
  });

  it("derives a sorted, deduplicated, variant-free pool from enabled roles and the director", () => {
    const config = makeConfig(
      {
        "creative-director": {},
        "art-director": { model: "p/z#high" },
        "brand-guardian": { model: "P/Z" },
        "brand-strategist": { model: "p/off", disabled: true },
        copywriter: { model: "providerless" },
        "motion-designer": {},
        inherited: {},
      },
      [],
    );
    const native = new Map<string, string | null>([
      ["creative-director", "a/director#low"],
      ["art-director", "n/ignored"],
      ["copywriter", "n/ignored-too"],
      ["motion-designer", "m/native"],
      ["inherited", null],
    ]);
    expect(buildCouncilPool(config, native)).toEqual(["a/director", "m/native", "P/Z"]);
  });

  it("keeps only exact provider and model matches, never switching providers", () => {
    const catalog = [
      { providerID: "other", id: "gpt" },
      { providerID: "p", id: "m" },
      { providerID: "q", modelID: "n" },
    ];
    expect(usableCouncilPool(["p/gpt", "p/m#high", "q/n", "P/m"], catalog)).toEqual(["p/m#high", "q/n"]);
  });

  it("formats one stable summary line", () => {
    expect(formatCouncilSummary(["a/x#high", "b/y", "c/z"])).toBe("Council models (3 distinct): a/x; b/y; c/z.");
    expect(formatCouncilSummary(["a/x"])).toBe("Council models: fewer than 2 distinct; use single-model ideation.");
    expect(formatCouncilSummary([])).toBe("Council models: fewer than 2 distinct; use single-model ideation.");
  });
});
