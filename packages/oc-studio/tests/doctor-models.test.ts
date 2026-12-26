import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import { buildDoctorCommandText } from "../src/doctor/doctor-command.js";
import { applyDoctor } from "../src/doctor/doctor-installers.js";
import { probeOcStudioModels } from "../src/doctor/doctor-models.js";
import { runDoctor } from "../src/doctor/doctor-probes-env.js";
import {
  DOCTOR_ALL_TARGETS,
  DOCTOR_TARGET_IDS,
  doctorTargetTitle,
} from "../src/doctor/doctor-types.js";
import type { ModelInfoLike } from "../src/variants.js";
import { cleanupTempDirs, listTree, makeRepoFixture } from "./doctor-fixtures.js";

const packageRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const presetPath = join(packageRoot, "examples", "oc-studio.opencode-go.json");
const examplePath = join(packageRoot, "examples", "oc-studio.example.json");

interface PresetRole {
  model: string;
  defaultEffort?: string;
  variantsByEffort?: Record<string, string>;
  fallback?: { model: string; variantsByEffort?: Record<string, string> };
}

interface PresetShape {
  global: {
    defaultEffort: string;
    directorId: string;
    creativeLab: { models: string[]; variantsByModel: Record<string, Record<string, string>> };
  };
  roles: Record<string, PresetRole>;
}

interface WrittenDoc {
  global?: Record<string, unknown>;
  creativeLab?: unknown;
  defaultEffort?: string;
  directorId?: string;
  roles: Record<string, Record<string, unknown>>;
}

const preset = JSON.parse(readFileSync(presetPath, "utf8")) as PresetShape;
const ADVERTISED_VARIANTS = ["low", "medium", "high", "xhigh", "max"];
const NO_OVERRIDES_SUMMARY =
  "No role-specific model overrides configured; roles inherit the active session model.";

const MUSE = "opencode-go/muse-ember-1.1";
const DEEPSEEK = "opencode-go/deepseek-v4.1-flash";
const HY4 = "opencode-go/hy4-flash";
const MIMO = "opencode-go/mimo-v2.6-flash";

/** Variant lists shaped like the four OpenCode Go models; MiMo advertises none. */
const LIVE_VARIANTS: Record<string, string[]> = {
  [MUSE]: ["low", "medium", "high", "xhigh", "max"],
  [DEEPSEEK]: ["low", "high", "max"],
  [HY4]: ["none", "low", "high"],
  [MIMO]: [],
};

afterEach(cleanupTempDirs);

function catalogEntry(ref: string, variants: readonly string[]): ModelInfoLike {
  const slash = ref.indexOf("/");
  const providerID = ref.slice(0, slash);
  const modelID = ref.slice(slash + 1);
  return { providerID, id: modelID, modelID, variants: variants.map((id) => ({ id })) };
}

const liveCatalog = (refs: readonly string[] = Object.keys(LIVE_VARIANTS)): ModelInfoLike[] =>
  refs.map((ref) => catalogEntry(ref, LIVE_VARIANTS[ref]!));

const buildCatalog = (variants: readonly string[]): ModelInfoLike[] =>
  Object.keys(LIVE_VARIANTS).map((ref) => catalogEntry(ref, variants));

function filterTiers(
  raw: Record<string, string> | undefined,
  variants: readonly string[],
): Record<string, string> | undefined {
  const filtered: Record<string, string> = {};
  for (const tier of ["low", "balanced", "deep"]) {
    const value = raw?.[tier];
    if (value && variants.includes(value)) filtered[tier] = value;
  }
  return Object.keys(filtered).length > 0 ? filtered : undefined;
}

function expectedRole(roleId: string, variants: readonly string[]): Record<string, unknown> {
  const role = preset.roles[roleId]!;
  const own = filterTiers(role.variantsByEffort, variants);
  const backup = filterTiers(role.fallback?.variantsByEffort, variants);
  return {
    model: role.model,
    defaultEffort: role.defaultEffort,
    ...(own ? { variantsByEffort: own } : {}),
    ...(role.fallback
      ? { fallback: { model: role.fallback.model, ...(backup ? { variantsByEffort: backup } : {}) } }
      : {}),
  };
}

