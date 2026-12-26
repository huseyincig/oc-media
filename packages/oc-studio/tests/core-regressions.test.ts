import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { applyEffortMode } from "../src/commands.js";
import { createDefaultConfig, DEFAULT_ASSET_DIRS, loadConfig } from "../src/config.js";
import type { OcStudioConfig } from "../src/config.js";
import {
  createAfterExecuteHook,
  createBeforeExecuteHook,
} from "../src/delegation.js";
import type {
  BeforeExecuteEventLike,
  DelegationContextLike,
  DelegationEffortStateLike,
} from "../src/delegation.js";
import { EffortStateManager } from "../src/effort-state.js";
import plugin from "../src/index.js";
import { OcStudioRpc } from "../src/rpc.js";
import type { ModelInfoLike } from "../src/variants.js";
import {
  escapesRelativePath,
  listWorkspaceAssets,
  resolveWorkspacePath,
} from "../src/workspace-assets.js";
import { makeHostMock } from "./host-mock.js";

const tempDirs: string[] = [];
afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

const CATALOG: ModelInfoLike[] = [
  {
    providerID: "openai",
    id: "gpt-test",
    modelID: "gpt-test",
    variants: ["low", "medium", "high", "xhigh"].map((id) => ({ id })),
  },
];

function makeConfig(): OcStudioConfig {
  const config = createDefaultConfig();
  config.roles.copywriter!.model = "openai/gpt-test";
  return config;
}

function makeDelegationCtx(): DelegationContextLike {
  return {
    agent: { get: async () => ({ data: { model: { providerID: "openai", id: "gpt-test" } } }) },
    session: { get: async () => ({ model: { providerID: "openai", id: "gpt-test" } }) },
  };
}

function delegateEvent(id: string, input: Record<string, unknown> = {}): BeforeExecuteEventLike {
  return {
    tool: "oc_delegate",
    sessionID: "s1",
    agent: "creative-director",
    id,
    input: { agent: "copywriter", description: "Write", prompt: "Write", ...input },
  };
}

