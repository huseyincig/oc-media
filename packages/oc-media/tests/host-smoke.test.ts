import { execFile } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import type { Plugin } from "@opencode/plugin";
import type { ModelInfoLike } from "../src/variants.js";

const execFileAsync = promisify(execFile);
const packageRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const distIndexPath = join(packageRoot, "dist", "index.js");
const distRpcPath = join(packageRoot, "dist", "rpc.js");
const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

interface CommandResult {
  code: number;
  output: string;
}

/** Runs the locally installed `opencode` binary and captures its output. */
async function runOpencode(args: string[], timeout: number, cwd: string = packageRoot): Promise<CommandResult> {
  try {
    const { stdout, stderr } = await execFileAsync("opencode", args, {
      cwd,
      timeout,
      maxBuffer: 2_000_000,
    });
    return { code: 0, output: `${stdout}\n${stderr}` };
  } catch (error) {
    const failure = error as { code?: unknown; stdout?: string; stderr?: string; message?: string };
    return {
      code: typeof failure.code === "number" ? failure.code : 1,
      output: `${failure.stdout ?? ""}\n${failure.stderr ?? ""}\n${failure.message ?? ""}`,
    };
  }
}

function modelWith(variants: string[]): ModelInfoLike {
  return {
    providerID: "openai",
    id: "gpt-test",
    modelID: "gpt-test",
    variants: variants.map((id) => ({ id })),
  };
}

interface HostMock {
  ctx: Plugin.Context;
  workspaceDir: string;
  agents: Map<string, unknown>;
  skills: Map<string, unknown>;
  tools: Map<string, unknown>;
  commands: Map<string, unknown>;
  hooks: string[];
  disposed: string[];
  emitted: Array<[string, unknown]>;
  switchCalls: unknown[];
  rpcId: string | undefined;
  rpcHandlers: Record<string, (input: unknown) => Promise<Record<string, unknown>>> | undefined;
}