function expectedLab(variants: readonly string[]) {
  const entries = Object.entries(preset.global.creativeLab.variantsByModel).flatMap(([key, raw]) => {
    const filtered = filterTiers(raw, variants);
    return filtered ? [[key, filtered] as const] : [];
  });
  return {
    models: preset.global.creativeLab.models,
    ...(entries.length > 0 ? { variantsByModel: Object.fromEntries(entries) } : {}),
  };
}

function makeModelsFixture(
  options: {
    listModels?: (() => Promise<unknown> | unknown) | null;
    existingProject?: unknown;
    existingRawProject?: string;
  } = {},
) {
  const overrides = options.listModels === null
    ? {}
    : {
        listModels:
          options.listModels ?? (async () => buildCatalog(ADVERTISED_VARIANTS)),
      };
  const fx = makeRepoFixture(overrides);
  const examplesDir = join(fx.packageRoot, "examples");
  mkdirSync(examplesDir, { recursive: true });
  writeFileSync(
    join(examplesDir, "oc-studio.opencode-go.json"),
    readFileSync(presetPath, "utf8"),
    "utf8",
  );
  const projectPath = join(fx.workspaceDir, ".opencode", "oc-studio.json");
  if (options.existingRawProject !== undefined) {
    mkdirSync(dirname(projectPath), { recursive: true });
    writeFileSync(projectPath, options.existingRawProject, "utf8");
  } else if (options.existingProject !== undefined) {
    mkdirSync(dirname(projectPath), { recursive: true });
    writeFileSync(projectPath, `${JSON.stringify(options.existingProject, null, 2)}\n`, "utf8");
  }
  const globalPath = join(fx.homeDir, ".config", "opencode", "oc-studio.json");
  return { fx, projectPath, globalPath };
}

async function applyTo(
  options: { catalog?: ModelInfoLike[]; existingProject?: unknown; existingGlobal?: unknown } = {},
) {
  const catalog = options.catalog ?? liveCatalog();
  const fixture = makeModelsFixture({
    listModels: async () => catalog,
    existingProject: options.existingProject,
  });
  if (options.existingGlobal !== undefined) {
    mkdirSync(dirname(fixture.globalPath), { recursive: true });
    writeFileSync(fixture.globalPath, JSON.stringify(options.existingGlobal), "utf8");
  }
  const apply = () =>
    applyDoctor(fixture.fx.deps, { confirm: true, targets: ["oc-studio-models"], scope: "project" });
  const result = await apply();
  const read = () => JSON.parse(readFileSync(fixture.projectPath, "utf8")) as WrittenDoc;
  return { ...fixture, apply, result, read };
}

