import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Plugin } from "@opencode/plugin";
import { loadConfig } from "./config.js";
import { EffortStateManager } from "./effort-state.js";
import { loadRolePrompts, registerRoles } from "./roles.js";
import type { AgentEditorLike } from "./roles.js";
import { loadBundledSkills, registerBundledSkills } from "./skills.js";
import type { SkillEditorLike } from "./skills.js";
import {
  createBeforeExecuteHook,
  createContextHook,
  registerDelegationTool,
} from "./delegation.js";
import type { ToolEditorLike } from "./delegation.js";
import { registerCommands } from "./commands.js";
import type { CommandContextLike } from "./commands.js";
import { OcMediaRpc } from "./rpc.js";
import { createServerHandlers } from "./server-handlers.js";
import { resolveDirectorVariant } from "./server-state.js";
import { loadModelCatalog } from "./variants.js";
import type { ModelInfoLike } from "./variants.js";

export { OcMediaRpc, OcMediaRpcId } from "./rpc.js";
export {
  BUILT_IN_ROLES,
  DEFAULT_CONFIG,
  DEFAULT_ROLES,
  createDefaultConfig,
  getGlobalConfigPath,
  getProjectConfigPath,
  isEffortMode,
  isEffortTier,
  loadConfig,
} from "./config.js";
export type {
  EffortMode,
  EffortTier,
  GlobalConfig,
  LoadedConfig,
  OcMediaConfig,
  RoleConfig,
  RolePermission,
  RolePermissions,
  VariantsByEffort,
} from "./config.js";
export {
  formatModelRef,
  getAvailableVariantIds,
  loadModelCatalog,
  parseModelRef,
  resolveVariantForModel,
} from "./variants.js";
export type { ModelInfoLike, ParsedModelRef } from "./variants.js";
export { EffortStateManager, createEffortState, effortStorageKey } from "./effort-state.js";
export type { RecentPreview, StorageLike } from "./effort-state.js";
export { loadRolePrompts, registerRoles, toAgentPermissions } from "./roles.js";
export type { AgentEditorLike, AgentInfoLike, ResolvedPrompts } from "./roles.js";
export { loadBundledSkills, parseSkillFrontmatter, registerBundledSkills } from "./skills.js";
export type { BundledSkill, SkillEditorLike, SkillInfoLike } from "./skills.js";
export {
  classifyAssetPath,
  listWorkspaceAssets,
  resolveWorkspacePath,
} from "./workspace-assets.js";
export type { AssetKind, WorkspaceAsset } from "./workspace-assets.js";
export {
  DELEGATE_TOOL_NAME,
  SUBAGENT_TOOL_NAME,
  createBeforeExecuteHook,
  createContextHook,
  findModelInfo,
  registerDelegationTool,
  resolveModelRefParts,
} from "./delegation.js";
export type {
  BeforeExecuteEventLike,
  BeforeExecuteHook,
  BeforeExecuteHookOptions,
  ContextHook,
  ContextHookEventLike,
  DelegationContextLike,
  OcDelegateInput,
  ToolEditorLike,
} from "./delegation.js";
export { OC_EFFORT_COMMANDS, applyEffortMode, registerCommands } from "./commands.js";
export type {
  ApplyEffortResult,
  CommandContextLike,
  CommandDefinitionLike,
  CommandEditorLike,
  OcEffortCommand,
  RegisterCommandsOptions,
} from "./commands.js";

type HostContext = Plugin.Context;

interface RegistrationLike {
  dispose: () => Promise<void> | void;
}

type RpcEmit = (name: string, data: Record<string, unknown>) => Promise<void>;

const EXECUTION_EVENT_TYPES = [
  "session.execution.started",
  "session.execution.succeeded",
  "session.execution.failed",
  "session.execution.interrupted",
] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function textOf(value: unknown): string {
  return typeof value === "string" ? value : "";
}

async function disposeReverse(handles: readonly RegistrationLike[]): Promise<void> {
  for (let index = handles.length - 1; index >= 0; index -= 1) {
    try {
      await handles[index]?.dispose();
    } catch {
      // Continue disposing the remaining handles; one failure must not
      // strand the rest during rollback or cleanup.
    }
  }
}

function packageRootOf(): string {
  // Works for both `src/index.ts` (tests) and `dist/index.js` (built hosts):
  // the package root is always the parent of the containing directory.
  return join(dirname(fileURLToPath(import.meta.url)), "..");
}

/**
 * The oc-media server plugin: registers the six agency roles, bundled
 * methodology skills, the `oc_delegate` delegation tool, effort slash
 * commands, the RPC contract, and effort-aware delegation hooks. Partial
 * registrations are rolled back in reverse order on setup failure, and the
 * returned cleanup disposes every handle in reverse order while aborting
 * the execution-event stream.
 */
