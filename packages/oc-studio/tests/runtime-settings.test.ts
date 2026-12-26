import { EventEmitter } from "node:events";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createDefaultConfig, loadConfig, resolveWatchdogConfig } from "../src/config.js";
import type { OcStudioConfig, WatchdogConfig } from "../src/config.js";
import { createAfterExecuteHook, createBeforeExecuteHook } from "../src/delegation.js";
import { buildHardwareReport } from "../src/doctor/hardware-profile.js";
import type { HardwareFacts } from "../src/doctor/hardware-profile.js";
import { EffortStateManager } from "../src/effort-state.js";
import plugin from "../src/index.js";
import { ModelCooldownStore, cooldownDurationFor } from "../src/model-fallback.js";
import { registerModelFallbackHooks } from "../src/model-fallback-hooks.js";
import { runQaCheck } from "../src/qa/qa-runner.js";
import { registerStudioTools } from "../src/tool-registration.js";
import { createToolSurfaceManager } from "../src/tool-surfaces.js";
import type { ModelInfoLike } from "../src/variants.js";
import { WorkerWatchdog } from "../src/worker-watchdog.js";
import { makeHostMock } from "./host-mock.js";

vi.mock("../src/qa/qa-runner.js", async (original) => {
  const actual = await original<typeof import("../src/qa/qa-runner.js")>();
  return { ...actual, runQaCheck: vi.fn(actual.runQaCheck) };
});
vi.mock("../src/tool-surfaces.js", async (original) => {
  const actual = await original<typeof import("../src/tool-surfaces.js")>();
  return { ...actual, createToolSurfaceManager: vi.fn(actual.createToolSurfaceManager) };
});

const tempDirs: string[] = [];
afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "oc-studio-settings-"));
  tempDirs.push(dir);
  return dir;
}

function load(global: Record<string, unknown>, userGlobal?: Record<string, unknown>) {
  const userConfigDir = tempDir();
  if (userGlobal) writeFileSync(join(userConfigDir, "oc-studio.json"), JSON.stringify({ global: userGlobal }));
  const workspaceDir = tempDir();
  return loadConfig({ workspaceDir, packageRoot: workspaceDir, userConfigDir, pluginOptions: { global } });
}

const SECTIONS = [
  ["watchdog", "maxInterruptAttempts", 3, 1, 5],
  ["watchdog", "maxAlternationRepeats", 3, 2, 10],
  ["hardware", "maxHeavyConcurrentJobs", 4, 1, 8],
  ["hardware", "whisperThreads", 6, 1, 32],
  ["hardware", "hyperframesConcurrency", 3, 1, 8],
  ["toolSurfaces", "launchTimeoutMs", 20_000, 3_000, 120_000],
  ["toolSurfaces", "listTimeoutMs", 9_000, 1_000, 60_000],
  ["toolSurfaces", "maxManagedClipProcesses", 2, 1, 8],
  ["qa", "totalTimeoutMs", 90_000, 30_000, 3_600_000],
  ["fallback", "rateLimitCooldownMs", 90_000, 60_000, 900_000],
  ["fallback", "transientCooldownMs", 45_000, 30_000, 600_000],
  ["fallback", "deprecatedCooldownMs", 90_000, 60_000, 86_400_000],
] as const;

const valueOf = (config: OcStudioConfig, section: string, key: string): unknown =>
  (config.global as unknown as Record<string, Record<string, unknown> | undefined>)[section]?.[key];