describe("declarative role model preset", () => {
  it("parses cleanly through loadConfig with zero warnings and syncs example skills", () => {
    const fx = makeRepoFixture();
    const loaded = loadConfig({
      workspaceDir: fx.workspaceDir,
      packageRoot: fx.packageRoot,
      userConfigDir: join(fx.homeDir, "config"),
      pluginOptions: preset,
    });
    expect(loaded.warnings).toEqual([]);
    for (const [roleId, role] of Object.entries(preset.roles)) {
      expect(loaded.config.roles[roleId]?.model).toBe(role.model);
      expect(loaded.config.roles[roleId]?.defaultEffort).toBe("balanced");
      expect(loaded.config.roles[roleId]?.fallback).toEqual(role.fallback);
    }
    expect(loaded.config.global.creativeLab).toEqual(preset.global.creativeLab);
    const example = JSON.parse(readFileSync(examplePath, "utf8")) as {
      global: { creativeLab: Record<string, unknown> };
      roles: Record<string, { defaultSkills?: string[]; defaultEffort?: string; fallback?: unknown }>;
    };
    expect(example.global.creativeLab).toEqual({ models: [], variantsByModel: {} });
    for (const role of Object.values(example.roles)) {
      expect(role.defaultEffort).toBe("balanced");
      expect(role.fallback).toBeNull();
    }
    for (const roleId of ["motion-designer", "brand-guardian"]) {
      expect(example.roles[roleId]?.defaultSkills).toContain("oc-ffmpeg-production");
      expect(example.roles[roleId]?.defaultSkills).toContain("oc-voiceover-captions");
    }
    for (const roleId of ["brand-strategist", "copywriter", "motion-designer"]) {
      expect(example.roles[roleId]?.defaultSkills).toContain("oc-social-growth-research");
    }
    expect(example.roles["art-director"]?.defaultSkills).toContain("oc-local-image-prep");
  });

  it("pins the recommended model distribution", () => {
    const tiers = { low: "low", balanced: "high", deep: "max" };
    const museBackup = { model: MUSE, variantsByEffort: tiers };
    const deepseekBackup = { model: DEEPSEEK, variantsByEffort: tiers };
    const role = (model: string, extra: Record<string, unknown>) => ({ model, defaultEffort: "balanced", ...extra });
    expect(preset).toEqual({
      global: {
        defaultEffort: "auto",
        directorId: "creative-director",
        creativeLab: {
          models: [MUSE, DEEPSEEK, MIMO, HY4],
          variantsByModel: {
            [MUSE]: tiers,
            [DEEPSEEK]: tiers,
            [HY4]: { low: "none", balanced: "high", deep: "high" },
          },
        },
      },
      roles: {
        "creative-director": role(MUSE, { variantsByEffort: tiers, fallback: deepseekBackup }),
        "brand-strategist": role(MIMO, { fallback: museBackup }),
        copywriter: role(HY4, {
          variantsByEffort: { low: "none", balanced: "none", deep: "high" },
          fallback: museBackup,
        }),
        "art-director": role(MUSE, { variantsByEffort: tiers, fallback: deepseekBackup }),
        "motion-designer": role(DEEPSEEK, { variantsByEffort: tiers, fallback: { model: MIMO } }),
        "brand-guardian": role(MIMO, { fallback: museBackup }),
      },
    });
  });
});

