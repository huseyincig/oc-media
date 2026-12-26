import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { applyEffortMode } from "../src/commands.js";
import { createDefaultConfig } from "../src/config.js";
import type { OcStudioConfig, RoleConfig } from "../src/config.js";
import { createAfterExecuteHook, createBeforeExecuteHook } from "../src/delegation.js";
import type { BeforeExecuteEventLike } from "../src/delegation.js";
import { delegatedEffortOf, trackDelegatedWorker } from "../src/delegation-workers.js";
import { EffortStateManager } from "../src/effort-state.js";
import plugin from "../src/index.js";
import {
  MAX_MODEL_COOLDOWNS,
  ModelCooldownStore,
  cooldownDurationFor,
  hasExactCatalogModel,
  selectRoleModel,
  variantsMapForModel,
} from "../src/model-fallback.js";
import { registerModelFallbackHooks } from "../src/model-fallback-hooks.js";
import { resolveDirectorVariant } from "../src/server-state.js";
import type { ModelInfoLike } from "../src/variants.js";
import { WorkerWatchdog } from "../src/worker-watchdog.js";
import { makeHostMock } from "./host-mock.js";

const tempDirs: string[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const model = (providerID: string, id: string, variants: string[]): ModelInfoLike => ({
  providerID,
  id,
  variants: variants.map((variant) => ({ id: variant })),
});
const PRIMARY = model("go", "primary", ["low", "medium", "high"]);
const BACKUP = model("go", "backup", ["off", "on"]);
const OTHER = model("other", "backup", ["none", "high"]);
const CATALOG = [PRIMARY, BACKUP, OTHER];

function role(fallback = "go/backup", overrides: Partial<RoleConfig> = {}): RoleConfig {
  return {
    model: "go/primary",
    defaultEffort: "balanced",
    variantsByEffort: { low: "low", balanced: "high", deep: "high" },
    fallback: { model: fallback },
    ...overrides,
  };
}

function configWith(roleConfig: RoleConfig = role()): OcStudioConfig {
  const config = createDefaultConfig();
  config.roles.copywriter = roleConfig;
  return config;
}

describe("ModelCooldownStore", () => {
  it("expires lazily, ignores case and never extends an active cooldown", () => {
    let now = 1_000;
    const store = new ModelCooldownStore(() => now);
    store.mark("Go/Primary", 100);
    store.mark("go/primary", 10_000);
    expect(store.isCooling("go/PRIMARY")).toBe(true);
    now = 1_100;
    expect(store.isCooling("go/primary")).toBe(false);
    store.mark("go/primary", 100);
    expect(store.isCooling("go/primary")).toBe(true);
  });

  it("holds at most the bounded number of models", () => {
    const store = new ModelCooldownStore(() => 0);
    for (let index = 0; index <= MAX_MODEL_COOLDOWNS; index += 1) store.mark(`p/m${index}`, 100);
    expect(MAX_MODEL_COOLDOWNS).toBe(16);
    expect(store.isCooling("p/m0")).toBe(false);
    expect(store.isCooling("p/m1")).toBe(true);
    expect(store.isCooling(`p/m${MAX_MODEL_COOLDOWNS}`)).toBe(true);
  });
});

describe("cooldownDurationFor", () => {
  const minute = 60_000;
  it.each([
    ["rate-limit", 1, undefined, 5 * minute],
    ["rate-limit", 1, 5, minute],
    ["rate-limit", 1, 99 * minute, 15 * minute],
    ["rate-limit", 1, 3 * minute, 3 * minute],
    ["transient", 1, undefined, undefined],
    ["transient", 2, undefined, 2 * minute],
    ["model-deprecated", 1, undefined, 60 * minute],
  ] as const)("%s attempt %s retryAfter %s", (failureClass, attempt, retryAfterMs, expected) => {
    expect(cooldownDurationFor(failureClass, { attempt, retryAfterMs })).toBe(expected);
  });

  it.each(["quota", "payment", "account-disabled", "auth", "cancelled", "task"] as const)(
    "never falls back on %s",
    (failureClass) => {
      expect(cooldownDurationFor(failureClass, { attempt: 5, retryAfterMs: 1 })).toBeUndefined();
    },
  );
});

describe("selectRoleModel", () => {
  const cooling = (...keys: string[]) => {
    const store = new ModelCooldownStore();
    for (const key of keys) store.mark(key, 60_000);
    return store;
  };
  const backupRole = role("go/backup", { fallback: { model: "go/backup", variantsByEffort: { low: "off" } } });

  it("requires an exact provider and id match", () => {
    expect(hasExactCatalogModel(CATALOG, "GO", "backup")).toBe(true);
    expect(hasExactCatalogModel(CATALOG, "go", "Backup")).toBe(false);
    expect(hasExactCatalogModel(CATALOG, "missing", "primary")).toBe(false);
    expect(hasExactCatalogModel(CATALOG, "", "primary")).toBe(false);
  });

  it("keeps the primary and its map while it is healthy", () => {
    expect(selectRoleModel(backupRole, CATALOG, cooling())).toEqual({
      base: { providerID: "go", modelID: "primary" },
      variantsByEffort: backupRole.variantsByEffort,
      usedFallback: false,
    });
  });

  it.each([
    ["a missing primary", [BACKUP], cooling()],
    ["a cooling primary", CATALOG, cooling("go/primary")],
  ])("uses the fallback and only its own map for %s", (_name, catalog, store) => {
    expect(selectRoleModel(backupRole, catalog, store)).toEqual({
      base: { providerID: "go", modelID: "backup" },
      variantsByEffort: { low: "off" },
      usedFallback: true,
    });
    expect(selectRoleModel(role(), catalog, store)?.variantsByEffort).toBeUndefined();
  });

  it.each([
    ["both are cooling", CATALOG, cooling("go/primary", "go/backup"), backupRole],
    ["the catalog is empty", [], cooling("go/primary"), backupRole],
    ["the fallback exists under another provider only", [PRIMARY, OTHER], cooling("go/primary"), backupRole],
    ["no fallback is configured", CATALOG, cooling("go/primary"), role("go/backup", { fallback: null })],
  ])("stays on the primary when %s", (_name, catalog, store, roleConfig) => {
    expect(selectRoleModel(roleConfig, catalog, store)?.usedFallback).toBe(false);
  });

  it("returns nothing for a role without a model", () => {
    expect(selectRoleModel(role("go/backup", { model: null }), CATALOG)).toBeUndefined();
    expect(selectRoleModel(undefined, CATALOG)).toBeUndefined();
  });

  it("picks the variant map that belongs to the active model", () => {
    const at = (providerID: string, modelID: string) => variantsMapForModel(backupRole, { providerID, modelID });
    expect(at("go", "backup")).toEqual({ low: "off" });
    expect(at("go", "primary")).toBe(backupRole.variantsByEffort);
    expect(at("x", "unrelated")).toBe(backupRole.variantsByEffort);
    expect(variantsMapForModel(role(), { providerID: "go", modelID: "backup" })).toBeUndefined();
  });
});

type Hook = (event: Record<string, unknown>) => Promise<void>;

async function hooks(options: { config?: OcStudioConfig; catalog?: ModelInfoLike[]; rejectResolve?: boolean } = {}) {
  const registered = new Map<string, Hook>();
  const handles: Array<{ dispose(): Promise<void> | void }> = [];
  const cooldowns = new ModelCooldownStore();
  const effortState = new EffortStateManager();
  const session = {
    hook: async (name: string, callback: Hook) => {
      if (options.rejectResolve && name === "experimental.model.resolve") throw new Error("unknown hook");
      registered.set(name, callback);
      return { dispose: () => undefined };
    },
  };
  const config = options.config ?? configWith();
  await registerModelFallbackHooks(
    session as never,
    { getConfig: () => config, effortState, cooldowns, getModelCatalog: async () => options.catalog ?? CATALOG },
    handles,
  );
  const retry = async (overrides: Record<string, unknown> = {}) => {
    const event = {
      sessionID: "child",
      agent: "copywriter",
      model: { providerID: "go", id: "primary" },
      error: { type: "provider.rate-limit", message: "429", status: 429 },
      attempt: 1,
      decision: { retry: true, delay: 9_000 } as unknown,
      ...overrides,
    };
    await registered.get("retry")!(event);
    return event;
  };
  const resolve = async (overrides: Record<string, unknown> = {}) => {
    const event = {
      sessionID: "child",
      agent: "copywriter",
      kind: "primary",
      model: { providerID: "go", id: "primary" } as { providerID: string; id: string; variant?: string },
      ...overrides,
    };
    await registered.get("experimental.model.resolve")?.(event);
    return event;
  };
  return { registered, handles, cooldowns, effortState, retry, resolve };
}

describe("retry hook", () => {
  it("cools the primary and retries at once on a same-provider fallback", async () => {
    const { retry, cooldowns } = await hooks();
    expect((await retry()).decision).toEqual({ retry: true, delay: 0 });
    expect(cooldowns.isCooling("go/primary")).toBe(true);
  });

  it.each([
    ["a cross-provider fallback", { config: configWith(role("other/backup")) }, {}],
    ["a later attempt", {}, { attempt: 3 }],
    ["a missing fallback", { catalog: [PRIMARY] }, {}],
  ])("leaves the host decision for %s", async (_name, options, event) => {
    const { retry } = await hooks(options);
    expect((await retry(event)).decision).toEqual({ retry: true, delay: 9_000 });
  });

  it.each([
    ["quota", { error: { type: "provider.quota", message: "quota" } }],
    ["auth", { error: { type: "provider.auth", message: "no", status: 401 } }],
    ["a first transient error", { error: { type: "provider.transport", message: "reset" } }],
    ["the fallback model failing", { model: { providerID: "go", id: "backup" } }],
    ["an unrelated role", { agent: "build" }],
  ])("ignores %s", async (_name, event) => {
    const { retry, cooldowns } = await hooks();
    expect((await retry(event)).decision).toEqual({ retry: true, delay: 9_000 });
    expect(cooldowns.isCooling("go/primary")).toBe(false);
    expect(cooldowns.isCooling("go/backup")).toBe(false);
  });
});

describe("experimental.model.resolve hook", () => {
  it("applies the explicit balanced mapping by default, without a ladder", async () => {
    const { resolve } = await hooks();
    expect((await resolve()).model).toMatchObject({ providerID: "go", id: "primary", variant: "high" });
    const bare = await hooks({ config: configWith(role("go/backup", { variantsByEffort: undefined })) });
    expect((await bare.resolve()).model).toEqual({ providerID: "go", id: "primary" });
  });

  it("keeps a selected variant and leaves auxiliary requests and other models alone", async () => {
    const { resolve } = await hooks();
    const selected = { providerID: "go", id: "primary", variant: "low" };
    expect((await resolve({ model: selected })).model).toBe(selected);
    expect((await resolve({ kind: "title" })).model).toEqual({ providerID: "go", id: "primary" });
    expect((await resolve({ model: { providerID: "go", id: "else" } })).model).toEqual({
      providerID: "go",
      id: "else",
    });
  });

  it("serves a cooling primary with the fallback's own adaptive variant", async () => {
    const { resolve, cooldowns } = await hooks();
    cooldowns.mark("go/primary", 60_000);
    expect((await resolve()).model).toMatchObject({ providerID: "go", id: "backup", variant: "on" });
  });

  it("lets a session lock beat a variant pinned on the fallback", async () => {
    const pinned = async (setup: (state: EffortStateManager) => void) => {
      const env = await hooks({ config: configWith(role("go/backup#high")) });
      env.cooldowns.mark("go/primary", 60_000);
      setup(env.effortState);
      return (await env.resolve()).model.variant;
    };
    expect(await pinned(() => undefined)).toBe("high");
    expect(await pinned((state) => state.setEffortSync("child", "low"))).toBe("off");
    // `/oc-low` runs in the director session that launched the child.
    expect(
      await pinned((state) => {
        state.setEffortSync("root", "low");
        trackDelegatedWorker(state, { sessionID: "root", input: {} }, "copywriter", "child", { effort: "low" });
      }),
    ).toBe("off");
  });

  it("does not emit an unsafe variant pinned on the fallback", async () => {
    const env = await hooks({ config: configWith(role("go/backup#o;n")) });
    env.cooldowns.mark("go/primary", 60_000);
    expect((await env.resolve()).model).toMatchObject({ id: "backup", variant: "on" });
  });

  it("never crosses providers", async () => {
    const { resolve, cooldowns } = await hooks({ config: configWith(role("other/backup")) });
    cooldowns.mark("go/primary", 60_000);
    expect((await resolve()).model).toMatchObject({ providerID: "go", id: "primary" });
  });

  it("takes the tier from the session lock, delegated effort, variant, then role default", async () => {
    const variantOf = async (setup: (state: EffortStateManager) => void, variant?: string) => {
      const env = await hooks();
      env.cooldowns.mark("go/primary", 60_000);
      setup(env.effortState);
      return (await env.resolve({ model: { providerID: "go", id: "primary", variant } })).model.variant;
    };
    const delegated = (effort: string) => (state: EffortStateManager) => {
      trackDelegatedWorker(state, { sessionID: "root", input: {} }, "copywriter", "child", { effort });
    };
    expect(await variantOf((state) => state.setEffortSync("child", "low"), "high")).toBe("off");
    expect(await variantOf(delegated("low"), "high")).toBe("off");
    expect(await variantOf(() => undefined, "low")).toBe("off");
    // `high` maps to two tiers, so it does not identify one.
    expect(await variantOf(() => undefined, "high")).toBe("on");
  });

  it("reads delegated effort from the tracked child only", () => {
    const state = new EffortStateManager();
    trackDelegatedWorker(state, { sessionID: "root", input: {} }, "copywriter", "child", { effort: "deep" });
    expect(delegatedEffortOf(state, "child")).toBe("deep");
    expect(delegatedEffortOf(state, "other")).toBeUndefined();
  });

  it("keeps the retry hook and never forces a retry when the host rejects it", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { registered, handles, retry, cooldowns } = await hooks({ rejectResolve: true });
    expect([...registered.keys()]).toEqual(["retry"]);
    expect(handles).toHaveLength(1);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("experimental.model.resolve"));
    expect((await retry()).decision).toEqual({ retry: true, delay: 9_000 });
    expect(cooldowns.isCooling("go/primary")).toBe(true);
  });
});

