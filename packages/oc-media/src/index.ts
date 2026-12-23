import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Plugin } from "@opencode/plugin";
import { isEffortMode, isEffortTier, loadConfig } from "./config.js";
import type { EffortMode, OcMediaConfig } from "./config.js";
import { EffortStateManager } from "./effort-state.js";
import { loadRolePrompts, registerRoles } from "./roles.js";
import type { AgentEditorLike } from "./roles.js";
import { loadBundledSkills, registerBundledSkills } from "./skills.js";
import type { SkillEditorLike } from "./skills.js";
import {
  createBeforeExecuteHook,
  createContextHook,
  findModelInfo,
  registerDelegationTool,
  resolveModelRefParts,
} from "./delegation.js";
import type { ModelRefParts, ToolEditorLike } from "./delegation.js";
import { applyEffortMode, registerCommands } from "./commands.js";
import type { CommandContextLike } from "./commands.js";
import { OcMediaRpc } from "./rpc.js";
import { ASSET_KIND_VALUES, PREVIEW_MODE_VALUES } from "./rpc.js";
import { loadModelCatalog, resolveVariantForModel } from "./variants.js";
import type { ModelInfoLike } from "./variants.js";
import { listWorkspaceAssets, resolveWorkspacePath } from "./workspace-assets.js";
import type { AssetKind } from "./workspace-assets.js";
import { isHttpUrl, resolveSessionWorkspaceRoot } from "./session-workspace.js";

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

async function sessionModelParts(
  ctx: HostContext,
  sessionID: string,
): Promise<ModelRefParts | undefined> {
  try {
    const raw: unknown = await ctx.session.get({ sessionID });
    if (!isRecord(raw)) return undefined;
    const info = isRecord(raw.data) ? raw.data : raw;
    return resolveModelRefParts(info.model);
  } catch {
    return undefined;
  }
}

async function agentModelParts(
  ctx: HostContext,
  agentID: string,
): Promise<ModelRefParts | undefined> {
  try {
    const raw: unknown = await ctx.agent.get({ agentID });
    if (!isRecord(raw)) return undefined;
    const info = isRecord(raw.data) ? raw.data : raw;
    return resolveModelRefParts(info.model);
  } catch {
    return undefined;
  }
}

async function resolveDirectorVariant(
  ctx: HostContext,
  config: OcMediaConfig,
  effortState: EffortStateManager,
  getModelCatalog: () => Promise<ModelInfoLike[]>,
  sessionID: string,
): Promise<string | undefined> {
  try {
    const director = config.roles[config.global.directorId];
    const locked = await effortState.getExplicitEffort(sessionID);
    const fallback = effortState.getDefaultMode();
    const tier = isEffortTier(locked)
      ? locked
      : isEffortTier(director?.defaultEffort)
        ? director.defaultEffort
        : isEffortTier(fallback)
          ? fallback
          : "balanced";
    let base = resolveModelRefParts(director?.model ?? undefined);
    if (!base) base = await sessionModelParts(ctx, sessionID);
    if (!base) base = await agentModelParts(ctx, config.global.directorId);
    if (!base) return undefined;
    const catalog = await getModelCatalog();
    return resolveVariantForModel(findModelInfo(catalog, base), tier, director?.variantsByEffort);
  } catch {
    return undefined;
  }
}

