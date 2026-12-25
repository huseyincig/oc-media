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
}

interface PresetShape {
  global?: Record<string, unknown>;
  roles: Record<string, PresetRole>;
}

const preset = JSON.parse(readFileSync(presetPath, "utf8")) as PresetShape;
const ADVERTISED_VARIANTS = ["low", "medium", "high", "xhigh", "max"];
const NO_OVERRIDES_SUMMARY =
  "No role-specific model overrides configured; roles inherit the active session model.";

afterEach(cleanupTempDirs);

function splitModelRef(ref: string): { providerID: string; modelID: string } {
  const slash = ref.indexOf("/");
  if (slash === -1) return { providerID: "", modelID: ref };
  return { providerID: ref.slice(0, slash), modelID: ref.slice(slash + 1) };
}

function buildCatalog(variants: readonly string[]): ModelInfoLike[] {
  const seen = new Set<string>();
  const entries: ModelInfoLike[] = [];
  for (const role of Object.values(preset.roles)) {
    if (seen.has(role.model)) continue;
    seen.add(role.model);
    const { providerID, modelID } = splitModelRef(role.model);
    entries.push({
      providerID,
      id: modelID,
      modelID,
      variants: variants.map((id) => ({ id })),
    });
  }
  return entries;
}

function expectedVariants(
  roleId: string,
  variants: readonly string[],
): Record<string, string> | undefined {
  const raw = preset.roles[roleId]?.variantsByEffort ?? {};
  const filtered: Record<string, string> = {};
  for (const tier of ["low", "balanced", "deep"]) {
    const value = raw[tier];
    if (value && variants.includes(value)) filtered[tier] = value;
  }
  return Object.keys(filtered).length > 0 ? filtered : undefined;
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
      expect(loaded.config.roles[roleId]?.defaultEffort).toBe(role.defaultEffort);
    }
    expect(preset.roles["brand-guardian"]?.defaultEffort).toBe("low");
    const example = JSON.parse(readFileSync(examplePath, "utf8")) as {
      roles: Record<string, { defaultSkills?: string[] }>;
    };
    for (const roleId of ["motion-designer", "brand-guardian"]) {
      expect(example.roles[roleId]?.defaultSkills).toContain("oc-ffmpeg-production");
      expect(example.roles[roleId]?.defaultSkills).toContain("oc-voiceover-captions");
    }
    for (const roleId of ["brand-strategist", "copywriter", "motion-designer"]) {
      expect(example.roles[roleId]?.defaultSkills).toContain("oc-social-growth-research");
    }
    expect(example.roles["art-director"]?.defaultSkills).toContain("oc-local-image-prep");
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
    expect(item?.detail).toContain("low=medium");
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

    const written = JSON.parse(readFileSync(projectPath, "utf8")) as {
      global: Record<string, unknown>;
      roles: Record<string, Record<string, unknown>>;
    };
    expect(written.global).toEqual({
      defaultEffort: "deep",
      directorId: "creative-director",
      assetDirs: ["assets", "custom-dir"],
      extraSetting: true,
    });
    expect(written.roles[preservedRoleId]).toMatchObject({
      model: preservedModel,
      defaultEffort: "low",
      disabled: true,
      customField: "keep",
    });
    expect(written.roles[customRoleName]).toMatchObject({
      model: "example-vendor/custom-role",
      defaultEffort: "balanced",
    });
    expect(written.roles.copywriter).toEqual({
      model: preset.roles.copywriter!.model,
      defaultEffort: preset.roles.copywriter!.defaultEffort,
      variantsByEffort: expectedVariants("copywriter", ADVERTISED_VARIANTS),
    });
    const copywriterVariants = written.roles.copywriter?.variantsByEffort as
      | Record<string, string>
      | undefined;
    expect(copywriterVariants?.low).toBeUndefined();
    expect(written.roles["creative-director"]).toEqual({
      model: preset.roles["creative-director"]!.model,
      defaultEffort: preset.roles["creative-director"]!.defaultEffort,
      variantsByEffort: expectedVariants("creative-director", ADVERTISED_VARIANTS),
    });
    expect(written.roles["brand-guardian"]).toEqual({
      model: preset.roles["brand-guardian"]!.model,
      defaultEffort: preset.roles["brand-guardian"]!.defaultEffort,
      variantsByEffort: expectedVariants("brand-guardian", ADVERTISED_VARIANTS),
    });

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
    const written = JSON.parse(readFileSync(globalPath, "utf8")) as {
      global: Record<string, unknown>;
      roles: Record<string, Record<string, unknown>>;
    };
    expect(written.global).toEqual(preset.global);
    for (const [roleId, role] of Object.entries(preset.roles)) {
      expect(written.roles[roleId]?.model).toBe(role.model);
      expect(written.roles[roleId]?.defaultEffort).toBe(role.defaultEffort);
      const variants = expectedVariants(roleId, ADVERTISED_VARIANTS);
      if (variants) expect(written.roles[roleId]?.variantsByEffort).toEqual(variants);
      else expect(written.roles[roleId]?.variantsByEffort).toBeUndefined();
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
    const written = JSON.parse(readFileSync(projectPath, "utf8")) as {
      roles: Record<string, Record<string, unknown>>;
    };
    expect(written.roles.copywriter).toEqual({
      model: preset.roles.copywriter!.model,
      defaultEffort: "low",
      variantsByEffort: { deep: "custom-high" },
      instructions: "keep",
    });
    expect(written.roles["art-director"]?.model).toBe(preset.roles["art-director"]!.model);
    expect(written.roles["art-director"]?.defaultEffort).toBe("deep");
    expect(written.roles["art-director"]?.variantsByEffort).toEqual(
      expectedVariants("art-director", ADVERTISED_VARIANTS),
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