describe("effort state generation and lifecycle", () => {
  it("prevents slow explicit-lock reads from overwriting newer writes or clearing", async () => {
    const gate = deferred<unknown>();
    const store = new Map<string, unknown>([["effort:s1", "low"]]);
    const storage = {
      get: async (key: string) =>
        key === "effort:s1" ? gate.promise : store.get(key),
      set: async (key: string, value: unknown) => {
        store.set(key, value);
      },
      remove: async (key: string) => {
        store.delete(key);
      },
    };
    const manager = new EffortStateManager(storage);
    const reading = manager.getExplicitEffort("s1");
    await manager.setEffort("s1", "deep");
    gate.resolve("low");
    await expect(reading).resolves.toBe("deep");
    expect(manager.getEffortSync("s1")).toBe("deep");

    const clearGate = deferred<unknown>();
    const store2 = new Map<string, unknown>([["effort:s2", "deep"]]);
    const storage2 = {
      get: async (key: string) =>
        key === "effort:s2" ? clearGate.promise : store2.get(key),
      set: async (key: string, value: unknown) => {
        store2.set(key, value);
      },
      remove: async (key: string) => {
        store2.delete(key);
      },
    };
    const cleared = new EffortStateManager(storage2);
    const staleRead = cleared.getExplicitEffort("s2");
    await cleared.clearSession("s2");
    clearGate.resolve("deep");
    await expect(staleRead).resolves.toBeUndefined();
    expect(cleared.getEffortSync("s2")).toBe("auto");
    expect(store2.has("effort:s2")).toBe(false);
  });

  it("keeps session locks on terminal execution events and clears on session.deleted", async () => {
    const host = makeHostMock(tempDirs);
    const queue: Array<{ type: string; data?: unknown }> = [];
    const waiters: Array<() => void> = [];
    const notify = (): void => {
      while (waiters.length > 0) waiters.shift()?.();
    };
    const eventCtx = host.ctx as unknown as {
      event: {
        subscribe: (options?: { signal?: AbortSignal }) => AsyncIterable<{
          type: string;
          data?: unknown;
        }>;
      };
    };
    eventCtx.event.subscribe = (options) => ({
      [Symbol.asyncIterator]: async function* () {
        while (!options?.signal?.aborted) {
          while (queue.length === 0 && !options?.signal?.aborted) {
            await new Promise<void>((resolve) => {
              waiters.push(resolve);
              options?.signal?.addEventListener("abort", () => resolve(), { once: true });
            });
          }
          while (queue.length > 0) yield queue.shift()!;
        }
      },
    });
    const cleanup = await plugin.setup(host.ctx);
    try {
      const handlers = host.rpcHandlers!;
      const setResult = await handlers.setEffort({ sessionID: "s1", mode: "deep" });
      expect(setResult).toMatchObject({
        effortMode: "deep",
        resolvedDirectorVariant: "xhigh",
      });
      await handlers.requestPreview({ sessionID: "s1", path: "assets/pic.png", mode: "studio" });

      const before = host.toolHookCallbacks.get("execute.before");
      const after = host.toolHookCallbacks.get("execute.after");
      expect(before).toBeTypeOf("function");
      expect(after).toBeTypeOf("function");
      await before!(delegateEvent("call-1"));
      let state = await handlers.getState({ sessionID: "s1" });
      expect(state.activeWorkers).toEqual(["copywriter:call-1"]);
      await after!({ tool: "subagent", sessionID: "s1", id: "call-1", status: "completed" });
      state = await handlers.getState({ sessionID: "s1" });
      expect(state.activeWorkers).toEqual([]);

      await before!(delegateEvent("call-2"));
      host.emitted.length = 0;
      queue.push({ type: "session.execution.succeeded", data: { sessionID: "s1" } });
      notify();
      const deadline = Date.now() + 2_000;
      while (!host.emitted.some(([name]) => name === "state.updated") && Date.now() < deadline) {
        await new Promise<void>((resolve) => setTimeout(resolve, 10));
      }
      state = await handlers.getState({ sessionID: "s1" });
      expect(state.effortMode).toBe("deep");
      expect(state.activeWorkers).toEqual([]);
      expect((state.recentPreviews as unknown[]).length).toBe(1);

      queue.push({ type: "session.deleted", data: { sessionID: "s1" } });
      notify();
      state = await handlers.getState({ sessionID: "s1" });
      while (
        (state.effortMode !== "auto" ||
          (state.recentPreviews as unknown[]).length > 0) &&
        Date.now() < deadline
      ) {
        await new Promise<void>((resolve) => setTimeout(resolve, 10));
        state = await handlers.getState({ sessionID: "s1" });
      }
      expect(state.effortMode).toBe("auto");
      expect(state.recentPreviews).toEqual([]);
      expect(state.activeWorkers).toEqual([]);
    } finally {
      await cleanup?.();
    }
  }, 20_000);

  it("includes resolvedDirectorVariant in the RPC schema and serializes effort writes", async () => {
    const outputSchema = OcStudioRpc.methods.setEffort.output as {
      properties?: Record<string, unknown>;
    };
    expect(outputSchema.properties).toHaveProperty("resolvedDirectorVariant");
    const listSchema = OcStudioRpc.methods.listAssets.input as unknown as {
      properties?: { kind?: { enum?: readonly string[] } };
    };
    expect(listSchema.properties?.kind?.enum).toContain("other");

    const events: string[] = [];
    const gate = deferred<void>();
    const effortState: DelegationEffortStateLike & {
      setEffort(sessionID: string, mode: string): Promise<void>;
    } = {
      setEffort: async (_sessionID, mode) => {
        events.push(`start:${mode}`);
        if (mode === "low") await gate.promise;
        events.push(`end:${mode}`);
      },
    };
    const options = {
      ctx: {
        session: {
          get: async () => ({ model: undefined }),
          switchModel: async () => undefined,
        },
      },
      config: createDefaultConfig(),
      effortState,
      getModelCatalog: async () => [],
    };
    const first = applyEffortMode(options, "s-race", "low");
    const second = applyEffortMode(options, "s-race", "deep");
    await new Promise<void>((resolve) => setTimeout(resolve, 5));
    expect(events).toEqual(["start:low"]);
    gate.resolve();
    const [firstResult, secondResult] = await Promise.all([first, second]);
    expect(events).toEqual(["start:low", "end:low", "start:deep", "end:deep"]);
    expect(firstResult.effortMode).toBe("low");
    expect(secondResult.effortMode).toBe("deep");
  });
});

