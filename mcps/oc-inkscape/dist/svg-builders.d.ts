/**
 * Parametric agency SVG builders and genuine DOM Live Path Effect builders.
 * Creates Inkscape-ready SVG documents, shapes, typography, gradients,
 * filters, clip paths, masks, patterns, markers, clones and LPE definitions.
 */
import type { AttrMap, BoxRect, CanvasPreset, CanvasPresetName, CreateFilterOp, GradientStop, LpeKind, Point, StyleMap, TransformSpec } from "./types.js";
import { type SvgNode } from "./svg-xml.js";
export type BuiltInPresetName = Exclude<CanvasPresetName, "custom">;
export type CanvasPresetInput = CanvasPresetName | "logo_1024" | "fb_ad" | "a4_print" | string;
/** Exact canvas presets used across social, print and HD workflows. */
export declare const CANVAS_PRESETS: Record<BuiltInPresetName, CanvasPreset>;
export declare const CANVAS_PRESET_ALIASES: Record<string, string>;
/** Resolve a canonical preset or alias (`logo_1024`, `fb_ad`, `a4_print`). */
export declare function resolveCanvasPreset(name: string): CanvasPreset | undefined;
export declare function resolvePresetAlias(name: string): string;
export declare function getCanvasPreset(name: string): CanvasPreset;
/** Safe-zone rectangle: story UI zones (top 250, bottom 380, right 140) or general 5% margin. */
export declare function getSafeZoneRect(width: number, height: number, preset?: CanvasPresetName | string): BoxRect;
declare function fmtNum(value: number, digits?: number): string;
export { fmtNum as formatNumber };
/** Serialize a `TransformSpec` to an SVG transform attribute string. */
export declare function formatTransform(spec: TransformSpec): string;
export interface ShapeNodeOptions {
    id?: string;
    x?: number;
    y?: number;
    width?: number;
    height?: number;
    cx?: number;
    cy?: number;
    r?: number;
    rx?: number;
    ry?: number;
    x1?: number;
    y1?: number;
    x2?: number;
    y2?: number;
    points?: string | Point[];
    pointCount?: number;
    innerRadius?: number;
    outerRadius?: number;
    d?: string;
    turns?: number;
    steps?: number;
    startRadius?: number;
    style?: StyleMap;
    attrs?: AttrMap;
    transform?: TransformSpec | string;
}
export declare function formatPoints(points: string | Point[] | undefined): string;
export declare function buildStarPoints(pointCount?: number, outerRadius?: number, innerRadius?: number, cx?: number, cy?: number): string;
export declare function buildSpiralPath(cx: number, cy: number, outerRadius: number, turns?: number, startRadius?: number, steps?: number): string;
export declare function createRect(opts?: ShapeNodeOptions): SvgNode;
export declare function createCircle(opts?: ShapeNodeOptions): SvgNode;
export declare function createEllipse(opts?: ShapeNodeOptions): SvgNode;
export declare function createLine(opts?: ShapeNodeOptions): SvgNode;
export declare function createPolyline(opts?: ShapeNodeOptions): SvgNode;
export declare function createPolygon(opts?: ShapeNodeOptions): SvgNode;
export declare function createPath(opts?: ShapeNodeOptions): SvgNode;
export declare function createStar(opts?: ShapeNodeOptions): SvgNode;
export declare function createSpiral(opts?: ShapeNodeOptions): SvgNode;
export interface TextNodeOptions {
    id?: string;
    x: number;
    y: number;
    text: string;
    fontFamily?: string;
    fontSize?: number;
    fontWeight?: string | number;
    fontStyle?: string;
    fill?: string;
    textAnchor?: "start" | "middle" | "end";
    letterSpacing?: string | number;
    lineHeight?: number;
    paintOrder?: string;
    stroke?: string;
    strokeWidth?: string | number;
    style?: StyleMap;
    attrs?: AttrMap;
    transform?: TransformSpec | string;
}
export interface TextOnPathOptions {
    id?: string;
    text: string;
    pathId: string;
    startOffset?: string | number;
    fontFamily?: string;
    fontSize?: number;
    fill?: string;
    side?: "left" | "right";
    style?: StyleMap;
    attrs?: AttrMap;
}
/** Resolve line rhythm: values < 4 are ratios of font size, larger values are absolute px. */
export declare function resolveLineHeight(fontSize: number, lineHeight?: number): number;
/** Create a `<text>` node; multi-line copy splits into `<tspan x dy>` lines. */
export declare function createText(opts: TextNodeOptions): SvgNode;
export declare function createTextOnPath(opts: TextOnPathOptions): SvgNode;
declare function parseFragmentNodes(fragment: string): SvgNode[];
export { parseFragmentNodes as parseSvgFragmentNodes };
export interface GradientNodeOptions {
    id?: string;
    type?: "linear" | "radial";
    stops: GradientStop[];
    x1?: number | string;
    y1?: number | string;
    x2?: number | string;
    y2?: number | string;
    cx?: number | string;
    cy?: number | string;
    r?: number | string;
    fx?: number | string;
    fy?: number | string;
    units?: "userSpaceOnUse" | "objectBoundingBox";
    gradientTransform?: string;
    style?: StyleMap;
    attrs?: AttrMap;
}
export declare function createLinearGradient(opts: GradientNodeOptions): SvgNode;
export declare function createRadialGradient(opts: GradientNodeOptions): SvgNode;
export declare function createGradient(opts: GradientNodeOptions): SvgNode;
export interface FilterNodeOptions {
    id?: string;
    kind: CreateFilterOp["kind"];
    params?: Record<string, number | string | boolean>;
    svgFragment?: string;
    style?: StyleMap;
    attrs?: AttrMap;
}
/** Create a `<filter>` definition with realistic primitives for polish recipes. */
export declare function createFilter(opts: FilterNodeOptions): SvgNode;
export declare function applyFilterToNode(node: SvgNode, filterId: string, _applyTo?: "fill" | "stroke" | "both"): SvgNode;
export interface ClipPathNodeOptions {
    id?: string;
    children?: SvgNode[];
    style?: StyleMap;
    attrs?: AttrMap;
}
export declare function createClipPath(opts: ClipPathNodeOptions): SvgNode;
export interface MaskNodeOptions {
    id?: string;
    children?: SvgNode[];
    content?: string;
    luminance?: boolean;
    style?: StyleMap;
    attrs?: AttrMap;
}
export declare function createMask(opts: MaskNodeOptions): SvgNode;
export interface PatternNodeOptions {
    id?: string;
    patternId?: string;
    width: number;
    height: number;
    x?: number;
    y?: number;
    patternUnits?: "userSpaceOnUse" | "objectBoundingBox";
    href?: string;
    content?: string;
    children?: SvgNode[];
    style?: StyleMap;
    attrs?: AttrMap;
}
export declare function createPattern(opts: PatternNodeOptions): SvgNode;
export interface MarkerNodeOptions {
    id?: string;
    kind: "arrow" | "circle" | "square" | "diamond" | "tick" | "custom";
    color?: string;
    size?: number;
    orient?: string;
    svgFragment?: string;
    style?: StyleMap;
    attrs?: AttrMap;
}
export declare function createMarker(opts: MarkerNodeOptions): SvgNode;
export declare function applyMarkerToNode(node: SvgNode, markerId: string, position?: "start" | "mid" | "end" | "all"): SvgNode;
export interface UseNodeOptions {
    id?: string;
    sourceId: string;
    x?: number;
    y?: number;
    transform?: TransformSpec | string;
    style?: StyleMap;
    attrs?: AttrMap;
}
export declare function createUseNode(opts: UseNodeOptions): SvgNode;
export declare const createUse: typeof createUseNode;
/** Minimal defaults merged before explicit LPE parameters. */
export declare const LPE_DEFAULTS: Partial<Record<LpeKind, Record<string, string | number | boolean>>>;
/** Attach a genuine `<inkscape:path-effect>` DOM node in `<defs>` to a `<path>` target, chaining existing LPEs. */
export declare function applyLpeToElement(root: SvgNode, targetId: string, lpeKind: LpeKind, params?: Record<string, unknown>): SvgNode;
export interface CreateDocumentOptions {
    preset?: CanvasPresetInput;
    width?: number;
    height?: number;
    viewBox?: string;
    background?: string | null;
    backgroundOpacity?: number;
    title?: string;
    description?: string;
    layers?: boolean;
    layerLabels?: string[];
    documentId?: string;
}
/** Build a clean Inkscape-ready SVG document with defs and four semantic layers. */
export declare function createDocumentSvg(options?: CreateDocumentOptions): string;
//# sourceMappingURL=svg-builders.d.ts.map