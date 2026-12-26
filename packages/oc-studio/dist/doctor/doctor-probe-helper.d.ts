import type { DoctorDeps, DoctorItem } from "./doctor-types.js";
export interface VersionParts {
    version: string;
    major: number;
    minor: number;
    patch: number;
}
export declare function parseVersionParts(output: string): VersionParts | undefined;
export declare function parseInkscapeVersion(output: string): VersionParts | undefined;
export declare function parseGimpVersion(output: string): VersionParts | undefined;
export declare function parseKritaVersion(output: string): VersionParts | undefined;
export declare function parseFfmpegVersion(output: string): VersionParts | undefined;
export declare function parseNodeVersion(output: string): VersionParts | undefined;
export declare function parseHyperframesVersion(output: string): VersionParts | undefined;
export declare function isSupportedNodeVersion(value: string | VersionParts): boolean;
export interface WindowsLocations {
    programFiles: string;
    programFilesX86: string;
    localAppData?: string;
    appData?: string;
    winGetLinks?: string;
}
export declare function windowsLocations(deps: DoctorDeps): WindowsLocations;
/** Returns the managed npm global prefix for user-local CLI installs. */
export declare function managedNpmPrefixDir(deps: DoctorDeps): string;
/** Returns the managed npm global bin directory (`prefix/bin` on POSIX, the prefix root on Windows). */
export declare function managedNpmBinDir(deps: DoctorDeps): string;
export declare function extraPathDirs(deps: DoctorDeps): string[];
export declare function flatpakWrappers(deps: DoctorDeps, appId: string): string[];
/** Each installer's spelling of "never build these packages from source". */
export declare function wheelOnlyArgs(packages: readonly string[]): {
    uv: string[];
    pipx: string[];
    pip: string[];
};
/** Queries Windows Uninstall registry keys so winget-installed apps are found without a restart. */
export declare function windowsUninstallCandidates(deps: DoctorDeps, pattern: string, exeNames: string[]): Promise<string[]>;
export interface BinaryProbe {
    path: string;
    version?: VersionParts;
    raw: string;
}
export interface ProbeBinaryOptions {
    /** Highest-priority explicit paths (for example env-pinned binaries) checked before PATH. */
    preferredPaths?: readonly string[];
    /** When provided, the first supported candidate wins; unsupported candidates are kept as fallback. */
    supported?: (version: VersionParts) => boolean;
    /** Version flags passed to the candidate binary (defaults to ["--version"]). */
    versionArgs?: readonly string[];
    /** Timeout in milliseconds for the version command (defaults to 8000). */
    timeoutMs?: number;
}
export declare function probeBinary(deps: DoctorDeps, names: string[], knownPaths: string[], parser: (output: string) => VersionParts | undefined, options?: ProbeBinaryOptions): Promise<BinaryProbe | undefined>;
export declare function missingItem(id: DoctorItem["id"], target: DoctorItem["target"], title: string, summary: string, hint: string, fixable?: boolean): DoctorItem;
//# sourceMappingURL=doctor-probe-helper.d.ts.map