describe("delegation authorization and worker tracking", () => {
  it("keys parallel same-role workers uniquely and removes only the finished call", async () => {
    const effortState = new EffortStateManager();
    effortState.setEffortSync("s1", "deep");
    const options = {
      ctx: makeDelegationCtx(),
      config: makeConfig(),
      effortState,
      getModelCatalog: async () => CATALOG,
    };
    const before = createBeforeExecuteHook(options);
    const after = createAfterExecuteHook(options);

    const first = delegateEvent("call-1");
    const second = delegateEvent("call-2");
    await before(first);
    await before(second);
    expect(effortState.getActiveWorkers("s1")).toEqual([
      "copywriter:call-1",
      "copywriter:call-2",
    ]);
    expect((first.input as { model?: string }).model).toBe("openai/gpt-test#xhigh");

    await after({ tool: "subagent", sessionID: "s1", id: "call-1", status: "error" });
    expect(effortState.getActiveWorkers("s1")).toEqual(["copywriter:call-2"]);
    await after({ tool: "oc_delegate", sessionID: "s1", id: "call-2", status: "completed" });
    expect(effortState.getActiveWorkers("s1")).toEqual([]);
  });

  it("keys and releases parallel same-role workers by childSessionID", async () => {
    const effortState = new EffortStateManager();
    effortState.setEffortSync("s1", "deep");
    const options = {
      ctx: makeDelegationCtx(),
      config: makeConfig(),
      effortState,
      getModelCatalog: async () => CATALOG,
    };
    const before = createBeforeExecuteHook(options);
    const after = createAfterExecuteHook(options);
    const first: BeforeExecuteEventLike = {
      tool: "subagent",
      sessionID: "s1",
      agent: "creative-director",
      input: { agent: "copywriter", description: "One", prompt: "One", sessionID: "child-1" },
    };
    const second: BeforeExecuteEventLike = {
      tool: "subagent",
      sessionID: "s1",
      agent: "creative-director",
      input: { agent: "copywriter", description: "Two", prompt: "Two", sessionID: "child-2" },
    };
    await before(first);
    await before(second);
    const active = effortState.getActiveWorkers("s1");
    expect(active).toHaveLength(2);
    expect(active.some((key) => key.includes("child-1"))).toBe(true);
    expect(active.some((key) => key.includes("child-2"))).toBe(true);
    await after({
      tool: "subagent",
      sessionID: "s1",
      input: { agent: "copywriter", sessionID: "child-2" },
    });
    const remaining = effortState.getActiveWorkers("s1");
    expect(remaining).toHaveLength(1);
    expect(remaining[0]).toContain("child-1");
    expect(remaining[0]).not.toContain("child-2");
  });

  it("rejects delegation hooks invoked by a non-director agent", async () => {
    const effortState = new EffortStateManager();
    effortState.setEffortSync("s1", "deep");
    const before = createBeforeExecuteHook({
      ctx: makeDelegationCtx(),
      config: makeConfig(),
      effortState,
      getModelCatalog: async () => CATALOG,
    });
    const event: BeforeExecuteEventLike = {
      tool: "oc_delegate",
      sessionID: "s1",
      agent: "copywriter",
      id: "call-x",
      input: { agent: "art-director", description: "d", prompt: "p" },
    };
    await expect(before(event)).rejects.toThrow(/director/i);
    expect(event.tool).toBe("oc_delegate");
    expect((event.input as { agent: string }).agent).toBe("art-director");
    expect(effortState.getActiveWorkers("s1")).toEqual([]);

    const direct: BeforeExecuteEventLike = {
      tool: "subagent",
      sessionID: "s1",
      agent: "copywriter",
      input: { agent: "copywriter", description: "d", prompt: "p" },
    };
    await expect(before(direct)).rejects.toThrow(/director/i);
  });

  it("leaves native subagent calls from non-studio agents untouched", async () => {
    const effortState = new EffortStateManager();
    effortState.setEffortSync("s1", "deep");
    const before = createBeforeExecuteHook({
      ctx: makeDelegationCtx(),
      config: makeConfig(),
      effortState,
      getModelCatalog: async () => CATALOG,
    });
    for (const agent of ["build", "general", "my-custom-agent"]) {
      const input = { agent: "copywriter", description: "d", prompt: "p" };
      const event: BeforeExecuteEventLike = { tool: "subagent", sessionID: "s1", agent, input: { ...input } };
      await before(event);
      expect(event.input).toEqual(input);
      await expect(before({ ...delegateEvent("x"), agent })).rejects.toThrow(/director/i);
    }
    expect(effortState.getActiveWorkers("s1")).toEqual([]);
  });

  it("keeps a pinned role variant unless the session effort is locked", async () => {
    const config = makeConfig();
    config.roles.copywriter!.model = "openai/gpt-test#high";
    const effortState = new EffortStateManager();
    const modelFor = async (catalog: ModelInfoLike[], input: Record<string, unknown> = {}) => {
      const before = createBeforeExecuteHook({
        ctx: makeDelegationCtx(),
        config,
        effortState,
        getModelCatalog: async () => catalog,
      });
      const event = delegateEvent("v", input);
      await before(event);
      return (event.input as { model?: string }).model;
    };
    expect(await modelFor(CATALOG)).toBe("openai/gpt-test#high");
    expect(await modelFor([])).toBe("openai/gpt-test#high");
    expect(await modelFor(CATALOG, { effort: "low" })).toBe("openai/gpt-test#high");
    effortState.setEffortSync("s1", "deep");
    expect(await modelFor(CATALOG)).toBe("openai/gpt-test#xhigh");
  });

  it("uses reloaded config in delegation after agent.transform replays", async () => {
    const host = makeHostMock(tempDirs);
    const agentDomain = (host.ctx as unknown as {
      agent: { transform: (cb: (editor: unknown) => void) => Promise<unknown> };
    }).agent;
    const transform = agentDomain.transform;
    let replay: (() => Promise<unknown>) | undefined;
    agentDomain.transform = (cb) => {
      replay = () => transform(cb);
      return transform(cb);
    };
    const configPath = join(host.workspaceDir, ".opencode", "oc-studio.json");
    mkdirSync(join(host.workspaceDir, ".opencode"), { recursive: true });
    const writeModel = (model: string): void =>
      writeFileSync(configPath, JSON.stringify({ roles: { copywriter: { model } } }));
    writeModel("openai/gpt-test#low");
    const cleanup = await plugin.setup(host.ctx);
    try {
      const before = host.toolHookCallbacks.get("execute.before")!;
      const modelFor = async (id: string) => {
        const event = delegateEvent(id);
        await before(event);
        return (event.input as { model?: string }).model;
      };
      expect(await modelFor("one")).toBe("openai/gpt-test#low");
      writeModel("openai/gpt-test#high");
      await replay!();
      expect(await modelFor("two")).toBe("openai/gpt-test#high");
    } finally {
      await cleanup?.();
    }
  });
});

