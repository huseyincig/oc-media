import type { MakeMyClipPatchOptions } from "./doctor-makemyclip-config.js";
export { parseJsonc, stripJsonc } from "./doctor-jsonc.js";
export { isOcStudioPluginReference } from "./doctor-plugin-ref.js";
export type { MakeMyClipPatchOptions } from "./doctor-makemyclip-config.js";
export declare const OPENCODE_MCP_SERVERS: readonly ["oc-inkscape", "oc-gimp", "oc-krita", "oc-pixabay"];
export type OpenCodeMcpServerName = (typeof OPENCODE_MCP_SERVERS)[number];
export interface PatchOpenCodeOptions {
    packageRoot: string;
    platform?: NodeJS.Platform;
    existsSync?: (candidatePath: string) => boolean;
    pluginEntry?: string;
    makeMyClip?: MakeMyClipPatchOptions;
}
export interface PatchOpenCodeResult {
    content: string;
    changed: boolean;
    warnings: string[];
}
export interface ApplyOpenCodePatchOptions extends PatchOpenCodeOptions {
    path: string;
    readText?: (candidatePath: string) => string | undefined;
    dryRun?: boolean;
}
/** Resolves the workspace repo root from the installed package root. */
export declare function repoRootOf(packageRoot: string, platform?: NodeJS.Platform): string;
/**
 * True only for `<repoRoot>/packages/oc-studio` next to `<repoRoot>/mcps`. An npm
 * install under `node_modules` never counts, even beside an unrelated `mcps` folder.
 */
export declare function isMonorepoCheckout(packageRoot: string, existsSync?: (candidatePath: string) => boolean, platform?: NodeJS.Platform): boolean;
/**
 * Resolves the MCP servers root for both layouts:
 * git monorepo checkout (`<repoRoot>/mcps`) and single-package npm install
 * (`<packageRoot>/mcps` bundled by `scripts/bundle-mcps.mjs`).
 */
export declare function mcpsRootOf(packageRoot: string, existsSync?: (candidatePath: string) => boolean, platform?: NodeJS.Platform): string;
/** Returns the forward-slash normalized default MCP entry script for a server. */
export declare function defaultMcpCommand(packageRoot: string, server: OpenCodeMcpServerName, platform?: NodeJS.Platform, existsSync?: (candidatePath: string) => boolean): string;
/** Lists bundled MCP skill directories that exist on disk, normalized to forward slashes. */
export declare function existingMcpSkillDirs(packageRoot: string, existsSync?: (candidatePath: string) => boolean, platform?: NodeJS.Platform): string[];
/** Returns the repaired command when a managed MCP command points at an outdated root. */
export declare function staleManagedMcpCommand(command: unknown, server: OpenCodeMcpServerName, packageRoot: string, platform?: NodeJS.Platform, existsSync?: (candidatePath: string) => boolean): unknown[] | undefined;
/** Returns the current directory when a managed skill path points at an outdated root. */
export declare function staleManagedSkillDir(entry: string, packageRoot: string, platform?: NodeJS.Platform, existsSync?: (candidatePath: string) => boolean): string | undefined;
/** True when an MCP server entry has a non-empty type plus a usable command or URL. */
export declare function isUsableMcpEntry(entry: unknown, existsSync?: (candidatePath: string) => boolean): boolean;
/**
 * Patches top-level `plugins`, `mcp.servers`, and `skills` spans in place,
 * preserving comments, existing keys, user-customized commands, and
 * `disabled: true`. Strips legacy V1 `enabled` only from oc-studio MCP entries.
 */
export declare function patchOpenCodeConfigText(input: string, options: PatchOpenCodeOptions): PatchOpenCodeResult;
/** Writes atomically via a same-directory hidden temp file, fsync, and rename (zero `.bak` files). */
export declare function writeFileAtomicSync(targetPath: string, content: string | Buffer): void;
/** Reads, patches, and atomically writes an OpenCode config file. */
export declare function applyOpenCodeConfigPatch(options: ApplyOpenCodePatchOptions): PatchOpenCodeResult & {
    path: string;
};
//# sourceMappingURL=doctor-config-patch.d.ts.map