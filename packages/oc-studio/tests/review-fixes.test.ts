import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Plugin } from "@opencode/plugin";
import { createDefaultConfig } from "../src/config.js";
import type { OcStudioConfig } from "../src/config.js";
import { EffortStateManager } from "../src/effort-state.js";
import { createBeforeExecuteHook } from "../src/delegation.js";
import type { BeforeExecuteEventLike, DelegationContextLike } from "../src/delegation.js";
import type { ModelInfoLike } from "../src/variants.js";
import { resolveWorkspacePath } from "../src/workspace-assets.js";
import plugin from "../src/index.js";

const FULL_VARIANTS = ["low", "medium", "high", "xhigh"];
const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

function modelWith(
  variants: string[],
  providerID = "openai",
  id = "gpt-test",
): ModelInfoLike {
  return {
    providerID,
    id,
    modelID: id,
    variants: variants.map((variant) => ({ id: variant })),
  };
}

function makeConfig(): OcStudioConfig {
  const config = createDefaultConfig();
  config.roles.copywriter!.model = "openai/gpt-test";
  return config;
}

function makeCtx(model: unknown = { providerID: "openai", id: "gpt-test" }): DelegationContextLike {
  return {
    agent: { get: async () => ({ data: { model } }) },
    session: { get: async () => ({ model }) },
  };
}

function delegateEvent(input: Record<string, unknown>): BeforeExecuteEventLike {
  const base = { agent: "copywriter", description: "Write copy", prompt: "Write hero copy." };
  return {
    tool: "oc_delegate",
    sessionID: "s1",
    agent: "creative-director",
    input: { ...base, ...input },
  };
}

function makeHook(options: {
  effortState?: EffortStateManager;
  config?: OcStudioConfig;
  ctx?: DelegationContextLike;
  catalog?: ModelInfoLike[];
}) {
  const effortState = options.effortState ?? new EffortStateManager();
  const hook = createBeforeExecuteHook({
    ctx: options.ctx ?? makeCtx(),
    config: options.config ?? makeConfig(),
    effortState,
    getModelCatalog: async () => options.catalog ?? [modelWith(FULL_VARIANTS)],
  });
  return { hook, effortState };
}

function makeStorage(initial: Record<string, unknown> = {}) {
  const store = new Map<string, unknown>(Object.entries(initial));
  return {
    store,
    storage: {
      get: async (key: string) => store.get(key),
      set: async (key: string, value: unknown) => {
        store.set(key, value);
      },
      remove: async (key: string) => {
        store.delete(key);
      },
    },
  };
}

interface HostMock {
  ctx: Plugin.Context;
  workspaceDir: string;
  emitted: Array<[string, unknown]>;
  disposed: string[];
  storage: Map<string, unknown>;
  rpcHandlers: Record<string, (input: unknown) => Promise<Record<string, unknown>>>;
}