describe("optional global settings", () => {
  it("leaves the new sections unset by default", () => {
    const { config, warnings } = load({});
    expect(warnings).toEqual([]);
    for (const key of ["hardware", "toolSurfaces", "qa", "fallback"] as const) {
      expect(config.global[key]).toBeUndefined();
    }
    expect(config.global.watchdog).toMatchObject({ maxInterruptAttempts: 2, maxAlternationRepeats: 5 });
  });

  it.each(SECTIONS)("accepts and clamps %s.%s", (section, key, valid, min, max) => {
    const accepted = load({ [section]: { [key]: valid } });
    expect(valueOf(accepted.config, section, key)).toBe(valid);
    expect(accepted.warnings).toEqual([]);
    for (const [input, expected] of [[min - 1, min], [max + 1, max]] as const) {
      const clamped = load({ [section]: { [key]: input } });
      expect(valueOf(clamped.config, section, key)).toBe(expected);
      expect(clamped.warnings.join("\n")).toContain(`${section}.${key}`);
    }
  });

  it.each(SECTIONS)("warns about an invalid %s.%s and keeps the earlier value", (section, key, valid) => {
    const defaulted = load({ [section]: { [key]: "fast" } });
    expect(valueOf(defaulted.config, section, key)).toBe(
      section === "watchdog" ? resolveWatchdogConfig()[key as keyof WatchdogConfig] : undefined,
    );
    expect(defaulted.warnings.join("\n")).toContain(key);
    const layered = load({ [section]: { [key]: null } }, { [section]: { [key]: valid } });
    expect(valueOf(layered.config, section, key)).toBe(valid);
    expect(layered.warnings).toHaveLength(1);
  });

  it.each(["toolSurfaces", "qa", "fallback"])("warns about a non-object %s section", (section) => {
    const { config, warnings } = load({ [section]: 5 });
    expect(config.global[section as "qa"]).toBeUndefined();
    expect(warnings.join("\n")).toContain(section);
  });

  it("merges layers per field and reads a flat config", () => {
    const { config } = load({ qa: {}, fallback: { transientCooldownMs: 40_000 } }, {
      qa: { totalTimeoutMs: 60_000 },
      fallback: { rateLimitCooldownMs: 70_000 },
    });
    expect(config.global.qa).toEqual({ totalTimeoutMs: 60_000 });
    expect(config.global.fallback).toEqual({ rateLimitCooldownMs: 70_000, transientCooldownMs: 40_000 });
    const workspaceDir = tempDir();
    const flat = loadConfig({
      workspaceDir,
      packageRoot: workspaceDir,
      userConfigDir: tempDir(),
      pluginOptions: { qa: { totalTimeoutMs: 45_000 } },
    });
    expect(flat.config.global.qa).toEqual({ totalTimeoutMs: 45_000 });
  });
});

async function stalledWorker(config: Partial<WatchdogConfig>) {
  const clock = { now: 1_000_000 };
  const prompts: string[] = [];
  const interrupts: string[] = [];
  const watchdog = new WorkerWatchdog({
    ctx: {
      session: {
        get: async () => ({ parentID: "root", agent: "copywriter" }),
        prompt: async ({ text }) => void prompts.push(text),
        interrupt: async ({ sessionID }) => {
          interrupts.push(sessionID);
          throw new Error("host refused");
        },
      },
    },
    config: { checkIntervalMs: 120_000, ...config },
    now: () => clock.now,
  });
  const emit = (type: string, data: Record<string, unknown> = {}) =>
    watchdog.handleEvent({ type, data: { sessionID: "child", ...data } });
  await emit("session.created", { parentID: "root", agent: "copywriter" });
  await emit("session.execution.started");
  const advance = async (ms: number) => {
    clock.now += ms;
    watchdog.check();
    for (let index = 0; index < 12; index += 1) await Promise.resolve();
  };
  return { watchdog, emit, advance, prompts, interrupts };
}

