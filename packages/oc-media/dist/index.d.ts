import { Plugin } from "@opencode/plugin";
export { OcMediaRpc, OcMediaRpcId } from "./rpc.js";
export { BUILT_IN_ROLES, DEFAULT_CONFIG, DEFAULT_ROLES, createDefaultConfig, getGlobalConfigPath, getProjectConfigPath, isEffortMode, isEffortTier, loadConfig, } from "./config.js";
export type { EffortMode, EffortTier, GlobalConfig, LoadedConfig, OcMediaConfig, RoleConfig, RolePermission, RolePermissions, VariantsByEffort, } from "./config.js";
export { formatModelRef, getAvailableVariantIds, loadModelCatalog, parseModelRef, resolveVariantForModel, } from "./variants.js";
export type { ModelInfoLike, ParsedModelRef } from "./variants.js";
export { EffortStateManager, createEffortState, effortStorageKey } from "./effort-state.js";
export type { RecentPreview, StorageLike } from "./effort-state.js";
export { loadRolePrompts, registerRoles, toAgentPermissions } from "./roles.js";
export type { AgentEditorLike, AgentInfoLike, ResolvedPrompts } from "./roles.js";
export { loadBundledSkills, parseSkillFrontmatter, registerBundledSkills } from "./skills.js";
export type { BundledSkill, SkillEditorLike, SkillInfoLike } from "./skills.js";
export { classifyAssetPath, listWorkspaceAssets, resolveWorkspacePath, } from "./workspace-assets.js";
export type { AssetKind, WorkspaceAsset } from "./workspace-assets.js";
export { DELEGATE_TOOL_NAME, SUBAGENT_TOOL_NAME, createBeforeExecuteHook, createContextHook, findModelInfo, registerDelegationTool, resolveModelRefParts, } from "./delegation.js";
export type { BeforeExecuteEventLike, BeforeExecuteHook, BeforeExecuteHookOptions, ContextHook, ContextHookEventLike, DelegationContextLike, OcDelegateInput, ToolEditorLike, } from "./delegation.js";
export { OC_EFFORT_COMMANDS, applyEffortMode, registerCommands } from "./commands.js";
export type { ApplyEffortResult, CommandContextLike, CommandDefinitionLike, CommandEditorLike, OcEffortCommand, RegisterCommandsOptions, } from "./commands.js";
/**
 * The oc-media server plugin: registers the six agency roles, bundled
 * methodology skills, the `oc_delegate` delegation tool, effort slash
 * commands, the RPC contract, and effort-aware delegation hooks. Partial
 * registrations are rolled back in reverse order on setup failure, and the
 * returned cleanup disposes every handle in reverse order while aborting
 * the execution-event stream.
 */
declare const _default: Plugin.Plugin;
export default _default;
//# sourceMappingURL=index.d.ts.map