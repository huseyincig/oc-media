import type { BrandSummary } from "./rpc.js";
/** Reads a whole UTF-8 file, or nothing when it exceeds `maxBytes`. */
export declare function readCappedText(filePath: string, maxBytes: number): string | undefined;
/** Brand kit presence and summary for the Studio state view. */
export declare function brandSummaryFor(workspaceDir: string): BrandSummary;
//# sourceMappingURL=brand-summary.d.ts.map