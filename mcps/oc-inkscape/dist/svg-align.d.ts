/** Geometry-aware alignment and distribution over SVG bounding boxes. */
import type { BoundingBox, BoxRect, CanvasPresetName } from "./types.js";
import { type SvgNode } from "./svg-xml.js";
export type AlignMode = "left" | "center_x" | "right" | "top" | "center_y" | "bottom";
export type DistributeMode = "horizontal" | "vertical";
export type AlignDistributeMode = AlignMode | DistributeMode;
export type BoxesInput = Record<string, BoundingBox> | Map<string, BoundingBox> | Array<{
    id: string;
} & BoundingBox> | Array<{
    id: string;
    box: BoundingBox;
}>;
export interface AlignDistributeOptions {
    mode?: AlignDistributeMode;
    align?: AlignMode;
    distribute?: DistributeMode;
    targetIds?: string[];
    ids?: string[];
    targets?: string[];
    elements?: string[];
    relativeTo?: "canvas" | "safe_zone" | "target" | "selection" | string;
    referenceId?: string;
    targetId?: string;
    preset?: CanvasPresetName | string;
    safeMargin?: number;
    gap?: number;
}
export interface AlignDistributeMove {
    id: string;
    dx: number;
    dy: number;
}
export interface AlignDistributeResult {
    svg: string;
    changed: boolean;
    moves: AlignDistributeMove[];
    moved: AlignDistributeMove[];
}
/** Align or distribute target elements with clean `translate(dx, dy)` deltas. */
export declare function applyAlignDistribute(svgXml: string, boxes: BoxesInput | undefined, options: AlignDistributeOptions): AlignDistributeResult;
export declare function estimateContentBounds(root: SvgNode): BoxRect | null;
//# sourceMappingURL=svg-align.d.ts.map