function makeHostMock(options: {
  workspaceDir?: string;
  sessionDirectory?: string;
  initialStorage?: Record<string, unknown>;
} = {}): HostMock {
  const workspaceDir = options.workspaceDir ?? makeTempDir("oc-studio-host-");
  const storage = new Map<string, unknown>(Object.entries(options.initialStorage ?? {}));
  const agents = new Map<string, Record<string, unknown>>();
  const skills = new Map<string, Record<string, unknown>>();
  const tools = new Map<string, unknown>();
  const commands = new Map<string, unknown>();
  const disposed: string[] = [];
  const emitted: Array<[string, unknown]> = [];
  const mock: HostMock = {
    ctx: undefined as never,
    workspaceDir,
    emitted,
    disposed,
    storage,
    rpcHandlers: {},
  };
  const reg = (label: string) => ({
    dispose: async () => {
      disposed.push(label);
    },
  });
  const ctx = {
    location: { directory: workspaceDir },
    options: {},
    storage: {
      get: async (key: string) => storage.get(key),
      set: async (key: string, value: unknown) => {
        storage.set(key, value);
      },
      remove: async (key: string) => {
        storage.delete(key);
      },
      scan: async () => ({ entries: [] }),
    },
    agent: {
      transform: async (cb: (editor: unknown) => void) => {
        cb({
          get: (id: string) => agents.get(id),
          update: (id: string, update: (agent: Record<string, unknown>) => void) => {
            const agent =
              agents.get(id) ??
              { id, name: id, mode: "primary", hidden: false, permissions: [] };
            update(agent);
            agents.set(id, agent);
          },
        });
        return reg("agent.transform");
      },
      get: async (input: { agentID: string }) => ({ data: agents.get(input.agentID) }),
      reload: async () => undefined,
    },
    skill: {
      transform: async (cb: (editor: unknown) => void) => {
        cb({
          get: (id: string) => skills.get(id),
          add: (skill: Record<string, unknown>) => skills.set(String(skill.id), skill),
        });
        return reg("skill.transform");
      },
      reload: async () => undefined,
    },
    tool: {
      transform: async (cb: (editor: unknown) => void) => {
        cb({
          get: (id: string) => tools.get(id),
          add: (tool: { name: string }) => tools.set(tool.name, tool),
        });
        return reg("tool.transform");
      },
      reload: async () => undefined,
      hook: async (name: string) => reg(`tool.hook:${name}`),
    },
    command: {
      transform: async (cb: (editor: unknown) => void) => {
        cb({ add: (def: { name: string }) => commands.set(def.name, def) });
        return reg("command.transform");
      },
      reload: async () => undefined,
    },
    session: {
      hook: async (name: string) => reg(`session.hook:${name}`),
      get: async (input?: { sessionID?: string }) => {
        const base = { model: { providerID: "openai", id: "gpt-test" } };
        if (options.sessionDirectory && input?.sessionID) {
          return { data: { ...base, location: { directory: options.sessionDirectory } } };
        }
        return base;
      },
      switchModel: async () => undefined,
    },
    model: { list: async () => [modelWith(FULL_VARIANTS)] },
    rpc: {
      register: async (
        _def: { id: string },
        handlers: Record<string, (input: unknown) => Promise<Record<string, unknown>>>,
      ) => {
        mock.rpcHandlers = handlers;
        return {
          ...reg("rpc.register"),
          events: {
            emit: async (name: string, data: unknown) => {
              emitted.push([name, data]);
            },
          },
        };
      },
    },
    event: {
      subscribe: (subscribeOptions?: { signal?: AbortSignal }) => ({
        [Symbol.asyncIterator]: async function* () {
          await new Promise<void>((resolve) => {
            subscribeOptions?.signal?.addEventListener("abort", () => resolve(), {
              once: true,
            });
          });
        },
      }),
    },
  };
  mock.ctx = ctx as unknown as Plugin.Context;
  return mock;
}

describe("delegation effort precedence and persistence", () => {
  it("treats global defaultEffort as a fallback rather than a hard lock", async () => {
    const perCall = delegateEvent({ effort: "low" });
    await makeHook({ effortState: new EffortStateManager(undefined, "deep") }).hook(perCall);
    expect((perCall.input as { model?: string }).model).toBe("openai/gpt-test#low");

    const roleDefault = delegateEvent({});
    await makeHook({ effortState: new EffortStateManager(undefined, "deep") }).hook(roleDefault);
    expect((roleDefault.input as { model?: string }).model).toBe("openai/gpt-test#medium");

    const unknownRole = delegateEvent({ agent: "mystery-role" });
    await makeHook({ effortState: new EffortStateManager(undefined, "deep") }).hook(unknownRole);
    expect((unknownRole.input as { model?: string }).model).toBe("openai/gpt-test#xhigh");

    const explicit = new EffortStateManager(undefined, "deep");
    explicit.setEffortSync("s1", "low");
    const locked = delegateEvent({ effort: "deep" });
    await makeHook({ effortState: explicit }).hook(locked);
    expect((locked.input as { model?: string }).model).toBe("openai/gpt-test#low");
  });

  it("loads persisted locks before resolving delegation effort", async () => {
    const { storage } = makeStorage({ "effort:s1": "deep" });
    const effortState = new EffortStateManager(storage, "auto");
    expect(effortState.getEffortSync("s1")).toBe("auto");

    const event = delegateEvent({ effort: "low" });
    await makeHook({ effortState }).hook(event);
    expect((event.input as { model?: string }).model).toBe("openai/gpt-test#xhigh");
    expect(effortState.getEffortSync("s1")).toBe("deep");

    const directState = new EffortStateManager(storage, "auto");
    const direct: BeforeExecuteEventLike = {
      tool: "subagent",
      sessionID: "s1",
      agent: "creative-director",
      input: { agent: "copywriter", description: "d", prompt: "p" },
    };
    await makeHook({ effortState: directState }).hook(direct);
    expect((direct.input as { model?: string }).model).toBe("openai/gpt-test#xhigh");
  });
});

