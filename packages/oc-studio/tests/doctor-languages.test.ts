import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildLanguageInstallPlan } from "../src/doctor/language-plan.js";
import { readProductionLanguages, saveProductionLanguages } from "../src/doctor/doctor-languages.js";
import type { DoctorItem, DoctorTargetId } from "../src/doctor/doctor-types.js";
import type { HardwareReport } from "../src/doctor/hardware-profile.js";
import { upstream } from "../src/doctor/upstream-manifest.js";
import { cleanupTempDirs, makeRepoFixture, makeTempDir } from "./doctor-fixtures.js";

// The legacy %APPDATA% lookup builds win32 paths, which cannot exist on a POSIX test host.
const legacy = vi.hoisted(() => ({ file: undefined as string | undefined, calls: [] as unknown[][] }));
vi.mock("../src/config-paths.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/config-paths.js")>();
  return {
    ...actual,
    resolveGlobalConfigFile: (...args: Parameters<typeof actual.resolveGlobalConfigFile>) => {
      if (legacy.file !== undefined && args[0] === undefined) {
        legacy.calls.push(args);
        return legacy.file;
      }
      return actual.resolveGlobalConfigFile(...args);
    },
  };
});

afterEach(() => {
  legacy.file = undefined;
  legacy.calls.length = 0;
  cleanupTempDirs();
});

function fixture() {
  const fx = makeRepoFixture();
  return {
    ...fx,
    globalPath: join(fx.homeDir, ".config", "opencode", "oc-studio.json"),
    preferredPath: join(fx.workspaceDir, ".opencode", "oc-studio.json"),
    rootPath: join(fx.workspaceDir, "oc-studio.json"),
  };
}

function put(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, typeof value === "string" ? value : JSON.stringify(value));
}

const json = (path: string): unknown => JSON.parse(readFileSync(path, "utf8"));

describe("saveProductionLanguages", () => {
  it("writes globally for all and global scopes and reads back fresh", () => {
    for (const scope of ["all", "global"] as const) {
      const fx = fixture();
      expect(readProductionLanguages(fx.deps)).toBeUndefined();
      const saved = saveProductionLanguages(fx.deps, scope, ["TR-tr", "eng"]);
      expect(saved).toEqual({ status: "saved", path: fx.globalPath, languages: ["tr", "en"], effective: ["tr", "en"] });
      expect(json(fx.globalPath)).toEqual({ global: { productionLanguages: ["tr", "en"] } });
      expect(existsSync(fx.preferredPath)).toBe(false);
      expect(readProductionLanguages(fx.deps)).toEqual(["tr", "en"]);
    }
  });

  it("reports unchanged without rewriting the file", () => {
    const fx = fixture();
    const text = '{"global":{"productionLanguages":["de"]}}';
    put(fx.globalPath, text);
    expect(saveProductionLanguages(fx.deps, "global", ["de"]).status).toBe("unchanged");
    expect(readFileSync(fx.globalPath, "utf8")).toBe(text);
  });

  it("keeps a flat file flat so its other settings stay effective", () => {
    const fx = fixture();
    put(fx.globalPath, { defaultEffort: "deep", custom: { keep: 1 }, roles: {} });
    saveProductionLanguages(fx.deps, "global", ["tr"]);
    expect(json(fx.globalPath)).toEqual({
      defaultEffort: "deep", custom: { keep: 1 }, roles: {}, productionLanguages: ["tr"],
    });
  });

  it("writes under global and preserves unrelated keys", () => {
    const fx = fixture();
    const doc = { $schema: "x", global: { directorId: "creative-director" }, roles: { copywriter: { model: "a/b" } } };
    put(fx.globalPath, doc);
    saveProductionLanguages(fx.deps, "global", ["de"]);
    expect(json(fx.globalPath)).toEqual({
      ...doc, global: { directorId: "creative-director", productionLanguages: ["de"] },
    });
  });

  it("writes the project file only for explicit project scope", () => {
    const fx = fixture();
    const saved = saveProductionLanguages(fx.deps, "project", ["de"]);
    expect(saved.path).toBe(fx.preferredPath);
    expect(existsSync(fx.globalPath)).toBe(false);
  });

  it("updates an existing root project file instead of shadowing it", () => {
    const fx = fixture();
    put(fx.rootPath, { global: { defaultEffort: "low" } });
    expect(saveProductionLanguages(fx.deps, "project", ["en"]).path).toBe(fx.rootPath);
    expect(existsSync(fx.preferredPath)).toBe(false);
    expect(json(fx.rootPath)).toEqual({ global: { defaultEffort: "low", productionLanguages: ["en"] } });
  });

  it("prefers an existing .opencode project file over the root file", () => {
    const fx = fixture();
    put(fx.rootPath, {});
    put(fx.preferredPath, {});
    expect(saveProductionLanguages(fx.deps, "project", ["en"]).path).toBe(fx.preferredPath);
  });

  it("honors the legacy Windows %APPDATA% global file", () => {
    const fx = makeRepoFixture({ platform: "win32" });
    const legacyPath = join(fx.root, "appdata", "opencode", "oc-studio.json");
    put(legacyPath, { defaultEffort: "deep" });
    legacy.file = legacyPath;
    const saved = saveProductionLanguages(fx.deps, "global", ["tr"]);
    expect(saved.path).toBe(legacyPath);
    expect(saved.effective).toEqual(["tr"]);
    expect(json(legacyPath)).toEqual({ defaultEffort: "deep", productionLanguages: ["tr"] });
    expect(legacy.calls[0]).toEqual([undefined, fx.deps.env, "win32", fx.homeDir]);
  });

  it.each(["file", "directory", "root"])("rejects a symlinked project %s", (kind) => {
    const fx = fixture();
    const outside = makeTempDir("oc-outside-");
    const target = join(outside, "oc-studio.json");
    writeFileSync(target, "{}");
    if (kind === "directory") {
      symlinkSync(outside, join(fx.workspaceDir, ".opencode"), "dir");
    } else {
      const link = kind === "root" ? fx.rootPath : fx.preferredPath;
      mkdirSync(dirname(link), { recursive: true });
      symlinkSync(target, link);
    }
    expect(() => saveProductionLanguages(fx.deps, "project", ["tr"])).toThrow(/symlinked or out-of-workspace/);
    expect(readFileSync(target, "utf8")).toBe("{}");
  });

  it("throws on invalid JSON before writing", () => {
    const fx = fixture();
    put(fx.globalPath, "{ broken");
    expect(() => saveProductionLanguages(fx.deps, "global", ["tr"])).toThrow(/config-invalid/);
    expect(readFileSync(fx.globalPath, "utf8")).toBe("{ broken");
  });

  it("throws when no language is valid and writes nothing", () => {
    const fx = fixture();
    expect(() => saveProductionLanguages(fx.deps, "global", ["turkish"])).toThrow(/language/i);
    expect(existsSync(fx.globalPath)).toBe(false);
  });

  it("reports the project override as the effective value", () => {
    const fx = fixture();
    put(fx.preferredPath, { global: { productionLanguages: ["de"] } });
    const saved = saveProductionLanguages(fx.deps, "global", ["tr"]);
    expect(saved.languages).toEqual(["tr"]);
    expect(saved.effective).toEqual(["de"]);
  });
});