function makeHostMock(): HostMock {
  const workspaceDir = mkdtempSync(join(tmpdir(), "oc-media-host-"));
  tempDirs.push(workspaceDir);
  mkdirSync(join(workspaceDir, "assets"), { recursive: true });
  writeFileSync(join(workspaceDir, "assets", "pic.png"), "png", "utf8");
  const agents = new Map<string, unknown>();
  const skills = new Map<string, unknown>();
  const tools = new Map<string, unknown>();
  const commands = new Map<string, unknown>();
  const hooks: string[] = [];
  const disposed: string[] = [];
  const emitted: HostMock["emitted"] = [];
  const switchCalls: unknown[] = [];
  const mock: HostMock = {
    ctx: undefined as never,
    workspaceDir,
    agents,
    skills,
    tools,
    commands,
    hooks,
    disposed,
    emitted,
    switchCalls,
    rpcId: undefined,
    rpcHandlers: undefined,
  };
  const reg = (label: string) => ({ dispose: async () => { disposed.push(label); } });
  const storage = new Map<string, unknown>();
  const ctx = {
    location: { directory: workspaceDir },
    options: {},
    storage: {
      get: async (key: string) => storage.get(key),
      set: async (key: string, value: unknown) => { storage.set(key, value); },
      remove: async (key: string) => { storage.delete(key); },
      scan: async () => ({ entries: [] }),
    },
    agent: {
      transform: async (cb: (editor: unknown) => void) => {
        cb({
          get: (id: string) => agents.get(id),
          update: (id: string, update: (agent: Record<string, unknown>) => void) => {
            const agent = (agents.get(id) as Record<string, unknown>) ?? { id, name: id, mode: "primary", hidden: false, permissions: [] };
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
        cb({ get: (id: string) => skills.get(id), add: (skill: Record<string, unknown>) => skills.set(String(skill.id), skill) });
        return reg("skill.transform");
      },
      reload: async () => undefined,
    },
    tool: {
      transform: async (cb: (editor: unknown) => void) => {
        cb({ get: (id: string) => tools.get(id), add: (tool: { name: string }) => tools.set(tool.name, tool) });
        return reg("tool.transform");
      },
      reload: async () => undefined,
      hook: async (name: string) => {
        hooks.push(`tool:${name}`);
        return reg(`tool.hook:${name}`);
      },
    },
    command: {
      transform: async (cb: (editor: unknown) => void) => {
        cb({ add: (def: { name: string }) => commands.set(def.name, def) });
        return reg("command.transform");
      },
      reload: async () => undefined,
    },
    session: {
      hook: async (name: string) => {
        hooks.push(`session:${name}`);
        return reg(`session.hook:${name}`);
      },
      get: async () => ({ model: { providerID: "openai", id: "gpt-test" } }),
      switchModel: async (input: unknown) => { switchCalls.push(input); },
    },
    model: { list: async () => [modelWith(["low", "medium", "high", "xhigh"])] },
    rpc: {
      register: async (def: { id: string }, handlers: HostMock["rpcHandlers"]) => {
        mock.rpcId = def.id;
        mock.rpcHandlers = handlers;
        return {
          ...reg("rpc.register"),
          events: { emit: async (name: string, data: unknown) => { emitted.push([name, data]); } },
        };
      },
    },
    event: {
      subscribe: (options?: { signal?: AbortSignal }) => ({
        [Symbol.asyncIterator]: async function* () {
          await new Promise<void>((resolve) => {
            options?.signal?.addEventListener("abort", () => resolve(), { once: true });
          });
        },
      }),
    },
  };
  mock.ctx = ctx as unknown as Plugin.Context;
  return mock;
}

describe("compiled dist artifacts", () => {
  it("loads dist/index.js default plugin and named exports cleanly", async () => {
    expect(existsSync(distIndexPath), "dist/index.js is missing; run the build first").toBe(true);
    expect(existsSync(distRpcPath), "dist/rpc.js is missing; run the build first").toBe(true);

    const indexModule = (await import(pathToFileURL(distIndexPath).href)) as Record<string, unknown>;
    const pluginDefault = indexModule.default as { id: string; setup: unknown };
    expect(pluginDefault.id).toBe("oc-media");
    expect(typeof pluginDefault.setup).toBe("function");
    expect(indexModule.OcMediaRpc).toMatchObject({ id: "oc-media" });
    expect(typeof indexModule.loadConfig).toBe("function");
    expect(typeof indexModule.resolveVariantForModel).toBe("function");
    expect(typeof indexModule.registerDelegationTool).toBe("function");
    expect(typeof indexModule.registerCommands).toBe("function");

    const rpcModule = (await import(pathToFileURL(distRpcPath).href)) as Record<string, unknown>;
    const rpc = rpcModule.OcMediaRpc as { id: string; methods: object; events: object };
    expect(rpc.id).toBe("oc-media");
    expect(Object.keys(rpc.methods).sort()).toEqual(["getState", "listAssets", "requestPreview", "setEffort"]);
    expect(Object.keys(rpc.events).sort()).toEqual(["preview.requested", "state.updated"]);
  });

  it("exercises Plugin.define setup against a mock host and disposes in reverse order", async () => {
    const indexModule = (await import(pathToFileURL(distIndexPath).href)) as Record<string, unknown>;
    const pluginDefault = indexModule.default as {
      id: string;
      setup: (ctx: Plugin.Context) => Promise<(() => Promise<void>) | void>;
    };
    const host = makeHostMock();
    const cleanup = await pluginDefault.setup(host.ctx);
    expect(host.agents.size).toBe(6);
    expect(host.skills.size).toBe(6);
    expect([...host.commands.keys()]).toEqual(["oc-low", "oc-balanced", "oc-deep", "oc-auto"]);
    expect(host.tools.has("oc_delegate")).toBe(true);
    expect(host.hooks).toEqual(["session:context", "tool:execute.before"]);
    expect(host.rpcId).toBe("oc-media");

    const handlers = host.rpcHandlers!;
    const state = await handlers.getState({ sessionID: "s1" });
    expect(state.effortMode).toBe("auto");
    expect(state.directorId).toBe("creative-director");
    expect(Array.isArray(state.roles)).toBe(true);
    expect((state.roles as unknown[]).length).toBe(6);

    const effort = await handlers.setEffort({ sessionID: "s1", mode: "deep" });
    expect(effort.effortMode).toBe("deep");
    expect(effort.appliedModel).toBe("openai/gpt-test#xhigh");
    expect(host.switchCalls).toHaveLength(1);
    expect(host.emitted.some(([name]) => name === "state.updated")).toBe(true);

    const assets = await handlers.listAssets({ sessionID: "s1" });
    expect(assets.workspaceRoot).toBe(host.workspaceDir);
    expect((assets.assets as Array<{ path: string }>).map((asset) => asset.path)).toContain("assets/pic.png");

    const preview = await handlers.requestPreview({ sessionID: "s1", path: "assets/pic.png", mode: "preview" });
    expect(preview.ok).toBe(true);
    expect(String(preview.normalizedPath).endsWith("assets/pic.png")).toBe(true);
    expect(host.emitted.some(([name]) => name === "preview.requested")).toBe(true);

    if (typeof cleanup !== "function") throw new Error("setup must return a cleanup function");
    await cleanup();
    expect(host.disposed).toEqual([
      "rpc.register",
      "tool.hook:execute.before",
      "session.hook:context",
      "command.transform",
      "tool.transform",
      "skill.transform",
      "agent.transform",
    ]);
  });
});

describe("locally installed opencode binary", () => {
  it("reports a semantic version via opencode --version", async () => {
    const result = await runOpencode(["--version"], 15_000);
    expect(result.code, result.output).toBe(0);
    expect(result.output).toMatch(/\d+\.\d+\.\d+/);
  }, 30_000);

  it("passes opencode plugin check when the CLI supports it", async () => {
    const help = await runOpencode(["plugin", "--help"], 15_000);
    if (!/check/.test(help.output)) return;
    // `plugin check` inspects plugins configured for a project, so point a
    // throwaway project config at the compiled entrypoint first.
    const projectDir = mkdtempSync(join(tmpdir(), "oc-media-check-"));
    tempDirs.push(projectDir);
    writeFileSync(
      join(projectDir, "opencode.json"),
      `${JSON.stringify({ plugin: [distIndexPath] }, null, 2)}\n`,
      "utf8",
    );
    const configured = await runOpencode(["plugin", "check"], 30_000, projectDir);
    if (configured.code === 0) return;
    if (/unknown command|unrecognized command|no such command|not a recognized/i.test(configured.output)) return;
    const targeted = await runOpencode(["plugin", "check", distIndexPath], 30_000, projectDir);
    if (/unknown command|unrecognized command|no such command|not a recognized/i.test(targeted.output)) return;
    if (/not configured/i.test(configured.output) && /not configured/i.test(targeted.output)) return;
    expect(targeted.code, targeted.output).toBe(0);
  }, 90_000);
});
