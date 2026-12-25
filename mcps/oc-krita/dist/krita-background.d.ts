import type { KritaBinary, KritaBridgeStatus } from "./types.js";
import { type LaunchKritaBackgroundResult } from "./krita-runner.js";
export declare const DEFAULT_BACKGROUND_STARTUP_TIMEOUT_MS = 25000;
export declare const DEFAULT_BACKGROUND_POLL_INTERVAL_MS = 400;
export declare const DEFAULT_BACKGROUND_IDLE_MS: number;
export interface BackgroundBridgeControllerOptions {
    enabled: boolean;
    resolveBinary: () => Promise<KritaBinary | null>;
    probeStatus: (signal?: AbortSignal) => Promise<KritaBridgeStatus | null>;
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
    ensureRunning(initialStatus: KritaBridgeStatus | null, signal?: AbortSignal): Promise<KritaBridgeStatus | null>;
    stopManaged(): void;
    dispose(): void;
}
/** Creates a single-flight controller that starts Krita silently in the background only on demand. */
export declare function createBackgroundBridgeController(options: BackgroundBridgeControllerOptions): BackgroundBridgeController;
//# sourceMappingURL=krita-background.d.ts.map