describe("workspace assets and preview validation", () => {
  it("excludes the workspace root from default asset directories", () => {
    expect(DEFAULT_ASSET_DIRS).toEqual(["assets", "outputs", "exports", "deliverables", "brand", "projects"]);
    expect(DEFAULT_ASSET_DIRS).not.toContain(".");
  });

  it("detects Windows backslash traversal and maps the other filter to documents and web", () => {
    expect(escapesRelativePath("../outside.png")).toBe(true);
    expect(escapesRelativePath("..\\outside.png")).toBe(true);
    expect(escapesRelativePath("..\\")).toBe(true);
    expect(escapesRelativePath("..")).toBe(true);
    expect(escapesRelativePath("assets\\hero.png")).toBe(false);
    expect(escapesRelativePath("assets/hero.png")).toBe(false);

    const workspace = makeTempDir("oc-studio-other-");
    mkdirSync(join(workspace, "assets"), { recursive: true });
    writeFileSync(join(workspace, "assets", "a.png"), "img");
    writeFileSync(join(workspace, "assets", "b.mp4"), "vid");
    writeFileSync(join(workspace, "assets", "page.html"), "html");
    writeFileSync(join(workspace, "assets", "notes.md"), "md");
    writeFileSync(join(workspace, "assets", "app.js"), "js");
    const paths = listWorkspaceAssets(workspace, ["assets"], "other")
      .map((asset) => asset.path)
      .sort();
    expect(paths).toEqual(["assets/notes.md", "assets/page.html"]);
  });

  it("rejects missing or directory preview files while allowing URLs", async () => {
    const host = makeHostMock(tempDirs);
    mkdirSync(join(host.workspaceDir, "assets"), { recursive: true });
    writeFileSync(join(host.workspaceDir, "assets", "page.html"), "html");
    writeFileSync(join(host.workspaceDir, "assets", "notes.md"), "md");
    const cleanup = await plugin.setup(host.ctx);
    try {
      const handlers = host.rpcHandlers!;
      const missing = await handlers.requestPreview({
        sessionID: "s1",
        path: "assets/missing.png",
        mode: "studio",
      });
      expect(missing.ok).toBe(false);
      expect(String(missing.error)).toMatch(/exist/i);
      expect(missing.normalizedPath).toBe(
        resolveWorkspacePath(host.workspaceDir, "assets/missing.png"),
      );

      const directory = await handlers.requestPreview({
        sessionID: "s1",
        path: "assets",
        mode: "studio",
      });
      expect(directory.ok).toBe(false);
      expect(String(directory.error)).toMatch(/not a file/i);

      const missingCompare = await handlers.requestPreview({
        sessionID: "s1",
        path: "assets/page.html",
        mode: "compare",
        compareWith: "assets/missing-b.png",
      });
      expect(missingCompare.ok).toBe(false);
      expect(String(missingCompare.error)).toMatch(/compareWith|exist/i);

      const url = await handlers.requestPreview({
        sessionID: "s1",
        path: "https://example.com/a.png",
        mode: "compare",
        compareWith: "http://example.com/b.png",
      });
      expect(url).toMatchObject({
        ok: true,
        normalizedPath: "https://example.com/a.png",
        compareWithPath: "http://example.com/b.png",
      });

      const other = await handlers.listAssets({ sessionID: "s1", kind: "other" });
      const paths = (other.assets as Array<{ path: string }>).map((asset) => asset.path).sort();
      expect(paths).toEqual(["assets/notes.md", "assets/page.html"]);
    } finally {
      await cleanup?.();
    }
  });
});

