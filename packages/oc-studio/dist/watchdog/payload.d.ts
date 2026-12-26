import type { WatchdogState } from "./types.js";
export declare function explicitToolName(data: Record<string, unknown>): string | undefined;
export declare function knownToolName(value: string | undefined): string | undefined;
export declare function toolNameFor(data: Record<string, unknown>, callId: string | undefined, state: WatchdogState): string | undefined;
export declare function toolCallIdOf(data: Record<string, unknown>): string | undefined;
export declare function inputHashFor(data: Record<string, unknown>): string;
export declare function errorSignatureOf(data: Record<string, unknown>): string;
export declare function shellIdOf(data: Record<string, unknown>): string;
export declare function isMeaningfulDelta(delta: string): boolean;
export declare function deltaString(data: Record<string, unknown>): string;
export declare function endedTextString(data: Record<string, unknown>): string;
//# sourceMappingURL=payload.d.ts.map