/** Pure grid/radial tile layout and linked `<use href="#source">` node generation. */
import type { BoxRect, CreateTileClonesOp } from "./types.js";
import { fallbackShapeBox, fallbackTextBox, multiplyMatrix, parseTransform, transformRect } from "./svg-audit.js";
import { formatNumber as fmt } from "./svg-builders.js";
import { createElement, getEffectiveStyle, insertChild, walkNodes, type SvgNode } from "./svg-xml.js";

const MAX_CLONES = 400, MAX_STEPS = 20_000;
const UNRENDERED = new Set(["defs", "symbol", "clipPath", "mask", "pattern", "marker"]);
type Matrix = ReturnType<typeof parseTransform>;
function fail(message: string): never { throw new Error(`create_tile_clones: ${message}`); }
function finite(value: unknown, name: string, fallback?: number): number {
  const next = value ?? fallback;
  return typeof next === "number" && Number.isFinite(next) ? next : fail(`${name} must be a finite number`);
}
function positiveInt(value: unknown, name: string): number {
  return Number.isInteger(value) && (value as number) > 0 ? value as number : fail(`${name} must be a positive integer`);
}
function lineage(node: SvgNode): SvgNode[] { return node.parent ? [...lineage(node.parent), node] : [node]; }
/** False inside unrendered containers, `display:none`, or inherited `visibility:hidden`. */
function isRendered(node: SvgNode): boolean {
  let visibility: string | undefined;
  for (const item of lineage(node)) {
    if (UNRENDERED.has(item.name) || getEffectiveStyle(item, "display") === "none") return false;
    const own = getEffectiveStyle(item, "visibility");
    if (own && own !== "inherit") visibility = own;
  }
  return visibility !== "hidden" && visibility !== "collapse";
}
/** Per-call id index, bounds memo and shared traversal budget. */
interface Walk { ids: Map<string, SvgNode>; boxes: Map<SvgNode, BoxRect | null>; active: Set<SvgNode>; steps: number; }
function createWalk(root: SvgNode): Walk {
  const ids = new Map<string, SvgNode>();
  walkNodes(root, (node) => { if (node.attrs.id && !ids.has(node.attrs.id)) ids.set(node.attrs.id, node); });
  return { ids, boxes: new Map(), active: new Set(), steps: 0 };
}
function spend(walk: Walk): void {
  if (++walk.steps > MAX_STEPS) fail(`source is too complex to analyse (over ${MAX_STEPS} traversal steps)`);
}
function hrefTarget(walk: Walk, node: SvgNode): SvgNode | null {
  const href = node.name === "use" ? (node.attrs.href ?? node.attrs["xlink:href"])?.trim() : undefined;
  return href?.startsWith("#") ? walk.ids.get(href.slice(1)) ?? null : null;
}
/** True when `target` is rendered by `node`, directly or through `<use>` references. */
function renders(walk: Walk, node: SvgNode, target: SvgNode, seen = new Set<SvgNode>()): boolean {
  if (node === target) return true;
  if (seen.has(node)) return false;
  seen.add(node);
  spend(walk);
  const linked = hrefTarget(walk, node);
  return [...node.children, ...(linked ? [linked] : [])].some((next) => renders(walk, next, target, seen));
}
/** Analytical bounds of a node in its parent's user space, including its own transform. */
function boundsOf(walk: Walk, node: SvgNode): BoxRect | null {
  spend(walk);
  if (node.type !== "element" || walk.active.has(node)) return null;
  const known = walk.boxes.get(node);
  if (known !== undefined) return known;
  walk.active.add(node);
  const box = measure(walk, node);
  walk.active.delete(node);
  walk.boxes.set(node, box);
  return box;
}
function measure(walk: Walk, node: SvgNode): BoxRect | null {
  if (getEffectiveStyle(node, "display") === "none") return null;
  const linked = hrefTarget(walk, node);
  let box: BoxRect | null = null;
  if (node.name === "text") box = fallbackTextBox(node, Number.parseFloat(getEffectiveStyle(node, "font-size") ?? "") || 16, getEffectiveStyle(node, "text-anchor") ?? "start");
  else if (node.name === "image") box = fallbackShapeBox("rect", node);
  else if (linked) {
    const inner = boundsOf(walk, linked);
    box = inner && { ...inner, x: inner.x + (Number.parseFloat(node.attrs.x ?? "") || 0), y: inner.y + (Number.parseFloat(node.attrs.y ?? "") || 0) };
  } else {
    box = fallbackShapeBox(node.name, node);
    if (!box) {
      const boxes = node.children.filter((child) => !UNRENDERED.has(child.name)).map((child) => boundsOf(walk, child)).filter((item): item is BoxRect => !!item);
      if (boxes.length) {
        const x = Math.min(...boxes.map((b) => b.x)), y = Math.min(...boxes.map((b) => b.y));
        box = { x, y, width: Math.max(...boxes.map((b) => b.x + b.width)) - x, height: Math.max(...boxes.map((b) => b.y + b.height)) - y };
      }
    }
  }
  return box && (box.width > 0 || box.height > 0) ? transformRect(box, parseTransform(node.attrs.transform)) : null;
}
/** Group transform that maps the source's parent space into `parent`'s space, if they differ. */
function alignmentTransform(source: SvgNode, parent: SvgNode): string | undefined {
  const chains = [lineage(source).slice(0, -1), lineage(parent)];
  const [a, p] = chains.map((chain) => chain.reduce<Matrix>((m, node) => multiplyMatrix(m, parseTransform(node.attrs.transform)), parseTransform(undefined)));
  const keys = ["a", "b", "c", "d", "e", "f"] as const;
  const skewed = chains.flat().some((node) => node.attrs.transform?.includes("skew"));
  if (!skewed && keys.every((key) => Math.abs(a[key] - p[key]) < 1e-9)) return undefined;
  if (skewed) fail("cannot align clones across skewed transforms; omit parentId");
  const det = p.a * p.d - p.b * p.c;
  if (!det) fail("parentId has a non-invertible transform");
  const inverse: Matrix = { a: p.d / det, b: -p.b / det, c: -p.c / det, d: p.a / det, e: (p.c * p.f - p.d * p.e) / det, f: (p.b * p.e - p.a * p.f) / det };
  const result = multiplyMatrix(inverse, a);
  return `matrix(${keys.map((key) => fmt(result[key], 6)).join(" ")})`;
}
/** One transform string per tile; tile 0 comes first. */
function layoutTiles(walk: Walk, source: SvgNode, op: CreateTileClonesOp, skip: number): string[] {
  const checkCount = (total: number): void => {
    if (total - skip > MAX_CLONES) fail(`${total - skip} clones exceed the maximum of ${MAX_CLONES}`);
    if (total - skip < 1) fail("layout has no clones beyond the visible source");
  };
  if (op.layout === "radial") {
    const count = positiveInt(op.count, "count"), cx = finite(op.centerX, "centerX"), cy = finite(op.centerY, "centerY");
    const start = finite(op.startAngle, "startAngle", 0), sweep = finite(op.sweep, "sweep", 360);
    if (!sweep || Math.abs(sweep) > 360) fail("sweep must be non-zero and within -360..360");
    if (skip && start % 360 !== 0) fail("startAngle needs a source inside <defs> or a hidden group, because a visible source stays in place as tile 0");
    checkCount(count);
    const step = Math.abs(sweep) === 360 ? sweep / count : sweep / Math.max(1, count - 1);
    return Array.from({ length: count }, (_, i) => {
      const angle = start + step * i;
      return angle % 360 === 0 ? "" : `rotate(${fmt(angle)} ${fmt(cx)} ${fmt(cy)})`;
    });
  }
  if (op.layout !== "grid") fail(`layout must be "grid" or "radial"`);
  const rows = positiveInt(op.rows, "rows"), cols = positiveInt(op.cols, "cols");
  const stepX = finite(op.stepX, "stepX"), stepY = finite(op.stepY, "stepY"), rowShift = finite(op.rowShift, "rowShift", 0);
  const rotation = finite(op.rotationStep, "rotationStep", 0), growth = finite(op.scaleStep, "scaleStep", 0);
  checkCount(rows * cols);
  let cx = 0, cy = 0;
  if (rotation || growth) {
    const box = boundsOf(walk, source) ?? fail(`source "${op.sourceId}" has no measurable bounds, so it cannot be rotated or scaled`);
    cx = box.x + box.width / 2; cy = box.y + box.height / 2;
  }
  return Array.from({ length: rows * cols }, (_, i) => {
    const row = Math.floor(i / cols), col = i % cols;
    const x = finite(col * stepX + row * rowShift, "tile x"), y = finite(row * stepY, "tile y");
    const angle = finite(i * rotation, "tile rotation"), scale = finite(1 + i * growth, "tile scale");
    if (!(Number(fmt(scale, 5)) > 0)) fail(`scale must stay positive (tile ${i} resolves to ${scale})`);
    const parts: string[] = [];
    if (x || y) parts.push(`translate(${fmt(x)} ${fmt(y)})`);
    if (angle % 360 !== 0) parts.push(`rotate(${fmt(angle)} ${fmt(cx)} ${fmt(cy)})`);
    if (scale !== 1) parts.push(`translate(${fmt(cx)} ${fmt(cy)}) scale(${fmt(scale, 5)}) translate(${fmt(-cx)} ${fmt(-cy)})`);
    return parts.join(" ");
  });
}
/** Append one `<g>` of linked clones. All validation runs before the document is touched. */
export function createTileClones(root: SvgNode, op: CreateTileClonesOp, id: string, fallbackParent: SvgNode): void {
  const walk = createWalk(root);
  const source = walk.ids.get(op.sourceId) ?? fail(`element "${op.sourceId}" not found`);
  if (getEffectiveStyle(source, "display") === "none" || getEffectiveStyle(source, "visibility") === "hidden") fail("source is hidden, so its clones would be invisible");
  const visible = isRendered(source);
  const parent = op.parentId ? walk.ids.get(op.parentId) ?? fail(`element "${op.parentId}" not found`) : visible ? source.parent ?? fallbackParent : fallbackParent;
  if (renders(walk, source, parent)) fail("parentId would create a recursive <use> reference (source or its descendant)");
  if (!isRendered(parent)) fail(`parent "${parent.attrs.id ?? parent.name}" is hidden or unrendered; pass a visible parentId`);
  const skip = visible ? 1 : 0;
  const transforms = layoutTiles(walk, source, op, skip).slice(skip);
  const align = visible ? alignmentTransform(source, parent) : undefined;
  const clones = transforms.map((transform) => createElement("use", { href: `#${op.sourceId}`, transform: transform || undefined }));
  insertChild(parent, createElement("g", { id, transform: align }, clones));
}
