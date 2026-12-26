import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Plugin } from "@opencode/plugin";
import { loadConfig } from "./config.js";
import { WorkerWatchdog } from "./worker-watchdog.js";
import type { WorkerWatchdogContextLike } from "./worker-watchdog.js";
import { registerInitClientCommand } from "./client-workspace.js";
import type { InitClientCommandContextLike } from "./client-workspace.js";
import { EffortStateManager } from "./effort-state.js";
import { loadRolePrompts, registerRoles } from "./roles.js";
import type { AgentEditorLike } from "./roles.js";
import { loadBundledSkills, registerBundledSkills } from "./skills.js";
import type { SkillEditorLike } from "./skills.js";
import {
  createAfterExecuteHook,
  createBeforeExecuteHook,
  createContextHook,
  registerDelegationTool,
} from "./delegation.js";
import type { ToolEditorLike } from "./delegation.js";
import { watchSessionLifecycle } from "./lifecycle.js";
import { registerCommands } from "./commands.js";
import type { CommandContextLike } from "./commands.js";
import { OcStudioRpc } from "./rpc.js";
import type { WorkerUpdatedEvent } from "./rpc-tool-surfaces.js";
import { createServerHandlers } from "./server-handlers.js";
import { resolveDirectorVariant } from "./server-state.js";
import { createToolSurfaceManager } from "./tool-surfaces.js";
import type { ToolSurfaceManager } from "./tool-surfaces.js";
import { loadModelCatalog } from "./variants.js";
import type { ModelInfoLike } from "./variants.js";
import { registerDoctorTools } from "./doctor/doctor-tools.js";
import type { DoctorToolEditorLike, DoctorToolHostContextLike } from "./doctor/doctor-tools.js";
import { registerDoctorCommand } from "./doctor/doctor-command.js";
import type { DoctorCommandContextLike } from "./doctor/doctor-command.js";
import { registerFontsTool } from "./fonts/fonts-tool.js";
import type { FontsToolEditorLike } from "./fonts/fonts-tool.js";
import { registerIconsTool } from "./icons/icons-tool.js";
import type { IconsToolEditorLike } from "./icons/icons-tool.js";
import { registerInfographicTool } from "./infographic/infographic-tool.js";
import type { InfographicToolEditorLike } from "./infographic/infographic-tool.js";
import type { SessionWorkspaceContextLike } from "./session-workspace.js";