describe("oc-studio-models doctor target", () => {
  it("registers explicit-only target metadata and command guidance", () => {
    expect(DOCTOR_TARGET_IDS).toContain("oc-studio-models");
    expect(DOCTOR_ALL_TARGETS).not.toContain("repo-update");
    expect(DOCTOR_ALL_TARGETS).not.toContain("oc-studio-models");
    for (const target of ["yt-dlp", "realesrgan", "rembg"] as const) {
      expect(DOCTOR_ALL_TARGETS).toContain(target);
    }
    expect(doctorTargetTitle("oc-studio-models")).toBe("Role Model & Variant Preset");
    expect(doctorTargetTitle("realesrgan")).toBe("Real-ESRGAN NCNN Vulkan");
    const text = buildDoctorCommandText({
      ok: true,
      platform: "linux",
      scope: "all",
      workspaceDir: "/ws",
      items: [],
      missing: [],
      outdated: [],
      warnings: [],
    });
    expect(text).toContain("oc-studio-models");
    expect(text).toContain("explicit-only");
    expect(text).toContain(".opencode/oc-studio.json");
    expect(text).toContain("~/.config/opencode/oc-studio.json");
    expect(text).toContain("repo-update and oc-studio-models");
  });

  it("suggests catalog-verified presets, preserves existing config, filters variants, and is idempotent", async () => {
    const customRoleName = "release-coordinator";
    const preservedRoleId = "art-director";
    const preservedModel = "example-vendor/custom-model#high";
    const { fx, projectPath } = makeModelsFixture({
      existingProject: {
        global: {
          defaultEffort: "deep",
          directorId: "creative-director",
          assetDirs: ["assets", "custom-dir"],
          extraSetting: true,
        },
        roles: {
          [preservedRoleId]: {
            model: preservedModel,
            defaultEffort: "low",
            disabled: true,
            customField: "keep",
          },
          [customRoleName]: { model: "example-vendor/custom-role", defaultEffort: "balanced" },
        },
      },
    });
    const report = await runDoctor(fx.deps, { scope: "project" });
    const item = report.items.find((entry) => entry.target === "oc-studio-models");
    expect(item?.status).toBe("warning");
    expect(item?.fixable).toBe(true);
    expect(item?.summary).toContain("Recommended");
    expect(item?.detail).toContain(
      `creative-director -> ${preset.roles["creative-director"]!.model}`,
    );
    expect(item?.detail).toContain("low=low");
    expect(item?.detail).toContain(`fallback ${DEEPSEEK}`);
    expect(item?.detail).toContain("creativeLab ->");
    expect(item?.detail).not.toContain(`${preservedRoleId} ->`);
    expect(item?.hint).toContain("explicit-only");
    expect(item?.hint).toContain("oc_doctor_apply");
    expect(item?.hint).toContain('targets: ["oc-studio-models"]');
    expect(item?.hint).toContain("confirm: true");
    expect(item?.hint).toContain("project");
    expect(item?.hint).toContain("global");

    const result = await applyDoctor(fx.deps, {
      confirm: true,
      targets: ["oc-studio-models"],
      scope: "project",
    });
    expect(result.requested).toEqual(["oc-studio-models"]);
    expect(result.actions[0]).toMatchObject({ target: "oc-studio-models", status: "fixed" });
    expect(result.actions[0]?.message).toContain(projectPath);
    expect(result.actions[0]?.message).toContain("creative-director");
    expect(result.actions[0]?.message).not.toContain(preservedRoleId);
    expect(result.ok).toBe(true);
    expect(result.diff.fixed).toContain("oc-studio-models");
    expect(existsSync(projectPath)).toBe(true);
    expect(listTree(fx.workspaceDir).some((entry) => entry.includes(".bak") || entry.endsWith(".tmp"))).toBe(false);

    const written = JSON.parse(readFileSync(projectPath, "utf8")) as WrittenDoc;
    expect(written.global).toEqual({
      defaultEffort: "deep",
      directorId: "creative-director",
      assetDirs: ["assets", "custom-dir"],
      extraSetting: true,
      creativeLab: expectedLab(ADVERTISED_VARIANTS),
    });
    expect(written.roles[preservedRoleId]).toMatchObject({
      model: preservedModel,
      defaultEffort: "low",
      disabled: true,
      customField: "keep",
    });
    expect(written.roles[preservedRoleId]).not.toHaveProperty("fallback");
    expect(written.roles[customRoleName]).toMatchObject({
      model: "example-vendor/custom-role",
      defaultEffort: "balanced",
    });
    for (const roleId of ["copywriter", "creative-director", "brand-guardian"]) {
      expect(written.roles[roleId]).toEqual(expectedRole(roleId, ADVERTISED_VARIANTS));
    }
    expect((written.roles.copywriter?.variantsByEffort as Record<string, string>).low).toBeUndefined();

    const after = await runDoctor(fx.deps, { scope: "project" });
    const afterItem = after.items.find((entry) => entry.target === "oc-studio-models");
    expect(afterItem?.status).toBe("ok");
    expect(afterItem?.fixable).toBe(false);
    expect(afterItem?.summary).toBe("All agency roles have explicit model assignments.");

    const contentBefore = readFileSync(projectPath, "utf8");
    const again = await applyDoctor(fx.deps, {
      confirm: true,
      targets: ["oc-studio-models"],
      scope: "project",
    });
    expect(again.actions[0]?.status).toBe("already_ok");
    expect(readFileSync(projectPath, "utf8")).toBe(contentBefore);
  });

  it("writes to global oc-studio.json when scope is global", async () => {
    const { fx, projectPath, globalPath } = makeModelsFixture();
    const result = await applyDoctor(fx.deps, {
      confirm: true,
      targets: ["oc-studio-models"],
      scope: "global",
    });
    expect(result.actions[0]).toMatchObject({ target: "oc-studio-models", status: "fixed" });
    expect(result.actions[0]?.message).toContain(globalPath);
    expect(existsSync(globalPath)).toBe(true);
    expect(existsSync(projectPath)).toBe(false);
    const written = JSON.parse(readFileSync(globalPath, "utf8")) as WrittenDoc;
    expect(written.global).toEqual({
      defaultEffort: "auto",
      directorId: "creative-director",
      creativeLab: expectedLab(ADVERTISED_VARIANTS),
    });
    for (const roleId of Object.keys(preset.roles)) {
      expect(written.roles[roleId]).toEqual(expectedRole(roleId, ADVERTISED_VARIANTS));
    }
    const again = await applyDoctor(fx.deps, {
      confirm: true,
      targets: ["oc-studio-models"],
      scope: "global",
    });
    expect(again.actions[0]?.status).toBe("already_ok");
  });

  it("never recommends or applies unavailable preset models without a matching catalog", async () => {
    const catalog = [
      { providerID: "example-provider", id: "unrelated-model", modelID: "unrelated-model", variants: [{ id: "high" }] },
    ];
    const { fx, projectPath } = makeModelsFixture({ listModels: async () => catalog });
    const report = await runDoctor(fx.deps, { scope: "project" });
    const item = report.items.find((entry) => entry.target === "oc-studio-models");
    expect(item?.status).toBe("ok");
    expect(item?.fixable).toBe(false);
    expect(item?.summary).toBe(NO_OVERRIDES_SUMMARY);
    expect(item?.hint).toContain("examples/oc-studio.example.json");
    expect(item?.hint).toContain("examples/oc-studio.opencode-go.json");
    const serialized = JSON.stringify(item);
    for (const role of Object.values(preset.roles)) {
      expect(serialized).not.toContain(role.model);
    }

    const result = await applyDoctor(fx.deps, {
      confirm: true,
      targets: ["oc-studio-models"],
      scope: "project",
    });
    expect(result.actions[0]).toMatchObject({
      target: "oc-studio-models",
      status: "failed",
      errorCode: "not-found",
    });
    expect(result.actions[0]?.message).toContain("active OpenCode catalog");
    expect(result.actions[0]?.message).toContain("examples/oc-studio.example.json");
    expect(existsSync(projectPath)).toBe(false);
    expect(result.ok).toBe(false);

    const noListFixture = makeModelsFixture({ listModels: null });
    const noListItem = await probeOcStudioModels(noListFixture.fx.deps, "project");
    expect(noListItem.status).toBe("ok");
    expect(noListItem.fixable).toBe(false);
    expect(noListItem.summary).toBe(NO_OVERRIDES_SUMMARY);
    expect(noListItem.hint).toContain("examples/oc-studio.opencode-go.json");
  });

  it("never includes or modifies oc-studio-models when targets is all", async () => {
    const { fx, projectPath } = makeModelsFixture();
    const result = await applyDoctor(fx.deps, { confirm: true, targets: ["all"], scope: "project" });
    expect(result.requested).not.toContain("oc-studio-models");
    expect(result.actions.some((action) => action.target === "oc-studio-models")).toBe(false);
    expect(existsSync(projectPath)).toBe(false);
  });

  it("preserves existing user defaultEffort and variantsByEffort when filling missing models", async () => {
    const { fx, projectPath } = makeModelsFixture({
      existingProject: {
        roles: {
          copywriter: {
            defaultEffort: "low",
            variantsByEffort: { deep: "custom-high" },
            instructions: "keep",
          },
          "art-director": { defaultEffort: "deep" },
        },
      },
    });
    const result = await applyDoctor(fx.deps, {
      confirm: true,
      targets: ["oc-studio-models"],
      scope: "project",
    });
    expect(result.actions[0]).toMatchObject({ target: "oc-studio-models", status: "fixed" });
    const written = JSON.parse(readFileSync(projectPath, "utf8")) as WrittenDoc;
    expect(written.roles.copywriter).toEqual({
      model: preset.roles.copywriter!.model,
      defaultEffort: "low",
      variantsByEffort: { deep: "custom-high" },
      instructions: "keep",
      fallback: expectedRole("copywriter", ADVERTISED_VARIANTS).fallback,
    });
    expect(written.roles["art-director"]?.model).toBe(preset.roles["art-director"]!.model);
    expect(written.roles["art-director"]?.defaultEffort).toBe("deep");
    expect(written.roles["art-director"]?.variantsByEffort).toEqual(
      expectedRole("art-director", ADVERTISED_VARIANTS).variantsByEffort,
    );
  });

  it("fails closed without overwriting invalid JSON or non-object target config", async () => {
    const invalid = '{"global": {"defaultEffort": "auto"}, "roles": {';
    const first = makeModelsFixture({ existingRawProject: invalid });
    const invalidResult = await applyDoctor(first.fx.deps, {
      confirm: true,
      targets: ["oc-studio-models"],
      scope: "project",
    });
    expect(invalidResult.actions[0]).toMatchObject({
      target: "oc-studio-models",
      status: "failed",
      errorCode: "config-invalid",
    });
    expect(invalidResult.actions[0]?.message).toContain(first.projectPath);
    expect(readFileSync(first.projectPath, "utf8")).toBe(invalid);

    const nonObject = "[]\n";
    const second = makeModelsFixture({ existingRawProject: nonObject });
    const nonObjectResult = await applyDoctor(second.fx.deps, {
      confirm: true,
      targets: ["oc-studio-models"],
      scope: "project",
    });
    expect(nonObjectResult.actions[0]).toMatchObject({
      target: "oc-studio-models",
      status: "failed",
      errorCode: "config-invalid",
    });
    expect(readFileSync(second.projectPath, "utf8")).toBe(nonObject);
  });
});

