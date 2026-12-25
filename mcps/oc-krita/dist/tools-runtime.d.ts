import type { DocumentSession, FontFaceRecord, JsonObject, KritaBinary, KritaBridgeResponse, KritaBridgeStatus, NamedGlyphSet, SnapshotRecord, ToolResult } from "./types.js";
import { type InstallBridgeResult, type UninstallBridgeResult } from "./krita-bridge.js";
import { type KritaResourcePaths } from "./krita-discovery.js";
import type { KritaCliExportOptions, KritaCliExportResult, LaunchKritaGuiResult } from "./krita-runner.js";
import type { SessionStore } from "./session-store.js";
import type { BackgroundBridgeController } from "./krita-background.js";
export type OcKritaBridgeCallOptions = {
    allowedRoot?: string;
    timeoutMs?: number;
    signal?: AbortSignal;
};
export type OcKritaBridgeStatusOptions = {
    signal?: AbortSignal;
    checkRunning?: boolean;
};
export interface OcKritaBridgeClient {
    status(options?: OcKritaBridgeStatusOptions): Promise<KritaBridgeStatus>;
    call(op: string, args: JsonObject, options?: OcKritaBridgeCallOptions): Promise<KritaBridgeResponse>;
    install(options?: {
        confirmInstall?: boolean;
    }): Promise<InstallBridgeResult | KritaBridgeStatus>;
    uninstall(options?: {
        confirmInstall?: boolean;
    }): Promise<UninstallBridgeResult | KritaBridgeStatus>;
}
export type LaunchGuiOutcome = LaunchKritaGuiResult | {
    ok?: boolean;
    pid?: number | null;
    command?: string;
    args?: string[];
    error?: string;
};
/** Shared runtime handed to all tool factories and exposed by createOcKritaServer. */
export interface OcKritaRuntime {
    readonly workspaceRoot: string;
    readonly store: SessionStore;
    readonly binary: KritaBinary | null;
    readonly resourcePaths?: Partial<KritaResourcePaths>;
    readonly bridge?: OcKritaBridgeClient;
    readonly backgroundBridge?: BackgroundBridgeController;
    readonly fontDirs?: string[];
    readonly logger?: (message: string) => void;
    resolveBinary(refresh?: boolean): Promise<KritaBinary | null>;
    launchGui(binary: KritaBinary, filePath: string): LaunchGuiOutcome | Promise<LaunchGuiOutcome>;
    exportCli?(binary: KritaBinary, inputPath: string, outputPath: string, options?: KritaCliExportOptions): Promise<KritaCliExportResult>;
}
export declare const BRIDGE_SETUP_HINT = "Krita 5.x is installed but the bundled oc_krita_bridge PyKrita plugin is not installed. Ask the user for explicit approval before calling krita_bridge_setup { action: \"install\", confirmInstall: true }; never install silently. After installation, restart any already-running Krita instance and re-run krita_status { refresh: true }. Once the bridge is installed and enabled in kritarc, oc-krita silently auto-launches Krita in the background on demand; do not ask the user to start Krita manually.";
export declare const GLYPH_SET_NAMES: NamedGlyphSet[];
export declare function argString(args: JsonObject, key: string): string | undefined;
export declare function reqString(args: JsonObject, key: string): string;
export declare function argNumber(args: JsonObject, key: string): number | undefined;
export declare function argBool(args: JsonObject, key: string): boolean | undefined;
export declare function jsonResult(payload: unknown): ToolResult;
export declare function toPosix(value: string): string;
export declare function parseGlyphSet(value: string | undefined): NamedGlyphSet | undefined;
export declare function describeSnapshot(snapshot: SnapshotRecord): JsonObject;
export declare function mergeGlyphTarget(glyphSet: NamedGlyphSet | undefined, text: string): string;
export declare function longGermanCompounds(text: string): string[];
export declare function findInstalledFont(fonts: FontFaceRecord[], family: string): FontFaceRecord | undefined;
export declare function bridgeNotRunningMessage(status: KritaBridgeStatus | null): string;
/** Return the injected bridge client or a default loopback client bound to resource paths. */
export declare function getRuntimeBridge(runtime: OcKritaRuntime): OcKritaBridgeClient;
export declare function abortError(signal?: AbortSignal): Error;
export declare function throwIfAborted(signal?: AbortSignal): void;
export declare function bridgeStatus(runtime: OcKritaRuntime, signal?: AbortSignal): Promise<KritaBridgeStatus | null>;
export interface RunningBridge {
    client: OcKritaBridgeClient;
    status: KritaBridgeStatus;
}
export declare function requireRunningBridge(runtime: OcKritaRuntime, signal?: AbortSignal): Promise<RunningBridge>;
export declare function callBridgeChecked(runtime: OcKritaRuntime, client: OcKritaBridgeClient, op: string, args: JsonObject, signal?: AbortSignal): Promise<JsonObject>;
export declare function callLiveBridge(runtime: OcKritaRuntime, op: string, args: JsonObject, signal?: AbortSignal): Promise<JsonObject>;
export declare function persistBridgeWorkingCopy(runtime: OcKritaRuntime, client: OcKritaBridgeClient, session: DocumentSession, signal?: AbortSignal): Promise<DocumentSession>;
export declare function syncLiveDocumentToWorkingCopy(runtime: OcKritaRuntime, client: OcKritaBridgeClient, session: DocumentSession, signal?: AbortSignal): Promise<JsonObject | null>;
/** Resolve a supported Krita 5.x binary or fail with actionable krita_status/install guidance. */
export declare function requireKritaBinary(runtime: OcKritaRuntime): Promise<KritaBinary>;
export declare function auditDocumentFonts(runtime: OcKritaRuntime, data: JsonObject, glyphSet: NamedGlyphSet | undefined, refresh?: boolean): {
    fontChecks: Record<string, unknown>[];
    warnings: Record<string, unknown>[];
};
//# sourceMappingURL=tools-runtime.d.ts.map