import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { createDefaultConfig, loadConfig } from "../src/config.js";
import type { LoadedConfig } from "../src/config.js";
import { createBeforeExecuteHook, findModelInfo } from "../src/delegation.js";
import type { BeforeExecuteEventLike, DelegationContextLike } from "../src/delegation.js";
import { EffortStateManager } from "../src/effort-state.js";
import plugin from "../src/index.js";
import { loadRolePrompts } from "../src/roles.js";
import { isRealPathContained, isSafePromptFile } from "../src/path-containment.js";
import { createServerHandlers } from "../src/server-handlers.js";
import type { ModelInfoLike } from "../src/variants.js";
import { listWorkspaceAssets, resolveWorkspacePath } from "../src/workspace-assets.js";
import { makeHostMock } from "./host-mock.js";

const packageRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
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

function makeDelegationCtx(): DelegationContextLike {
  return {
    agent: { get: async () => ({ data: { model: { providerID: "openai", id: "gpt-test" } } }) },
    session: { get: async () => ({ model: { providerID: "openai", id: "gpt-test" } }) },
  };
}

function writeJson(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

function symlinkDir(target: string, linkPath: string): void {
  symlinkSync(target, linkPath, process.platform === "win32" ? "junction" : "dir");
}

describe("delegation effort and model lookup regressions", () => {
  it("does not let global defaultEffort override role defaults on direct subagent calls", async () => {
    const config = createDefaultConfig();
    config.roles.copywriter!.model = "openai/gpt-test";
    const effortState = new EffortStateManager(undefined, "deep");
    const hook = createBeforeExecuteHook({
      ctx: makeDelegationCtx(),
      config,
      effortState,
      getModelCatalog: async () => [modelWith(FULL_VARIANTS)],
    });
    const event: BeforeExecuteEventLike = {
      tool: "subagent",
      sessionID: "s1",
      agent: "creative-director",
      input: { agent: "copywriter", description: "Write copy", prompt: "Write hero copy." },
    };
    await hook(event);
    expect(event.input).not.toHaveProperty("model");

    const delegated = delegateEvent();
    await hook(delegated);
    expect((delegated.input as { model?: string }).model).toBe("openai/gpt-test#medium");
  });

  it("rejects ambiguous model ids and accepts a unique model-id-only match", () => {
    const catalog = [
      modelWith(FULL_VARIANTS, "openai", "shared-model"),
      modelWith(FULL_VARIANTS, "anthropic", "shared-model"),
    ];
    expect(findModelInfo(catalog, { providerID: "", modelID: "shared-model" })).toBeUndefined();
    expect(
      findModelInfo(catalog, { providerID: "unknown", modelID: "shared-model" }),
    ).toBeUndefined();
    expect(
      findModelInfo(catalog, { providerID: "OpenAI", modelID: "shared-model" })?.providerID,
    ).toBe("openai");
    expect(findModelInfo(catalog, { providerID: "", modelID: "missing" })).toBeUndefined();
    const unique = [modelWith(FULL_VARIANTS, "google", "only-model")];
    expect(
      findModelInfo(unique, { providerID: "", modelID: "only-model" })?.providerID,
    ).toBe("google");
  });
});

describe("workspace association and prompt file confinement regressions", () => {
  it("rejects symlink escapes and keeps ..hidden.png asset files", () => {
    const root = makeTempDir("oc-studio-escape-root-");
    const workspace = join(root, "workspace");
    const outside = join(root, "outside");
    mkdirSync(join(workspace, "assets"), { recursive: true });
    mkdirSync(outside, { recursive: true });
    writeFileSync(join(workspace, "..hidden.png"), "png", "utf8");
    writeFileSync(join(workspace, "assets", "..hidden.png"), "png", "utf8");
    writeFileSync(join(outside, "secret.png"), "png", "utf8");
    symlinkDir(outside, join(workspace, "escape"));

    expect(resolveWorkspacePath(workspace, "escape/secret.png")).toBeUndefined();
    expect(resolveWorkspacePath(workspace, "escape/new.png")).toBeUndefined();
    expect(listWorkspaceAssets(workspace, ["escape"], "image")).toEqual([]);

    const paths = listWorkspaceAssets(workspace, ["."], "image").map((asset) => asset.path);
    expect(paths).toContain("..hidden.png");
    expect(paths).toContain("assets/..hidden.png");
    expect(paths).not.toContain("escape/secret.png");
  });

  it("rejects project promptFile traversal, absolute, and symlink escapes", () => {
    const workspace = makeTempDir("oc-studio-prompt-ws-");
    const outside = makeTempDir("oc-studio-prompt-outside-");
    const userConfigDir = makeTempDir("oc-studio-prompt-user-");
    const secret = "TOP SECRET PROMPT BODY";
    writeFileSync(join(outside, "secret.md"), secret, "utf8");
    symlinkDir(outside, join(workspace, "redirect"));
    writeJson(join(workspace, ".opencode", "oc-studio.json"), {
      roles: {
        copywriter: { promptFile: "../secret.md" },
        "art-director": { promptFile: join(outside, "secret.md") },
        "brand-strategist": { promptFile: "redirect/secret.md" },
      },
    });
    const loaded = loadConfig({ workspaceDir: workspace, packageRoot, userConfigDir });
    expect(loaded.warnings.filter((warning) => warning.includes("promptFile")).length).toBe(3);
    expect(loaded.config.roles.copywriter?.promptFile).toBe("prompts/copywriter.md");
    expect(loaded.config.roles["art-director"]?.promptFile).toBe("prompts/art-director.md");
    expect(loaded.config.roles["brand-strategist"]?.promptFile).toBe(
      "prompts/brand-strategist.md",
    );

    const prompts = loadRolePrompts(loaded.config, { workspaceDir: workspace, packageRoot });
    expect(prompts.copywriter).not.toContain(secret);

    const direct = createDefaultConfig();
    direct.roles.copywriter!.promptFile = "redirect/secret.md";
    const fallback = loadRolePrompts(direct, { workspaceDir: workspace, packageRoot });
    expect(fallback.copywriter).not.toContain(secret);
    expect(fallback.copywriter).toContain("Copywriter");
  });

  it("fails closed without canonical root and tries workspace then package prompt roots", () => {
    expect(isRealPathContained(undefined, "/tmp/anything.md")).toBe(false);
    const workspace = makeTempDir("oc-studio-prompt-fallback-ws-");
    const packageRootDir = makeTempDir("oc-studio-prompt-fallback-pkg-");
    const outside = makeTempDir("oc-studio-prompt-fallback-outside-");
    mkdirSync(join(packageRootDir, "prompts"), { recursive: true });
    writeFileSync(join(packageRootDir, "prompts", "copy.md"), "Approved prompt", "utf8");
    writeFileSync(join(outside, "copy.md"), "Outside prompt", "utf8");
    symlinkDir(outside, join(workspace, "prompts"));
    expect(isSafePromptFile("prompts/copy.md", workspace, packageRootDir)).toBe(true);
    const emptyPackageRoot = makeTempDir("oc-studio-prompt-fallback-empty-");
    expect(isSafePromptFile("prompts/copy.md", workspace, emptyPackageRoot)).toBe(false);
  });
});

describe("effort state and setEffort validation regressions", () => {
  it("rejects empty session IDs in effort, worker, and preview mutators", async () => {
    const manager = new EffortStateManager();
    expect(() => manager.setEffortSync("", "low")).toThrow(TypeError);
    expect(() => manager.setEffortSync("   ", "low")).toThrow(TypeError);
    await expect(manager.setEffort("", "low")).rejects.toThrow(TypeError);
    expect(() => manager.addWorker("  ", "worker-a")).toThrow(TypeError);
    expect(() => manager.removeWorker("", "worker-a")).toThrow(TypeError);
    expect(() => manager.clearWorkers(" ")).toThrow(TypeError);
    expect(() => manager.addRecentPreview("", "assets/a.png")).toThrow(TypeError);
    expect(() => manager.clearRecentPreviews("   ")).toThrow(TypeError);
    await expect(manager.clearSession("")).rejects.toThrow(TypeError);
  });

  it("rejects invalid setEffort modes without persisting a lock", async () => {
    const store = new Map<string, unknown>();
    const effortState = new EffortStateManager({
      get: async (key) => store.get(key),
      set: async (key, value) => {
        store.set(key, value);
      },
      remove: async (key) => {
        store.delete(key);
      },
    });
    const config = createDefaultConfig();
    const loaded: LoadedConfig = {
      config,
      warnings: [],
      configPaths: { global: "/global/oc-studio.json", loaded: [] },
      globalPath: "/global/oc-studio.json",
      loadedPaths: [],
    };
    const handlers = createServerHandlers({
      ctx: {} as never,
      config,
      loaded,
      effortState,
      getModelCatalog: async () => [modelWith(FULL_VARIANTS)],
      workspaceDir: makeTempDir("oc-studio-set-effort-"),
      emitState: async () => undefined,
      emitPreview: async () => undefined,
    });
    await expect(handlers.setEffort({ sessionID: "s1", mode: "turbo" })).rejects.toThrow(
      /Invalid effort mode/,
    );
    await expect(handlers.setEffort({ sessionID: "s1", mode: "" })).rejects.toThrow(
      /Invalid effort mode/,
    );
    expect(effortState.getExplicitEffortSync("s1")).toBeUndefined();
    expect(store.size).toBe(0);
  });

  it("keeps effort lock across terminal execution events and clears on session.deleted", async () => {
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
          while (queue.length > 0) {
            yield queue.shift()!;
          }
        }
      },
    });
    const cleanup = await plugin.setup(host.ctx);
    try {
      const handlers = host.rpcHandlers!;
      await handlers.setEffort({ sessionID: "s1", mode: "deep" });
      await handlers.requestPreview({ sessionID: "s1", path: "assets/pic.png", mode: "preview" });
      const before = await handlers.getState({ sessionID: "s1" });
      expect(before.effortMode).toBe("deep");
      expect((before.recentPreviews as unknown[]).length).toBe(1);

      queue.push({ type: "session.execution.succeeded", data: { sessionID: "s1" } });
      notify();
      const deadline = Date.now() + 2_000;
      while (
        !host.emitted.some(([name]) => name === "state.updated") &&
        Date.now() < deadline
      ) {
        await new Promise<void>((resolve) => setTimeout(resolve, 10));
      }
      const afterTurn = await handlers.getState({ sessionID: "s1" });
      expect(afterTurn.effortMode).toBe("deep");
      expect((afterTurn.recentPreviews as unknown[]).length).toBe(1);
      expect(afterTurn.activeWorkers).toEqual([]);
      expect(host.emitted.some(([name]) => name === "state.updated")).toBe(true);

      queue.push({ type: "session.deleted", data: { sessionID: "s1" } });
      notify();
      let afterDelete = await handlers.getState({ sessionID: "s1" });
      while (
        (afterDelete.effortMode !== "auto" ||
          (afterDelete.recentPreviews as unknown[]).length > 0) &&
        Date.now() < deadline
      ) {
        await new Promise<void>((resolve) => setTimeout(resolve, 10));
        afterDelete = await handlers.getState({ sessionID: "s1" });
      }
      expect(afterDelete.effortMode).toBe("auto");
      expect(afterDelete.recentPreviews).toEqual([]);
    } finally {
      await cleanup?.();
    }
  }, 20_000);
});

function delegateEvent(): BeforeExecuteEventLike {
  return {
    tool: "oc_delegate",
    sessionID: "s1",
    agent: "creative-director",
    input: { agent: "copywriter", description: "Write copy", prompt: "Write hero copy." },
  };
}
