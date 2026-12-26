import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import {
  applyProductionLanguages,
  normalizeProductionLanguages,
  tesseractLangsFor,
} from "../src/language-config.js";

const temps: string[] = [];
afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const normalize = (raw: unknown, warnings: string[] = []) =>
  normalizeProductionLanguages(raw, warnings, "test");

function layered(globalDoc: unknown, projectDoc?: unknown) {
  const root = mkdtempSync(join(tmpdir(), "oc-lang-"));
  temps.push(root);
  const userConfigDir = join(root, "user");
  const workspaceDir = join(root, "workspace");
  mkdirSync(userConfigDir, { recursive: true });
  mkdirSync(join(workspaceDir, ".opencode"), { recursive: true });
  writeFileSync(join(userConfigDir, "oc-studio.json"), JSON.stringify(globalDoc));
  if (projectDoc !== undefined) {
    writeFileSync(join(workspaceDir, ".opencode", "oc-studio.json"), JSON.stringify(projectDoc));
  }
  return loadConfig({ workspaceDir, packageRoot: workspaceDir, userConfigDir });
}

describe("normalizeProductionLanguages", () => {
  it("lowercases, strips regions, applies aliases and deduplicates in order", () => {
    expect(normalize([" TR-tr ", "de_DE", "tur", "eng", "ger", "deu", "fr", "fil"])).toEqual([
      "tr", "de", "en", "fr", "fil",
    ]);
  });

  it("keeps undecided only when no real language or other is present", () => {
    expect(normalize(["undecided"])).toEqual(["undecided"]);
    expect(normalize(["undecided", "tr"])).toEqual(["tr"]);
    expect(normalize(["undecided", "other"])).toEqual(["other"]);
  });

  it("caps the list at 12 entries", () => {
    const codes = ["aa", "ab", "ac", "ad", "ae", "af", "ag", "ah", "ai", "aj", "ak", "al", "am", "an"];
    expect(normalize(codes)).toEqual(codes.slice(0, 12));
  });

  it("warns on invalid entries and returns undefined when nothing is valid", () => {
    const warnings: string[] = [];
    expect(normalize(["tr", "turkish", 5], warnings)).toEqual(["tr"]);
    expect(warnings).toHaveLength(1);
    for (const raw of [[], ["x"], "tr", null]) {
      const found: string[] = [];
      expect(normalize(raw, found)).toBeUndefined();
      expect(found.length).toBeGreaterThan(0);
    }
  });

  it("preserves the previous value when a layer is invalid", () => {
    const global = { productionLanguages: ["de"] };
    const warnings: string[] = [];
    applyProductionLanguages(global, ["nonsense"], warnings, "test");
    expect(global.productionLanguages).toEqual(["de"]);
    expect(warnings.length).toBeGreaterThan(0);
  });
});

describe("productionLanguages config layering", () => {
  it("is absent until set", () => {
    expect(layered({}).config.global.productionLanguages).toBeUndefined();
  });

  it("reads both the global object and the flat file format", () => {
    expect(layered({ global: { productionLanguages: ["tr"] } }).config.global.productionLanguages).toEqual(["tr"]);
    expect(layered({ productionLanguages: ["en"] }).config.global.productionLanguages).toEqual(["en"]);
  });

  it("lets the project layer replace the global layer", () => {
    const loaded = layered({ global: { productionLanguages: ["tr", "en"] } }, { global: { productionLanguages: ["de"] } });
    expect(loaded.config.global.productionLanguages).toEqual(["de"]);
  });

  it("keeps the global value and warns when the project value is invalid", () => {
    const loaded = layered({ global: { productionLanguages: ["tr"] } }, { global: { productionLanguages: [] } });
    expect(loaded.config.global.productionLanguages).toEqual(["tr"]);
    expect(loaded.warnings.join("\n")).toContain("productionLanguages");
  });
});

describe("tesseractLangsFor", () => {
  it("keeps all pinned packs for users who were never asked", () => {
    expect(tesseractLangsFor(undefined)).toEqual(["tur", "deu", "eng"]);
  });

  it("intersects with the pinned packs and falls back to eng", () => {
    expect(tesseractLangsFor(["tr"])).toEqual(["tur"]);
    expect(tesseractLangsFor(["en", "tr"])).toEqual(["tur", "eng"]);
    expect(tesseractLangsFor(["de", "fr"])).toEqual(["deu"]);
    for (const languages of [["undecided"], ["other"], ["fr"]]) {
      expect(tesseractLangsFor(languages)).toEqual(["eng"]);
    }
  });
});
