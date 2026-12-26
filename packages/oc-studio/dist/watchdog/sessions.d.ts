import type { SessionMeta, WatchdogRuntime } from "./types.js";
export declare function rememberMeta(rt: WatchdogRuntime, sessionID: string, meta: SessionMeta): void;
export declare function queuePendingLookupEvent(rt: WatchdogRuntime, sessionID: string, event: unknown): void;
export declare function scheduleMissingLookup(rt: WatchdogRuntime, sessionID: string, now: number): void;
export declare function resolveRootChainSync(rt: WatchdogRuntime, parentID: string): {
    root: string;
    unresolved?: string;
};
export declare function kickRootResolution(rt: WatchdogRuntime, childSessionID: string, unresolvedAncestor: string): void;
//# sourceMappingURL=sessions.d.ts.map