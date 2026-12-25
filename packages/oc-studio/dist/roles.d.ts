import type { LoadedConfig, OcStudioConfig, RoleConfig, RolePermission } from "./config.js";
/** Structural view of a host agent record edited by a transform. */
export interface AgentInfoLike {
    id?: string;
    name?: string;
    mode?: string;
    description?: string;
    instructions?: string | {
        selected: string;
        unselected: string;
    };
    system?: string;
    model?: {
        id: string;
        providerID: string;
        variant?: string;
    } | string;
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
/** Humanizes a kebab-case role id, for example `art-director` to `Art Director`. */
export declare function humanizeRoleId(roleId: string): string;
/**
 * Loads each enabled role's prompt file, preferring a workspace copy over the
 * bundled package copy, and gracefully falling back to generated text when
 * the file is missing. Compact skill hints and any inline `instructions`
 * from the role config are appended to every prompt.
 */
export declare function loadRolePrompts(configInput: OcStudioConfig | LoadedConfig | {
    config: OcStudioConfig;
}, options: LoadRolePromptsOptions): Record<string, string>;
/**
 * Converts explicit user permissions into host array form. Returns
 * `undefined` for absent or empty input, meaning "leave permissions alone".
 */
export declare function toAgentPermissions(permissions: RoleConfig["permissions"]): RolePermission[] | undefined;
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
export declare function registerRoles(editor: AgentEditorLike, configInput: OcStudioConfig | LoadedConfig | {
    config: OcStudioConfig;
}, resolvedPrompts?: ResolvedPrompts, options?: {
    ownedRoleIds?: Set<string>;
}): string[];
//# sourceMappingURL=roles.d.ts.map