describe("audit round 1 config, delegation, auto effort, and exports", () => {
  it("validates promptFile on global and plugin layers and rejects traversal and null bytes", () => {
    const workspaceDir = makeTempDir("oc-studio-prompt-layer-ws-");
    const userConfigDir = makeTempDir("oc-studio-prompt-layer-user-");
    const packageRoot = makeTempDir("oc-studio-prompt-layer-pkg-");
    writeFileSync(join(userConfigDir, "oc-studio.json"), JSON.stringify({
      roles: {
        copywriter: { promptFile: "../escape.md" },
        "brand-guardian": { promptFile: "prompts/brand-guardian.md" },
      },
    }));
    const loaded = loadConfig({
      workspaceDir,
      packageRoot,
      userConfigDir,
      pluginOptions: {
        roles: {
          "art-director": { promptFile: "prompts/../prompts/art-director.md" },
          "motion-designer": { promptFile: "prompts/bad\0.md" },
          "social-specialist": {
            mode: "subagent",
            defaultEffort: "low",
            promptFile: "prompts/social.md",
          },
        },
      },
    });
    expect(loaded.config.roles.copywriter?.promptFile).toBe("prompts/copywriter.md");
    expect(loaded.config.roles["brand-guardian"]?.promptFile).toBe("prompts/brand-guardian.md");
    expect(loaded.config.roles["art-director"]?.promptFile).toBe("prompts/art-director.md");
    expect(loaded.config.roles["motion-designer"]?.promptFile).toBe("prompts/motion-designer.md");
    expect(loaded.config.roles["social-specialist"]?.promptFile).toBe("prompts/social.md");
    expect(loaded.warnings.filter((warning) => warning.includes("promptFile"))).toHaveLength(3);
  });

  it("unpins the active session model when /oc-auto resolves no default variant", async () => {
    const switchCalls: unknown[] = [];
    const options = {
      ctx: {
        session: {
          get: async () => ({
            model: { providerID: "openai", id: "gpt-test", variant: "high" },
          }),
          switchModel: async (input: unknown) => {
            switchCalls.push(input);
          },
        },
      },
      config: createDefaultConfig(),
      effortState: new EffortStateManager(),
      getModelCatalog: async () => [
        { providerID: "openai", id: "gpt-test", modelID: "gpt-test", variants: [] },
      ],
    };
    const result = await applyEffortMode(options, "s-auto", "auto");
    expect(result).toMatchObject({ effortMode: "auto", appliedModel: "openai/gpt-test" });
    expect(switchCalls).toEqual([
      { sessionID: "s-auto", model: { id: "gpt-test", providerID: "openai" } },
    ]);
  });

  it("uses unique random worker keys without call ids and releases oldest matching role", async () => {
    const effortState = new EffortStateManager();
    const options = {
      ctx: makeDelegationCtx(),
      config: makeConfig(),
      effortState,
      getModelCatalog: async () => CATALOG,
    };
    const before = createBeforeExecuteHook(options);
    const after = createAfterExecuteHook(options);
    await before(delegateEvent(""));
    await before(delegateEvent(""));
    const workers = effortState.getActiveWorkers("s1");
    expect(workers).toHaveLength(2);
    expect(new Set(workers).size).toBe(2);
    expect(workers.every((key) => key.startsWith("copywriter:"))).toBe(true);
    await after({ tool: "oc_delegate", sessionID: "s1", input: { agent: "art-director" } });
    expect(effortState.getActiveWorkers("s1")).toHaveLength(2);
    await after({ tool: "oc_delegate", sessionID: "s1", input: { agent: "copywriter" } });
    expect(effortState.getActiveWorkers("s1")).toHaveLength(1);
    await after({ tool: "oc_delegate", sessionID: "s1", input: { agent: "copywriter" } });
    expect(effortState.getActiveWorkers("s1")).toEqual([]);
  });

  it("re-exports the documented public helpers from the package index", async () => {
    const api = await import("../src/index.js");
    for (const name of [
      "DEFAULT_ASSET_DIRS",
      "ASSET_EXTENSIONS",
      "SKIP_DIRS",
      "MAX_ASSET_LIST_LIMIT",
      "isPersistentVariant",
      "OC_DELEGATE_INPUT_SCHEMA",
      "MAX_RECENT_PREVIEWS",
      "humanizeRoleId",
    ]) {
      expect(api).toHaveProperty(name);
    }
    expect(api.isPersistentVariant("persistent")).toBe(true);
    expect(api.MAX_ASSET_LIST_LIMIT).toBe(100);
    expect(api.humanizeRoleId("art-director")).toBe("Art Director");
  });
});