describe("delegation with a fallback", () => {
  function delegation(options: { config?: OcStudioConfig; catalog?: ModelInfoLike[]; mode?: string } = {}) {
    const effortState = new EffortStateManager();
    if (options.mode) effortState.setEffortSync("s1", options.mode as never);
    const cooldowns = new ModelCooldownStore();
    const shared = {
      ctx: {},
      config: options.config ?? configWith(),
      effortState,
      cooldowns,
      getModelCatalog: async () => options.catalog ?? CATALOG,
    };
    return {
      cooldowns,
      before: createBeforeExecuteHook(shared),
      after: createAfterExecuteHook(shared),
    };
  }
  const call = (tool = "oc_delegate", extra: Record<string, unknown> = {}): BeforeExecuteEventLike => ({
    tool,
    sessionID: "s1",
    agent: "creative-director",
    callID: "c1",
    input: { agent: "copywriter", description: "d", prompt: "p", ...extra },
  });
  const modelOf = (event: BeforeExecuteEventLike) => (event.input as { model?: string }).model;

  it("routes oc_delegate to the fallback with the fallback's variants", async () => {
    const env = delegation({ catalog: [BACKUP] });
    const event = call("oc_delegate", { effort: "low" });
    await env.before(event);
    expect(modelOf(event)).toBe("go/backup#off");
  });

  it("keeps a variant pinned on the fallback", async () => {
    const env = delegation({ catalog: [OTHER], config: configWith(role("other/backup#none")) });
    const event = call();
    await env.before(event);
    expect(modelOf(event)).toBe("other/backup#none");
  });

  it.each(["hi\ngh", "hi\u202Egh", "hi gh", "hi;gh", "hi\u0000gh"])(
    "replaces the unsafe pinned variant %j with the tier variant",
    async (variant) => {
      const env = delegation({ config: configWith(role("go/backup", { model: `go/primary#${variant}` })) });
      const event = call();
      await env.before(event);
      expect(modelOf(event)).toBe("go/primary#high");
    },
  );

  it("uses the fallback for a locked direct subagent call", async () => {
    const env = delegation({ mode: "low" });
    env.cooldowns.mark("go/primary", 60_000);
    const event = call("subagent");
    await env.before(event);
    expect(modelOf(event)).toBe("go/backup#off");
  });

  it.each([
    ["rate-limit", { status: 429, message: "Too Many Requests" }, true],
    ["model-deprecated", { status: 410, type: "provider.invalid-request", message: "ModelDeprecated" }, true],
    ["auth", { status: 401 }, false],
    ["transient", { status: 503 }, false],
  ])("cools the primary after a failed delegation: %s", async (_name, error, expected) => {
    const env = delegation();
    const event = call();
    await env.before(event);
    await env.after({ ...event, status: "error", error });
    expect(env.cooldowns.isCooling("go/primary")).toBe(expected);
    const next = call();
    await env.before(next);
    expect(modelOf(next)).toBe(expected ? "go/backup#on" : "go/primary#high");
  });

  it("does not cool the primary when the failed call ran another model", async () => {
    const env = delegation({ catalog: [BACKUP] });
    const event = call();
    await env.before(event);
    await env.after({ ...event, status: "error", error: { status: 429 } });
    expect(env.cooldowns.isCooling("go/primary")).toBe(false);
  });
});