describe("oc-studio-models fallback and Creative Lab", () => {
  it("writes the exact preset for the live OpenCode Go variant lists and stays idempotent", async () => {
    const env = await applyTo();
    const tiers = { low: "low", balanced: "high", deep: "max" };
    const written = env.read();
    expect(written.roles["brand-strategist"]).toEqual({
      model: MIMO,
      defaultEffort: "balanced",
      fallback: { model: MUSE, variantsByEffort: tiers },
    });
    expect(written.roles.copywriter?.variantsByEffort).toEqual({ low: "none", balanced: "none", deep: "high" });
    expect(written.roles["motion-designer"]?.fallback).toEqual({ model: MIMO });
    expect(written.global?.creativeLab).toEqual(preset.global.creativeLab);
    const loaded = loadConfig({
      workspaceDir: env.fx.workspaceDir,
      packageRoot: env.fx.packageRoot,
      userConfigDir: dirname(env.globalPath),
    });
    expect(loaded.warnings).toEqual([]);

    const before = readFileSync(env.projectPath, "utf8");
    expect((await env.apply()).actions[0]?.status).toBe("already_ok");
    expect(readFileSync(env.projectPath, "utf8")).toBe(before);
  });

  it("omits a missing fallback and never promotes a fallback to primary", async () => {
    const env = await applyTo({ catalog: liveCatalog([MUSE, HY4, MIMO]) });
    const written = env.read();
    expect(written.roles["creative-director"]?.model).toBe(MUSE);
    expect(written.roles["creative-director"]).not.toHaveProperty("fallback");
    expect(written.roles["motion-designer"]).toBeUndefined();
    expect(written.global?.creativeLab).toEqual({
      models: [MUSE, MIMO, HY4],
      variantsByModel: {
        [MUSE]: preset.global.creativeLab.variantsByModel[MUSE],
        [HY4]: preset.global.creativeLab.variantsByModel[HY4],
      },
    });
  });

  it("does not take a fallback from another provider", async () => {
    const catalog = [...liveCatalog([MUSE]), catalogEntry("elsewhere/deepseek-v4.1-flash", ["low", "high", "max"])];
    const env = await applyTo({ catalog });
    expect(env.read().roles["creative-director"]).not.toHaveProperty("fallback");
  });

  it("filters fallback variants to the advertised ones", async () => {
    const env = await applyTo({ catalog: [...liveCatalog([MIMO]), catalogEntry(MUSE, ["high"])] });
    expect(env.read().roles["brand-guardian"]?.fallback).toEqual({
      model: MUSE,
      variantsByEffort: { balanced: "high" },
    });
  });

  it("preserves a user fallback, including null, from the target and the global layer", async () => {
    const custom = { model: "example-vendor/backup" };
    const env = await applyTo({
      existingProject: { roles: { copywriter: { fallback: null }, "art-director": { fallback: custom } } },
      existingGlobal: { roles: { "brand-guardian": { fallback: null } } },
    });
    const written = env.read();
    expect(written.roles.copywriter?.fallback).toBeNull();
    expect(written.roles["art-director"]?.fallback).toEqual(custom);
    expect(written.roles["brand-guardian"]?.model).toBe(MIMO);
    expect(written.roles["brand-guardian"]).not.toHaveProperty("fallback");
  });

  it("respects roles, fallback and Creative Lab set only in plugin options", async () => {
    const { fx, projectPath } = makeModelsFixture({ listModels: async () => liveCatalog() });
    const deps = {
      ...fx.deps,
      pluginOptions: {
        global: { creativeLab: { models: [] } },
        roles: {
          copywriter: { model: "example-vendor/custom" },
          "art-director": { fallback: { model: "example-vendor/backup" } },
          "brand-guardian": { fallback: null },
        },
      },
    };
    const item = await probeOcStudioModels(deps, "project");
    expect(item.detail).not.toContain("copywriter ->");
    expect(item.detail).not.toContain("creativeLab ->");
    expect(item.detail).toContain(`brand-guardian -> ${MIMO}`);
    expect(item.detail?.split("\n").find((line) => line.startsWith("art-director"))).not.toContain("fallback");
    expect(item.detail?.split("\n").find((line) => line.startsWith("brand-guardian"))).not.toContain("fallback");

    const result = await applyDoctor(deps, { confirm: true, targets: ["oc-studio-models"], scope: "project" });
    expect(result.actions[0]?.status).toBe("fixed");
    const written = JSON.parse(readFileSync(projectPath, "utf8")) as WrittenDoc;
    expect(written.roles.copywriter).toBeUndefined();
    expect(written.roles["art-director"]).not.toHaveProperty("fallback");
    expect(written.roles["brand-guardian"]).not.toHaveProperty("fallback");
    expect(written.global).not.toHaveProperty("creativeLab");
  });

  it("never overwrites a malformed fallback in the target file", async () => {
    const existingProject = { roles: { copywriter: { fallback: "example-vendor/backup" } } };
    const { fx } = makeModelsFixture({ listModels: async () => liveCatalog(), existingProject });
    const item = await probeOcStudioModels(fx.deps, "project");
    const line = item.detail?.split("\n").find((entry) => entry.startsWith("copywriter"));
    expect(line).toBeDefined();
    expect(line).not.toContain("fallback");
    const env = await applyTo({ existingProject });
    expect(env.read().roles.copywriter).toMatchObject({ model: HY4, fallback: "example-vendor/backup" });
  });

  it.each([
    ["the target", { existingProject: { global: { creativeLab: { models: [] } } } }, { models: [] }],
    ["the global layer", { existingGlobal: { global: { creativeLab: { models: [] } } } }, undefined],
  ])("keeps a Creative Lab already defined by %s", async (_name, options, expected) => {
    const env = await applyTo(options);
    expect(env.result.actions[0]?.status).toBe("fixed");
    expect(env.read().global?.creativeLab).toEqual(expected);
  });

  it("skips the Creative Lab when fewer than two models are in the catalog", async () => {
    const env = await applyTo({ catalog: liveCatalog([MUSE]) });
    expect(env.read().global).toEqual({ defaultEffort: "auto", directorId: "creative-director" });
  });

  it("keeps a flat config flat and writes only the filtered Creative Lab", async () => {
    const env = await applyTo({ catalog: liveCatalog([MUSE, MIMO]), existingProject: { defaultEffort: "deep" } });
    const written = env.read();
    expect(written.global).toBeUndefined();
    expect(written.defaultEffort).toBe("deep");
    expect(written.directorId).toBe("creative-director");
    expect(written.creativeLab).toEqual({
      models: [MUSE, MIMO],
      variantsByModel: { [MUSE]: preset.global.creativeLab.variantsByModel[MUSE] },
    });
  });

  it("preserves a flat Creative Lab and writes none when too few models match", async () => {
    const kept = await applyTo({ existingProject: { creativeLab: { models: [] } } });
    expect(kept.read().creativeLab).toEqual({ models: [] });
    const skipped = await applyTo({ catalog: liveCatalog([MUSE]), existingProject: { defaultEffort: "deep" } });
    expect(skipped.read()).not.toHaveProperty("creativeLab");
  });
});
