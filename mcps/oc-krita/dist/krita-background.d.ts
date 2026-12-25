import type { KritaBinary, KritaBridgeDiscovery, KritaBridgeStatus } from "./types.js";
import { type LaunchKritaBackgroundResult } from "./krita-runner.js";
export declare const DEFAULT_BACKGROUND_STARTUP_TIMEOUT_MS = 25000;
export declare const DEFAULT_BACKGROUND_POLL_INTERVAL_MS = 400;
export declare const DEFAULT_BACKGROUND_IDLE_MS: number;
export interface BackgroundBridgeControllerOptions {
    enabled: boolean;
    resolveBinary: () => Promise<KritaBinary | null>;
    probeStatus: (signal?: AbortSignal) => Promise<KritaBridgeStatus | null>;
    /** Read the full discovery record so stale pre-launch discovery state is never adopted or killed. */
    readDiscovery?: (signal?: AbortSignal) => KritaBridgeDiscovery | null | Promise<KritaBridgeDiscovery | null>;
    /** Legacy PID-only discovery reader; prefer readDiscovery for token/startedAt change detection. */
    readDiscoveryPid?: (signal?: AbortSignal) => number | null | Promise<number | null>;
    launchBackground?: (binary: KritaBinary) => Promise<LaunchKritaBackgroundResult>;
    stopProcess?: (pids: {
        launcherPid?: number;
        bridgePid?: number;
    }) => void;
    startupTimeoutMs?: number;
    pollIntervalMs?: number;
    idleTimeoutMs?: number;
    logger?: (message: string) => void;
    now?: () => number;
}
export interface BackgroundBridgeController {
    readonly enabled: boolean;
    isManagedRunning(): boolean;
    managedPid(): number | null;
    touch(): void;
    /** Hold off idle-stop for the duration of an in-flight bridge operation; call the returned release once. */
    beginActivity?(): () => void;
    ensureRunning(initialStatus: KritaBridgeStatus | null, signal?: AbortSignal): Promise<KritaBridgeStatus | null>;
    stopManaged(): void;
    dispose(): void;
}
/** Creates a single-flight controller that starts Krita silently in the background only on demand. */
export declare function createBackgroundBridgeController(options: BackgroundBridgeControllerOptions): BackgroundBridgeController;
//# sourceMappingURL=krita-background.d.ts.map