describe("session model switching", () => {
  const config = () => {
    const next = createDefaultConfig();
    next.roles["creative-director"] = {
      ...next.roles["creative-director"],
      model: "go/primary",
      variantsByEffort: { balanced: "high" },
      fallback: { model: "go/backup", variantsByEffort: { balanced: "off" } },
    };
    return next;
  };

  it("uses the fallback map when the session runs the fallback", async () => {
    const switched: unknown[] = [];
    const result = await applyEffortMode(
      {
        ctx: {
          session: {
            get: async () => ({ model: { providerID: "go", id: "backup" } }),
            switchModel: async (input) => void switched.push(input),
          },
        },
        config: config(),
        effortState: new EffortStateManager(),
        getModelCatalog: async () => CATALOG,
      },
      "s-fallback",
      "balanced",
    );
    expect(result.appliedModel).toBe("go/backup#off");
  });

  it("reports the director's toggle variant", async () => {
    const next = config();
    next.roles["creative-director"]!.model = "go/backup";
    next.roles["creative-director"]!.fallback = null;
    next.roles["creative-director"]!.variantsByEffort = undefined;
    const variant = await resolveDirectorVariant(
      {} as never,
      next,
      new EffortStateManager(),
      async () => CATALOG,
      "s1",
    );
    expect(variant).toBe("on");
  });
});