describe("delegation model provider handling", () => {
  it("matches providers case-insensitively and prefers the catalog provider", async () => {
    const config = makeConfig();
    config.roles.copywriter!.model = "OpenAI/gpt-test";
    const catalog = [modelWith(FULL_VARIANTS, "openai", "gpt-test")];
    const event = delegateEvent({ effort: "low" });
    await makeHook({ config, catalog }).hook(event);
    expect((event.input as { model?: string }).model).toBe("openai/gpt-test#low");
  });

  it("fills a missing provider from the catalog and omits model when unavailable", async () => {
    const config = makeConfig();
    config.roles.copywriter!.model = null;
    const filled = delegateEvent({ effort: "deep" });
    await makeHook({ config, ctx: makeCtx({ id: "gpt-test" }) }).hook(filled);
    expect((filled.input as { model?: string }).model).toBe("openai/gpt-test#xhigh");

    const bareCtx = makeCtx({ id: "mystery-model" });
    const bare = delegateEvent({ effort: "deep" });
    await makeHook({ config, ctx: bareCtx, catalog: [] }).hook(bare);
    expect(bare.input).not.toHaveProperty("model");

    const explicit = new EffortStateManager();
    explicit.setEffortSync("s1", "low");
    const direct: BeforeExecuteEventLike = {
      tool: "subagent",
      sessionID: "s1",
      input: { agent: "copywriter", description: "d", prompt: "p" },
    };
    await makeHook({ config, ctx: bareCtx, catalog: [], effortState: explicit }).hook(direct);
    expect(direct.input).not.toHaveProperty("model");
  });
});

