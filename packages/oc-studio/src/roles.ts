import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import type {
  LoadedConfig,
  OcStudioConfig,
  RoleConfig,
  RoleMode,
  RolePermission,
} from "./config.js";
import {
  canonicalizeWithExistingParents,
  isAbsolutePromptFile,
  isCanonicalPathInside,
  isLexicallyInside,
  realpathOrUndefined,
} from "./path-containment.js";
import { parseModelRef } from "./variants.js";

/** Structural view of a host agent record edited by a transform. */
export interface AgentInfoLike {
  id?: string;
  name?: string;
  mode?: string;
  description?: string;
  instructions?: string | { selected: string; unselected: string };
  system?: string;
  model?: { id: string; providerID: string; variant?: string } | string;
  hidden?: boolean;
  permissions?: RolePermission[];
}

/** Structural view of the host agent editor used during transforms. */
export interface AgentEditorLike {
  get(id: string): AgentInfoLike | undefined;
  default?(id: string | undefined): void;
  update(id: string, update: (agent: AgentInfoLike) => void): void;
}

/** Prompt texts keyed by role id, as a record or a map. */
export type ResolvedPrompts = Record<string, string> | Map<string, string>;

/** Directories used to resolve role prompt files. */
export interface LoadRolePromptsOptions {
  workspaceDir: string;
  packageRoot: string;
}

const ROLE_MODES: readonly string[] = ["subagent", "primary", "all"];

/** Humanizes a kebab-case role id, for example `art-director` to `Art Director`. */
export function humanizeRoleId(roleId: string): string {
  return roleId
    .split(/[-_]+/)
    .filter((part) => part.length > 0)
    .map((part) => `${part.charAt(0).toUpperCase()}${part.slice(1)}`)
    .join(" ");
}

function displayName(roleId: string, role: RoleConfig): string {
  return role.name?.trim() ? role.name.trim() : humanizeRoleId(roleId);
}

function unwrapConfig(
  config: OcStudioConfig | LoadedConfig | { config: OcStudioConfig },
): OcStudioConfig {
  const maybe = config as { config?: unknown };
  if (
    maybe &&
    typeof maybe === "object" &&
    "config" in maybe &&
    maybe.config &&
    typeof maybe.config === "object" &&
    !("roles" in maybe)
  ) {
    return maybe.config as OcStudioConfig;
  }
  return config as OcStudioConfig;
}

function enabledRoles(config: OcStudioConfig): [string, RoleConfig][] {
  return Object.entries(config.roles ?? {}).filter(
    ([, role]) => role && role.disabled !== true,
  );
}

function fallbackPrompt(roleId: string, role: RoleConfig): string {
  const name = displayName(roleId, role);
  return [
    `You are the ${name} (${roleId}) in the oc-studio creative agency workflow.`,
    `Focus on the responsibilities of the ${name} role and deliver clear, reviewable work for the Creative Director to synthesize.`,
  ].join("\n");
}

function appendHints(prompt: string, role: RoleConfig): string {
  let result = prompt.trim();
  const skills = (role.defaultSkills ?? []).filter(
    (skill) => typeof skill === "string" && skill.trim().length > 0,
  );
  if (skills.length > 0) {
    const listed = skills.map((skill) => `\`${skill.trim()}\``).join(", ");
    result += `\n\nRole skills: ${listed}. Before producing or editing deliverables, load every skill that matches the task with the \`skill\` tool.`;
  }
  const instructions = role.instructions?.trim();
  if (instructions) {
    result += `\n\nAdditional instructions:\n${instructions}`;
  }
  return result;
}

function resolvePromptFile(
  role: RoleConfig,
  options: LoadRolePromptsOptions,
): string | undefined {
  const promptFile = role.promptFile?.trim();
  if (!promptFile || isAbsolutePromptFile(promptFile)) return undefined;
  const unified = promptFile.replace(/\\/g, "/");
  for (const rootDir of [options.workspaceDir, options.packageRoot]) {
    if (typeof rootDir !== "string" || rootDir.trim().length === 0) continue;
    const root = resolve(rootDir);
    const candidate = resolve(root, unified);
    if (!isLexicallyInside(root, candidate)) continue;
    const candidateReal = realpathOrUndefined(candidate);
    if (candidateReal === undefined) continue;
    const rootReal = realpathOrUndefined(root) ?? canonicalizeWithExistingParents(root);
    if (!rootReal || !isCanonicalPathInside(rootReal, candidateReal)) continue;
    return candidate;
  }
  return undefined;
}