describe("watchdog served model", () => {
  it("publishes the model and variant the step actually ran on", async () => {
    const effortState = new EffortStateManager();
    const watchdog = new WorkerWatchdog({ ctx: {}, effortState });
    trackDelegatedWorker(effortState, { sessionID: "root", input: {} }, "copywriter", undefined, {
      model: "go/primary",
      variant: "high",
    });
    const send = (type: string, data: Record<string, unknown>) => watchdog.handleEvent({ type, data });
    await send("session.created", { sessionID: "child", parentID: "root", agent: "copywriter" });
    await send("session.step.started", { sessionID: "child", model: { providerID: "go", id: "backup", variant: "on" } });
    expect(effortState.getWorkerDetails("root")[0]).toMatchObject({ model: "go/backup", variant: "on" });
    await send("session.step.started", { sessionID: "child", model: { providerID: "go", id: "primary" } });
    const detail = effortState.getWorkerDetails("root")[0]!;
    expect(detail.model).toBe("go/primary");
    expect(detail.variant).toBeUndefined();
    watchdog.dispose();
  });

  it("strips control, bidi, space and semicolon characters and caps each served segment", async () => {
    const effortState = new EffortStateManager();
    const watchdog = new WorkerWatchdog({ ctx: {}, effortState });
    trackDelegatedWorker(effortState, { sessionID: "root", input: {} }, "copywriter", undefined, {});
    const send = (type: string, data: Record<string, unknown>) => watchdog.handleEvent({ type, data });
    await send("session.created", { sessionID: "child", parentID: "root", agent: "copywriter" });
    await send("session.step.started", {
      sessionID: "child",
      model: { providerID: "g\u202Eo\n", id: `back up;\u0000${"x".repeat(200)}`, variant: `o\u200Bn;${"y".repeat(200)}` },
    });
    const detail = effortState.getWorkerDetails("root")[0]!;
    expect(detail.model).toBe(`go/backup${"x".repeat(74)}`);
    expect(detail.variant).toBe(`on${"y".repeat(78)}`);
    watchdog.dispose();
  });
});