export default Plugin.define({
  id: "oc-media",
  async setup(ctx: HostContext) {
    const handles: RegistrationLike[] = [];
    const controller = new AbortController();
    let rpcEmit: RpcEmit | undefined;
    let streamDone: Promise<void> | undefined;

    try {
      const workspaceDir = String(ctx.location.directory ?? process.cwd());
      const packageRoot = packageRootOf();
      const loaded = loadConfig({
        workspaceDir,
        packageRoot,
        pluginOptions: ctx.options,
      });
      const config = loaded.config;
      for (const warning of loaded.warnings) {
        console.warn(`[oc-media] ${warning}`);
      }
      const storageAdapter = {
        get: async (key: string): Promise<unknown> => ctx.storage.get(key),
        set: async (key: string, value: unknown): Promise<void> => {
          await ctx.storage.set(key, value as Parameters<typeof ctx.storage.set>[1]);
        },
        remove: async (key: string): Promise<void> => ctx.storage.remove(key),
      };
      const effortState = new EffortStateManager(storageAdapter, config.global.defaultEffort);
      const prompts = loadRolePrompts(config, { workspaceDir, packageRoot });
      const bundledSkills = loadBundledSkills(packageRoot);
      const getModelCatalog = async (): Promise<ModelInfoLike[]> => loadModelCatalog(ctx);
      const commandCtx: CommandContextLike = ctx;

      const emitState = async (sessionID: string): Promise<void> => {
        if (!rpcEmit) return;
        try {
          const variant = await resolveDirectorVariant(
            ctx,
            config,
            effortState,
            getModelCatalog,
            sessionID,
          );
          await rpcEmit("state.updated", {
            sessionID,
            effortMode: await effortState.getEffort(sessionID),
            directorId: config.global.directorId,
            ...(variant ? { resolvedDirectorVariant: variant } : {}),
          });
        } catch {
          // RPC emission is best-effort; state itself is already persisted.
        }
      };

      const emitPreview = async (data: Record<string, unknown>): Promise<void> => {
        if (!rpcEmit) return;
        try {
          await rpcEmit("preview.requested", data);
        } catch {
          // Preview recording already succeeded; emission is best-effort.
        }
      };

      handles.push(
        await ctx.agent.transform((editor) => {
          // The host editor uses branded ids; the structural editor type from
          // roles.ts is the injection seam used for those branded strings.
          registerRoles(editor as unknown as AgentEditorLike, config, prompts);
        }),
      );
      handles.push(
        await ctx.skill.transform((editor) => {
          registerBundledSkills(editor as unknown as SkillEditorLike, bundledSkills);
        }),
      );
      handles.push(
        await ctx.tool.transform((editor) => {
          registerDelegationTool(editor as unknown as ToolEditorLike, config);
        }),
      );
      handles.push(
        await ctx.command.transform((editor) => {
          registerCommands(editor, {
            ctx: commandCtx,
            config,
            effortState,
            getModelCatalog,
            onStateChange: (sessionID) => emitState(sessionID),
          });
        }),
      );
      handles.push(await ctx.session.hook("context", createContextHook(config)));
      handles.push(
        await ctx.tool.hook(
          "execute.before",
          createBeforeExecuteHook({ ctx, config, effortState, getModelCatalog }),
        ),
      );

      const handlers = createServerHandlers({
        ctx,
        config,
        loaded,
        effortState,
        getModelCatalog,
        workspaceDir,
        emitState,
        emitPreview,
      });

      const rpcRegistration = await ctx.rpc.register(OcMediaRpc, handlers);
      handles.push(rpcRegistration);
      const emit = rpcRegistration.events.emit as unknown as RpcEmit;
      rpcEmit = async (name, data) => {
        await emit(name, data);
      };

      streamDone = (async (): Promise<void> => {
        try {
          const stream = ctx.event.subscribe({
            signal: controller.signal,
            types: EXECUTION_EVENT_TYPES,
          });
          for await (const event of stream) {
            if (controller.signal.aborted) break;
            const data: unknown = (event as { data?: unknown }).data;
            const sid = isRecord(data) ? textOf(data.sessionID) : "";
            if (!sid) continue;
            if (
              event.type === "session.execution.succeeded" ||
              event.type === "session.execution.failed" ||
              event.type === "session.execution.interrupted"
            ) {
              await effortState.clearSession(sid);
            }
          }
        } catch {
          // Aborts and transport closure end the stream quietly.
        }
      })();
    } catch (error) {
      controller.abort();
      if (streamDone) await streamDone.catch(() => undefined);
      await disposeReverse(handles);
      throw error;
    }

    return async (): Promise<void> => {
      controller.abort();
      if (streamDone) await streamDone.catch(() => undefined);
      await disposeReverse(handles);
    };
  },
});