describe("watchdog limits at runtime", () => {
  it.each([
    [1, 1],
    [4, 4],
  ])("tries to interrupt %s time(s)", async (maxInterruptAttempts, expected) => {
    const env = await stalledWorker({ maxInterruptAttempts });
    await env.advance(90_000);
    for (let index = 0; index < 8; index += 1) await env.advance(60_000);
    expect(env.interrupts).toHaveLength(expected);
    env.watchdog.dispose();
  });

  it.each([
    [{ maxAlternationRepeats: 2 }, 4],
    [{ maxIdenticalToolCalls: 8, maxAlternationRepeats: 8 }, 16],
  ])("steers an alternating cycle with %o after %s calls", async (config, calls) => {
    const env = await stalledWorker(config);
    for (let index = 0; index < calls; index += 1) {
      expect(env.prompts).toEqual([]);
      const tool = index % 2 === 0 ? "read" : "grep";
      const data = { id: `call-${index}`, tool, input: { tool } };
      await env.emit("session.tool.called", data);
      await env.emit("session.tool.success", data);
    }
    expect(env.prompts).toHaveLength(1);
    expect(env.prompts[0]).toContain("alternating");
    env.watchdog.dispose();
  });
});

describe("hardware overrides at runtime", () => {
  const facts: HardwareFacts = {
    platform: "linux",
    cpuModel: "CPU",
    threads: 12,
    totalMemMiB: 15_974,
    gpus: [{ name: "GPU", vendor: "nvidia", vramMiB: 4_096 }],
    encoders: [],
    warnings: [],
  };

  it("keeps the derived recommendations unless overridden", () => {
    expect(buildHardwareReport(facts).recommendations).toMatchObject({
      maxHeavyConcurrentJobs: 1,
      whisperThreads: 4,
      hyperframesConcurrency: 1,
    });
    const overrides = { maxHeavyConcurrentJobs: 5, whisperThreads: 20, hyperframesConcurrency: 7 };
    expect(buildHardwareReport(facts, overrides).recommendations).toMatchObject(overrides);
  });
});

describe("tool surface settings at runtime", () => {
  it("passes the configured limits from plugin setup", async () => {
    const host = makeHostMock(tempDirs);
    const toolSurfaces = { launchTimeoutMs: 20_000, listTimeoutMs: 9_000, maxManagedClipProcesses: 2 };
    (host.ctx as unknown as { options: unknown }).options = { global: { toolSurfaces } };
    const cleanup = await plugin.setup(host.ctx);
    expect(vi.mocked(createToolSurfaceManager).mock.lastCall?.[0]).toMatchObject({
      launchTimeoutMs: 20_000,
      commandTimeoutMs: 9_000,
      maxManagedClipProcesses: 2,
    });
    await (cleanup as () => Promise<void>)();
  });

  it("enforces the configured clip process limit", async () => {
    const workspaceDir = tempDir();
    for (const name of ["a", "b"]) mkdirSync(join(workspaceDir, "projects", name), { recursive: true });
    let release = (): void => undefined;
    const detected = new Promise<undefined>((resolve) => {
      release = () => resolve(undefined);
    });
    const manager = createToolSurfaceManager({
      workspaceDir,
      maxManagedClipProcesses: 1,
      findOnPath: () => detected,
      spawn: () => new EventEmitter() as never,
      env: { PATH: "" },
    });
    const call = { sessionID: "s1", toolId: "makemyclip", workspaceDir } as const;
    const first = manager.launch({ ...call, project: "a" });
    expect(await manager.launch({ ...call, project: "b" })).toEqual({
      ok: false,
      error: "Maximum of 1 managed tool processes reached.",
    });
    release();
    await first;
    await manager.dispose();
  });
});

describe("QA timeout at runtime", () => {
  it("reads the current total timeout on every call", async () => {
    const workspaceDir = tempDir();
    const hero = "projects/p1/exports/hero.svg";
    mkdirSync(join(workspaceDir, "projects/p1/exports"), { recursive: true });
    writeFileSync(join(workspaceDir, hero), "<svg/>");
    let config = createDefaultConfig();
    const tools = new Map<string, { execute: (input: unknown) => Promise<unknown> }>();
    registerStudioTools(
      { add: (tool: { name: string }) => void tools.set(tool.name, tool as never) },
      { workspaceDir, packageRoot: workspaceDir, ctx: {}, config, getConfig: () => config, listModels: () => [], seatSummary: "" },
    );
    const run = () => tools.get("oc_qa_check")!.execute({ files: [hero] });
    await run();
    expect(vi.mocked(runQaCheck).mock.lastCall?.[1]).not.toHaveProperty("totalTimeoutMs");
    config = { ...config, global: { ...config.global, qa: { totalTimeoutMs: 45_000 } } };
    await run();
    expect(vi.mocked(runQaCheck).mock.lastCall?.[1]).toMatchObject({ totalTimeoutMs: 45_000 });
  });
});

