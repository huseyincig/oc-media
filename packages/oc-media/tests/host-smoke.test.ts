import { execFile, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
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
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

interface CommandResult {
  code: number;
  output: string;
}

interface BinaryCandidate {
  command: string;
  shell: boolean;
}

interface ResolvedOpencodeV2 {
  candidate: BinaryCandidate;
  version: string;
  major: number;
}

function parseSemver(output: string): { version: string; major: number } | undefined {
  const match = output.match(/(\d+)\.(\d+)\.(\d+)/);
  if (!match) return undefined;
  return { version: match[0], major: Number(match[1]) };
}

function collectWindowsRuneCliCandidates(): BinaryCandidate[] {
  const appData = process.env.APPDATA?.trim();
  if (!appData) return [];
  const results: Array<{ version: string; path: string }> = [];
  for (const channelDir of ["rune-opencode.stable", "rune-opencode.dev", "rune-opencode"]) {
    const cliRoot = join(appData, channelDir, "cli");
    if (!existsSync(cliRoot)) continue;
    let entries: string[];
    try {
      entries = readdirSync(cliRoot);
    } catch {
      continue;
    }
    for (const entry of entries) {
      const exe = join(cliRoot, entry, "opencode-cli.exe");
      if (existsSync(exe)) results.push({ version: entry, path: exe });
    }
  }
  results.sort((a, b) => b.version.localeCompare(a.version, undefined, { numeric: true }));
  return results.map((item) => ({ command: item.path, shell: false }));
}

function opencodeCandidates(): BinaryCandidate[] {
  const candidates: BinaryCandidate[] = [];
  const override = process.env.OPENCODE_BIN?.trim();
  if (override) {
    candidates.push({ command: override, shell: /\.(cmd|bat)$/i.test(override) });
  }
  if (process.platform === "win32") {
    candidates.push(...collectWindowsRuneCliCandidates());
    candidates.push({ command: "opencode.exe", shell: false });
    candidates.push({ command: "opencode.cmd", shell: true });
  } else {
    candidates.push({ command: "opencode", shell: false });
  }
  return candidates;
}

/** Runs an `opencode` binary candidate and captures its combined output. */
async function runOpencode(
  candidate: BinaryCandidate,
  args: string[],
  timeout: number,
  cwd: string = packageRoot,
): Promise<CommandResult> {
  try {
    const { stdout, stderr } = await execFileAsync(candidate.command, args, {
      cwd,
      timeout,
      maxBuffer: 2_000_000,
      shell: candidate.shell,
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

let cachedV2Promise: Promise<ResolvedOpencodeV2 | undefined> | undefined;

async function resolveOpencodeV2(): Promise<ResolvedOpencodeV2 | undefined> {
  if (!cachedV2Promise) {
    cachedV2Promise = (async () => {
      for (const candidate of opencodeCandidates()) {
        const result = await runOpencode(candidate, ["--version"], 10_000);
        if (result.code !== 0) continue;
        const parsed = parseSemver(result.output);
        if (parsed && parsed.major >= 2) {
          return { candidate, version: parsed.version, major: parsed.major };
        }
      }
      return undefined;
    })();
  }
  return cachedV2Promise;
}

async function waitForListeningUrl(child: ReturnType<typeof spawn>, timeoutMs: number): Promise<string> {
  return new Promise<string>((resolveUrl, rejectUrl) => {
    let buffer = "";
    const timer = setTimeout(() => {
      rejectUrl(new Error(`Timed out waiting for opencode serve URL. Output:\n${buffer}`));
    }, timeoutMs);
    const onData = (chunk: Buffer) => {
      buffer += chunk.toString("utf8");
      const match = buffer.match(/http:\/\/127\.0\.0\.1:\d+/);
      if (match) {
        clearTimeout(timer);
        resolveUrl(match[0]);
      }
    };
    child.stdout?.on("data", onData);
    child.stderr?.on("data", onData);
    child.once("exit", (code) => {
      clearTimeout(timer);
      rejectUrl(new Error(`opencode serve exited early with code ${String(code)}. Output:\n${buffer}`));
    });
  });
}

async function stopChildProcess(child: ReturnType<typeof spawn>): Promise<void> {
  if (child.exitCode !== null || child.killed) return;
  const exited = new Promise<void>((done) => {
    child.once("exit", () => done());
  });
  child.kill();
  await Promise.race([exited, new Promise<void>((done) => setTimeout(done, 3_000))]);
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

describe("locally installed opencode V2 binary", () => {
  it("reports a semantic version >= 2.0.0 via --version", async (ctx) => {
    const resolved = await resolveOpencodeV2();
    if (!resolved) {
      ctx.skip("OpenCode V2 CLI (>= 2.0.0) not found; set OPENCODE_BIN to run host smoke tests.");
      return;
    }
    expect(resolved.version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(resolved.major).toBeGreaterThanOrEqual(2);
  }, 30_000);

  it("loads oc-media from a project-local V2 opencode.json on opencode serve", async (ctx) => {
    const resolved = await resolveOpencodeV2();
    if (!resolved) {
      ctx.skip("OpenCode V2 CLI (>= 2.0.0) not found; set OPENCODE_BIN to run host smoke tests.");
      return;
    }
    const rootDir = mkdtempSync(join(tmpdir(), "oc-media-v2-host-"));
    tempDirs.push(rootDir);
    const projectDir = join(rootDir, "proj");
    const xdgConfig = join(rootDir, "xdg-config");
    const xdgData = join(rootDir, "xdg-data");
    const xdgState = join(rootDir, "xdg-state");
    mkdirSync(join(projectDir, ".opencode"), { recursive: true });
    mkdirSync(join(xdgConfig, "opencode"), { recursive: true });
    mkdirSync(xdgData, { recursive: true });
    mkdirSync(xdgState, { recursive: true });
    writeFileSync(
      join(projectDir, ".opencode", "opencode.json"),
      `${JSON.stringify(
        {
          $schema: "https://opencode.ai/config.json",
          plugins: [pathToFileURL(packageRoot).href],
        },
        null,
        2,
      )}\n`,
      "utf8",
    );

    const password = "oc-media-smoke-pass";
    const authHeader = `Basic ${Buffer.from(`opencode:${password}`).toString("base64")}`;
    const child = spawn(
      resolved.candidate.command,
      ["serve", "--hostname", "127.0.0.1", "--port", "0"],
      {
        cwd: projectDir,
        shell: resolved.candidate.shell,
        stdio: ["ignore", "pipe", "pipe"],
        env: {
          ...process.env,
          OPENCODE_SERVER_PASSWORD: password,
          XDG_CONFIG_HOME: xdgConfig,
          XDG_DATA_HOME: xdgData,
          XDG_STATE_HOME: xdgState,
        },
      },
    );

    try {
      const baseUrl = await waitForListeningUrl(child, 15_000);
      const headers = { Authorization: authHeader, "x-opencode-directory": projectDir };
      let loaded = false;
      for (let attempt = 0; attempt < 40; attempt += 1) {
        const res = await fetch(`${baseUrl}/api/plugin`, { headers });
        if (res.ok) {
          const text = await res.text();
          if (text.includes('"id":"oc-media"')) {
            loaded = true;
            break;
          }
        }
        await new Promise<void>((done) => setTimeout(done, 250));
      }
      expect(loaded, "oc-media did not become active via project-local .opencode/opencode.json").toBe(
        true,
      );

      const guiRes = await fetch(`${baseUrl}/api/plugin/gui?id=oc-media`, { headers });
      expect(guiRes.ok).toBe(true);
      const guiText = await guiRes.text();
      expect(guiText).toContain("plugin.toml");

      const agentRes = await fetch(`${baseUrl}/api/agent`, { headers });
      expect(agentRes.ok).toBe(true);
      const agentText = await agentRes.text();
      expect(agentText).toContain('"creative-director"');

      const rpcRes = await fetch(`${baseUrl}/api/rpc/oc-media/getState`, {
        method: "POST",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({ input: { sessionID: "ses_host_smoke" } }),
      });
      expect(rpcRes.ok).toBe(true);
      const rpcBody = (await rpcRes.json()) as { output?: { directorId?: string } };
      expect(rpcBody.output?.directorId).toBe("creative-director");
    } finally {
      await stopChildProcess(child);
    }
  }, 60_000);
});
