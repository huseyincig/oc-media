import type { DoctorDeps, DoctorItem } from "./doctor-types.js";
export declare const KRITA_BRIDGE_PLUGIN_NAME = "oc_krita_bridge";
export declare const KRITA_BRIDGE_DESKTOP_FILE = "oc_krita_bridge.desktop";
export declare const KRITA_BRIDGE_DISCOVERY_FILE = "oc_krita_bridge.json";
export declare const KRITA_BRIDGE_RPC_PATH = "/v1/rpc";
export declare const KRITA_BRIDGE_TOKEN_HEADER = "X-OC-Krita-Token";
export interface KritaBridgePaths {
    dataDir: string;
    pykritaDir: string;
    pluginDir: string;
    desktopFilePath: string;
    kritaRcPath: string;
    kritaRcCandidates: string[];
    discoveryPath: string;
}
export interface KritaBridgeInstallResult {
    files: string[];
    pluginDir: string;
    kritaRcPath: string;
    desktopFilePath: string;
}
/** Resolves Krita resource paths with parity to `mcps/oc-krita/src/krita-paths.ts`. */
export declare function resolveKritaBridgePaths(platform: NodeJS.Platform, env: NodeJS.ProcessEnv, homeDir: string, existsSync?: (candidatePath: string) => boolean): KritaBridgePaths;
export declare function isPluginEnabledInRc(content: string): boolean;
export declare function setPluginEnabledInRc(content: string, enabled: boolean): string;
/** Finds the bundled pykrita source (monorepo `../../mcps/oc-krita/pykrita` or npm-bundled `<packageRoot>/mcps/oc-krita/pykrita`). */
export declare function resolveBundledPykritaDir(packageRoot: string, _workspaceDir: string, platform?: NodeJS.Platform, existsSync?: (candidatePath: string) => boolean): string | undefined;
/** Probes bridge files, OS kritarc enablement, discovery file, and live loopback ping. */
export declare function probeKritaBridge(deps: DoctorDeps): Promise<DoctorItem>;
/** Atomically installs the bundled bridge files and enables them in kritarc. */
export declare function installKritaBridge(deps: DoctorDeps): KritaBridgeInstallResult;
//# sourceMappingURL=doctor-krita-bridge.d.ts.map