export { OcStudioRpc, OcStudioRpcId } from "./rpc.js";
export {
  BUILT_IN_ROLES, DEFAULT_ASSET_DIRS, DEFAULT_CONFIG, DEFAULT_ROLES, DEFAULT_WATCHDOG_CONFIG,
  createDefaultConfig, getGlobalConfigPath, getProjectConfigPath, isEffortMode, isEffortTier,
  loadConfig, resolveWatchdogConfig,
} from "./config.js";
export {
  OC_INIT_CLIENT_COMMAND_DESCRIPTION, OC_INIT_CLIENT_COMMAND_NAME, buildInitClientCommandText,
  initClientWorkspace, listWorkspaceProjects, registerInitClientCommand, resolveSharedLibraryDir,
} from "./client-workspace.js";
export type {
  InitClientCommandContextLike, InitClientWorkspaceOptions, InitClientWorkspaceResult,
  RegisterInitClientCommandOptions, WorkspaceProjectSummary,
} from "./client-workspace.js";
export type {
  EffortMode, EffortTier, GlobalConfig, LoadedConfig, OcStudioConfig, RoleConfig,
  RolePermission, RolePermissions, VariantsByEffort, WatchdogConfig,
} from "./config.js";
export {
  formatModelRef, getAvailableVariantIds, isPersistentVariant, loadModelCatalog,
  parseModelRef, resolveVariantForModel,
} from "./variants.js";
export type { ModelInfoLike, ParsedModelRef } from "./variants.js";
export { EffortStateManager, MAX_RECENT_PREVIEWS, createEffortState, effortStorageKey } from "./effort-state.js";
export type { RecentPreview, StorageLike, WorkerDetail, WorkerDetailInput, WorkerDetailPatch } from "./effort-state.js";
export { MAX_ACTIVITY_ENTRIES, MAX_WORKER_HISTORY_ENTRIES, WorkerActivityTracker } from "./worker-activity.js";
export type { ActivityEntry, ActivityEntryInput, ActivityKind } from "./worker-activity.js";
export {
  appendBoundedTail, createToolCallHistory, detectRepetitionLoop, recordToolCall,
  updateToolCallOutcome,
} from "./worker-watchdog-detectors.js";
export type {
  RepetitionLoopResult, ToolCallEntry, ToolCallHistory, ToolCallLoopResult,
} from "./worker-watchdog-detectors.js";
export {
  WATCHDOG_RECOVERY_INSTRUCTION_KEY, WORKER_DETAIL_EMIT_INTERVAL_MS, WorkerWatchdog,
  createWorkerWatchdog,
} from "./worker-watchdog.js";
export type {
  WatchdogHealth, WatchdogPhase, WorkerRecoveryInstruction, WorkerWatchdogContextLike,
  WorkerWatchdogEffortStateLike, WorkerWatchdogInstructionsEntryLike, WorkerWatchdogOptions,
  WorkerWatchdogSessionLike, WorkerWatchdogUpdateEvent,
} from "./worker-watchdog.js";
export {
  HYPERFRAMES_CAPABILITIES, HYPERFRAMES_TITLE, MAKEMYCLIP_CAPABILITIES, MAKEMYCLIP_TITLE,
  MAX_MANAGED_CLIP_PROCESSES, TOOL_SURFACE_LAUNCH_TIMEOUT_MS, createToolSurfaceManager,
  isLoopbackUrl, normalizeLoopbackUrl,
} from "./tool-surfaces.js";
export type {
  ToolSurfaceCallOptions, ToolSurfaceChildLike, ToolSurfaceExec, ToolSurfaceExecResult,
  ToolSurfaceManager, ToolSurfaceManagerOptions, ToolSurfaceSpawn,
} from "./tool-surfaces.js";
export type {
  AssetsChangedEvent, LaunchToolSurfaceInput, LaunchToolSurfaceOutput, ListToolSurfacesInput,
  ListToolSurfacesOutput, ReadToolContextInput, ReadToolContextOutput, StopToolSurfaceInput,
  StopToolSurfaceOutput, ToolSurfaceId, ToolSurfaceInfo, ToolSurfaceStatus, ToolSurfaceUpdatedEvent,
  WorkerUpdatedEvent,
} from "./rpc-tool-surfaces.js";
export { humanizeRoleId, loadRolePrompts, registerRoles, toAgentPermissions } from "./roles.js";
export type { AgentEditorLike, AgentInfoLike, ResolvedPrompts } from "./roles.js";
export { loadBundledSkills, parseSkillFrontmatter, registerBundledSkills } from "./skills.js";
export type { BundledSkill, SkillEditorLike, SkillInfoLike } from "./skills.js";
export {
  ASSET_EXTENSIONS, MAX_ASSET_LIST_LIMIT, SKIP_DIRS, classifyAssetPath, escapesRelativePath,
  listWorkspaceAssets, listWorkspaceAssetsListing, resolveWorkspacePath,
} from "./workspace-assets.js";
export type { AssetKind, AssetRole, WorkspaceAsset, WorkspaceAssetListing } from "./workspace-assets.js";
export {
  DELEGATE_TOOL_NAME, OC_DELEGATE_INPUT_SCHEMA, SUBAGENT_TOOL_NAME, createAfterExecuteHook,
  createBeforeExecuteHook, createContextHook, findModelInfo, registerDelegationTool, resolveModelRefParts,
} from "./delegation.js";
export type {
  AfterExecuteEventLike, AfterExecuteHook, AfterExecuteHookOptions, BeforeExecuteEventLike,
  BeforeExecuteHook, BeforeExecuteHookOptions, ContextHook, ContextHookEventLike, DelegationContextLike,
  OcDelegateInput, ToolEditorLike,
} from "./delegation.js";
export {
  clearDelegationWorkerTracking, createWorkerKey, releaseDelegatedWorker, trackDelegatedWorker,
} from "./delegation-workers.js";
export { OC_EFFORT_COMMANDS, applyEffortMode, registerCommands } from "./commands.js";
export type {
  ApplyEffortResult, CommandContextLike, CommandDefinitionLike, CommandEditorLike,
  OcEffortCommand, RegisterCommandsOptions,
} from "./commands.js";
export {
  DOCTOR_ALL_TARGETS,
  DOCTOR_OPTIONAL_TARGETS,
  DOCTOR_SCOPES,
  DOCTOR_TARGET_IDS,
  createDoctorDeps,
  doctorTargetTitle,
} from "./doctor/doctor-types.js";
export type {
  DoctorApplyAction,
  DoctorApplyActionStatus,
  DoctorApplyDiff,
  DoctorApplyResult,
  DoctorDeps,
  DoctorErrorCode,
  DoctorExec,
  DoctorExecOptions,
  DoctorExecResult,
  DoctorItem,
  DoctorReport,
  DoctorScope,
  DoctorStatus,
  DoctorTargetId,
} from "./doctor/doctor-types.js";
export {
  buildWindowsShimInvocation,
  findOnPath,
  getEnvValue,
  refreshWindowsPathDirs,
  resolveCommandOnPathSync,
  runCapture,
  runStream,
  scrubSecretEnv,
} from "./doctor/doctor-proc.js";
export {
  OPENCODE_MCP_SERVERS,
  applyOpenCodeConfigPatch,
  defaultMcpCommand,
  existingMcpSkillDirs,
  isOcStudioPluginReference,
  isUsableMcpEntry,
  parseJsonc,
  patchOpenCodeConfigText,
  repoRootOf,
  stripJsonc,
  writeFileAtomicSync,
} from "./doctor/doctor-config-patch.js";
export type {
  ApplyOpenCodePatchOptions,
  MakeMyClipPatchOptions,
  OpenCodeMcpServerName,
  PatchOpenCodeOptions,
  PatchOpenCodeResult,
} from "./doctor/doctor-config-patch.js";
export {
  OC_FONTS_INPUT_SCHEMA,
  OC_FONTS_TOOL_NAME,
  registerFontsTool,
} from "./fonts/fonts-tool.js";
export type { FontsToolEditorLike, RegisterFontsToolOptions } from "./fonts/fonts-tool.js";
export {
  OC_ICONS_INPUT_SCHEMA,
  OC_ICONS_OUTPUT_SCHEMA,
  OC_ICONS_TOOL_NAME,
  registerIconsTool,
} from "./icons/icons-tool.js";
export type { IconsToolEditorLike, RegisterIconsToolOptions } from "./icons/icons-tool.js";
export {
  ICON_CDN_HOST,
  LUCIDE_STATIC_VERSION,
  MAX_ICON_CATALOG_BYTES,
  MAX_ICON_SVG_BYTES,
  assertAllowedIconUrl,
  clearIconCatalogCache,
  lucideIconUrl,
  sanitizeLucideSvg,
  searchIconCatalog,
} from "./icons/icons-catalog.js";
export type { IconCatalogEntry, IconFetchOptions } from "./icons/icons-catalog.js";
export { MAX_ICONS_PER_INSTALL, installIcons, listLocalIcons } from "./icons/icons-install.js";
export type { IconLibraryOptions, InstallIconsResult, InstalledIcon, LocalIconRecord } from "./icons/icons-install.js";
export {
  OC_INFOGRAPHIC_INPUT_SCHEMA,
  OC_INFOGRAPHIC_OUTPUT_SCHEMA,
  OC_INFOGRAPHIC_TOOL_NAME,
  registerInfographicTool,
} from "./infographic/infographic-tool.js";
export type { InfographicToolEditorLike, RegisterInfographicToolOptions } from "./infographic/infographic-tool.js";
export {
  ANTV_INFOGRAPHIC_VERSION,
  EMA_TORCH_SPEC,
  antvInfographicModulePath,
  emaLightningVenvDir,
  planAntvInfographicInstall,
  probeAntvInfographic,
  planEmaLightningInstall,
  probeEmaLightning,
  probeTesseract,
  tessdataUserDir,
} from "./doctor/doctor-optional-tools.js";
export {
  checkTextGlyphs,
  detectRequiredSubsets,
  inspectFontBuffer,
} from "./fonts/fonts-cmap.js";
export type { ParsedFontInfo, TextGlyphCoverage } from "./fonts/fonts-cmap.js";
export {
  ALLOWED_FONT_HOSTS,
  DEFAULT_INSTALL_WEIGHTS,
  MAX_CATALOG_BYTES,
  MAX_CSS_BYTES,
  MAX_WEIGHTS_PER_INSTALL,
  assertAllowedFontUrl,
  clearFontCatalogCache,
  normalizeInstallWeights,
  resolveGoogleFontTtfUrls,
  searchFontCatalog,
} from "./fonts/fonts-catalog.js";
export type { FontCatalogEntry, FontSearchOptions, ResolvedFontDownload } from "./fonts/fonts-catalog.js";
export {
  installGoogleFont,
  listLocalFonts,
  resolveUserFontsDir,
} from "./fonts/fonts-install.js";
export type { FontEnvOptions, InstallFontResult, InstalledFontFile, LocalFontRecord } from "./fonts/fonts-install.js";
export {
  OC_DOCTOR_APPLY_INPUT_SCHEMA,
  OC_DOCTOR_APPLY_OUTPUT_SCHEMA,
  OC_DOCTOR_APPLY_TOOL_NAME,
  OC_DOCTOR_INPUT_SCHEMA,
  OC_DOCTOR_OUTPUT_SCHEMA,
  OC_DOCTOR_TOOL_NAME,
  formatDoctorApplyResult,
  formatDoctorReport,
  registerDoctorTools,
} from "./doctor/doctor-tools.js";
export type {
  DoctorToolContextLike,
  DoctorToolDefinitionLike,
  DoctorToolEditorLike,
  DoctorToolHostContextLike,
  DoctorToolResultLike,
  RegisterDoctorToolsOptions,
} from "./doctor/doctor-tools.js";
export {
  OC_DOCTOR_COMMAND_DESCRIPTION,
  OC_DOCTOR_COMMAND_NAME,
  buildDoctorCommandText,
  registerDoctorCommand,
} from "./doctor/doctor-command.js";
export type {
  DoctorCommandContextLike,
  DoctorCommandSessionLike,
  RegisterDoctorCommandOptions,
} from "./doctor/doctor-command.js";
export {
  applyDoctor,
  planInstallTarget,
} from "./doctor/doctor-installers.js";
export type {
  DoctorApplyOptions,
  DoctorInstallPlan,
  DoctorInstallStep,
} from "./doctor/doctor-installers.js";
export {
  applyOcStudioModels,
  loadOcStudioModelsPreset,
  probeOcStudioModels,
} from "./doctor/doctor-models.js";
export type {
  OcStudioModelsPreset,
  OcStudioModelsPresetRole,
} from "./doctor/doctor-models.js";
export {
  detectMakeMyClipConfig,
  distNeedsRebuild,
  inspectOpenCodeConfig,
  isProjectConfigPath,
  normalizeMcpEntries,
  probeEnvironment,
  probeOcStudioConfig,
  probeOpenCodeConfig,
  probeOpenCodeMcp,
  probeRepoUpdate,
  runDoctor,
  staleWorkspacePackages,
} from "./doctor/doctor-probes-env.js";
export type { DoctorMcpEntry, OpenCodeConfigFindings } from "./doctor/doctor-probes-env.js";
export {
  applyRealesrganInstall,
  edgeTtsVenvDir,
  installEdgeTts,
  planEdgeTtsInstall,
  planRembgInstall,
  planUvPipxToolInstall,
  probeEdgeTts,
  realesrganInstallDir,
  rembgVenvDir,
} from "./doctor/doctor-local-tools.js";
export {
  MAX_WHISPER_CPP_DOWNLOAD_BYTES,
  MAX_WHISPER_MODEL_DOWNLOAD_BYTES,
  MAKEMYCLIP_MIN_NODE_MAJOR,
  WHISPER_CPP_RELEASE_SHA256,
  WHISPER_CPP_RELEASE_TAG,
  WHISPER_CPP_RELEASE_URLS,
  WHISPER_MODEL_MIN_BYTES,
  WHISPER_MODEL_OVERRIDE_MIN_BYTES,
  WHISPER_SMALL_MODEL_BYTES,
  WHISPER_SMALL_MODEL_SHA256,
  WHISPER_SMALL_MODEL_URL,
  probeMakeMyClip,
  probeMakeMyClipSkills,
  probeScenedetect,
  probeWhisperCpp,
  probeWhisperModel,
  scenedetectVenvDir,
  whisperCppReleaseSha256,
  whisperCppReleaseUrl,
  whisperInstallDir,
  whisperModelDir,
  whisperModelPath,
} from "./doctor/doctor-video-tools.js";
export {
  applyWhisperCppInstall,
  applyWhisperModelInstall,
  planMakeMyClipInstall,
  planMakeMyClipSkillsInstall,
  planScenedetectInstall,
} from "./doctor/doctor-video-install.js";
export {
  HYPERFRAMES_ALLOWED_SKILLS,
  HYPERFRAMES_CORE_SKILLS,
  hyperframesSkillRoots,
  probeApps,
  probeFfmpeg,
  probeGimp,
  probeHyperframes,
  probeHyperframesSkills,
  probeInkscape,
  probeKrita,
  probeNode,
  probeRealesrgan,
  probeRembg,
  probeYtDlp,
} from "./doctor/doctor-probes-apps.js";
export {
  installKritaBridge,
  probeKritaBridge,
  resolveBundledPykritaDir,
  resolveKritaBridgePaths,
} from "./doctor/doctor-krita-bridge.js";

