/** ID allocation and fragment-reference rewriting helpers for batch SVG edits. */
import type { SvgNode } from "./svg-xml.js";
export declare function allocateId(prefix: string, used: Set<string>): string;
export declare function replaceUrlIds(value: string, map: Map<string, string>): string;
export declare function rewriteFragmentRefs(imported: SvgNode[], idMap: Map<string, string>): void;
//# sourceMappingURL=svg-id-refs.d.ts.map