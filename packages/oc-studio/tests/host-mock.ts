import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Plugin } from "@opencode/plugin";
import type { ModelInfoLike } from "../src/variants.js";

export interface HostMock {
  ctx: Plugin.Context;
  workspaceDir: string;
  agents: Map<string, unknown>;
  skills: Map<string, unknown>;
  tools: Map<string, unknown>;
  commands: Map<string, unknown>;
  hooks: string[];
  toolHookCallbacks: Map<string, (event: unknown) => Promise<void> | void>;
  disposed: string[];
  emitted: Array<[string, unknown]>;
  switchCalls: unknown[];
  syntheticCalls: unknown[];
  promptCalls: unknown[];
  mcpReloads: number;
  skillReloads: number;
  rpcId: string | undefined;
  rpcHandlers: Record<string, (input: unknown) => Promise<Record<string, unknown>>> | undefined;
}

function modelWith(variants: string[]): ModelInfoLike {
  return {
    providerID: "openai",
    id: "gpt-test",
    modelID: "gpt-test",
    variants: variants.map((id) => ({ id })),
  };
}

export function makeHostMock(tempDirs: string[]): HostMock {
  const workspaceDir = mkdtempSync(join(tmpdir(), "oc-studio-host-"));
  tempDirs.push(workspaceDir);
  mkdirSync(join(workspaceDir, "assets"), { recursive: true });
  writeFileSync(join(workspaceDir, "assets", "pic.png"), "png", "utf8");
  const agents = new Map<string, unknown>();
  const skills = new Map<string, unknown>();
  const tools = new Map<string, unknown>();
  const commands = new Map<string, unknown>();
  const hooks: string[] = [];
  const toolHookCallbacks = new Map<string, (event: unknown) => Promise<void> | void>();
  const disposed: string[] = [];
  const emitted: HostMock["emitted"] = [];
  const switchCalls: unknown[] = [];
  const syntheticCalls: unknown[] = [];
  const promptCalls: unknown[] = [];
  const mock: HostMock = {
    ctx: undefined as never,
    workspaceDir,
    agents,
    skills,
    tools,
    commands,
    hooks,
    toolHookCallbacks,
    disposed,
    emitted,
    switchCalls,
    syntheticCalls,
    promptCalls,
    mcpReloads: 0,
    skillReloads: 0,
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
      reload: async () => {
        mock.skillReloads += 1;
      },
    },
    tool: {
      transform: async (cb: (editor: unknown) => void) => {
        cb({ get: (id: string) => tools.get(id), add: (tool: { name: string }) => tools.set(tool.name, tool) });
        return reg("tool.transform");
      },
      reload: async () => undefined,
      hook: async (name: string, callback?: unknown) => {
        hooks.push(`tool:${name}`);
        if (typeof callback === "function") {
          toolHookCallbacks.set(name, callback as (event: unknown) => Promise<void> | void);
        }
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
      synthetic: async (input: unknown) => {
        syntheticCalls.push(input);
      },
      prompt: async (input: unknown) => {
        promptCalls.push(input);
      },
    },
    mcp: {
      list: async () => ({ location: { directory: workspaceDir }, data: [] }),
      reload: async () => {
        mock.mcpReloads += 1;
      },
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
