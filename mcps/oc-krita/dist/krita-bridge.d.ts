import { type KritaResourcePaths } from "./krita-discovery.js";
import { KRITA_BRIDGE_DESKTOP_FILE, KRITA_BRIDGE_PLUGIN_NAME } from "./krita-bridge-install.js";
import type { JsonObject, KritaBridgeDiscovery, KritaBridgeResponse, KritaBridgeStatus } from "./types.js";
export declare const DEFAULT_BRIDGE_TIMEOUT_MS = 30000;
export declare const EXPORT_BRIDGE_TIMEOUT_MS = 120000;
export { KRITA_BRIDGE_PLUGIN_NAME, KRITA_BRIDGE_DESKTOP_FILE };
export declare const KRITA_BRIDGE_DISCOVERY_FILE = "oc_krita_bridge.json";
export declare const KRITA_BRIDGE_TOKEN_HEADER = "X-OC-Krita-Token";
export declare const KRITA_BRIDGE_RPC_PATH = "/v1/rpc";
export declare const KRITA_BRIDGE_CANCEL_PATH = "/v1/cancel";
export declare const KRITA_BRIDGE_REQUEST_ID_HEADER = "X-OC-Request-Id";
export interface KritaBridgeErrorOptions {
    code?: string;
    status?: number;
    cause?: unknown;
}
export declare class KritaBridgeError extends Error {
    readonly code: string;
    readonly status?: number;
    constructor(message: string, codeOrOptions?: string | KritaBridgeErrorOptions, cause?: unknown);
}
export interface BridgeCommonOptions extends Partial<KritaResourcePaths> {
    platform?: NodeJS.Platform;
    env?: NodeJS.ProcessEnv;
    homeDir?: string;
    paths?: Partial<KritaResourcePaths>;
}
export interface CallKritaBridgeOptions {
    timeoutMs?: number;
    signal?: AbortSignal;
    fetchImpl?: typeof fetch;
    allowedRoot?: string;
    args?: JsonObject;
}
export interface KritaBridgeRequest {
    op: string;
    args?: JsonObject;
    allowedRoot?: string;
    timeoutMs?: number;
}
export interface GetBridgeStatusOptions extends BridgeCommonOptions, CallKritaBridgeOptions {
    existsSync?: (candidatePath: string) => boolean;
    checkRunning?: boolean;
    pingTimeoutMs?: number;
}
export interface InstallBridgeOptions extends BridgeCommonOptions {
    confirmInstall?: boolean;
    pluginSourceDir?: string;
    sourceDir?: string;
    bundleDir?: string;
    existsSync?: (candidatePath: string) => boolean;
}
export interface InstallBridgeResult extends KritaBridgeStatus {
    ok: boolean;
    files: string[];
    restartRequired: boolean;
}
export interface UninstallBridgeOptions extends BridgeCommonOptions {
    existsSync?: (candidatePath: string) => boolean;
    confirmInstall?: boolean;
}
export interface UninstallBridgeResult extends KritaBridgeStatus {
    ok: boolean;
    removed: string[];
}
export interface IsBridgeRunningOptions extends BridgeCommonOptions {
    timeoutMs?: number;
    signal?: AbortSignal;
    fetchImpl?: typeof fetch;
}
/** Read and validate `oc_krita_bridge.json`; returns null only when the discovery file is missing. */
export declare function readBridgeDiscovery(pathOrOptions?: string | BridgeCommonOptions, maybeOptions?: BridgeCommonOptions): KritaBridgeDiscovery | null;
/** Call the authenticated loopback bridge RPC endpoint with an explicit timeout and abort support. */
export declare function callKritaBridge(discovery: KritaBridgeDiscovery, requestOrOp: KritaBridgeRequest | string, optionsOrArgs?: CallKritaBridgeOptions | JsonObject, maybeOptions?: CallKritaBridgeOptions): Promise<KritaBridgeResponse>;
/** Ping the loopback bridge to determine whether the plugin server is live. */
export declare function isBridgeRunning(discoveryOrOptions?: KritaBridgeDiscovery | string | null | IsBridgeRunningOptions, maybeOptions?: IsBridgeRunningOptions): Promise<boolean>;
/** Report plugin installation, kritarc enablement, discovery state, and live reachability. */
export declare function getBridgeStatus(options?: GetBridgeStatusOptions): Promise<KritaBridgeStatus>;
/** Install the bundled PyKrita bridge plugin and enable it under `[python]` in kritarc. */
export declare function installBridgePlugin(options?: InstallBridgeOptions, extra?: Partial<InstallBridgeOptions>): InstallBridgeResult;
/** Remove only the bundled bridge plugin files and disable it in kritarc. */
export declare function uninstallBridgePlugin(options?: UninstallBridgeOptions): UninstallBridgeResult;
//# sourceMappingURL=krita-bridge.d.ts.map