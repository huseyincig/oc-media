/** Geometry-aware alignment and distribution over SVG bounding boxes. */
import type { BoundingBox, BoxRect, CanvasPresetName } from "./types.js";
import { findById, getCanvasMetrics, parseSvg, serializeSvg, type SvgNode } from "./svg-xml.js";
import { formatNumber as fmt, getSafeZoneRect, resolveCanvasPreset } from "./svg-builders.js";

export type AlignMode = "left" | "center_x" | "right" | "top" | "center_y" | "bottom";
export type DistributeMode = "horizontal" | "vertical";
export type AlignDistributeMode = AlignMode | DistributeMode;
export type BoxesInput =
  | Record<string, BoundingBox>
  | Map<string, BoundingBox>
  | Array<{ id: string } & BoundingBox>
  | Array<{ id: string; box: BoundingBox }>;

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

function fail(message: string): never {
  throw new Error(message);
}

const ALIGN_OFFSETS: Record<AlignMode, (box: BoxRect, frame: BoxRect) => [number, number]> = {
  left: (b, f) => [f.x - b.x, 0],
  center_x: (b, f) => [f.x + f.width / 2 - (b.x + b.width / 2), 0],
  right: (b, f) => [f.x + f.width - (b.x + b.width), 0],
  top: (b, f) => [0, f.y - b.y],
  center_y: (b, f) => [0, f.y + f.height / 2 - (b.y + b.height / 2)],
  bottom: (b, f) => [0, f.y + f.height - (b.y + b.height)],
};

function boxMapFrom(boxes: BoxesInput | undefined): Map<string, BoundingBox> {
  if (boxes instanceof Map) return new Map(boxes);
  const map = new Map<string, BoundingBox>();
  if (Array.isArray(boxes)) {
    for (const item of boxes) {
      const box = "box" in item ? item.box : item;
      if (item.id && box && "user" in box) map.set(item.id, box);
    }
  } else if (boxes) {
    for (const [id, box] of Object.entries(boxes)) {
      if (box && typeof box === "object" && "user" in box) map.set(id, box);
    }
  }
  return map;
}

function prependTranslate(node: SvgNode, dx: number, dy: number): void {
  const existing = node.attrs.transform?.trim() ?? "";
  const match = existing.match(/^translate\(\s*(-?[\d.]+)(?:[\s,]+(-?[\d.]+))?\s*\)(?:\s+|$)/);
  const ox = match ? Number(match[1]) : 0;
  const oy = match && match[2] !== undefined ? Number(match[2]) : 0;
  const rest = match ? existing.slice(match[0].length) : "";
  node.attrs.transform = match
    ? `translate(${fmt(ox + dx)}, ${fmt(oy + dy)})${rest ? ` ${rest}` : ""}`
    : `translate(${fmt(dx)}, ${fmt(dy)})${existing ? ` ${existing}` : ""}`;
}

function unionRects(rects: BoxRect[]): BoxRect {
  const minX = Math.min(...rects.map((r) => r.x));
  const minY = Math.min(...rects.map((r) => r.y));
  return {
    x: minX,
    y: minY,
    width: Math.max(...rects.map((r) => r.x + r.width)) - minX,
    height: Math.max(...rects.map((r) => r.y + r.height)) - minY,
  };
}

/** Align or distribute target elements with clean `translate(dx, dy)` deltas. */
export function applyAlignDistribute(
  svgXml: string,
  boxes: BoxesInput | undefined,
  options: AlignDistributeOptions,
): AlignDistributeResult {
  const root = parseSvg(svgXml);
  const before = serializeSvg(root);
  const mode = options.mode ?? options.align ?? options.distribute ?? fail("applyAlignDistribute requires a mode");
  const boxMap = boxMapFrom(boxes);
  const explicit = options.targetIds ?? options.ids ?? options.targets ?? options.elements;
  let ids = explicit ?? (boxes instanceof Map ? [...boxes.keys()] : Array.isArray(boxes) ? boxes.map((item) => item.id) : boxes ? Object.keys(boxes) : []);
  const ref = options.referenceId ?? options.targetId;
  if (!explicit && ref) ids = ids.filter((id) => id !== ref);
  if (!ids.length) fail("applyAlignDistribute: no target elements");
  const entries = ids.map((id) => ({
    id,
    box: (boxMap.get(id) ?? fail(`applyAlignDistribute: missing bounding box for "${id}"`)).user,
  }));
  const metrics = getCanvasMetrics(root);
  const canvas: BoxRect = { x: metrics.viewBoxX, y: metrics.viewBoxY, width: metrics.width, height: metrics.height };
  const relative = options.relativeTo ?? "canvas";
  let frame: BoxRect = canvas;
  if (relative === "safe_zone") {
    const presetName = options.preset ? resolveCanvasPreset(options.preset)?.name : undefined;
    if (options.safeMargin !== undefined) {
      frame = {
        x: canvas.x + options.safeMargin,
        y: canvas.y + options.safeMargin,
        width: Math.max(0, canvas.width - options.safeMargin * 2),
        height: Math.max(0, canvas.height - options.safeMargin * 2),
      };
    } else {
      const safe = getSafeZoneRect(metrics.width, metrics.height, presetName ?? options.preset);
      frame = { x: canvas.x + safe.x, y: canvas.y + safe.y, width: safe.width, height: safe.height };
    }
  } else if (relative === "selection") {
    frame = unionRects(entries.map((entry) => entry.box));
  } else if (relative !== "canvas") {
    const refId = relative === "target" ? (ref ?? fail("applyAlignDistribute: relativeTo target requires referenceId")) : relative.replace(/^#/, "");
    frame = (boxMap.get(refId) ?? fail(`applyAlignDistribute: missing bounding box for reference "${refId}"`)).user;
  }
  const moves: AlignDistributeMove[] = [];
  const move = (id: string, dx: number, dy: number): void => {
    if (Math.abs(dx) <= 1e-6 && Math.abs(dy) <= 1e-6) return;
    const node = findById(root, id) ?? fail(`applyAlignDistribute: element "${id}" not found`);
    prependTranslate(node, dx, dy);
    moves.push({ id, dx, dy });
  };
  if (mode === "horizontal" || mode === "vertical") {
    const horizontal = mode === "horizontal";
    const sorted = [...entries].sort((a, b) =>
      horizontal ? (a.box.x - b.box.x) || (a.box.y - b.box.y) : (a.box.y - b.box.y) || (a.box.x - b.box.x),
    );
    if (sorted.length >= 2) {
      const total = sorted.reduce((sum, item) => sum + (horizontal ? item.box.width : item.box.height), 0);
      const gap = options.gap ?? ((horizontal ? frame.width : frame.height) - total) / (sorted.length - 1);
      let cursor = horizontal ? frame.x : frame.y;
      for (const item of sorted) {
        const pos = horizontal ? item.box.x : item.box.y;
        const size = horizontal ? item.box.width : item.box.height;
        const delta = cursor - pos;
        if (horizontal) move(item.id, delta, 0);
        else move(item.id, 0, delta);
        cursor += size + gap;
      }
    }
  } else {
    const adjust = ALIGN_OFFSETS[mode] ?? fail(`applyAlignDistribute: unsupported mode "${String(mode)}"`);
    for (const item of entries) {
      const [dx, dy] = adjust(item.box, frame);
      move(item.id, dx, dy);
    }
  }
  const after = serializeSvg(root);
  const changed = after !== before;
  return { svg: changed ? after : svgXml, changed, moves, moved: moves };
}
