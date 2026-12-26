import type { OcStudioConfig } from "./config.js";
export interface SeatModelSource {
    refresh(): Promise<void>;
    scheduleRefresh(): void;
    summary(): string;
    /** Council model pool from the config and the last native reads. */
    councilModels(): string[];
}
/** Native model per role: a ref, `null` when none is assigned; absent when unknown. */
type NativeModels = ReadonlyMap<string, string | null | undefined>;
/**
 * One-line seat listing for the `oc_delegate` description. Precedence follows
 * `resolveTargetBase`; output is order-independent to keep prompt caches stable.
 */
export declare function formatSeatSummary(config: OcStudioConfig, native: NativeModels): string;
export declare function createSeatModelSource(ctx: unknown, getConfig: () => OcStudioConfig, signal: AbortSignal): SeatModelSource;
export {};
//# sourceMappingURL=seat-models.d.ts.map