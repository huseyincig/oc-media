import type { EditOp, EditOpKind } from "./types.js";
export { applyAlignDistribute, type AlignDistributeMode, type AlignDistributeMove, type AlignDistributeOptions, type AlignDistributeResult, type AlignMode, type BoxesInput, type DistributeMode, } from "./svg-align.js";
export interface EditBatchOptions {
    maxOps?: number;
    pruneDefs?: boolean;
}
export interface EditOpResult {
    index: number;
    op: EditOpKind;
    ok: boolean;
    id?: string;
    changed: boolean;
    created: string[];
    modified: string[];
    deleted: string[];
    message?: string;
}
export interface EditBatchResult {
    svg: string;
    changed: boolean;
    created: string[];
    modified: string[];
    deleted: string[];
    opResults: EditOpResult[];
    beforeHash: string;
    afterHash: string;
}
/** Apply a batch of up to 64 edit ops atomically; errors never touch the input SVG. */
export declare function applyEditBatch(svgXml: string, ops: EditOp[], options?: EditBatchOptions): EditBatchResult;
//# sourceMappingURL=svg-edit.d.ts.map