describe("plugin setup workspace and preview handling", () => {
  it("warns about loaded config warnings during setup", async () => {
    const workspaceDir = makeTempDir("oc-studio-warn-");
    mkdirSync(join(workspaceDir, ".opencode"), { recursive: true });
    writeFileSync(join(workspaceDir, ".opencode", "oc-studio.json"), "{ not json", "utf8");
    const host = makeHostMock({ workspaceDir });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      const cleanup = await plugin.setup(host.ctx);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining("[oc-studio]"));
      expect(warn.mock.calls.flat().join("\n")).toContain("Failed to parse config");
      if (typeof cleanup === "function") await cleanup();
    } finally {
      warn.mockRestore();
    }
  });

  it("uses per-session workspace roots and supports studio and URL previews", async () => {
    const workspaceDir = makeTempDir("oc-studio-main-");
    const sessionDir = makeTempDir("oc-studio-session-");
    mkdirSync(join(workspaceDir, "assets"), { recursive: true });
    writeFileSync(join(workspaceDir, "assets", "main.png"), "png", "utf8");
    mkdirSync(join(sessionDir, "assets"), { recursive: true });
    for (let index = 0; index < 105; index += 1) {
      writeFileSync(join(sessionDir, "assets", `s-${index}.png`), "png", "utf8");
    }
    const host = makeHostMock({ workspaceDir, sessionDirectory: sessionDir });
    const cleanup = await plugin.setup(host.ctx);
    try {
      const handlers = host.rpcHandlers;
      const listed = await handlers.listAssets({ sessionID: "s1" });
      expect(listed.workspaceRoot).toBe(sessionDir);
      const assets = listed.assets as Array<{ path: string }>;
      expect(assets).toHaveLength(100);
      expect(assets.some((asset) => asset.path.startsWith("assets/s-"))).toBe(true);

      const fallback = await handlers.listAssets({});
      expect(fallback.workspaceRoot).toBe(workspaceDir);

      const limited = await handlers.listAssets({ sessionID: "s1", limit: 500 });
      expect(limited.assets as unknown[]).toHaveLength(100);

      const studio = await handlers.requestPreview({
        sessionID: "s1",
        path: "assets/s-0.png",
        mode: "studio",
      });
      expect(studio.ok).toBe(true);
      expect(studio.normalizedPath).toBe(resolveWorkspacePath(sessionDir, "assets/s-0.png"));

      const url = await handlers.requestPreview({
        sessionID: "s1",
        path: "https://example.com/asset.png",
        mode: "studio",
        compareWith: "http://example.com/other.png",
      });
      expect(url).toMatchObject({
        ok: true,
        normalizedPath: "https://example.com/asset.png",
        compareWithPath: "http://example.com/other.png",
      });

      const invalid = await handlers.requestPreview({
        sessionID: "s1",
        path: "assets/s-0.png",
        mode: "bogus",
      });
      expect(invalid.ok).toBe(false);
      expect(String(invalid.error)).toContain("mode");
    } finally {
      if (typeof cleanup === "function") await cleanup();
    }
  });

  it("loads persisted session locks in getState after a fresh setup", async () => {
    const host = makeHostMock({ initialStorage: { "effort:s-deep": "deep" } });
    const cleanup = await plugin.setup(host.ctx);
    try {
      const persisted = await host.rpcHandlers.getState({ sessionID: "s-deep" });
      expect(persisted.effortMode).toBe("deep");
      expect(persisted.resolvedDirectorVariant).toBe("xhigh");
      const fresh = await host.rpcHandlers.getState({ sessionID: "s-fresh" });
      expect(fresh.effortMode).toBe("auto");
    } finally {
      if (typeof cleanup === "function") await cleanup();
    }
  });

  it("scopes Desktop GUI Server.RpcAsync calls to the active session directory and server", async () => {
    const helperPath = join(dirname(fileURLToPath(import.meta.url)), "..", "gui-experimental", "rpc-helpers.js");
    const sandbox = { module: { exports: {} as Record<string, unknown> }, exports: {} as Record<string, unknown> };
    runInNewContext(readFileSync(helperPath, "utf8"), sandbox, { filename: helperPath });
    const rpcHelpers = sandbox.module.exports as {
      createInitialState: () => Record<string, unknown>;
      resolveRpcOptions: (
        svc: (name: string) => unknown,
        state: Record<string, unknown>,
        sessionID?: string,
      ) => { directory?: string; server?: string } | undefined;
      createRpc: (
        server: { RpcAsync: (...args: unknown[]) => Promise<unknown> },
        getOptions?: (sid?: string) => { directory?: string; server?: string } | undefined,
      ) => {
        getState: (sid: string) => Promise<unknown>;
        setEffort: (sid: string, mode: string) => Promise<unknown>;
        listAssets: (input: Record<string, unknown>) => Promise<unknown>;
        requestPreview: (input: Record<string, unknown>) => Promise<unknown>;
      };
    };

    const calls: unknown[][] = [];
    const server = {
      RpcAsync: async (...args: unknown[]) => {
        calls.push(args);
        return { ok: true, json: { output: { ok: true } } };
      },
    };
    const state = rpcHelpers.createInitialState();
    const svc = (name: string) => {
      if (name === "Sessions") {
        return {
          Get: (id: string) =>
            id === "ses-win"
              ? { id, directory: "C:\\Projects\\oc-studio-test", serverId: "local" }
              : null,
          Routed: () => null,
        };
      }
      return null;
    };
    const rpc = rpcHelpers.createRpc(server, (sid) =>
      rpcHelpers.resolveRpcOptions(svc, state, sid),
    );
    await rpc.getState("ses-win");
    await rpc.setEffort("ses-win", "deep");
    await rpc.listAssets({ sessionID: "ses-win", limit: 10 });
    await rpc.requestPreview({ sessionID: "ses-win", path: "assets/a.png", mode: "studio" });

    expect(calls).toHaveLength(4);
    for (const call of calls) {
      expect(call[0]).toBe("oc-studio");
      expect(call[3]).toEqual({ directory: "C:\\Projects\\oc-studio-test", server: "local" });
    }
  });
});
