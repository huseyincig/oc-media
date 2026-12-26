import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import {
  createDefaultConfig,
  DEFAULT_CONFIG,
  getGlobalConfigPath,
  loadConfig,
} from "../src/config.js";
import type { OcStudioConfig } from "../src/config.js";
import { loadRolePrompts, registerRoles } from "../src/roles.js";
import type { AgentEditorLike, AgentInfoLike } from "../src/roles.js";
import { loadBundledSkills, registerBundledSkills } from "../src/skills.js";
import type { SkillEditorLike, SkillInfoLike } from "../src/skills.js";

const packageRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function writeJson(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

class MockAgentEditor implements AgentEditorLike {
  readonly agents = new Map<string, AgentInfoLike>();
  readonly updates: string[] = [];
  readonly defaults: (string | undefined)[] = [];

  get(id: string): AgentInfoLike | undefined {
    return this.agents.get(id);
  }

  default(id: string | undefined): void {
    this.defaults.push(id);
  }

  update(id: string, update: (agent: AgentInfoLike) => void): void {
    this.updates.push(id);
    const existing = this.agents.get(id) ?? {
      id,
      name: id,
      mode: "primary",
      hidden: true,
      permissions: [{ action: "host-default", resource: "*", effect: "ask" as const }],
    };
    update(existing);
    this.agents.set(id, existing);
  }
}

class MockSkillEditor implements SkillEditorLike {
  readonly skills = new Map<string, SkillInfoLike>();
  readonly added: string[] = [];

  get(id: string): SkillInfoLike | undefined {
    return this.skills.get(id);
  }

  add(skill: SkillInfoLike): void {
    this.added.push(skill.id);
    this.skills.set(skill.id, skill);
  }
}

const EXPECTED_ROLES = {
  "creative-director": {
    mode: "primary",
    effort: "balanced",
    skills: ["oc-creative-direction", "oc-creative-lab"],
  },
  "brand-strategist": {
    mode: "subagent",
    effort: "balanced",
    skills: ["oc-brand-strategy-research", "oc-social-growth-research", "oc-scene-analysis"],
  },
  copywriter: {
    mode: "subagent",
    effort: "balanced",
    skills: ["oc-advertising-copywriting", "oc-social-growth-research"],
  },
  "art-director": {
    mode: "subagent",
    effort: "balanced",
    skills: ["oc-art-direction-design", "oc-local-image-prep"],
  },
  "motion-designer": {
    mode: "subagent",
    effort: "balanced",
    skills: [
      "oc-motion-video-production",
      "oc-scene-analysis",
      "oc-ffmpeg-production",
      "oc-voiceover-captions",
      "oc-social-growth-research",
    ],
  },
  "brand-guardian": {
    mode: "subagent",
    effort: "balanced",
    skills: ["oc-brand-guardian-qa", "oc-ffmpeg-production", "oc-voiceover-captions"],
  },
} as const;

describe("built-in defaults", () => {
  it("defines the six agency roles with the documented modes, efforts, and skills", () => {
    const config = createDefaultConfig();
    expect(config.global).toEqual({
      defaultEffort: "auto",
      directorId: "creative-director",
      assetDirs: ["assets", "outputs", "exports", "deliverables", "brand", "projects"],
    });
    for (const [roleId, expected] of Object.entries(EXPECTED_ROLES)) {
      const role = config.roles[roleId];
      expect(role, roleId).toBeDefined();
      expect(role?.mode).toBe(expected.mode);
      expect(role?.defaultEffort).toBe(expected.effort);
      expect(role?.defaultSkills).toEqual(expected.skills);
      expect(role?.promptFile).toBe(`prompts/${roleId}.md`);
    }
  });

  it("never installs default deny permission walls", () => {
    const serialized = JSON.stringify(createDefaultConfig());
    expect(serialized).not.toContain('"deny"');
    for (const role of Object.values(DEFAULT_CONFIG.roles)) {
      expect(role.permissions ?? {}).toEqual({});
    }
  });

  it("returns an isolated copy from createDefaultConfig", () => {
    const first = createDefaultConfig();
    first.roles.copywriter!.defaultEffort = "deep";
    first.global.assetDirs.push("extra");
    const second = createDefaultConfig();
    expect(second.roles.copywriter?.defaultEffort).toBe("balanced");
    expect(second.global.assetDirs).not.toContain("extra");
  });

  it("ships a clean example config with all six roles", () => {
    const raw = readFileSync(join(packageRoot, "examples", "oc-studio.example.json"), "utf8");
    const example = JSON.parse(raw) as OcStudioConfig;
    expect(example.global.defaultEffort).toBe("auto");
    expect(example.global.directorId).toBe("creative-director");
    expect(Object.keys(example.roles).sort()).toEqual(Object.keys(EXPECTED_ROLES).sort());
    for (const [roleId, expected] of Object.entries(EXPECTED_ROLES)) {
      const role = example.roles[roleId];
      expect(role?.defaultSkills, roleId).toEqual(expected.skills);
    }
    for (const role of Object.values(example.roles)) {
      expect(role).toHaveProperty("mode");
      expect(role).toHaveProperty("model");
      expect(role).toHaveProperty("defaultEffort");
      expect(role).toHaveProperty("variantsByEffort");
      expect(role).toHaveProperty("promptFile");
      expect(role?.defaultSkills?.length).toBeGreaterThan(0);
      expect(role.disabled).toBe(false);
      expect(role.permissions).toEqual({});
    }
  });

  it("computes platform global config paths", () => {
    expect(getGlobalConfigPath("/tmp/usercfg", {}, "linux")).toBe("/tmp/usercfg/oc-studio.json");
    expect(getGlobalConfigPath("C:\\usercfg", {}, "win32")).toBe("C:\\usercfg\\oc-studio.json");
    expect(getGlobalConfigPath(undefined, {}, "linux", "/home/alice")).toBe(
      "/home/alice/.config/opencode/oc-studio.json",
    );
    expect(getGlobalConfigPath(undefined, {}, "win32", "C:\\Users\\Alice")).toBe(
      "C:\\Users\\Alice\\.config\\opencode\\oc-studio.json",
    );
    expect(
      getGlobalConfigPath(
        undefined,
        { XDG_CONFIG_HOME: "/xdg/cfg" },
        "linux",
        "/home/alice",
      ),
    ).toBe("/xdg/cfg/opencode/oc-studio.json");
    expect(
      getGlobalConfigPath(
        undefined,
        { XDG_CONFIG_HOME: "C:\\Xdg", APPDATA: "C:\\Roaming" },
        "win32",
        "C:\\Users\\Alice",
      ),
    ).toBe("C:\\Xdg\\opencode\\oc-studio.json");
  });
});

describe("loadConfig layering", () => {
  it("merges global, project, and plugin options in order and adds custom roles", () => {
    const workspaceDir = makeTempDir("oc-studio-ws-");
    const userConfigDir = makeTempDir("oc-studio-user-");
    writeJson(join(userConfigDir, "oc-studio.json"), {
      global: { defaultEffort: "deep", assetDirs: ["media"] },
      roles: {
        copywriter: { defaultEffort: "low" },
        "brand-guardian": { disabled: true },
      },
    });
    writeJson(join(workspaceDir, ".opencode", "oc-studio.json"), {
      global: { assetDirs: ["assets", "final"] },
      roles: {
        copywriter: { model: "openai/gpt-test" },
        "social-specialist": {
          mode: "subagent",
          defaultEffort: "low",
          defaultSkills: ["oc-advertising-copywriting"],
        },
      },
    });

    const loaded = loadConfig({
      workspaceDir,
      packageRoot,
      userConfigDir,
      pluginOptions: {
        global: { directorId: "social-specialist" },
        roles: { "motion-designer": { defaultEffort: "balanced" } },
      },
    });

    expect(loaded.warnings).toEqual([]);
    expect(loaded.config.global.defaultEffort).toBe("deep");
    expect(loaded.config.global.directorId).toBe("social-specialist");
    expect(loaded.config.global.assetDirs).toEqual(["assets", "final"]);
    expect(loaded.config.roles.copywriter?.defaultEffort).toBe("low");
    expect(loaded.config.roles.copywriter?.model).toBe("openai/gpt-test");
    expect(loaded.config.roles["brand-guardian"]?.disabled).toBe(true);
    expect(loaded.config.roles["motion-designer"]?.defaultEffort).toBe("balanced");
    expect(loaded.config.roles["social-specialist"]?.promptFile).toBe(
      "prompts/social-specialist.md",
    );
    expect(loaded.configPaths.global).toBe(join(userConfigDir, "oc-studio.json"));
    expect(loaded.configPaths.project).toBe(join(workspaceDir, ".opencode", "oc-studio.json"));
    expect(loaded.configPaths.loaded).toEqual([
      join(userConfigDir, "oc-studio.json"),
      join(workspaceDir, ".opencode", "oc-studio.json"),
    ]);
  });

  it("allows an explicit empty assetDirs list to disable scanning", () => {
    const workspaceDir = makeTempDir("oc-studio-empty-assets-");
    const userConfigDir = makeTempDir("oc-studio-empty-assets-user-");
    writeJson(join(workspaceDir, ".opencode", "oc-studio.json"), {
      global: { assetDirs: [] },
    });
    const loaded = loadConfig({ workspaceDir, packageRoot, userConfigDir });
    expect(loaded.config.global.assetDirs).toEqual([]);

    writeJson(join(userConfigDir, "oc-studio.json"), { global: { assetDirs: [] } });
    const fromGlobal = loadConfig({ workspaceDir: makeTempDir("oc-studio-empty-ws-"), packageRoot, userConfigDir });
    expect(fromGlobal.config.global.assetDirs).toEqual([]);
  });

  it("falls back to a workspace-root project config", () => {
    const workspaceDir = makeTempDir("oc-studio-root-");
    const userConfigDir = makeTempDir("oc-studio-nouser-");
    writeJson(join(workspaceDir, "oc-studio.json"), {
      roles: { copywriter: { defaultEffort: "deep" } },
    });
    const loaded = loadConfig({ workspaceDir, packageRoot, userConfigDir });
    expect(loaded.config.roles.copywriter?.defaultEffort).toBe("deep");
    expect(loaded.configPaths.project).toBe(join(workspaceDir, "oc-studio.json"));
  });

  it("never throws on malformed JSON and records a sanitized warning", () => {
    const workspaceDir = makeTempDir("oc-studio-bad-");
    const userConfigDir = makeTempDir("oc-studio-baduser-");
    writeFileSync(join(userConfigDir, "oc-studio.json"), "{ not json\nsecond line", "utf8");
    let loaded!: ReturnType<typeof loadConfig>;
    expect(() => {
      loaded = loadConfig({ workspaceDir, packageRoot, userConfigDir });
    }).not.toThrow();
    expect(loaded.warnings).toHaveLength(1);
    expect(loaded.warnings[0]).toContain("Failed to parse config at");
    expect(loaded.warnings[0]).not.toContain("\n");
    expect(loaded.config.roles.copywriter?.defaultEffort).toBe("balanced");
    expect(loaded.configPaths.loaded).toEqual([]);
  });

  it("ignores invalid field values without dropping valid ones", () => {
    const workspaceDir = makeTempDir("oc-studio-inv-");
    const userConfigDir = makeTempDir("oc-studio-invuser-");
    writeJson(join(workspaceDir, "oc-studio.json"), {
      global: { defaultEffort: "turbo", directorId: "copywriter" },
      roles: { copywriter: { mode: "bogus", defaultEffort: "deep", disabled: "yes" } },
    });
    const loaded = loadConfig({ workspaceDir, packageRoot, userConfigDir });
    expect(loaded.config.global.defaultEffort).toBe("auto");
    expect(loaded.config.global.directorId).toBe("copywriter");
    expect(loaded.config.roles.copywriter?.mode).toBe("subagent");
    expect(loaded.config.roles.copywriter?.defaultEffort).toBe("deep");
    expect(loaded.warnings.join(" ")).toContain("invalid");
  });
});

describe("role fallback config", () => {
  function load(project: unknown, user: unknown = {}) {
    const workspaceDir = makeTempDir("oc-studio-fallback-");
    const userConfigDir = makeTempDir("oc-studio-fallbackuser-");
    writeJson(join(userConfigDir, "oc-studio.json"), user);
    writeJson(join(workspaceDir, "oc-studio.json"), project);
    return loadConfig({ workspaceDir, packageRoot, userConfigDir });
  }
  const user = { roles: { copywriter: { fallback: { model: "p/a", variantsByEffort: { low: "off" } } } } };

  it("replaces the whole object in a later layer and clears it on null", () => {
    expect(load({}, user).config.roles.copywriter?.fallback).toEqual({
      model: "p/a",
      variantsByEffort: { low: "off" },
    });
    const replaced = load({ roles: { copywriter: { fallback: { model: " p/b#high " } } } }, user);
    expect(replaced.config.roles.copywriter?.fallback).toEqual({ model: "p/b#high" });
    const cleared = load({ roles: { copywriter: { fallback: null } } }, user);
    expect(cleared.config.roles.copywriter?.fallback).toBeNull();
    expect([...replaced.warnings, ...cleared.warnings]).toEqual([]);
  });

  it.each(["p/b", 7, {}, { model: "bare" }, { model: "p/b", variantsByEffort: "high" }])(
    "warns and preserves the previous value for %j",
    (fallback) => {
      const loaded = load({ roles: { copywriter: { fallback } } }, user);
      expect(loaded.config.roles.copywriter?.fallback?.model).toBe("p/a");
      expect(loaded.warnings).toEqual([expect.stringContaining("fallback")]);
    },
  );
});

describe("loadRolePrompts", () => {
  it("loads bundled prompts and appends compact skill hints", () => {
    const workspaceDir = makeTempDir("oc-studio-prompts-");
    const userConfigDir = makeTempDir("oc-studio-promptuser-");
    const loaded = loadConfig({ workspaceDir, packageRoot, userConfigDir });
    const prompts = loadRolePrompts(loaded.config, { workspaceDir, packageRoot });
    expect(prompts["creative-director"]).toContain("Creative Director");
    expect(prompts["creative-director"]).toContain("`oc-creative-direction`");
    expect(prompts["motion-designer"]).toContain("`oc-motion-video-production`");
    expect(prompts["motion-designer"]).toContain("`oc-ffmpeg-production`");
    expect(prompts["motion-designer"]).toContain("`oc-voiceover-captions`");
    expect(prompts["motion-designer"]).toContain("`oc-social-growth-research`");
    expect(prompts["art-director"]).toContain("`oc-local-image-prep`");
    expect(prompts["brand-guardian"]).toContain("`oc-voiceover-captions`");
    expect(Object.keys(prompts).sort()).toEqual(Object.keys(EXPECTED_ROLES).sort());
    expect(prompts.copywriter).toContain(
      "Role skills: `oc-advertising-copywriting`, `oc-social-growth-research`. Before producing or editing deliverables, load every skill that matches the task with the `skill` tool.",
    );
    expect(prompts.copywriter).not.toContain("Preferred skills:");
  });

  it("skips disabled roles, honors workspace overrides, and appends inline instructions", () => {
    const workspaceDir = makeTempDir("oc-studio-override-");
    const userConfigDir = makeTempDir("oc-studio-overrideuser-");
    mkdirSync(join(workspaceDir, "prompts"), { recursive: true });
    writeFileSync(join(workspaceDir, "prompts", "copywriter.md"), "# Custom copy prompt", "utf8");
    const config = createDefaultConfig();
    config.roles["brand-guardian"]!.disabled = true;
    config.roles.copywriter!.instructions = "Always keep claims short.";
    const prompts = loadRolePrompts(config, { workspaceDir, packageRoot });
    expect(prompts.copywriter).toContain("# Custom copy prompt");
    expect(prompts.copywriter).toContain("Always keep claims short.");
    expect(prompts["brand-guardian"]).toBeUndefined();
  });

  it("falls back gracefully when a prompt file is missing", () => {
    const workspaceDir = makeTempDir("oc-studio-fallback-");
    const config = createDefaultConfig();
    config.roles["mystery-role"] = {
      mode: "subagent",
      defaultEffort: "balanced",
      promptFile: "prompts/does-not-exist.md",
      defaultSkills: ["oc-brand-guardian-qa"],
    };
    const prompts = loadRolePrompts(config, { workspaceDir, packageRoot });
    expect(prompts["mystery-role"]).toContain("Mystery Role");
    expect(prompts["mystery-role"]).toContain("`oc-brand-guardian-qa`");
  });
});

describe("registerRoles", () => {
  it("registers roles via instructions, never system, and leaves default permissions alone", () => {
    const workspaceDir = makeTempDir("oc-studio-reg-");
    const config = createDefaultConfig();
    const prompts = loadRolePrompts(config, { workspaceDir, packageRoot });
    const editor = new MockAgentEditor();
    const registered = registerRoles(editor, config, prompts);
    expect(registered.sort()).toEqual(Object.keys(EXPECTED_ROLES).sort());

    const director = editor.agents.get("creative-director")!;
    expect(director.mode).toBe("primary");
    expect(director.description).toContain("Primary coordinator");
    expect(director.instructions).toMatchObject({ selected: expect.stringContaining("Creative Director") });
    expect(
      (director.instructions as { unselected: string }).unselected,
    ).toContain("no longer acting as");
    expect(director.system).toBeUndefined();
    expect(director.model).toBeUndefined();
    expect(director.permissions).toEqual([
      { action: "host-default", resource: "*", effect: "ask" },
    ]);
    const motion = editor.agents.get("motion-designer")!;
    expect(motion.mode).toBe("subagent");
  });

  it("converts a configured model string reference to a host model object", () => {
    const config = createDefaultConfig();
    config.roles.copywriter!.model = "openai/gpt-test#high";
    const editor = new MockAgentEditor();
    registerRoles(editor, config, {});
    expect(editor.agents.get("copywriter")?.model).toEqual({
      providerID: "openai",
      id: "gpt-test",
      variant: "high",
    });
  });

  it("only touches permissions when the user passed a non-empty value", () => {
    const config = createDefaultConfig();
    config.roles.copywriter!.permissions = [
      { action: "read", resource: "*", effect: "ask" },
    ];
    config.roles["art-director"]!.permissions = {};
    const editor = new MockAgentEditor();
    registerRoles(editor, config, {});
    expect(editor.agents.get("copywriter")?.permissions).toEqual([
      { action: "read", resource: "*", effect: "ask" },
    ]);
    expect(editor.agents.get("art-director")?.permissions).toEqual([
      { action: "host-default", resource: "*", effect: "ask" },
    ]);
  });

  it("skips roles that already exist so user configuration wins", () => {
    const config = createDefaultConfig();
    const editor = new MockAgentEditor();
    editor.agents.set("creative-director", {
      id: "creative-director",
      name: "My Director",
      mode: "subagent",
      description: "user defined",
      instructions: "user prompt",
    });
    const registered = registerRoles(editor, config, {});
    expect(registered).not.toContain("creative-director");
    expect(editor.updates).not.toContain("creative-director");
    expect(editor.agents.get("creative-director")?.description).toBe("user defined");
  });

  it("updates owned roles on replay while still skipping pre-existing user roles", () => {
    const config = createDefaultConfig();
    config.roles.copywriter!.model = "openai/gpt-first";
    const editor = new MockAgentEditor();
    editor.agents.set("creative-director", {
      id: "creative-director",
      name: "My Director",
      mode: "subagent",
      description: "user defined",
      instructions: "user prompt",
      model: { providerID: "user", id: "custom" },
    });
    const ownedRoleIds = new Set<string>();
    const first = registerRoles(editor, config, {}, { ownedRoleIds });
    expect(first).not.toContain("creative-director");
    expect(first).toContain("copywriter");
    expect(ownedRoleIds.has("copywriter")).toBe(true);
    expect(ownedRoleIds.has("creative-director")).toBe(false);
    expect(editor.agents.get("copywriter")?.model).toEqual({
      providerID: "openai",
      id: "gpt-first",
    });

    const replayConfig = createDefaultConfig();
    replayConfig.roles.copywriter!.name = "Copy Lead";
    replayConfig.roles.copywriter!.model = "anthropic/claude-test#high";
    const replay = registerRoles(editor, replayConfig, {}, { ownedRoleIds });
    expect(replay).toContain("copywriter");
    expect(replay).not.toContain("creative-director");
    expect(editor.agents.get("copywriter")).toMatchObject({
      name: "Copy Lead",
      model: { providerID: "anthropic", id: "claude-test", variant: "high" },
    });
    expect(editor.updates).not.toContain("creative-director");
    expect(editor.agents.get("creative-director")).toMatchObject({
      name: "My Director",
      description: "user defined",
      model: { providerID: "user", id: "custom" },
    });

    replayConfig.roles.copywriter!.model = "";
    registerRoles(editor, replayConfig, {}, { ownedRoleIds });
    expect(editor.agents.get("copywriter")?.model).toBeUndefined();
  });

  it("adds no deny rules by default", () => {
    const config = createDefaultConfig();
    const editor = new MockAgentEditor();
    registerRoles(editor, config, {});
    for (const agent of editor.agents.values()) {
      expect((agent.permissions ?? []).some((rule) => rule.effect === "deny")).toBe(false);
    }
  });

  it("sets the configured director as host default agent only when enabled", () => {
    const config = createDefaultConfig();
    config.global.directorId = "art-director";
    const editor = new MockAgentEditor();
    registerRoles(editor, config, {});
    expect(editor.defaults).toEqual(["art-director"]);

    const disabledConfig = createDefaultConfig();
    disabledConfig.global.directorId = "art-director";
    disabledConfig.roles["art-director"]!.disabled = true;
    const disabledEditor = new MockAgentEditor();
    registerRoles(disabledEditor, disabledConfig, {});
    expect(disabledEditor.defaults).toEqual([]);
  });
});

describe("reserved seat role id", () => {
  it("ignores a configured creative-lab-seat role with a warning", () => {
    const workspaceDir = makeTempDir("oc-studio-reserved-");
    const userConfigDir = makeTempDir("oc-studio-reserved-user-");
    writeJson(join(workspaceDir, "oc-studio.json"), { roles: { "creative-lab-seat": { model: "p/m" } } });
    const loaded = loadConfig({ workspaceDir, packageRoot, userConfigDir });
    expect(loaded.config.roles).not.toHaveProperty("creative-lab-seat");
    expect(loaded.warnings).toEqual([expect.stringContaining("reserved")]);
  });
});

/** Skills loaded only by council seats; no production role lists them. */
const SEAT_SKILLS = ["oc-creative-critique", "oc-creative-ideation"];

describe("bundled skills", () => {
  it("loads all fourteen bundled skills with frontmatter name and description", () => {
    const skills = loadBundledSkills(packageRoot);
    expect(skills.map((skill) => skill.name).sort()).toEqual(
      [...new Set([...Object.values(EXPECTED_ROLES).flatMap((role) => [...role.skills]), ...SEAT_SKILLS])].sort(),
    );
    for (const skill of skills) {
      expect(skill.description?.length).toBeGreaterThan(10);
      expect(skill.path.endsWith("SKILL.md")).toBe(true);
      expect(skill.content).toContain("\n# ");
    }
  });

  it("registers bundled skills but lets user skills shadow them", () => {
    const skills = loadBundledSkills(packageRoot);
    expect(skills).toHaveLength(14);
    const editor = new MockSkillEditor();
    editor.skills.set("oc-creative-direction", {
      id: "oc-creative-direction",
      name: "oc-creative-direction",
      description: "user version",
      path: "/user/SKILL.md",
      content: "user",
    });
    const added = registerBundledSkills(editor, skills);
    expect(added).toHaveLength(13);
    expect(added).not.toContain("oc-creative-direction");
    expect(editor.skills.get("oc-creative-direction")?.description).toBe("user version");
    expect(registerBundledSkills(editor, skills)).toEqual([]);
  });

  it("ships the role-agnostic oc-creative-lab council skill and templates within budget", () => {
    const skills = loadBundledSkills(packageRoot);
    const skill = skills.find((entry) => entry.id === "oc-creative-lab");
    expect(skill).toBeDefined();
    expect(skill?.description?.length ?? 0).toBeGreaterThan(20);
    expect(skill?.content).toContain("\n# ");
    expect(skill?.content.split(/\r?\n/).length ?? 0).toBeLessThanOrEqual(200);
    const templatesPath = join(packageRoot, "skills", "oc-creative-lab", "references", "council-templates.md");
    const templatesContent = readFileSync(templatesPath, "utf8");
    expect(templatesContent.split(/\r?\n/).length).toBeLessThanOrEqual(160);
    const roleNames = [
      "creative-director",
      "motion-designer",
      "brand-guardian",
      "copywriter",
      "art-director",
      "brand-strategist",
      "creative director",
      "motion designer",
      "brand guardian",
      "art director",
      "brand strategist",
    ];
    for (const body of [skill?.content ?? "", templatesContent]) {
      const lower = body.toLowerCase();
      for (const roleName of roleNames) {
        expect(lower).not.toContain(roleName);
      }
    }
  });

  it.each(["oc-creative-ideation", "oc-creative-critique", "oc-creative-lab"])(
    "ships %s role-agnostic and without a universal 0-2 s rule",
    (id) => {
      const skill = loadBundledSkills(packageRoot).find((entry) => entry.id === id);
      expect(skill).toBeDefined();
      const lower = (skill?.content ?? "").toLowerCase();
      for (const roleId of Object.keys(EXPECTED_ROLES)) {
        expect(lower).not.toContain(roleId);
        expect(lower).not.toContain(roleId.replace("-", " "));
      }
      expect(lower).not.toMatch(/\b0\s*(?:-|–|to)\s*2\s*(?:s\b|sec)/);
    },
  );

  it("ships the role-agnostic oc-voiceover-captions skill within the line budget", () => {
    const skills = loadBundledSkills(packageRoot);
    const skill = skills.find((entry) => entry.id === "oc-voiceover-captions");
    expect(skill).toBeDefined();
    expect(skill?.description?.length ?? 0).toBeGreaterThan(10);
    expect(skill?.content).toContain("\n# ");
    const lines = skill?.content.split(/\r?\n/).length ?? 0;
    expect(lines).toBeLessThanOrEqual(500);
    expect(lines).toBeLessThanOrEqual(450);
    const roleNames = [
      "creative-director",
      "motion-designer",
      "brand-guardian",
      "copywriter",
      "art-director",
      "brand-strategist",
      "creative director",
      "motion designer",
      "brand guardian",
      "art director",
      "brand strategist",
    ];
    const lower = (skill?.content ?? "").toLowerCase();
    for (const roleName of roleNames) {
      expect(lower).not.toContain(roleName);
    }
  });

  it("returns an empty list when the skills directory is missing", () => {
    const empty = makeTempDir("oc-studio-noskills-");
    expect(loadBundledSkills(empty)).toEqual([]);
  });

  it("routes Turkish voiceover to seslen-tts only when the doctor reports it installed", () => {
    const read = (...parts: string[]) => readFileSync(join(packageRoot, ...parts), "utf8");
    const voiceover = read("skills", "oc-voiceover-captions", "SKILL.md");
    expect(voiceover).toContain('optional doctor target "seslen-tts"');
    expect(voiceover).toContain("use `seslen-tts` when `oc_doctor` reports it installed");
    expect(read("prompts", "creative-director.md"))
      .toContain("Turkish `seslen-tts` when `oc_doctor` reports it installed, else `edge-tts`");
  });
});