describe("background worker failure", () => {
  const deprecated = { status: 410, type: "provider.invalid-request", message: "ModelDeprecated" };

  /** Launches a background copywriter, fails its child and returns the model of the next delegation. */
  async function nextModelAfter(error: unknown, ran: { created?: string; served?: string }) {
    const host = makeHostMock(tempDirs);
    mkdirSync(join(host.workspaceDir, ".opencode"));
    writeFileSync(
      join(host.workspaceDir, ".opencode", "oc-studio.json"),
      JSON.stringify({ roles: { copywriter: role() } }),
    );
    const queue: unknown[] = [];
    let wake = () => {};
    Object.assign(host.ctx.model, { list: async () => CATALOG });
    Object.assign(host.ctx.event, {
      subscribe: ({ signal }: { signal: AbortSignal }) =>
        (async function* () {
          signal.addEventListener("abort", () => wake(), { once: true });
          while (!signal.aborted) {
            if (queue.length > 0) yield queue.shift();
            else await new Promise<void>((resolve) => (wake = resolve));
          }
        })(),
    });
    const cleanup = (await plugin.setup(host.ctx)) as () => Promise<void>;
    const delegate = async (callID: string) => {
      const event = {
        tool: "oc_delegate",
        sessionID: "root",
        agent: "creative-director",
        callID,
        input: { agent: "copywriter", description: "d", prompt: "p" } as Record<string, unknown>,
      };
      await host.toolHookCallbacks.get("execute.before")!(event);
      return event;
    };
    const launch = await delegate("c1");
    expect(launch.input.model).toBe("go/primary#high");
    await host.toolHookCallbacks.get("execute.after")!({
      ...launch,
      status: "completed",
      result: { status: "running", sessionID: "child" },
    });
    const providerModel = (id: string) => ({ providerID: "go", id });
    queue.push(
      {
        type: "session.created",
        data: {
          sessionID: "child",
          parentID: "root",
          agent: "copywriter",
          model: providerModel(ran.created ?? "primary"),
        },
      },
      { type: "session.execution.started", data: { sessionID: "child" } },
      ...(ran.served
        ? [{ type: "session.step.started", data: { sessionID: "child", model: providerModel(ran.served) } }]
        : []),
      { type: "session.execution.failed", data: { sessionID: "child", error } },
    );
    wake();
    await new Promise((resolve) => setTimeout(resolve, 20));
    const next = await delegate("c2");
    await cleanup();
    return next.input.model;
  }

  it.each([
    ["model-deprecated", deprecated],
    ["rate-limit", { status: 429, message: "Too Many Requests" }],
  ])("cools the primary after %s", async (_name, error) => {
    expect(await nextModelAfter(error, {})).toBe("go/backup#on");
  });

  it.each([
    ["the step was served by the fallback", deprecated, { served: "backup" }],
    ["the child was created on the fallback", deprecated, { created: "backup" }],
    ["the failure is transient", { status: 503 }, {}],
    ["the failure is auth", { status: 401 }, {}],
  ])("leaves the primary alone when %s", async (_name, error, ran) => {
    expect(await nextModelAfter(error, ran)).toBe("go/primary#high");
  });
});

describe("plugin wiring", () => {
  it("registers the fallback hooks and disposes them first", async () => {
    const host = makeHostMock(tempDirs);
    const cleanup = await plugin.setup(host.ctx);
    expect(host.hooks).toEqual([
      "session:context",
      "tool:execute.before",
      "tool:execute.after",
      "session:retry",
      "session:experimental.model.resolve",
    ]);
    await (cleanup as () => Promise<void>)();
    expect(host.disposed.slice(1, 3)).toEqual([
      "session.hook:experimental.model.resolve",
      "session.hook:retry",
    ]);
  });
});
