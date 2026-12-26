/** Layer 0: tiny defensive helpers shared by the watchdog modules. */
export declare function isRecord(value: unknown): value is Record<string, unknown>;
export declare function nonEmpty(value: unknown): string | undefined;
export declare function iso(ms: number): string;
export declare function secondsSince(now: number, then: number): number;
export declare function safeCall<T>(action: (() => T | Promise<T>) | undefined): void;
export declare function logWarning(message: string): void;
export declare function errorText(error: unknown): string;
//# sourceMappingURL=util.d.ts.map