const item = (target: DoctorTargetId, installed: boolean): DoctorItem => ({
  id: target,
  target,
  title: target,
  status: "ok",
  summary: "",
  fixable: !installed,
});

const memory = (totalMemMiB: number) => ({ totalMemMiB }) as HardwareReport;
const WHISPER = ["whisper-cpp", "whisper-model"];
const whisperMB = Math.round(upstream["whisper-model"].assets["ggml-small"].bytes / 1_000_000);

describe("buildLanguageInstallPlan", () => {
  it.each([
    [["tr"], ["seslen-tts", "cmudict"], ["edge-tts"], ["tur"]],
    [["en"], ["edge-tts"], ["seslen-tts", "cmudict"], ["eng"]],
    [["de"], ["edge-tts"], ["seslen-tts", "cmudict"], ["deu"]],
    [["tr", "en"], ["edge-tts", "seslen-tts", "cmudict"], [], ["tur", "eng"]],
    [["fr"], ["edge-tts"], ["seslen-tts", "cmudict"], ["eng"]],
    [["other"], ["edge-tts"], ["seslen-tts", "cmudict"], ["eng"]],
    [["undecided"], ["edge-tts"], ["seslen-tts", "cmudict"], ["eng"]],
    [undefined, ["edge-tts"], ["seslen-tts", "cmudict"], ["tur", "deu", "eng"]],
  ])("plans %j", (languages, needed, deferred, ocr) => {
    const plan = buildLanguageInstallPlan(languages, undefined, []);
    expect(plan.configured).toBe(languages !== undefined);
    expect(plan.languages).toEqual(languages ?? []);
    expect(plan.recommendedTargets).toEqual([...needed, ...WHISPER]);
    expect(plan.deferredTargets).toEqual(deferred);
    expect(plan.alreadyInstalled).toEqual([]);
    expect(plan.ocrLanguages).toEqual(ocr);
  });

  it("separates installed targets using real item state", () => {
    const items = [item("seslen-tts", true), item("cmudict", false), item("whisper-model", true)];
    items.push({ ...item("whisper-cpp", false), status: "missing" });
    const plan = buildLanguageInstallPlan(["tr"], undefined, items);
    expect(plan.alreadyInstalled).toEqual(["seslen-tts", "whisper-model"]);
    expect(plan.recommendedTargets).toEqual(["cmudict", "whisper-cpp"]);
    expect(plan.upfrontDownloads.map((entry) => entry.target)).toEqual(["cmudict", "whisper-cpp"]);
    expect(plan.firstUseDownloads.map((entry) => entry.approxMB)).toEqual([330, 360]);
  });

  it("still discloses first-run voice weights after the packages are installed", () => {
    const installed = [item("seslen-tts", true), item("ema-lightning", true)];
    const plan = buildLanguageInstallPlan(["tr"], memory(4096), installed);
    expect(plan.firstUseDownloads.map((entry) => [entry.target, entry.approxMB]))
      .toEqual([["seslen-tts", 330], ["seslen-tts", 360], ["ema-lightning", 34]]);
    expect(plan.firstUseDownloads.every((entry) => entry.label.includes("unless already cached"))).toBe(true);
    expect(plan.upfrontDownloads.map((entry) => entry.target)).not.toContain("ema-lightning");
  });

  it("does not promise an offline Kokoro voice for German", () => {
    const notes = buildLanguageInstallPlan(["de"], undefined, []).notes.join("\n");
    expect(notes).not.toContain("Offline voiceover for supported locales");
    expect(notes).toMatch(/German has no offline Kokoro voice.*edge-tts/);
  });

  it("lists one shared whisper model with its manifest size", () => {
    const plan = buildLanguageInstallPlan(["tr", "en", "de"], undefined, []);
    const models = plan.upfrontDownloads.filter((entry) => entry.target === "whisper-model");
    expect(models).toHaveLength(1);
    expect(models[0]!.label).toContain("ggml-small.bin");
    expect(models[0]!.approxMB).toBe(whisperMB);
    expect(plan.upfrontDownloads.find((entry) => entry.target === "edge-tts")!.approxMB).toBeNull();
    expect(plan.upfrontDownloads.find((entry) => entry.target === "cmudict")!.approxMB).toBe(4);
  });

  it("separates Seslen first-use downloads from upfront installs", () => {
    const plan = buildLanguageInstallPlan(["tr"], undefined, []);
    const firstUse = plan.firstUseDownloads.filter((entry) => entry.target === "seslen-tts");
    expect(firstUse.map((entry) => entry.approxMB)).toEqual([330, 360]);
    expect(firstUse.every((entry) => entry.label.includes("unless already cached"))).toBe(true);
    expect(plan.upfrontDownloads.find((entry) => entry.target === "seslen-tts")!.approxMB).toBeNull();
    expect(plan.notes.join("\n")).toContain("1.45 GiB");
  });

  it("hints EMA Lightning only for Turkish on low memory hosts", () => {
    const low = buildLanguageInstallPlan(["tr"], memory(4608), []);
    expect(low.deferredTargets).toContain("ema-lightning");
    expect(low.recommendedTargets).not.toContain("ema-lightning");
    expect(low.notes.join("\n")).toMatch(/CPU PyTorch.*34 MB.*not measured/);
    expect(low.upfrontDownloads.find((entry) => entry.target === "ema-lightning")!.approxMB).toBeNull();
    expect(low.firstUseDownloads.find((entry) => entry.target === "ema-lightning")!.approxMB).toBe(34);
    for (const plan of [
      buildLanguageInstallPlan(["tr"], memory(4609), []),
      buildLanguageInstallPlan(["tr"], undefined, []),
      buildLanguageInstallPlan(["en"], memory(4096), []),
    ]) {
      expect(plan.deferredTargets).not.toContain("ema-lightning");
      expect(plan.firstUseDownloads.map((entry) => entry.target)).not.toContain("ema-lightning");
    }
    const installed = buildLanguageInstallPlan(["tr"], memory(4096), [item("ema-lightning", true)]);
    expect(installed.deferredTargets).not.toContain("ema-lightning");
  });

  it("notes languages without a pinned OCR pack and Kokoro for en", () => {
    expect(buildLanguageInstallPlan(["fr", "tr"], undefined, []).notes.join("\n")).toMatch(/No pinned OCR.*fr/);
    expect(buildLanguageInstallPlan(["en"], undefined, []).notes.join("\n")).toContain("Kokoro");
  });
});