function readPromptFile(path: string): string | undefined {
  try {
    if (!existsSync(path)) return undefined;
    const text = readFileSync(path, "utf8").trim();
    return text.length > 0 ? text : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Loads each enabled role's prompt file, preferring a workspace copy over the
 * bundled package copy, and gracefully falling back to generated text when
 * the file is missing. Compact skill hints and any inline `instructions`
 * from the role config are appended to every prompt.
 */
export function loadRolePrompts(
  configInput: OcStudioConfig | LoadedConfig | { config: OcStudioConfig },
  options: LoadRolePromptsOptions,
): Record<string, string> {
  const config = unwrapConfig(configInput);
  const workspaceDir = options?.workspaceDir || process.cwd();
  const packageRoot = options?.packageRoot || workspaceDir;
  const resolved: Record<string, string> = {};
  for (const [roleId, role] of enabledRoles(config)) {
    const file = resolvePromptFile(role, { workspaceDir, packageRoot });
    const body = (file ? readPromptFile(file) : undefined) ?? fallbackPrompt(roleId, role);
    resolved[roleId] = appendHints(body, role);
  }
  return resolved;
}

function lookupPrompt(
  resolvedPrompts: ResolvedPrompts | undefined,
  roleId: string,
  role: RoleConfig,
): string {
  let prompt: string | undefined;
  if (resolvedPrompts instanceof Map) {
    prompt = resolvedPrompts.get(roleId);
  } else if (resolvedPrompts) {
    prompt = resolvedPrompts[roleId];
  }
  const body = prompt && prompt.trim().length > 0 ? prompt : fallbackPrompt(roleId, role);
  // `loadRolePrompts` already appends hints; avoid duplicating them here by
  // only appending when the caller supplied no pre-resolved prompt at all.
  return prompt ? body.trim() : appendHints(body, role);
}

function isPermissionEffect(value: unknown): value is RolePermission["effect"] {
  return value === "allow" || value === "deny" || value === "ask";
}

/**
 * Converts explicit user permissions into host array form. Returns
 * `undefined` for absent or empty input, meaning "leave permissions alone".
 */
export function toAgentPermissions(
  permissions: RoleConfig["permissions"],
): RolePermission[] | undefined {
  if (Array.isArray(permissions)) {
    const rules = permissions.filter(
      (entry): entry is RolePermission =>
        typeof entry === "object" &&
        entry !== null &&
        typeof entry.action === "string" &&
        entry.action.length > 0 &&
        isPermissionEffect(entry.effect),
    );
    return rules.length > 0
      ? rules.map((entry) => ({
          action: entry.action,
          resource: typeof entry.resource === "string" && entry.resource ? entry.resource : "*",
          effect: entry.effect,
        }))
      : undefined;
  }
  if (permissions && typeof permissions === "object") {
    const entries = Object.entries(permissions).filter(([key]) => key.trim().length > 0);
    if (entries.length === 0) return undefined;
    const rules: RolePermission[] = [];
    for (const [action, value] of entries) {
      if (typeof value === "string" && isPermissionEffect(value)) {
        rules.push({ action, resource: "*", effect: value });
      } else if (value && typeof value === "object") {
        const record = value as Record<string, unknown>;
        if (isPermissionEffect(record.effect)) {
          rules.push({
            action,
            resource: typeof record.resource === "string" && record.resource ? record.resource : "*",
            effect: record.effect,
          });
        }
      }
    }
    return rules.length > 0 ? rules : undefined;
  }
  return undefined;
}

function roleMode(role: RoleConfig): RoleMode {
  return role.mode && ROLE_MODES.includes(role.mode) ? role.mode : "subagent";
}

/**
 * Registers enabled agency roles through the agent editor.
 *
 * Roles that already exist in the editor and are not tracked in
 * `options.ownedRoleIds` are skipped so user configuration always wins. New
 * roles are created via `editor.update` and recorded in `ownedRoleIds` when
 * provided. Owned roles are updated in place on subsequent transform replays
 * (for example after `ctx.agent.reload()`) so configuration changes such as
 * role model updates take effect immediately. Roles receive their prompt
 * through `instructions` (`selected`/`unselected`, never `system`), an
 * optional parsed model reference, and permissions only when the user
 * explicitly configured a non-empty `role.permissions` value. Returns the ids
 * that were registered or updated.
 */
export function registerRoles(
  editor: AgentEditorLike,
  configInput: OcStudioConfig | LoadedConfig | { config: OcStudioConfig },
  resolvedPrompts?: ResolvedPrompts,
  options?: { ownedRoleIds?: Set<string> },
): string[] {
  const config = unwrapConfig(configInput);
  const ownedRoleIds = options?.ownedRoleIds;
  const registered: string[] = [];
  for (const [roleId, role] of enabledRoles(config)) {
    const existing = editor.get(roleId);
    if (existing !== undefined && !ownedRoleIds?.has(roleId)) continue;
    const updatingExisting = existing !== undefined;
    const name = displayName(roleId, role);
    const prompt = lookupPrompt(resolvedPrompts, roleId, role);
    const permissions = toAgentPermissions(role.permissions);
    const parsedModel =
      typeof role.model === "string" && role.model.trim().length > 0
        ? parseModelRef(role.model)
        : undefined;
    editor.update(roleId, (agent) => {
      agent.id = roleId;
      agent.name = name;
      agent.mode = roleMode(role);
      agent.description =
        role.description?.trim() ||
        `${name} role in the oc-studio AI creative agency workflow.`;
      agent.instructions = {
        selected: prompt,
        unselected: `You are no longer acting as the ${name}. Return to the previously selected agent's instructions.`,
      };
      agent.hidden = false;
      if (parsedModel && parsedModel.providerID.length > 0) {
        agent.model = {
          providerID: parsedModel.providerID,
          id: parsedModel.modelID,
          ...(parsedModel.variant ? { variant: parsedModel.variant } : {}),
        };
      } else if (updatingExisting) {
        delete agent.model;
      }
      if (permissions !== undefined) {
        agent.permissions = permissions;
      }
      // Deliberately never touch `agent.system`: role prompts are delivered
      // through `instructions` so the host default prompt stays intact.
    });
    if (!updatingExisting) ownedRoleIds?.add(roleId);
    registered.push(roleId);
  }
  const directorId = config.global?.directorId?.trim() || "creative-director";
  const directorRole = config.roles?.[directorId];
  if (
    typeof editor.default === "function" &&
    directorRole !== undefined &&
    directorRole.disabled !== true &&
    editor.get(directorId) !== undefined
  ) {
    editor.default(directorId);
  }
  return registered;
}