const model = (id: string): ModelInfoLike => ({ providerID: "go", id, variants: [] });
const CATALOG = [model("primary"), model("backup")];

function fallbackConfig(fallback?: OcStudioConfig["global"]["fallback"]): OcStudioConfig {
  const config = createDefaultConfig();
  config.roles.copywriter = { model: "go/primary", fallback: { model: "go/backup" } };
  if (fallback) config.global.fallback = fallback;
  return config;
}

function clockedStore() {
  const clock = { now: 0 };
  const cooldowns = new ModelCooldownStore(() => clock.now);
  const expectCooldown = (ms: number) => {
    clock.now = ms - 1;
    expect(cooldowns.isCooling("go/primary")).toBe(true);
    clock.now = ms;
    expect(cooldowns.isCooling("go/primary")).toBe(false);
    clock.now = 0;
  };
  return { cooldowns, expectCooldown };
}

describe("fallback cooldowns at runtime", () => {
  const config = { rateLimitCooldownMs: 90_000, transientCooldownMs: 45_000, deprecatedCooldownMs: 70_000 };

  it.each([
    ["rate-limit", 1, undefined, 90_000],
    ["rate-limit", 1, 3 * 60_000, 3 * 60_000],
    ["transient", 2, undefined, 45_000],
    ["model-deprecated", 1, undefined, 70_000],
  ] as const)("uses the configured %s duration", (failureClass, attempt, retryAfterMs, expected) => {
    expect(cooldownDurationFor(failureClass, { attempt, retryAfterMs, config })).toBe(expected);
  });

  it("reads the live config in the retry hook", async () => {
    let current = fallbackConfig({ rateLimitCooldownMs: 90_000 });
    const { cooldowns, expectCooldown } = clockedStore();
    let retry: (event: unknown) => Promise<void> = async () => undefined;
    await registerModelFallbackHooks(
      {
        hook: async (name: string, callback: (event: unknown) => Promise<void>) => {
          if (name === "retry") retry = callback;
          return { dispose: () => undefined };
        },
      } as never,
      { getConfig: () => current, effortState: new EffortStateManager(), cooldowns, getModelCatalog: async () => CATALOG },
      [],
    );
    const event = () => ({
      agent: "copywriter",
      model: { providerID: "go", id: "primary" },
      error: { type: "provider.rate-limit", message: "429", status: 429 },
      attempt: 1,
      decision: {},
    });
    await retry(event());
    expectCooldown(90_000);
    current = fallbackConfig({ rateLimitCooldownMs: 120_000 });
    await retry(event());
    expectCooldown(120_000);
  });

  it("uses the configured duration after a failed delegation", async () => {
    const { cooldowns, expectCooldown } = clockedStore();
    const options = {
      ctx: {},
      config: fallbackConfig(),
      getConfig: () => fallbackConfig({ deprecatedCooldownMs: 70_000 }),
      effortState: new EffortStateManager(),
      cooldowns,
      getModelCatalog: async () => CATALOG,
    };
    const event = {
      tool: "oc_delegate",
      sessionID: "s1",
      agent: "creative-director",
      callID: "c1",
      input: { agent: "copywriter", description: "d", prompt: "p" },
    };
    await createBeforeExecuteHook(options)(event);
    await createAfterExecuteHook(options)({
      ...event,
      status: "error",
      error: { status: 410, type: "provider.invalid-request", message: "ModelDeprecated" },
    });
    expectCooldown(70_000);
  });
});
