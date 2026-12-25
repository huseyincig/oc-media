import type { TextGlyphCoverage } from "./fonts-cmap.js";
export interface LocalFontRecord {
    family: string;
    subfamily: string;
    fullName?: string;
    weight: number;
    weightRange?: {
        min: number;
        max: number;
    };
    italic: boolean;
    path: string;
    format: "ttf" | "otf" | "ttc";
    source: "user" | "shared" | "workspace" | "system";
    glyphCount: number;
    glyphCoverage?: TextGlyphCoverage;
}
export interface FontEnvOptions {
    platform?: NodeJS.Platform;
    env?: NodeJS.ProcessEnv;
    homeDir?: string;
    workspaceDir?: string;
    sharedLibraryDir?: string;
    fetchImpl?: typeof fetch;
    signal?: AbortSignal;
    existsSync?: (candidatePath: string) => boolean;
    refreshFontCache?: (installedFiles: InstalledFontFile[]) => Promise<string | undefined>;
}
export interface InstalledFontFile {
    family: string;
    fullName?: string;
    weight: number;
    weightRange?: {
        min: number;
        max: number;
    };
    style: "normal" | "italic";
    userPath: string;
    sharedPath?: string;
    bytes: number;
    glyphCount: number;
    glyphCoverage?: TextGlyphCoverage;
}
export interface InstallFontResult {
    status: "installed" | "already_installed";
    family: string;
    installDir: string;
    sharedFontsDir?: string;
    files: InstalledFontFile[];
    cacheRefreshNote?: string;
    glyphCoverage?: TextGlyphCoverage;
}
/** Returns the user-writable font directory that desktop apps scan without admin/sudo. */
export declare function resolveUserFontsDir(platform?: NodeJS.Platform, env?: NodeJS.ProcessEnv, home?: string): string;
/** Scans user, shared library, workspace, and OS system fonts with optional query and universal glyph check. */
export declare function listLocalFonts(options?: FontEnvOptions & {
    query?: string;
    checkText?: string;
    limit?: number;
}): LocalFontRecord[];
/** Installs one Google Font family (bounded weights) locally if not already installed. */
export declare function installGoogleFont(family: string, options?: FontEnvOptions & {
    weights?: readonly number[];
    italic?: boolean;
    checkText?: string;
    force?: boolean;
}): Promise<InstallFontResult>;
//# sourceMappingURL=fonts-install.d.ts.map