function roleSummaries(config: OcMediaConfig): Record<string, unknown>[] {
  return Object.entries(config.roles).map(([id, role]) => ({
    id,
    name: role.name?.trim() ? role.name.trim() : id,
    mode: role.mode ?? "subagent",
    description: role.description ?? "",
    ...(typeof role.model === "string" && role.model.trim().length > 0
      ? { model: role.model }
      : {}),
    defaultEffort: role.defaultEffort ?? "auto",
    disabled: role.disabled ?? false,
    promptFile: role.promptFile ?? "",
    defaultSkills: [...(role.defaultSkills ?? [])],
    variantsByEffort: { ...(role.variantsByEffort ?? {}) },
  }));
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
          const variant = await resolveDirectorVariant(ctx, config, effortState, getModelCatalog, sessionID);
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

      const handlers = {
        getState: async (input: unknown) => {
          const sessionID = isRecord(input) ? textOf(input.sessionID) : "";
          const effortMode = await effortState.getEffort(sessionID);
          const variant = await resolveDirectorVariant(ctx, config, effortState, getModelCatalog, sessionID);
          return {
            effortMode,
            ...(variant ? { resolvedDirectorVariant: variant } : {}),
            directorId: config.global.directorId,
            configPaths: {
              global: loaded.configPaths.global,
              ...(loaded.configPaths.project
                ? { project: loaded.configPaths.project }
                : {}),
              loaded: [...loaded.configPaths.loaded],
            },
            roles: roleSummaries(config),
            activeWorkers: effortState.getActiveWorkers(sessionID),
            recentPreviews: effortState.getRecentPreviews(sessionID).map((preview) => ({
              path: preview.path,
              ...(preview.mode ? { mode: preview.mode } : {}),
              ...(preview.compareWith ? { compareWith: preview.compareWith } : {}),
              requestedAt: preview.requestedAt,
            })),
          };
        },
        setEffort: async (input: unknown) => {
          const record = isRecord(input) ? input : {};
          const sessionID = textOf(record.sessionID);
          const rawMode = textOf(record.mode);
          const mode: EffortMode = isEffortMode(rawMode) ? rawMode : "auto";
          const result = await applyEffortMode(
            { ctx: commandCtx, config, effortState, getModelCatalog },
            sessionID,
            mode,
          );
          await emitState(sessionID);
          return {
            effortMode: result.effortMode,
            ...(result.appliedModel ? { appliedModel: result.appliedModel } : {}),
            ...(result.warning ? { warning: result.warning } : {}),
          };
        },
        listAssets: async (input: unknown) => {
          const record = isRecord(input) ? input : {};
          const sessionID = textOf(record.sessionID);
          const sessionWorkspace = await resolveSessionWorkspaceRoot(
            ctx,
            sessionID,
            workspaceDir,
          );
          const rawKind = textOf(record.kind);
          const kind: AssetKind | undefined = (
            ASSET_KIND_VALUES as readonly string[]
          ).includes(rawKind)
            ? (rawKind as AssetKind)
            : undefined;
          const rawLimit = record.limit;
          const limit =
            typeof rawLimit === "number" && Number.isFinite(rawLimit)
              ? Math.max(0, Math.min(100, Math.floor(rawLimit)))
              : 100;
          const assets = listWorkspaceAssets(
            sessionWorkspace,
            config.global.assetDirs,
            kind,
            limit,
          );
          return {
            workspaceRoot: sessionWorkspace,
            assets: assets.map((asset) => ({
              path: asset.path,
              absolutePath: asset.absolutePath,
              kind: asset.kind,
              sizeBytes: asset.sizeBytes,
              ...(asset.modifiedAt ? { modifiedAt: asset.modifiedAt } : {}),
            })),
          };
        },
        requestPreview: async (input: unknown) => {
          const record = isRecord(input) ? input : {};
          const sessionID = textOf(record.sessionID);
          const rawPath = textOf(record.path);
          const rawMode = textOf(record.mode);
          const mode = (PREVIEW_MODE_VALUES as readonly string[]).includes(rawMode)
            ? rawMode
            : undefined;
          if (!mode) {
            return {
              ok: false,
              normalizedPath: rawPath,
              error: "Unsupported preview mode.",
            };
          }
          const rawCompare =
            typeof record.compareWith === "string" ? record.compareWith : undefined;
          const sessionWorkspace = await resolveSessionWorkspaceRoot(
            ctx,
            sessionID,
            workspaceDir,
          );
          const normalizedPath = isHttpUrl(rawPath)
            ? rawPath
            : resolveWorkspacePath(sessionWorkspace, rawPath);
          if (normalizedPath === undefined) {
            return {
              ok: false,
              normalizedPath: rawPath,
              error: "Path is outside the workspace.",
            };
          }
          let compareWithPath: string | undefined;
          if (rawCompare !== undefined && rawCompare.trim().length > 0) {
            compareWithPath = isHttpUrl(rawCompare)
              ? rawCompare
              : resolveWorkspacePath(sessionWorkspace, rawCompare);
            if (compareWithPath === undefined) {
              return {
                ok: false,
                normalizedPath,
                error: "compareWith path is outside the workspace.",
              };
            }
          }
          effortState.addRecentPreview(sessionID, {
            path: normalizedPath,
            mode,
            ...(compareWithPath ? { compareWith: compareWithPath } : {}),
          });
          if (rpcEmit) {
            try {
              await rpcEmit("preview.requested", {
                sessionID,
                path: normalizedPath,
                mode,
                ...(compareWithPath ? { compareWith: compareWithPath } : {}),
              });
            } catch {
              // Preview recording already succeeded; emission is best-effort.
            }
          }
          return {
            ok: true,
            normalizedPath,
            ...(compareWithPath ? { compareWithPath } : {}),
          };
        },
      };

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
              effortState.clearWorkers(sid);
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
