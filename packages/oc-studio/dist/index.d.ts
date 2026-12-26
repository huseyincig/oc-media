import { Plugin } from "@opencode/plugin";
export { OcStudioRpc, OcStudioRpcId } from "./rpc.js";
export { BUILT_IN_ROLES, DEFAULT_ASSET_DIRS, DEFAULT_CONFIG, DEFAULT_ROLES, DEFAULT_WATCHDOG_CONFIG, createDefaultConfig, getGlobalConfigPath, getProjectConfigPath, isEffortMode, isEffortTier, loadConfig, resolveWatchdogConfig, } from "./config.js";
export { OC_INIT_CLIENT_COMMAND_DESCRIPTION, OC_INIT_CLIENT_COMMAND_NAME, buildInitClientCommandText, initClientWorkspace, listWorkspaceProjects, registerInitClientCommand, resolveSharedLibraryDir, } from "./client-workspace.js";
export type { InitClientCommandContextLike, InitClientWorkspaceOptions, InitClientWorkspaceResult, RegisterInitClientCommandOptions, WorkspaceProjectSummary, } from "./client-workspace.js";
export type { EffortMode, EffortTier, GlobalConfig, LoadedConfig, OcStudioConfig, RoleConfig, RoleFallback, RolePermission, RolePermissions, VariantsByEffort, WatchdogConfig, FallbackConfig, QaConfig, ToolSurfacesConfig, } from "./config.js";
export { formatModelRef, getAvailableVariantIds, isPersistentVariant, loadModelCatalog, parseModelRef, resolveVariantForModel, } from "./variants.js";
export type { ModelInfoLike, ParsedModelRef } from "./variants.js";
export { EffortStateManager, MAX_RECENT_PREVIEWS, createEffortState, effortStorageKey } from "./effort-state.js";
export type { RecentPreview, StorageLike, WorkerDetail, WorkerDetailInput, WorkerDetailPatch } from "./effort-state.js";
export { MAX_ACTIVITY_ENTRIES, MAX_WORKER_HISTORY_ENTRIES, WorkerActivityTracker } from "./worker-activity.js";
export type { ActivityEntry, ActivityEntryInput, ActivityKind } from "./worker-activity.js";
export { appendBoundedTail, createToolCallHistory, detectRepetitionLoop, recordToolCall, updateToolCallOutcome, } from "./worker-watchdog-detectors.js";
export type { RepetitionLoopResult, ToolCallEntry, ToolCallHistory, ToolCallLoopResult, } from "./worker-watchdog-detectors.js";
export { WATCHDOG_RECOVERY_INSTRUCTION_KEY, WORKER_DETAIL_EMIT_INTERVAL_MS, WorkerWatchdog, createWorkerWatchdog, } from "./worker-watchdog.js";
export type { WatchdogHealth, WatchdogPhase, WorkerRecoveryInstruction, WorkerWatchdogContextLike, WorkerWatchdogEffortStateLike, WorkerWatchdogInstructionsEntryLike, WorkerWatchdogOptions, WorkerWatchdogSessionLike, WorkerWatchdogUpdateEvent, } from "./worker-watchdog.js";
export { HYPERFRAMES_CAPABILITIES, HYPERFRAMES_TITLE, MAKEMYCLIP_CAPABILITIES, MAKEMYCLIP_TITLE, MAX_MANAGED_CLIP_PROCESSES, TOOL_SURFACE_LAUNCH_TIMEOUT_MS, createToolSurfaceManager, isLoopbackUrl, normalizeLoopbackUrl, } from "./tool-surfaces.js";
export type { ToolSurfaceCallOptions, ToolSurfaceChildLike, ToolSurfaceExec, ToolSurfaceExecResult, ToolSurfaceManager, ToolSurfaceManagerOptions, ToolSurfaceSpawn, } from "./tool-surfaces.js";
export type { AssetsChangedEvent, LaunchToolSurfaceInput, LaunchToolSurfaceOutput, ListToolSurfacesInput, ListToolSurfacesOutput, ReadToolContextInput, ReadToolContextOutput, StopToolSurfaceInput, StopToolSurfaceOutput, ToolSurfaceId, ToolSurfaceInfo, ToolSurfaceStatus, ToolSurfaceUpdatedEvent, WorkerUpdatedEvent, } from "./rpc-tool-surfaces.js";
export { humanizeRoleId, loadRolePrompts, registerRoles, toAgentPermissions } from "./roles.js";
export type { AgentEditorLike, AgentInfoLike, ResolvedPrompts } from "./roles.js";
export { loadBundledSkills, parseSkillFrontmatter, registerBundledSkills } from "./skills.js";
export type { BundledSkill, SkillEditorLike, SkillInfoLike } from "./skills.js";
export { ASSET_EXTENSIONS, MAX_ASSET_LIST_LIMIT, SKIP_DIRS, classifyAssetPath, escapesRelativePath, listWorkspaceAssets, listWorkspaceAssetsListing, resolveWorkspacePath, } from "./workspace-assets.js";
export type { AssetKind, AssetRole, WorkspaceAsset, WorkspaceAssetListing } from "./workspace-assets.js";
export { DELEGATE_TOOL_NAME, OC_DELEGATE_INPUT_SCHEMA, SUBAGENT_TOOL_NAME, createAfterExecuteHook, createBeforeExecuteHook, createContextHook, findModelInfo, registerDelegationTool, resolveModelRefParts, } from "./delegation.js";
export type { AfterExecuteEventLike, AfterExecuteHook, AfterExecuteHookOptions, BeforeExecuteEventLike, BeforeExecuteHook, BeforeExecuteHookOptions, ContextHook, ContextHookEventLike, DelegationContextLike, OcDelegateInput, ToolEditorLike, } from "./delegation.js";
export { clearDelegationWorkerTracking, createWorkerKey, releaseDelegatedWorker, trackDelegatedWorker, } from "./delegation-workers.js";
export { OC_EFFORT_COMMANDS, applyEffortMode, registerCommands } from "./commands.js";
export type { ApplyEffortResult, CommandContextLike, CommandDefinitionLike, CommandEditorLike, OcEffortCommand, RegisterCommandsOptions, } from "./commands.js";
export { DOCTOR_ALL_TARGETS, DOCTOR_OPTIONAL_TARGETS, DOCTOR_SCOPES, DOCTOR_TARGET_IDS, createDoctorDeps, doctorTargetTitle, } from "./doctor/doctor-types.js";
export type { DoctorApplyAction, DoctorApplyActionStatus, DoctorApplyDiff, DoctorApplyResult, DoctorDeps, DoctorErrorCode, DoctorExec, DoctorExecOptions, DoctorExecResult, DoctorItem, DoctorReport, DoctorScope, DoctorStatus, DoctorTargetId, } from "./doctor/doctor-types.js";
export { buildWindowsShimInvocation, findOnPath, getEnvValue, refreshWindowsPathDirs, resolveCommandOnPathSync, runCapture, runStream, scrubSecretEnv, } from "./doctor/doctor-proc.js";
export { OPENCODE_MCP_SERVERS, applyOpenCodeConfigPatch, defaultMcpCommand, existingMcpSkillDirs, isOcStudioPluginReference, isUsableMcpEntry, parseJsonc, patchOpenCodeConfigText, repoRootOf, stripJsonc, writeFileAtomicSync, } from "./doctor/doctor-config-patch.js";
export type { ApplyOpenCodePatchOptions, MakeMyClipPatchOptions, OpenCodeMcpServerName, PatchOpenCodeOptions, PatchOpenCodeResult, } from "./doctor/doctor-config-patch.js";
export { OC_FONTS_INPUT_SCHEMA, OC_FONTS_TOOL_NAME, registerFontsTool, } from "./fonts/fonts-tool.js";
export type { FontsToolEditorLike, RegisterFontsToolOptions } from "./fonts/fonts-tool.js";
export { OC_ICONS_INPUT_SCHEMA, OC_ICONS_OUTPUT_SCHEMA, OC_ICONS_TOOL_NAME, registerIconsTool, } from "./icons/icons-tool.js";
export type { IconsToolEditorLike, RegisterIconsToolOptions } from "./icons/icons-tool.js";
export { ICON_CDN_HOST, LUCIDE_STATIC_VERSION, MAX_ICON_CATALOG_BYTES, MAX_ICON_SVG_BYTES, assertAllowedIconUrl, clearIconCatalogCache, lucideIconUrl, sanitizeLucideSvg, searchIconCatalog, } from "./icons/icons-catalog.js";
export type { IconCatalogEntry, IconFetchOptions } from "./icons/icons-catalog.js";
export { MAX_ICONS_PER_INSTALL, installIcons, listLocalIcons } from "./icons/icons-install.js";
export type { IconLibraryOptions, InstallIconsResult, InstalledIcon, LocalIconRecord } from "./icons/icons-install.js";
export { OC_INFOGRAPHIC_INPUT_SCHEMA, OC_INFOGRAPHIC_OUTPUT_SCHEMA, OC_INFOGRAPHIC_TOOL_NAME, registerInfographicTool, } from "./infographic/infographic-tool.js";
export type { InfographicToolEditorLike, RegisterInfographicToolOptions } from "./infographic/infographic-tool.js";
export { ANTV_INFOGRAPHIC_VERSION, EMA_TORCH_SPEC, antvInfographicModulePath, emaLightningVenvDir, planAntvInfographicInstall, probeAntvInfographic, planEmaLightningInstall, probeEmaLightning, probeTesseract, tessdataUserDir, } from "./doctor/doctor-optional-tools.js";
export { checkTextGlyphs, detectRequiredSubsets, inspectFontBuffer, } from "./fonts/fonts-cmap.js";
export type { ParsedFontInfo, TextGlyphCoverage } from "./fonts/fonts-cmap.js";
export { ALLOWED_FONT_HOSTS, DEFAULT_INSTALL_WEIGHTS, MAX_CATALOG_BYTES, MAX_CSS_BYTES, MAX_WEIGHTS_PER_INSTALL, assertAllowedFontUrl, clearFontCatalogCache, normalizeInstallWeights, resolveGoogleFontTtfUrls, searchFontCatalog, } from "./fonts/fonts-catalog.js";
export type { FontCatalogEntry, FontSearchOptions, ResolvedFontDownload } from "./fonts/fonts-catalog.js";
export { installGoogleFont, listLocalFonts, resolveUserFontsDir, } from "./fonts/fonts-install.js";
export type { FontEnvOptions, InstallFontResult, InstalledFontFile, LocalFontRecord } from "./fonts/fonts-install.js";
export { OC_DOCTOR_APPLY_INPUT_SCHEMA, OC_DOCTOR_APPLY_OUTPUT_SCHEMA, OC_DOCTOR_APPLY_TOOL_NAME, OC_DOCTOR_INPUT_SCHEMA, OC_DOCTOR_OUTPUT_SCHEMA, OC_DOCTOR_TOOL_NAME, formatDoctorApplyResult, formatDoctorReport, registerDoctorTools, } from "./doctor/doctor-tools.js";
export type { DoctorToolContextLike, DoctorToolDefinitionLike, DoctorToolEditorLike, DoctorToolHostContextLike, DoctorToolResultLike, RegisterDoctorToolsOptions, } from "./doctor/doctor-tools.js";
export { OC_DOCTOR_COMMAND_DESCRIPTION, OC_DOCTOR_COMMAND_NAME, buildDoctorCommandText, registerDoctorCommand, } from "./doctor/doctor-command.js";
export type { DoctorCommandContextLike, DoctorCommandSessionLike, RegisterDoctorCommandOptions, } from "./doctor/doctor-command.js";
export { applyDoctor, planInstallTarget, } from "./doctor/doctor-installers.js";
export type { DoctorApplyOptions, DoctorInstallPlan, DoctorInstallStep, } from "./doctor/doctor-installers.js";
export { applyOcStudioModels, loadOcStudioModelsPreset, probeOcStudioModels, } from "./doctor/doctor-models.js";
export type { OcStudioModelsPreset, OcStudioModelsPresetRole, } from "./doctor/doctor-models.js";
export { detectMakeMyClipConfig, distNeedsRebuild, inspectOpenCodeConfig, isProjectConfigPath, normalizeMcpEntries, probeEnvironment, probeOcStudioConfig, probeOpenCodeConfig, probeOpenCodeMcp, probeRepoUpdate, runDoctor, staleWorkspacePackages, } from "./doctor/doctor-probes-env.js";
export type { DoctorMcpEntry, OpenCodeConfigFindings } from "./doctor/doctor-probes-env.js";
export { applyRealesrganInstall, edgeTtsVenvDir, installEdgeTts, planEdgeTtsInstall, planRembgInstall, planUvPipxToolInstall, probeEdgeTts, realesrganInstallDir, rembgVenvDir, } from "./doctor/doctor-local-tools.js";
export { MAX_WHISPER_CPP_DOWNLOAD_BYTES, MAX_WHISPER_MODEL_DOWNLOAD_BYTES, MAKEMYCLIP_MIN_NODE_MAJOR, WHISPER_CPP_RELEASE_SHA256, WHISPER_CPP_RELEASE_TAG, WHISPER_CPP_RELEASE_URLS, WHISPER_MODEL_MIN_BYTES, WHISPER_MODEL_OVERRIDE_MIN_BYTES, WHISPER_SMALL_MODEL_BYTES, WHISPER_SMALL_MODEL_SHA256, WHISPER_SMALL_MODEL_URL, probeMakeMyClip, probeMakeMyClipSkills, probeScenedetect, probeWhisperCpp, probeWhisperModel, scenedetectVenvDir, whisperCppReleaseSha256, whisperCppReleaseUrl, whisperInstallDir, whisperModelDir, whisperModelPath, } from "./doctor/doctor-video-tools.js";
export { applyWhisperCppInstall, applyWhisperModelInstall, planMakeMyClipInstall, planMakeMyClipSkillsInstall, planScenedetectInstall, } from "./doctor/doctor-video-install.js";
export { HYPERFRAMES_ALLOWED_SKILLS, HYPERFRAMES_CORE_SKILLS, hyperframesSkillRoots, probeApps, probeFfmpeg, probeGimp, probeHyperframes, probeHyperframesSkills, probeInkscape, probeKrita, probeNode, probeRealesrgan, probeRembg, probeYtDlp, } from "./doctor/doctor-probes-apps.js";
export { installKritaBridge, probeKritaBridge, resolveBundledPykritaDir, resolveKritaBridgePaths, } from "./doctor/doctor-krita-bridge.js";
/**
 * The oc-studio server plugin: registers the six agency roles, bundled
 * methodology skills, the `oc_delegate` delegation tool, effort slash
 * commands, the RPC contract, and effort-aware delegation hooks. Partial
 * registrations are rolled back in reverse order on setup failure, and the
 * returned cleanup disposes every handle in reverse order while aborting
 * the execution-event stream.
 */
declare const _default: Plugin.Plugin;
export default _default;
//# sourceMappingURL=index.d.ts.map