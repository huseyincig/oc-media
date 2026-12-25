import type { IconFetchOptions } from "./icons-catalog.js";
export declare const MAX_ICONS_PER_INSTALL = 8;
export interface IconLibraryOptions {
    workspaceDir: string;
    sharedLibraryDir?: string;
}
export interface LocalIconRecord {
    name: string;
    path: string;
    source: "workspace" | "shared";
}
export interface InstalledIcon {
    name: string;
    status: "installed" | "already_installed" | "kept_existing";
    origin: "workspace" | "shared" | "download";
    path: string;
    relativePath: string;
    sharedPath?: string;
}
export interface InstallIconsResult {
    version: string;
    iconDir: string;
    icons: InstalledIcon[];
}
/** Lists icons already present in the workspace and, when configured, the shared library. */
export declare function listLocalIcons(options: IconLibraryOptions): LocalIconRecord[];
/**
 * Installs 1..8 named icons. Every icon is resolved (workspace, shared cache, or
 * download) before the first write, so a failed download leaves no partial set.
 * Existing files with different bytes are replaced only with `force`.
 */
export declare function installIcons(names: readonly string[], options: IconLibraryOptions & IconFetchOptions & {
    force?: boolean;
}): Promise<InstallIconsResult>;
//# sourceMappingURL=icons-install.d.ts.map