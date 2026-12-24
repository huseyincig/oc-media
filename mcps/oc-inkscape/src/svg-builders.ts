/**
 * Parametric agency SVG builders and genuine DOM Live Path Effect builders.
 * Creates Inkscape-ready SVG documents, shapes, typography, gradients,
 * filters, clip paths, masks, patterns, markers, clones and LPE definitions.
 */
import type { AttrMap, BoxRect, CanvasPreset, CanvasPresetName, CreateFilterOp, GradientStop, LpeKind, Point, StyleMap, TransformSpec } from "./types.js";
import {
  cloneSvgNode, createElement, createTextNode, ensureDefs, findById, formatStyle, generateUniqueId,
  parseSvg, serializeSvg, setNodeAttrs, setStyleProp, type SvgNode,
} from "./svg-xml.js";
export type BuiltInPresetName = Exclude<CanvasPresetName, "custom">;
export type CanvasPresetInput = CanvasPresetName | "logo_1024" | "fb_ad" | "a4_print" | string;
/** Exact canvas presets used across social, print and HD workflows. */
export const CANVAS_PRESETS: Record<BuiltInPresetName, CanvasPreset> = {
  ig_post_4x5: { name: "ig_post_4x5", label: "Instagram Feed 4:5", width: 1080, height: 1350, ratio: "4:5", dpi: 96, safeMarginPx: 54, description: "Instagram portrait feed ad / post" },
  ig_square_1x1: { name: "ig_square_1x1", label: "Instagram Square 1:1", width: 1080, height: 1080, ratio: "1:1", dpi: 96, safeMarginPx: 54, description: "Instagram square feed post" },
  ig_story_9x16: { name: "ig_story_9x16", label: "Instagram Story 9:16", width: 1080, height: 1920, ratio: "9:16", dpi: 96, safeMarginPx: 54, description: "Instagram / TikTok story with UI safe zones" },
  facebook_feed_ad: { name: "facebook_feed_ad", label: "Facebook Feed Ad", width: 1200, height: 628, ratio: "1.91:1", dpi: 96, safeMarginPx: 60, description: "Facebook link / feed ad landscape" },
  youtube_thumb: { name: "youtube_thumb", label: "YouTube Thumbnail", width: 1280, height: 720, ratio: "16:9", dpi: 96, safeMarginPx: 64, description: "YouTube thumbnail 1280 x 720" },
  a4_portrait: { name: "a4_portrait", label: "A4 Portrait", width: 794, height: 1123, ratio: "210:297", dpi: 300, safeMarginPx: 40, description: "A4 print 210 x 297 mm at 96 CSS px" },
  a4_landscape: { name: "a4_landscape", label: "A4 Landscape", width: 1123, height: 794, ratio: "297:210", dpi: 300, safeMarginPx: 40, description: "A4 landscape print 297 x 210 mm" },
  hd_16x9: { name: "hd_16x9", label: "HD 16:9", width: 1920, height: 1080, ratio: "16:9", dpi: 96, safeMarginPx: 96, description: "Full HD 1920 x 1080 frame" },
};
export const CANVAS_PRESET_ALIASES: Record<string, string> = {
  logo_1024: "logo_1024",
  fb_ad: "facebook_feed_ad",
  a4_print: "a4_portrait",
  ig_post_1x1: "ig_square_1x1",
  square: "ig_square_1x1",
  story: "ig_story_9x16",
  reels: "ig_story_9x16",
};
const LOGO_1024: CanvasPreset = { name: "custom", label: "Logo 1024 x 1024", width: 1024, height: 1024, ratio: "1:1", dpi: 96, safeMarginPx: 51, description: "Square 1024 px brand mark / logo canvas" };
/** Resolve a canonical preset or alias (`logo_1024`, `fb_ad`, `a4_print`). */
export function resolveCanvasPreset(name: string): CanvasPreset | undefined {
  const key = name.trim().toLowerCase();
  if (key === "logo_1024") return LOGO_1024;
  const target = CANVAS_PRESET_ALIASES[key] ?? key;
  if (target === "logo_1024") return LOGO_1024;
  return (CANVAS_PRESETS as Record<string, CanvasPreset>)[target];
}
export function resolvePresetAlias(name: string): string { const key = name.trim().toLowerCase(); return CANVAS_PRESET_ALIASES[key] ?? key; }
export function getCanvasPreset(name: string): CanvasPreset {
  const preset = resolveCanvasPreset(name);
  if (!preset) throw new Error(`Unknown canvas preset: ${name}`);
  return preset;
}
/** Safe-zone rectangle: story UI zones (top 250, bottom 380, right 140) or general 5% margin. */
export function getSafeZoneRect(width: number, height: number, preset?: CanvasPresetName | string): BoxRect {
  const key = (preset ?? "").trim().toLowerCase();
  if (key === "ig_story_9x16" || (!preset && width === 1080 && height === 1920)) {
    return { x: 0, y: 250, width: Math.max(0, width - 140), height: Math.max(0, height - 250 - 380) };
  }
  const mx = width * 0.05, my = height * 0.05;
  return { x: mx, y: my, width: Math.max(0, width - mx * 2), height: Math.max(0, height - my * 2) };
}
function fmtNum(value: number, digits = 3): string {
  if (!Number.isFinite(value)) return "0";
  const factor = 10 ** digits, rounded = Math.round((value + Number.EPSILON) * factor) / factor;
  return String(Object.is(rounded, -0) ? 0 : rounded);
}
export { fmtNum as formatNumber };
function addChild(parent: SvgNode, child: SvgNode): SvgNode { child.parent = parent; parent.children.push(child); return child; }
function addChildren(parent: SvgNode, children: SvgNode[]): void { for (const child of children) addChild(parent, child); }
function setNums(node: SvgNode, values: Record<string, number | undefined>): void { for (const [key, value] of Object.entries(values)) if (value !== undefined && Number.isFinite(value)) node.attrs[key] = fmtNum(value); }
function attrValue(value: string | number | boolean): string { return typeof value === "boolean" ? (value ? "true" : "false") : typeof value === "number" ? fmtNum(value) : value; }
/** Merge optional style/attrs/transform/id into a node through sanitized helpers. */
function applyNodeOptions(node: SvgNode, opts: { id?: string; style?: StyleMap; attrs?: AttrMap; transform?: TransformSpec | string }): SvgNode {
  if (opts.id) setNodeAttrs(node, { id: opts.id });
  if (typeof opts.transform === "string") { if (opts.transform.trim()) setNodeAttrs(node, { transform: opts.transform.trim() }); }
  else if (opts.transform) { const t = formatTransform(opts.transform); if (t) setNodeAttrs(node, { transform: t }); }
  if (opts.style) for (const [key, value] of Object.entries(opts.style)) if (value !== undefined && value !== null) setStyleProp(node, key, value);
  if (opts.attrs) for (const [key, value] of Object.entries(opts.attrs)) if (value !== undefined && value !== null) setNodeAttrs(node, { [key]: attrValue(value) });
  return node;
}
/** Serialize a `TransformSpec` to an SVG transform attribute string. */
export function formatTransform(spec: TransformSpec): string {
  const parts: string[] = [];
  if (spec.matrix) parts.push(`matrix(${spec.matrix.map((n) => fmtNum(n, 5)).join(" ")})`);
  if (spec.translateX !== undefined || spec.translateY !== undefined) {
    const tx = spec.translateX ?? 0;
    parts.push(spec.translateY !== undefined ? `translate(${fmtNum(tx)} ${fmtNum(spec.translateY)})` : `translate(${fmtNum(tx)})`);
  }
  if (spec.rotate !== undefined) parts.push(spec.rotateCenter ? `rotate(${fmtNum(spec.rotate)} ${fmtNum(spec.rotateCenter.x)} ${fmtNum(spec.rotateCenter.y)})` : `rotate(${fmtNum(spec.rotate)})`);
  if (spec.scaleX !== undefined || spec.scaleY !== undefined) {
    const sx = spec.scaleX ?? 1;
    parts.push(spec.scaleY !== undefined ? `scale(${fmtNum(sx)} ${fmtNum(spec.scaleY)})` : `scale(${fmtNum(sx)})`);
  }
  if (spec.skewX !== undefined) parts.push(`skewX(${fmtNum(spec.skewX)})`);
  if (spec.skewY !== undefined) parts.push(`skewY(${fmtNum(spec.skewY)})`);
  return parts.join(" ");
}
export interface ShapeNodeOptions {
  id?: string; x?: number; y?: number; width?: number; height?: number; cx?: number; cy?: number; r?: number; rx?: number; ry?: number;
  x1?: number; y1?: number; x2?: number; y2?: number; points?: string | Point[]; pointCount?: number; innerRadius?: number; outerRadius?: number;
  d?: string; turns?: number; steps?: number; startRadius?: number; style?: StyleMap; attrs?: AttrMap; transform?: TransformSpec | string;
}
function shapeCenter(opts: ShapeNodeOptions): { cx: number; cy: number } {
  const cx = opts.cx ?? (opts.x !== undefined && opts.width !== undefined ? opts.x + opts.width / 2 : opts.x ?? 0);
  const cy = opts.cy ?? (opts.y !== undefined && opts.height !== undefined ? opts.y + opts.height / 2 : opts.y ?? 0);
  return { cx, cy };
}
function shapeRadius(opts: ShapeNodeOptions): number {
  if (opts.outerRadius !== undefined) return opts.outerRadius;
  if (opts.r !== undefined) return opts.r;
  if (opts.width !== undefined && opts.height !== undefined) return Math.min(opts.width, opts.height) / 2;
  return opts.width !== undefined ? opts.width / 2 : 50;
}
export function formatPoints(points: string | Point[] | undefined): string {
  if (!points) return "";
  return typeof points === "string" ? points.trim() : points.map((p) => `${fmtNum(p.x)},${fmtNum(p.y)}`).join(" ");
}
export function buildStarPoints(pointCount = 5, outerRadius = 50, innerRadius = outerRadius * 0.5, cx = 0, cy = 0): string {
  const count = Math.max(3, Math.floor(pointCount)), inner = Math.max(0, innerRadius), points: string[] = [];
  for (let i = 0; i < count * 2; i++) {
    const radius = i % 2 === 0 ? outerRadius : inner, angle = -Math.PI / 2 + (i * Math.PI) / count;
    points.push(`${fmtNum(cx + radius * Math.cos(angle))},${fmtNum(cy + radius * Math.sin(angle))}`);
  }
  return points.join(" ");
}
export function buildSpiralPath(cx: number, cy: number, outerRadius: number, turns = 3, startRadius = 0, steps = 96): string {
  const count = Math.max(8, Math.floor(steps)), turnCount = Math.max(0.25, turns), parts: string[] = [];
  for (let i = 0; i <= count; i++) {
    const t = i / count, radius = startRadius + (outerRadius - startRadius) * t, angle = -Math.PI / 2 + t * turnCount * Math.PI * 2;
    parts.push(`${i === 0 ? "M" : "L"} ${fmtNum(cx + radius * Math.cos(angle))} ${fmtNum(cy + radius * Math.sin(angle))}`);
  }
  return parts.join(" ");
}
export function createRect(opts: ShapeNodeOptions = {}): SvgNode {
  const node = createElement("rect");
  setNums(node, { x: opts.x, y: opts.y, width: opts.width ?? 100, height: opts.height ?? 100, rx: opts.rx, ry: opts.ry ?? opts.rx });
  return applyNodeOptions(node, opts);
}
export function createCircle(opts: ShapeNodeOptions = {}): SvgNode {
  const { cx, cy } = shapeCenter(opts), node = createElement("circle");
  setNums(node, { cx, cy, r: opts.r ?? shapeRadius(opts) });
  return applyNodeOptions(node, opts);
}
export function createEllipse(opts: ShapeNodeOptions = {}): SvgNode {
  const { cx, cy } = shapeCenter(opts), node = createElement("ellipse");
  const rx = opts.rx ?? opts.r ?? (opts.width !== undefined ? opts.width / 2 : 50), ry = opts.ry ?? opts.r ?? (opts.height !== undefined ? opts.height / 2 : rx);
  setNums(node, { cx, cy, rx, ry });
  return applyNodeOptions(node, opts);
}
export function createLine(opts: ShapeNodeOptions = {}): SvgNode {
  const x1 = opts.x1 ?? opts.x ?? 0, y1 = opts.y1 ?? opts.y ?? 0, node = createElement("line");
  setNums(node, { x1, y1, x2: opts.x2 ?? (opts.width !== undefined ? x1 + opts.width : x1 + 100), y2: opts.y2 ?? (opts.height !== undefined ? y1 + opts.height : y1) });
  return applyNodeOptions(node, opts);
}
export function createPolyline(opts: ShapeNodeOptions = {}): SvgNode { return applyNodeOptions(createElement("polyline", { points: formatPoints(opts.points) }), opts); }
export function createPolygon(opts: ShapeNodeOptions = {}): SvgNode { return applyNodeOptions(createElement("polygon", { points: formatPoints(opts.points) }), opts); }
export function createPath(opts: ShapeNodeOptions = {}): SvgNode {
  if (!opts.d) throw new Error("createPath requires path data (d)");
  return applyNodeOptions(createElement("path", { d: opts.d }), opts);
}
export function createStar(opts: ShapeNodeOptions = {}): SvgNode {
  const { cx, cy } = shapeCenter(opts), outer = shapeRadius(opts), points = buildStarPoints(opts.pointCount ?? 5, outer, opts.innerRadius ?? outer * 0.5, cx, cy);
  return applyNodeOptions(createElement("polygon", { points }), opts);
}
export function createSpiral(opts: ShapeNodeOptions = {}): SvgNode {
  const { cx, cy } = shapeCenter(opts), d = buildSpiralPath(cx, cy, shapeRadius(opts), opts.turns ?? 3, opts.startRadius ?? 0, opts.steps ?? 96);
  return applyNodeOptions(createElement("path", { d }), opts);
}
export interface TextNodeOptions {
  id?: string; x: number; y: number; text: string; fontFamily?: string; fontSize?: number; fontWeight?: string | number; fontStyle?: string;
  fill?: string; textAnchor?: "start" | "middle" | "end"; letterSpacing?: string | number; lineHeight?: number; paintOrder?: string;
  stroke?: string; strokeWidth?: string | number; style?: StyleMap; attrs?: AttrMap; transform?: TransformSpec | string;
}
export interface TextOnPathOptions {
  id?: string; text: string; pathId: string; startOffset?: string | number; fontFamily?: string; fontSize?: number; fill?: string;
  side?: "left" | "right"; style?: StyleMap; attrs?: AttrMap;
}
function textStyleOf(opts: {
  fontFamily?: string; fontSize?: number; fontWeight?: string | number; fontStyle?: string; fill?: string; textAnchor?: string;
  letterSpacing?: string | number; paintOrder?: string; stroke?: string; strokeWidth?: string | number; style?: StyleMap;
}): Record<string, string | number> {
  const style: Record<string, string | number> = {};
  if (opts.fontFamily) style["font-family"] = opts.fontFamily;
  if (opts.fontSize !== undefined) style["font-size"] = opts.fontSize;
  if (opts.fontWeight !== undefined) style["font-weight"] = String(opts.fontWeight);
  if (opts.fontStyle) style["font-style"] = opts.fontStyle;
  if (opts.fill) style.fill = opts.fill;
  if (opts.textAnchor) style["text-anchor"] = opts.textAnchor;
  if (opts.letterSpacing !== undefined) style["letter-spacing"] = typeof opts.letterSpacing === "number" ? fmtNum(opts.letterSpacing) : opts.letterSpacing;
  if (opts.stroke) style.stroke = opts.stroke;
  if (opts.strokeWidth !== undefined) style["stroke-width"] = typeof opts.strokeWidth === "number" ? fmtNum(opts.strokeWidth) : opts.strokeWidth;
  if (opts.style) for (const [key, value] of Object.entries(opts.style)) if (value !== undefined && value !== null) style[key.toLowerCase()] = String(value);
  const paintOrder = opts.paintOrder ?? style["paint-order"];
  if (paintOrder) style["paint-order"] = paintOrder;
  else if (opts.stroke && opts.fill) style["paint-order"] = "stroke fill";
  return style;
}
function applyStyleMap(node: SvgNode, style: Record<string, string | number>): void {
  for (const [key, value] of Object.entries(style)) setStyleProp(node, key, value);
}
/** Resolve line rhythm: values < 4 are ratios of font size, larger values are absolute px. */
export function resolveLineHeight(fontSize: number, lineHeight?: number): number {
  if (lineHeight === undefined || !Number.isFinite(lineHeight) || lineHeight <= 0) return fontSize * 1.2;
  return lineHeight < 4 ? fontSize * lineHeight : lineHeight;
}
/** Create a `<text>` node; multi-line copy splits into `<tspan x dy>` lines. */
export function createText(opts: TextNodeOptions): SvgNode {
  const style = textStyleOf(opts), node = createElement("text", { x: fmtNum(opts.x), y: fmtNum(opts.y) });
  applyStyleMap(node, style);
  const lines = opts.text.split("\n");
  if (lines.length === 1) addChild(node, createTextNode(lines[0]));
  else {
    const step = resolveLineHeight(opts.fontSize ?? 16, opts.lineHeight);
    lines.forEach((line, index) => {
      const tspan = createElement("tspan", { x: fmtNum(opts.x), dy: index === 0 ? "0" : fmtNum(step), "sodipodi:role": "line" });
      addChild(tspan, createTextNode(line));
      addChild(node, tspan);
    });
    if (lines.some((line) => /^\s|\s$/.test(line) || /\s{2,}/.test(line))) node.attrs["xml:space"] = "preserve";
  }
  return applyNodeOptions(node, { id: opts.id, attrs: opts.attrs, transform: opts.transform });
}
export function createTextOnPath(opts: TextOnPathOptions): SvgNode {
  const style = textStyleOf(opts), node = createElement("text");
  applyStyleMap(node, style);
  const tpAttrs: Record<string, string> = { href: `#${opts.pathId}`, "xlink:href": `#${opts.pathId}` };
  if (opts.startOffset !== undefined) tpAttrs.startOffset = typeof opts.startOffset === "number" ? `${fmtNum(opts.startOffset)}%` : opts.startOffset;
  if (opts.side) tpAttrs.side = opts.side;
  const textPath = createElement("textPath", tpAttrs);
  addChild(textPath, createTextNode(opts.text));
  addChild(node, textPath);
  return applyNodeOptions(node, { id: opts.id, attrs: opts.attrs });
}
function parseFragmentNodes(fragment: string): SvgNode[] {
  if (!fragment.trim()) return [];
  const wrapped = parseSvg(`<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape">${fragment}</svg>`);
  return wrapped.children.map((child) => cloneSvgNode(child));
}
export { parseFragmentNodes as parseSvgFragmentNodes };
export interface GradientNodeOptions {
  id?: string; type?: "linear" | "radial"; stops: GradientStop[]; x1?: number | string; y1?: number | string; x2?: number | string; y2?: number | string;
  cx?: number | string; cy?: number | string; r?: number | string; fx?: number | string; fy?: number | string;
  units?: "userSpaceOnUse" | "objectBoundingBox"; gradientTransform?: string; style?: StyleMap; attrs?: AttrMap;
}
function coord(value: number | string | undefined, fallback?: string): string | undefined { return value === undefined ? fallback : typeof value === "number" ? fmtNum(value) : value; }
function addStops(node: SvgNode, stops: GradientStop[]): void {
  for (const stop of stops) {
    const offset = stop.offset > 1 ? `${fmtNum(stop.offset)}%` : fmtNum(stop.offset), stopStyle: Record<string, string | number> = { "stop-color": stop.color };
    if (stop.opacity !== undefined) stopStyle["stop-opacity"] = fmtNum(stop.opacity);
    addChild(node, createElement("stop", { offset, style: formatStyle(stopStyle) }));
  }
}
export function createLinearGradient(opts: GradientNodeOptions): SvgNode {
  const node = createElement("linearGradient", {
    id: opts.id ?? "linear-gradient", gradientUnits: opts.units ?? "objectBoundingBox",
    x1: coord(opts.x1, "0%"), y1: coord(opts.y1, "0%"), x2: coord(opts.x2, "100%"), y2: coord(opts.y2, "0%"), gradientTransform: opts.gradientTransform,
  });
  addStops(node, opts.stops);
  return applyNodeOptions(node, { style: opts.style, attrs: opts.attrs });
}
export function createRadialGradient(opts: GradientNodeOptions): SvgNode {
  const node = createElement("radialGradient", {
    id: opts.id ?? "radial-gradient", gradientUnits: opts.units ?? "objectBoundingBox",
    cx: coord(opts.cx, "50%"), cy: coord(opts.cy, "50%"), r: coord(opts.r, "50%"), fx: coord(opts.fx), fy: coord(opts.fy), gradientTransform: opts.gradientTransform,
  });
  addStops(node, opts.stops);
  return applyNodeOptions(node, { style: opts.style, attrs: opts.attrs });
}
export function createGradient(opts: GradientNodeOptions): SvgNode { return opts.type === "radial" ? createRadialGradient(opts) : createLinearGradient(opts); }
export interface FilterNodeOptions { id?: string; kind: CreateFilterOp["kind"]; params?: Record<string, number | string | boolean>; svgFragment?: string; style?: StyleMap; attrs?: AttrMap; }
function paramNum(params: Record<string, number | string | boolean> | undefined, keys: string[], fallback: number): number {
  if (params) for (const key of keys) {
    const raw = params[key];
    if (raw === undefined || typeof raw === "boolean") continue;
    const num = typeof raw === "number" ? raw : Number(raw);
    if (Number.isFinite(num)) return num;
  }
  return fallback;
}
function paramStr(params: Record<string, number | string | boolean> | undefined, keys: string[], fallback: string): string {
  if (params) for (const key of keys) { const raw = params[key]; if (raw !== undefined && typeof raw !== "boolean") return String(raw); }
  return fallback;
}
/** Create a `<filter>` definition with realistic primitives for polish recipes. */
export function createFilter(opts: FilterNodeOptions): SvgNode {
  const p = opts.params, filter = createElement("filter", { id: opts.id ?? "filter", x: "-25%", y: "-25%", width: "150%", height: "150%", "color-interpolation-filters": "sRGB" });
  const add = (name: string, attrs: Record<string, string | number | boolean | null | undefined>): SvgNode => addChild(filter, createElement(name, attrs));
  const merge = (...inputs: string[]): void => { const node = add("feMerge", {}); for (const input of inputs) addChild(node, createElement("feMergeNode", { in: input })); };
  const num = (keys: string[], fallback: number): string => fmtNum(paramNum(p, keys, fallback));
  const str = (keys: string[], fallback: string): string => paramStr(p, keys, fallback);
  if (opts.kind === "blur") {
    add("feGaussianBlur", { in: "SourceGraphic", stdDeviation: num(["stdDeviation", "blur", "amount", "sigma"], 4) });
  } else if (opts.kind === "drop_shadow") {
    add("feGaussianBlur", { in: "SourceAlpha", stdDeviation: num(["blur", "stdDeviation", "sigma"], 4), result: "blur" });
    add("feOffset", { in: "blur", dx: num(["dx", "offsetX"], 0), dy: num(["dy", "offsetY"], 4), result: "offset" });
    add("feFlood", { "flood-color": str(["color", "floodColor"], "#000000"), "flood-opacity": num(["opacity", "floodOpacity"], 0.35), result: "color" });
    add("feComposite", { in: "color", in2: "offset", operator: "in", result: "shadow" });
    merge("shadow", "SourceGraphic");
  } else if (opts.kind === "inner_shadow") {
    add("feOffset", { in: "SourceAlpha", dx: num(["dx", "offsetX"], 0), dy: num(["dy", "offsetY"], 4), result: "offset" });
    add("feGaussianBlur", { in: "offset", stdDeviation: num(["blur", "stdDeviation", "sigma"], 4), result: "blur" });
    add("feComposite", { in: "SourceAlpha", in2: "blur", operator: "out", result: "inverse" });
    add("feFlood", { "flood-color": str(["color", "floodColor"], "#000000"), "flood-opacity": num(["opacity", "floodOpacity"], 0.4), result: "color" });
    add("feComposite", { in: "color", in2: "inverse", operator: "in", result: "shadow" });
    merge("SourceGraphic", "shadow");
  } else if (opts.kind === "glow") {
    add("feGaussianBlur", { in: "SourceAlpha", stdDeviation: num(["blur", "stdDeviation", "sigma"], 8), result: "blur" });
    add("feFlood", { "flood-color": str(["color", "floodColor"], "#ffffff"), "flood-opacity": num(["opacity", "floodOpacity"], 0.6), result: "color" });
    add("feComposite", { in: "color", in2: "blur", operator: "in", result: "glow" });
    merge("glow", "SourceGraphic");
  } else if (opts.kind === "noise") {
    add("feTurbulence", { type: str(["type"], "fractalNoise"), baseFrequency: num(["baseFrequency", "frequency"], 0.6), numOctaves: num(["numOctaves", "octaves"], 2), seed: num(["seed"], 0), stitchTiles: "stitch" });
  } else if (opts.kind === "displacement") {
    add("feTurbulence", { type: "fractalNoise", baseFrequency: num(["baseFrequency", "frequency"], 0.6), numOctaves: num(["numOctaves", "octaves"], 2), result: "noise" });
    add("feDisplacementMap", { in: "SourceGraphic", in2: "noise", scale: num(["scale", "amount"], 10), xChannelSelector: str(["xChannelSelector"], "R"), yChannelSelector: str(["yChannelSelector"], "G") });
  } else if (opts.kind === "morphology") {
    add("feMorphology", { in: "SourceGraphic", operator: str(["operator"], "dilate"), radius: num(["radius", "amount"], 1) });
  } else if (opts.kind === "color_matrix") {
    add("feColorMatrix", { in: "SourceGraphic", type: str(["type"], "saturate"), values: str(["values", "amount"], "1") });
  } else addChildren(filter, parseFragmentNodes(opts.svgFragment ?? ""));
  return applyNodeOptions(filter, { style: opts.style, attrs: opts.attrs });
}
export function applyFilterToNode(node: SvgNode, filterId: string, _applyTo: "fill" | "stroke" | "both" = "both"): SvgNode { setStyleProp(node, "filter", `url(#${filterId})`); return node; }
export interface ClipPathNodeOptions { id?: string; children?: SvgNode[]; style?: StyleMap; attrs?: AttrMap; }
export function createClipPath(opts: ClipPathNodeOptions): SvgNode {
  const node = createElement("clipPath", { id: opts.id ?? "clip-path" });
  for (const child of opts.children ?? []) addChild(node, cloneSvgNode(child));
  return applyNodeOptions(node, { style: opts.style, attrs: opts.attrs });
}
export interface MaskNodeOptions { id?: string; children?: SvgNode[]; content?: string; luminance?: boolean; style?: StyleMap; attrs?: AttrMap; }
export function createMask(opts: MaskNodeOptions): SvgNode {
  const node = createElement("mask", { id: opts.id ?? "mask", "mask-type": opts.luminance === false ? "alpha" : "luminance" });
  if (opts.content) addChildren(node, parseFragmentNodes(opts.content));
  for (const child of opts.children ?? []) addChild(node, cloneSvgNode(child));
  return applyNodeOptions(node, { style: opts.style, attrs: opts.attrs });
}
export interface PatternNodeOptions {
  id?: string; patternId?: string; width: number; height: number; x?: number; y?: number;
  patternUnits?: "userSpaceOnUse" | "objectBoundingBox"; href?: string; content?: string; children?: SvgNode[]; style?: StyleMap; attrs?: AttrMap;
}
export function createPattern(opts: PatternNodeOptions): SvgNode {
  const node = createElement("pattern", {
    id: opts.patternId ?? opts.id ?? "pattern", width: fmtNum(opts.width), height: fmtNum(opts.height),
    x: opts.x !== undefined ? fmtNum(opts.x) : undefined, y: opts.y !== undefined ? fmtNum(opts.y) : undefined,
    patternUnits: opts.patternUnits ?? "userSpaceOnUse", href: opts.href,
  });
  if (opts.content) addChildren(node, parseFragmentNodes(opts.content));
  for (const child of opts.children ?? []) addChild(node, cloneSvgNode(child));
  return applyNodeOptions(node, { style: opts.style, attrs: opts.attrs });
}
export interface MarkerNodeOptions {
  id?: string; kind: "arrow" | "circle" | "square" | "diamond" | "tick" | "custom";
  color?: string; size?: number; orient?: string; svgFragment?: string; style?: StyleMap; attrs?: AttrMap;
}
export function createMarker(opts: MarkerNodeOptions): SvgNode {
  const color = opts.color ?? "#000000";
  const node = createElement("marker", {
    id: opts.id ?? "marker", markerWidth: fmtNum(opts.size ?? 10), markerHeight: fmtNum(opts.size ?? 10),
    refX: opts.kind === "arrow" ? "10" : "5", refY: "5", orient: opts.orient ?? "auto", viewBox: "0 0 10 10", markerUnits: "strokeWidth",
  });
  if (opts.kind === "arrow") addChild(node, createElement("path", { d: "M 0,0 L 10,5 L 0,10 Z", fill: color }));
  else if (opts.kind === "circle") addChild(node, createElement("circle", { cx: 5, cy: 5, r: 4, fill: color }));
  else if (opts.kind === "square") addChild(node, createElement("rect", { x: 1, y: 1, width: 8, height: 8, fill: color }));
  else if (opts.kind === "diamond") addChild(node, createElement("polygon", { points: "5,0 10,5 5,10 0,5", fill: color }));
  else if (opts.kind === "tick") addChild(node, createElement("path", { d: "M 5,0 L 5,10", fill: "none", stroke: color, "stroke-width": 2 }));
  else addChildren(node, parseFragmentNodes(opts.svgFragment ?? ""));
  return applyNodeOptions(node, { style: opts.style, attrs: opts.attrs });
}
export function applyMarkerToNode(node: SvgNode, markerId: string, position: "start" | "mid" | "end" | "all" = "end"): SvgNode {
  const url = `url(#${markerId})`;
  if (position === "all") for (const part of ["start", "mid", "end"]) setStyleProp(node, `marker-${part}`, url);
  else setStyleProp(node, `marker-${position}`, url);
  return node;
}
export interface UseNodeOptions { id?: string; sourceId: string; x?: number; y?: number; transform?: TransformSpec | string; style?: StyleMap; attrs?: AttrMap; }
export function createUseNode(opts: UseNodeOptions): SvgNode {
  const node = createElement("use", { href: `#${opts.sourceId}`, "xlink:href": `#${opts.sourceId}` });
  setNums(node, { x: opts.x, y: opts.y });
  return applyNodeOptions(node, opts);
}
export const createUse = createUseNode;
/** Minimal defaults merged before explicit LPE parameters. */
export const LPE_DEFAULTS: Partial<Record<LpeKind, Record<string, string | number | boolean>>> = {
  fillet_chamfer: { radius: 8, unit: "px" }, roughen: { roughness: 1, iterations: 2 },
  offset: { offset: 4, unit: "px" }, power_stroke: { start_offset: 0, end_offset: 0 },
};
/** Attach a genuine `<inkscape:path-effect>` DOM node in `<defs>` to a `<path>` target, chaining existing LPEs. */
export function applyLpeToElement(root: SvgNode, targetId: string, lpeKind: LpeKind, params: Record<string, unknown> = {}): SvgNode {
  const target = findById(root, targetId);
  if (!target) throw new Error(`LPE target "${targetId}" not found`);
  if ((target.name.split(":").pop() ?? target.name).toLowerCase() !== "path") {
    throw new Error(`LPE target "${targetId}" must be a <path> element (found <${target.name}>). Run doc_path_ops { op: "object_to_path" } first.`);
  }
  const defs = ensureDefs(root), effectId = generateUniqueId(root, "path-effect");
  const attrs: Record<string, string | number | boolean | null | undefined> = { id: effectId, effect: lpeKind, is_visible: "true", lpeversion: "1" };
  for (const [rawKey, rawValue] of Object.entries({ ...(LPE_DEFAULTS[lpeKind] ?? {}), ...params })) {
    if (rawValue === undefined || rawValue === null) continue;
    const key = rawKey.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase();
    attrs[key] = typeof rawValue === "number" ? fmtNum(rawValue) : typeof rawValue === "boolean" ? (rawValue ? "true" : "false") : String(rawValue);
  }
  const effect = createElement("inkscape:path-effect", attrs);
  addChild(defs, effect);
  const refs = (target.attrs["inkscape:path-effect"] ?? "").split(/[;,\s]+/).filter((value) => value.startsWith("#"));
  const newRef = `#${effectId}`;
  if (!refs.includes(newRef)) refs.push(newRef);
  target.attrs["inkscape:path-effect"] = refs.join(";");
  if (target.attrs.d !== undefined && target.attrs["inkscape:original-d"] === undefined) target.attrs["inkscape:original-d"] = target.attrs.d;
  return effect;
}
export interface CreateDocumentOptions {
  preset?: CanvasPresetInput; width?: number; height?: number; viewBox?: string;
  background?: string | null; backgroundOpacity?: number; title?: string; description?: string;
  layers?: boolean; layerLabels?: string[]; documentId?: string;
}
/** Build a clean Inkscape-ready SVG document with defs and four semantic layers. */
export function createDocumentSvg(options: CreateDocumentOptions = {}): string {
  const preset = options.preset ? resolveCanvasPreset(options.preset) : undefined;
  const width = options.width ?? preset?.width ?? 1080, height = options.height ?? preset?.height ?? 1080;
  const root = createElement("svg", {
    xmlns: "http://www.w3.org/2000/svg", "xmlns:xlink": "http://www.w3.org/1999/xlink",
    "xmlns:inkscape": "http://www.inkscape.org/namespaces/inkscape", "xmlns:sodipodi": "http://sodipodi.sourceforge.net/DTD/sodipodi-0.dtd",
    width: fmtNum(width), height: fmtNum(height), viewBox: options.viewBox ?? `0 0 ${fmtNum(width)} ${fmtNum(height)}`, version: "1.1", id: options.documentId,
  });
  if (options.title) addChild(root, createElement("title", {}, [createTextNode(options.title)]));
  if (options.description) addChild(root, createElement("desc", {}, [createTextNode(options.description)]));
  addChild(root, createElement("defs"));
  const labels = options.layerLabels ?? ["01-background", "02-artwork", "03-typography", "04-accents"];
  if (options.layers !== false) for (const label of labels) addChild(root, createElement("g", { id: `layer-${label}`, "inkscape:groupmode": "layer", "inkscape:label": label }));
  if (options.background) {
    const attrs: Record<string, string | number> = { id: "background-rect", x: 0, y: 0, width: fmtNum(width), height: fmtNum(height), fill: options.background };
    if (options.backgroundOpacity !== undefined) attrs["fill-opacity"] = fmtNum(options.backgroundOpacity);
    const bgLayer = root.children.find((child) => child.attrs.id === `layer-${labels[0]}`);
    addChild(bgLayer ?? root, createElement("rect", attrs));
  }
  return `<?xml version="1.0" encoding="UTF-8"?>\n${serializeSvg(root)}`;
}