type HostContext = Plugin.Context;

interface RegistrationLike {
  dispose: () => Promise<void> | void;
}

type RpcEmit = (name: string, data: Record<string, unknown>) => Promise<void>;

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
 * The oc-studio server plugin: registers the six agency roles, bundled
 * methodology skills, the `oc_delegate` delegation tool, effort slash
 * commands, the RPC contract, and effort-aware delegation hooks. Partial
 * registrations are rolled back in reverse order on setup failure, and the
 * returned cleanup disposes every handle in reverse order while aborting
 * the execution-event stream.
 */
export default Plugin.define({
  id: "oc-studio",
  async setup(ctx: HostContext) {
    const handles: RegistrationLike[] = [];
    const ownedRoleIds = new Set<string>();
    const controller = new AbortController();
    let rpcEmit: RpcEmit | undefined;
    let streamDone: Promise<void> | undefined;
    let toolSurfaces: ToolSurfaceManager | undefined;
    let watchdog: WorkerWatchdog | undefined;

    try {
      const workspaceDir = String(ctx.location.directory ?? process.cwd());
      const packageRoot = packageRootOf();
      const loaded = loadConfig({
        workspaceDir,
        packageRoot,
        pluginOptions: ctx.options,
      });
      const config = loaded.config;
      // Single mutable owner, refreshed on every agent.transform replay.
      let currentLoaded = loaded;
      const getConfig = () => currentLoaded.config;
      for (const warning of loaded.warnings) {
        console.warn(`[oc-studio] ${warning}`);
      }
      const storageAdapter = {
        get: async (key: string): Promise<unknown> => ctx.storage.get(key),
        set: async (key: string, value: unknown): Promise<void> => {
          await ctx.storage.set(key, value as Parameters<typeof ctx.storage.set>[1]);
        },
        remove: async (key: string): Promise<void> => ctx.storage.remove(key),
      };
      const effortState = new EffortStateManager(storageAdapter, config.global.defaultEffort);
      const bundledSkills = loadBundledSkills(packageRoot);
      const getModelCatalog = async (): Promise<ModelInfoLike[]> => loadModelCatalog(ctx);
      const commandCtx: CommandContextLike = ctx;
      const doctorModelHost = ctx as unknown as {
        model?: { list?: () => Promise<unknown> | unknown };
      };
      const listDoctorModels = (): Promise<unknown> | unknown =>
        typeof doctorModelHost.model?.list === "function" ? doctorModelHost.model.list() : [];

      const emitState = async (sessionID: string): Promise<void> => {
        if (!rpcEmit) return;
        try {
          const config = getConfig();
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

      const emitAuxEvent = async (
        name: string,
        data: Record<string, unknown>,
      ): Promise<void> => {
        if (!rpcEmit) return;
        try {
          await rpcEmit(name, data);
        } catch {
          // Auxiliary RPC events are best-effort observability only.
        }
      };
      // The manager reports every surface change, including crashes, so the
      // handlers are not given a second emitter.
      toolSurfaces = createToolSurfaceManager({
        workspaceDir,
        onSurfaceChange: (event) => emitAuxEvent("toolSurface.updated", { ...event }),
      });

      handles.push(
        await ctx.agent.transform((editor) => {
          // Re-read config and prompts on every replay so role model updates
          // from oc-studio.json (including oc_doctor_apply) apply immediately
          // after ctx.agent.reload() without restarting the host.
          currentLoaded = loadConfig({
            workspaceDir,
            packageRoot,
            pluginOptions: ctx.options,
          });
          const freshConfig = currentLoaded.config;
          const freshPrompts = loadRolePrompts(freshConfig, { workspaceDir, packageRoot });
          // The host editor uses branded ids; the structural editor type from
          // roles.ts is the injection seam used for those branded strings.
          registerRoles(editor as unknown as AgentEditorLike, freshConfig, freshPrompts, {
            ownedRoleIds,
          });
        }),
      );
      handles.push(
        await ctx.skill.transform((editor) => {
          registerBundledSkills(editor as unknown as SkillEditorLike, bundledSkills);
        }),
      );
      handles.push(
        await ctx.tool.transform((editor) => {
          registerDelegationTool(editor as unknown as ToolEditorLike, getConfig());
          registerDoctorTools(editor as unknown as DoctorToolEditorLike, {
            workspaceDir,
            packageRoot,
            ctx: ctx as unknown as DoctorToolHostContextLike,
            deps: { listModels: listDoctorModels },
          });
          registerFontsTool(editor as unknown as FontsToolEditorLike, {
            workspaceDir,
            config: getConfig(),
            ctx: ctx as unknown as SessionWorkspaceContextLike,
          });
          registerIconsTool(editor as unknown as IconsToolEditorLike, {
            workspaceDir,
            config: getConfig(),
            ctx: ctx as unknown as SessionWorkspaceContextLike,
          });
          registerInfographicTool(editor as unknown as InfographicToolEditorLike, {
            workspaceDir,
            config: getConfig(),
            ctx: ctx as unknown as SessionWorkspaceContextLike,
          });
        }),
      );
      handles.push(
        await ctx.command.transform((editor) => {
          registerCommands(editor, {
            ctx: commandCtx,
            config: getConfig(),
            getConfig,
            effortState,
            getModelCatalog,
            onStateChange: (sessionID) => emitState(sessionID),
          });
          registerDoctorCommand(editor, {
            ctx: ctx as unknown as DoctorCommandContextLike,
            workspaceDir,
            packageRoot,
            deps: { listModels: listDoctorModels },
          });
          registerInitClientCommand(editor, {
            ctx: ctx as unknown as InitClientCommandContextLike,
            workspaceDir,
          });
        }),
      );
      const onWorkerChange = (event: WorkerUpdatedEvent) => emitAuxEvent("worker.updated", { ...event });
      const delegationOptions = {
        ctx,
        config,
        getConfig,
        effortState,
        getModelCatalog,
        onWorkerChange,
        getChildReuseState: (id: string) => watchdog?.getChildReuseState(id),
      };
      handles.push(await ctx.session.hook("context", createContextHook(getConfig)));
      handles.push(
        await ctx.tool.hook("execute.before", createBeforeExecuteHook(delegationOptions)),
      );
      handles.push(
        await ctx.tool.hook("execute.after", createAfterExecuteHook(delegationOptions)),
      );

      let invalidateToolHealth: (() => void) | undefined;
      const handlers = createServerHandlers({
        ctx, config, loaded, getConfig, getLoaded: () => currentLoaded,
        effortState, getModelCatalog, workspaceDir, emitState, emitPreview, toolSurfaces,
        onRegisterToolHealthInvalidator: (fn) => { invalidateToolHealth = fn; },
      });
      const rpcRegistration = await ctx.rpc.register(OcStudioRpc, handlers);
      handles.push(rpcRegistration);
      const emit = rpcRegistration.events.emit as unknown as RpcEmit;
      rpcEmit = async (name, data) => { await emit(name, data); };
      watchdog = new WorkerWatchdog({
        ctx: ctx as unknown as WorkerWatchdogContextLike,
        getConfig: () => getConfig().global.watchdog,
        effortState,
        signal: controller.signal,
        onWorkerChange,
        emitState,
      });
      streamDone = watchSessionLifecycle(ctx, {
        signal: controller.signal,
        effortState,
        emitState,
        watchdog,
        onWorkerChange,
        onMcpStatusChanged: () => { invalidateToolHealth?.(); return emitState(""); },
        reconnect: true,
      });
    } catch (error) {
      controller.abort();
      watchdog?.dispose();
      if (streamDone) await streamDone.catch(() => undefined);
      if (toolSurfaces) await toolSurfaces.dispose().catch(() => undefined);
      await disposeReverse(handles);
      throw error;
    }

    return async (): Promise<void> => {
      controller.abort();
      watchdog?.dispose();
      if (streamDone) await streamDone.catch(() => undefined);
      if (toolSurfaces) await toolSurfaces.dispose().catch(() => undefined);
      await disposeReverse(handles);
    };
  },
});
