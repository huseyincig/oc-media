/** Automated Art Director and multilingual design audit: structure, glyph coverage, German Komposita, safe zones, overlap, WCAG 2.1 contrast and summary. */
import type { AuditIssue, AuditReport, AuditSeverity, BoundingBox, BoxRect, CanvasPresetName, GlyphCheckResult, JsonObject, NamedGlyphSet } from "./types.js";
import { findById, getCanvasMetrics, getEffectiveStyle, isLayerNode, parseStyle, parseSvg, walkNodes, type SvgNode } from "./svg-xml.js";
import { getSafeZoneRect, resolveCanvasPreset } from "./svg-builders.js";
export type AuditBoxesInput = Record<string, BoundingBox> | Map<string, BoundingBox> | Array<{ id: string } & BoundingBox>;
export interface AuditSvgOptions {
  svgXml: string; boxes?: AuditBoxesInput; preset?: CanvasPresetName | string;
  glyphSet?: NamedGlyphSet; checkGlyphs?: (family: string, text: string) => GlyphCheckResult | undefined;
  filePath?: string; safeMarginPx?: number;
}
export interface SummaryLayer { id: string; label: string; locked: boolean; hidden: boolean; childCount: number; }
export interface SummaryText { id?: string; text: string; fontFamily?: string; fontWeight?: string | number; fontSize?: number; fill?: string; x?: number; y?: number; }
export interface DocumentSummary {
  width: number; height: number; viewBox: string; layers: SummaryLayer[];
  elementCount: number; counts: Record<string, number>; elementCounts: Record<string, number>;
  palette: string[]; paletteColors: string[]; fonts: string[]; fontFamilies: string[];
  texts: SummaryText[]; textEntries: SummaryText[];
}
interface Rgba { r: number; g: number; b: number; a: number; }
interface Matrix { a: number; b: number; c: number; d: number; e: number; f: number; }
interface BoxRecord {
  node: SvgNode; id?: string; tag: string; box: BoxRect; fill: string; fillOpacity: number;
  fontFamily: string; fontSize: number; fontWeight: string; text: string; lines: string[]; order: number; hidden: boolean; background: boolean;
}
const IDENTITY: Matrix = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
const MAX_PAIR_CHECKS = 20_000;
const NAMED_COLORS: Record<string, string> = {
  black: "#000000", white: "#ffffff", red: "#ff0000", green: "#008000", blue: "#0000ff", yellow: "#ffff00",
  cyan: "#00ffff", magenta: "#ff00ff", gray: "#808080", grey: "#808080", orange: "#ffa500", purple: "#800080",
};
const SPECIAL_CHARS = "äöüÄÖÜßẞ„“”€–\u00a0ğşıİçĞŞÇéèêëàâåñøæœžščłÉÈÊËÀÂÅÑØÆŒŽŠČŁ";
const SHAPE_TAGS = new Set(["rect", "circle", "ellipse", "line", "polyline", "polygon", "path", "text", "image", "use"]);
const EMPTY_TAGS = new Set(["defs", "title", "desc", "metadata", "namedview"]);
const GENERIC_FONT_FAMILIES = new Set(["serif", "sans-serif", "monospace", "cursive", "fantasy", "system-ui", "ui-serif", "ui-sans-serif", "ui-monospace", "ui-rounded", "emoji", "math", "fangsong", "inherit", "initial", "unset", "none"]);
function localName(name: string): string { return name.includes(":") ? name.split(":").pop() ?? name : name; }
function clampByte(value: number): number { return Math.max(0, Math.min(255, Math.round(value))); }
function rgbToHex(color: { r: number; g: number; b: number }): string { return `#${[color.r, color.g, color.b].map((c) => clampByte(c).toString(16).padStart(2, "0")).join("")}`; }
function parseColor(value: string | undefined): Rgba | null {
  if (!value) return null;
  const raw = value.trim().toLowerCase();
  if (!raw || raw === "none" || raw === "transparent" || raw === "currentcolor" || raw.startsWith("url(")) return null;
  let hex = NAMED_COLORS[raw] ?? raw;
  if (/^#[0-9a-f]{3}$/.test(hex)) hex = `#${hex.slice(1).split("").map((c) => c + c).join("")}`;
  if (/^#[0-9a-f]{6}$/.test(hex)) return { r: Number.parseInt(hex.slice(1, 3), 16), g: Number.parseInt(hex.slice(3, 5), 16), b: Number.parseInt(hex.slice(5, 7), 16), a: 1 };
  if (/^#[0-9a-f]{8}$/.test(hex)) return { r: Number.parseInt(hex.slice(1, 3), 16), g: Number.parseInt(hex.slice(3, 5), 16), b: Number.parseInt(hex.slice(5, 7), 16), a: Number.parseInt(hex.slice(7, 9), 16) / 255 };
  const rgb = raw.match(/^rgba?\(\s*([\d.]+)\s*[,\s]\s*([\d.]+)\s*[,\s]\s*([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/);
  if (!rgb) return null;
  const alphaRaw = rgb[4], alpha = alphaRaw === undefined ? 1 : alphaRaw.endsWith("%") ? Number.parseFloat(alphaRaw) / 100 : Number.parseFloat(alphaRaw);
  return { r: Number(rgb[1]), g: Number(rgb[2]), b: Number(rgb[3]), a: Number.isFinite(alpha) ? Math.max(0, Math.min(1, alpha)) : 1 };
}
function blend(fg: Rgba, bg: Rgba, alpha: number): Rgba {
  const a = Math.max(0, Math.min(1, alpha));
  return { r: clampByte(fg.r * a + bg.r * (1 - a)), g: clampByte(fg.g * a + bg.g * (1 - a)), b: clampByte(fg.b * a + bg.b * (1 - a)), a: 1 };
}
function relativeLuminance(color: { r: number; g: number; b: number }): number {
  const channel = (value: number): number => { const c = clampByte(value) / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * channel(color.r) + 0.7152 * channel(color.g) + 0.0722 * channel(color.b);
}
/** WCAG 2.1 contrast ratio between two hex colors (returns 1 for invalid input). */
export function computeContrastRatio(fgHex: string, bgHex: string): number {
  const fg = parseColor(fgHex), bg = parseColor(bgHex);
  if (!fg || !bg) return 1;
  const l1 = relativeLuminance(fg), l2 = relativeLuminance(bg);
  return Math.round(((Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)) * 100) / 100;
}
function resolvePaintColor(root: SvgNode, value: string | undefined): Rgba | null {
  const direct = parseColor(value);
  if (direct) return direct;
  if (!value) return null;
  const match = value.match(/url\(\s*['"]?#([^)'"\s]+)['"]?\s*\)/);
  if (!match) return null;
  const def = findById(root, match[1]);
  if (!def) return null;
  let found: Rgba | null = null;
  walkNodes(def, (node) => {
    if (found || node.type !== "element" || localName(node.name) !== "stop") return;
    found = resolvePaintColor(root, getEffectiveStyle(node, "stop-color"));
  });
  return found;
}
function normalizeBoxes(boxes: AuditBoxesInput | undefined): Map<string, BoundingBox> {
  const map = new Map<string, BoundingBox>();
  if (!boxes) return map;
  if (boxes instanceof Map) { for (const [id, box] of boxes) map.set(id, box); return map; }
  if (Array.isArray(boxes)) { for (const item of boxes) if (item.id && item.user) map.set(item.id, item); return map; }
  for (const [id, box] of Object.entries(boxes)) if (box && typeof box === "object" && "user" in box) map.set(id, box);
  return map;
}
function multiplyMatrix(a: Matrix, b: Matrix): Matrix {
  return { a: a.a * b.a + a.c * b.b, b: a.b * b.a + a.d * b.b, c: a.a * b.c + a.c * b.d, d: a.b * b.c + a.d * b.d, e: a.a * b.e + a.c * b.f + a.e, f: a.b * b.e + a.d * b.f + a.f };
}
function parseTransform(attr: string | undefined): Matrix {
  let m = { ...IDENTITY };
  if (!attr) return m;
  const re = /(translate|scale|rotate|matrix|skewX|skewY)\s*\(([^)]*)\)/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(attr)) !== null) {
    const args = match[2].split(/[\s,]+/).filter(Boolean).map(Number), op = { ...IDENTITY };
    if (match[1] === "translate") { op.e = args[0] || 0; op.f = args[1] || 0; }
    else if (match[1] === "scale") { op.a = args[0] ?? 1; op.d = args[1] ?? args[0] ?? 1; }
    else if (match[1] === "rotate") {
      const angle = ((args[0] || 0) * Math.PI) / 180, cos = Math.cos(angle), sin = Math.sin(angle), cx = args[1] || 0, cy = args[2] || 0;
      op.a = cos; op.b = sin; op.c = -sin; op.d = cos; op.e = cx - cos * cx + sin * cy; op.f = cy - sin * cx - cos * cy;
    } else if (match[1] === "matrix" && args.length >= 6) { op.a = args[0]; op.b = args[1]; op.c = args[2]; op.d = args[3]; op.e = args[4]; op.f = args[5]; }
    else continue;
    m = multiplyMatrix(m, op);
  }
  return m;
}
function transformRect(rect: BoxRect, m: Matrix): BoxRect {
  const points = [[rect.x, rect.y], [rect.x + rect.width, rect.y], [rect.x, rect.y + rect.height], [rect.x + rect.width, rect.y + rect.height]];
  const xs = points.map(([x, y]) => m.a * x + m.c * y + m.e), ys = points.map(([x, y]) => m.b * x + m.d * y + m.f);
  const minX = Math.min(...xs), minY = Math.min(...ys);
  return { x: minX, y: minY, width: Math.max(...xs) - minX, height: Math.max(...ys) - minY };
}
function numAttr(node: SvgNode, key: string, fallback = 0): number { const n = Number.parseFloat(node.attrs[key] ?? ""); return Number.isFinite(n) ? n : fallback; }
function numbersIn(text: string): number[] { return (text.match(/[-+]?(?:\d*\.\d+|\d+\.?)(?:e[-+]?\d+)?/gi) ?? []).map(Number); }
function textContentOf(node: SvgNode): string { return node.type === "text" ? node.text : node.children.map(textContentOf).join(""); }
function textLinesOf(node: SvgNode): string[] {
  const direct = node.children.filter((child) => child.type === "element" && ["tspan", "textpath"].includes(localName(child.name).toLowerCase()));
  return direct.length ? direct.map(textContentOf) : textContentOf(node).split("\n");
}
function isBoldWeight(value: string | number | undefined): boolean {
  if (value === undefined) return false;
  if (typeof value === "number") return value >= 600;
  const normalized = String(value).trim().toLowerCase();
  return normalized === "bold" || normalized === "bolder" || (/^\d+(?:\.\d+)?$/.test(normalized) && Number(normalized) >= 600);
}
function fallbackTextBox(node: SvgNode, fontSize: number, anchor: string): BoxRect | null {
  const lines = textLinesOf(node), text = lines.join("");
  if (!text && !lines.length) return null;
  const bold = isBoldWeight(getEffectiveStyle(node, "font-weight")), width = Math.max(1, ...lines.map((line) => line.length)) * fontSize * (bold ? 0.6 : 0.55);
  const height = fontSize * (1 + Math.max(0, lines.length - 1) * 1.2), x = numAttr(node, "x"), y = numAttr(node, "y");
  const left = anchor === "middle" ? x - width / 2 : anchor === "end" ? x - width : x;
  return { x: left, y: y - fontSize * 0.8, width, height };
}
function fallbackShapeBox(tag: string, node: SvgNode): BoxRect | null {
  if (tag === "rect") return { x: numAttr(node, "x"), y: numAttr(node, "y"), width: numAttr(node, "width"), height: numAttr(node, "height") };
  if (tag === "circle") { const r = numAttr(node, "r"), cx = numAttr(node, "cx"), cy = numAttr(node, "cy"); return { x: cx - r, y: cy - r, width: r * 2, height: r * 2 }; }
  if (tag === "ellipse") { const rx = numAttr(node, "rx"), ry = numAttr(node, "ry"), cx = numAttr(node, "cx"), cy = numAttr(node, "cy"); return { x: cx - rx, y: cy - ry, width: rx * 2, height: ry * 2 }; }
  if (tag === "line") { const x1 = numAttr(node, "x1"), y1 = numAttr(node, "y1"), x2 = numAttr(node, "x2"), y2 = numAttr(node, "y2"); return { x: Math.min(x1, x2), y: Math.min(y1, y2), width: Math.abs(x2 - x1), height: Math.abs(y2 - y1) }; }
  if (tag === "polyline" || tag === "polygon" || tag === "path") {
    const nums = numbersIn(tag === "path" ? node.attrs.d ?? "" : node.attrs.points ?? "");
    if (nums.length < 4) return null;
    const xs: number[] = [], ys: number[] = [];
    for (let i = 0; i + 1 < nums.length; i += 2) { xs.push(nums[i]); ys.push(nums[i + 1]); }
    const minX = Math.min(...xs), minY = Math.min(...ys);
    return { x: minX, y: minY, width: Math.max(...xs) - minX, height: Math.max(...ys) - minY };
  }
  return null;
}
function parseOpacity(value: string | undefined, fallback: number): number {
  if (value === undefined) return fallback;
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? Math.max(0, Math.min(1, parsed)) : fallback;
}
interface InheritedStyle { fill?: string; fillOpacity: number; fontFamily: string; fontSize: number; fontWeight: string; textAnchor: string; hidden: boolean; background: boolean; }
function collectBoxRecords(root: SvgNode, boxMap: Map<string, BoundingBox>): BoxRecord[] {
  const records: BoxRecord[] = [];
  let order = 0;
  const visit = (node: SvgNode, parentMatrix: Matrix, inherited: InheritedStyle): void => {
    if (node.type !== "element") return;
    const tag = localName(node.name);
    if (tag === "defs") return;
    order += 1;
    const own = (prop: string): string | undefined => getEffectiveStyle(node, prop);
    const display = (own("display") ?? "").toLowerCase(), visibility = (own("visibility") ?? "").toLowerCase();
    const hidden = inherited.hidden || display === "none" || visibility === "hidden";
    const fillRaw = own("fill"), fill = fillRaw && fillRaw !== "inherit" ? fillRaw : inherited.fill ?? "#000000";
    const fillOpacity = parseOpacity(own("fill-opacity"), inherited.fillOpacity);
    const familyRaw = own("font-family"), fontFamily = familyRaw && familyRaw !== "inherit" ? familyRaw : inherited.fontFamily;
    const weightRaw = own("font-weight"), fontWeight = weightRaw && weightRaw !== "inherit" ? weightRaw : inherited.fontWeight;
    const fontSize = Number.parseFloat(own("font-size") ?? "") || inherited.fontSize;
    const anchorRaw = own("text-anchor"), textAnchor = anchorRaw && anchorRaw !== "inherit" ? anchorRaw : inherited.textAnchor;
    const background = inherited.background || (tag === "g" && (node.attrs["inkscape:label"] === "01-background" || node.attrs.id === "layer-01-background" || node.attrs.id === "01-background"));
    const matrix = multiplyMatrix(parentMatrix, parseTransform(node.attrs.transform));
    if (SHAPE_TAGS.has(tag)) {
      const id = node.attrs.id || undefined;
      const base = tag === "text" ? fallbackTextBox(node, fontSize, textAnchor) : fallbackShapeBox(tag, node);
      const transformed = base ? transformRect(base, matrix) : null, real = id ? boxMap.get(id) : undefined, box = real ? real.user : transformed;
      if (box) {
        const lines = tag === "text" ? textLinesOf(node) : [];
        records.push({ node, id, tag, box, fill, fillOpacity, fontFamily, fontSize, fontWeight, text: lines.join("\n"), lines, order, hidden, background: background || id === "background-rect" });
      }
    }
    const next: InheritedStyle = { fill, fillOpacity, fontFamily, fontSize, fontWeight, textAnchor, hidden, background };
    for (const child of node.children) visit(child, matrix, next);
  };
  visit(root, { ...IDENTITY }, { fill: undefined, fillOpacity: 1, fontFamily: "sans-serif", fontSize: 16, fontWeight: "", textAnchor: "start", hidden: false, background: false });
  return records;
}
function outside(inner: BoxRect, outer: BoxRect, tolerance: number): boolean {
  return inner.x < outer.x - tolerance || inner.y < outer.y - tolerance || inner.x + inner.width > outer.x + outer.width + tolerance || inner.y + inner.height > outer.y + outer.height + tolerance;
}
function intersection(a: BoxRect, b: BoxRect): BoxRect | null {
  const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y), right = Math.min(a.x + a.width, b.x + b.width), bottom = Math.min(a.y + a.height, b.y + b.height);
  return right > x && bottom > y ? { x, y, width: right - x, height: bottom - y } : null;
}
function coversMost(shape: BoxRect, textBox: BoxRect): boolean {
  const cx = textBox.x + textBox.width / 2, cy = textBox.y + textBox.height / 2;
  if (cx >= shape.x && cx <= shape.x + shape.width && cy >= shape.y && cy <= shape.y + shape.height) return true;
  const overlap = intersection(shape, textBox);
  return !!overlap && overlap.width * overlap.height >= textBox.width * textBox.height * 0.5;
}
function cleanFamily(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const first = value.split(",")[0].trim().replace(/^['"]|['"]$/g, "");
  return first || undefined;
}
function firstFamilyAll(value: string | undefined): string[] { return value ? value.split(",").map((part) => part.trim().replace(/^['"]|['"]$/g, "")).filter(Boolean) : []; }
function countIssues(issues: AuditIssue[]): AuditReport["summary"] {
  const summary = { errors: 0, warnings: 0, info: 0 };
  for (const issue of issues) { if (issue.severity === "error") summary.errors += 1; else if (issue.severity === "warning") summary.warnings += 1; else summary.info += 1; }
  return summary;
}
function buildReport(issues: AuditIssue[], extra: Omit<AuditReport, "issues" | "summary" | "passed" | "score">): AuditReport {
  const summary = countIssues(issues), score = Math.max(0, 100 - summary.errors * 25 - summary.warnings * 8 - summary.info * 2);
  return { ...extra, passed: summary.errors === 0, score, issues, summary };
}
/** Audit an SVG document for structure, multilingual type, layout, contrast and missing fonts. */
export function auditSvgDocument(options: AuditSvgOptions): AuditReport {
  const issues: AuditIssue[] = [];
  const addIssue = (code: string, severity: AuditSeverity, message: string, elementId?: string, details?: JsonObject): void => {
    const issue: AuditIssue = { code, severity, message };
    if (elementId) issue.elementId = elementId;
    if (details) issue.details = details;
    issues.push(issue);
  };
  let root: SvgNode;
  try { root = parseSvg(options.svgXml); }
  catch (error) { addIssue("svg_parse_error", "error", `SVG could not be parsed: ${error instanceof Error ? error.message : String(error)}`); return buildReport(issues, options.filePath ? { filePath: options.filePath } : {}); }
  if (localName(root.name) !== "svg") addIssue("invalid_root", "error", `Root element must be <svg>, found <${root.name}>`);
  const metrics = getCanvasMetrics(root), canvas: BoxRect = { x: metrics.viewBoxX, y: metrics.viewBoxY, width: metrics.width, height: metrics.height };
  const rawViewBox = (root.attrs.viewBox ?? root.attrs.viewbox ?? "").trim(), viewBoxNumbers = rawViewBox.split(/[\s,]+/).filter(Boolean).map(Number);
  if (!rawViewBox) addIssue("missing_viewbox", "error", "Root <svg> is missing a viewBox attribute", root.attrs.id);
  else if (viewBoxNumbers.length !== 4 || !viewBoxNumbers.every(Number.isFinite) || viewBoxNumbers[2] <= 0 || viewBoxNumbers[3] <= 0) addIssue("invalid_viewbox", "error", `Invalid viewBox "${rawViewBox}": expected four finite numbers with positive size`, root.attrs.id);
  const idCounts = new Map<string, number>();
  walkNodes(root, (node) => { if (node.type === "element" && node.attrs.id) idCounts.set(node.attrs.id, (idCounts.get(node.attrs.id) ?? 0) + 1); });
  for (const [id, count] of idCounts) if (count > 1) addIssue("duplicate_id", "error", `Duplicate element ID "${id}" (${count} occurrences)`, id, { count });
  let drawableCount = 0;
  walkNodes(root, (node) => {
    if (node.type !== "element") return;
    const tag = localName(node.name);
    if (EMPTY_TAGS.has(tag) || node.attrs["inkscape:groupmode"] === "layer") return;
    SHAPE_TAGS.has(tag) && (drawableCount += 1);
  });
  if (drawableCount === 0) addIssue("empty_document", "error", "Document contains no drawable artwork or text");
  const boxMap = normalizeBoxes(options.boxes), records = collectBoxRecords(root, boxMap), textRecords = records.filter((record) => record.tag === "text" && !record.hidden);
  const presetName = options.preset ? resolveCanvasPreset(options.preset)?.name ?? options.preset : undefined, safeBase = getSafeZoneRect(metrics.width, metrics.height, presetName);
  const safe: BoxRect = options.safeMarginPx !== undefined
    ? { x: canvas.x + options.safeMarginPx, y: canvas.y + options.safeMarginPx, width: Math.max(0, canvas.width - options.safeMarginPx * 2), height: Math.max(0, canvas.height - options.safeMarginPx * 2) }
    : { x: canvas.x + safeBase.x, y: canvas.y + safeBase.y, width: safeBase.width, height: safeBase.height };
  const canvasArea = canvas.width * canvas.height;
  for (const record of textRecords) {
    const family = cleanFamily(record.fontFamily) ?? "sans-serif";
    if (options.checkGlyphs) {
      const result = options.checkGlyphs(family, record.text);
      if (!result) {
        if (!GENERIC_FONT_FAMILIES.has(family.toLowerCase())) addIssue("missing_font", "error", `Font "${family}" is not installed or could not be found for glyph coverage checking`, record.id, { fontFamily: family, ...(options.glyphSet ? { glyphSet: options.glyphSet } : {}) });
      } else if (!result.complete || !result.ok || result.missing.length > 0) {
        const missingSpecial = result.missing.filter((char) => SPECIAL_CHARS.includes(char));
        const hasUpperEszett = result.missingCodePoints.includes(0x1e9e) || result.missing.includes("\u1e9e") || result.missing.includes("ẞ");
        const highlight = hasUpperEszett ? " Missing uppercase Eszett (ẞ, U+1E9E): use a covered display font or the documented SS fallback." : "";
        const details: JsonObject = { fontFamily: family, missing: result.missing, missingCodePoints: result.missingCodePoints, missingSpecial, coverage: result.coverage, fontPath: result.fontPath };
        if (options.glyphSet) details.glyphSet = options.glyphSet;
        addIssue("missing_glyphs", "error", `Font "${family}" lacks ${result.missing.length} required glyph(s) in "${record.text.slice(0, 40)}": ${result.missing.join(" ")}.${highlight}`, record.id, details);
      }
    }
    const words = record.text.match(/[\p{L}][\p{L}\-\u00ad]{17,}/gu) ?? [];
    for (const word of words) {
      const length = word.replace(/[-\u00ad]/g, "").length;
      if (length < 18) continue;
      const narrow = ["ig_story_9x16", "ig_post_4x5", "ig_square_1x1"].includes(presetName ?? "") || metrics.width <= 1080, overflow = outside(record.box, canvas, 1);
      (narrow || overflow) && addIssue("long_compound_word", "warning", `Long compound word "${word}" (${length} characters) risks clipping on narrow canvases; hyphenate at semantic boundaries or reduce size`, record.id, { word, length, narrow, overflow });
    }
  }
  const fullBleed = (box: BoxRect): boolean => canvasArea > 0 && box.width * box.height >= canvasArea * 0.85;
  for (const record of records) {
    if (record.hidden) continue;
    if (record.tag === "text") {
      if (outside(record.box, canvas, 0.5)) addIssue("text_overflow", "error", `Text "${record.text.slice(0, 40)}" overflows the canvas bounds`, record.id, { box: record.box, canvas });
    } else if (!record.background && !fullBleed(record.box) && outside(record.box, canvas, 1)) addIssue("element_out_of_bounds", "warning", `Element <${record.tag}> extends beyond the canvas bounds`, record.id, { box: record.box, canvas });
    if (!record.background && !fullBleed(record.box) && outside(record.box, safe, 1)) addIssue("safe_zone_violation", "warning", `${record.tag === "text" ? "Text" : "Element"} <${record.tag}> enters the protected safe zone`, record.id, { box: record.box, safeZone: safe, type: record.tag });
  }
  let pairChecks = 0, pairBudgetReported = false;
  const takePair = (): boolean => {
    if (pairChecks >= MAX_PAIR_CHECKS) {
      if (!pairBudgetReported) { pairBudgetReported = true; addIssue("audit_pair_budget_reached", "info", `Pairwise audit comparisons capped at ${MAX_PAIR_CHECKS} pairs; remaining comparisons skipped`); }
      return false;
    }
    pairChecks += 1;
    return true;
  };
  overlap: for (let i = 0; i < textRecords.length; i++) for (let j = i + 1; j < textRecords.length; j++) {
    if (!takePair()) break overlap;
    const a = textRecords[i], b = textRecords[j], overlapBox = intersection(a.box, b.box);
    if (!overlapBox) continue;
    const overlapArea = overlapBox.width * overlapBox.height, minArea = Math.min(a.box.width * a.box.height, b.box.width * b.box.height);
    if (overlapArea > Math.max(4, minArea * 0.02)) addIssue("text_overlap", "warning", `Text "${a.text.slice(0, 24)}" overlaps text "${b.text.slice(0, 24)}"`, a.id ?? b.id, { pair: [a.id ?? null, b.id ?? null], overlap: { x: overlapBox.x, y: overlapBox.y, width: overlapBox.width, height: overlapBox.height }, overlapArea });
  }
  const shapes = records.filter((record) => record.tag !== "text" && !record.hidden);
  contrast: for (const record of textRecords) {
    const fg = resolvePaintColor(root, record.fill);
    if (!fg) continue;
    let bgFound: Rgba | null = null;
    for (const shape of shapes) {
      if (!takePair()) break contrast;
      if (shape.order >= record.order || !coversMost(shape.box, record.box)) continue;
      const color = resolvePaintColor(root, shape.fill);
      if (!color || color.a * shape.fillOpacity <= 0) continue;
      bgFound = blend(color, { r: 255, g: 255, b: 255, a: 1 }, color.a * shape.fillOpacity);
    }
    const background = bgFound ?? { r: 255, g: 255, b: 255, a: 1 }, effectiveFg = blend(fg, background, fg.a * record.fillOpacity);
    const fgHex = rgbToHex(effectiveFg), bgHex = rgbToHex(background), ratio = computeContrastRatio(fgHex, bgHex);
    const large = (record.fontSize >= 24 && isBoldWeight(record.fontWeight)) || record.fontSize >= 32, required = large ? 3 : 4.5;
    if (ratio < required) addIssue("low_contrast", "warning", `Contrast ratio ${ratio.toFixed(2)}:1 is below WCAG 2.1 minimum ${required}:1 for ${large ? "large" : "normal"} text (${record.fontSize}px)`, record.id, { foreground: fgHex, background: bgHex, ratio, required, fontSize: record.fontSize, largeText: large });
  }
  return buildReport(issues, { ...(options.filePath ? { filePath: options.filePath } : {}), width: metrics.width, height: metrics.height });
}
/** Extract layers, counts, palette, declared fonts and text entries for `doc_inspect`. */
export function extractDocumentSummary(svgXml: string): DocumentSummary {
  const root = parseSvg(svgXml), metrics = getCanvasMetrics(root);
  const counts: Record<string, number> = {}, layers: SummaryLayer[] = [], palette: string[] = [], fonts: string[] = [], texts: SummaryText[] = [];
  const paletteSet = new Set<string>(), fontSet = new Set<string>();
  let elementCount = 0, first = true;
  const addColor = (value: string | undefined): void => {
    const parsed = parseColor(value);
    if (!parsed) return;
    const hex = rgbToHex(parsed);
    if (!paletteSet.has(hex)) { paletteSet.add(hex); palette.push(hex); }
  };
  const visit = (node: SvgNode, inherited: { fontFamily?: string; fontSize: number; fontWeight?: string; fill?: string; inDefs: boolean }): void => {
    if (node.type !== "element") return;
    const tag = localName(node.name), inDefs = inherited.inDefs || tag === "defs", isMeta = EMPTY_TAGS.has(tag);
    if (!first && !inDefs && !isMeta) { elementCount += 1; counts[tag] = (counts[tag] ?? 0) + 1; }
    const ownStyle = node.attrs.style ? parseStyle(node.attrs.style) : {};
    for (const key of ["fill", "stroke", "stop-color", "flood-color", "color"]) {
      if (node.attrs[key]) addColor(node.attrs[key]);
      if (ownStyle[key]) addColor(ownStyle[key]);
    }
    const familyRaw = ownStyle["font-family"] ?? node.attrs["font-family"];
    if (familyRaw) for (const family of firstFamilyAll(familyRaw)) if (!fontSet.has(family)) { fontSet.add(family); fonts.push(family); }
    const family = familyRaw ?? inherited.fontFamily, weightRaw = ownStyle["font-weight"] ?? node.attrs["font-weight"], fontWeight = weightRaw ?? inherited.fontWeight;
    const sizeRaw = ownStyle["font-size"] ?? node.attrs["font-size"], parsedSize = Number.parseFloat(sizeRaw ?? ""), fontSize = Number.isFinite(parsedSize) ? parsedSize : inherited.fontSize;
    const fill = ownStyle.fill ?? node.attrs.fill ?? inherited.fill;
    if (!inDefs && isLayerNode(node)) {
      const display = (ownStyle.display ?? node.attrs.display ?? "").toLowerCase(), visibility = (ownStyle.visibility ?? node.attrs.visibility ?? "").toLowerCase();
      layers.push({
        id: node.attrs.id ?? "", label: node.attrs["inkscape:label"] ?? node.attrs.label ?? node.attrs.id ?? "",
        locked: node.attrs["sodipodi:insensitive"] === "true", hidden: display === "none" || visibility === "hidden",
        childCount: node.children.filter((child) => child.type === "element").length,
      });
    }
    if (!inDefs && tag === "text") {
      const x = Number.parseFloat(node.attrs.x ?? ""), y = Number.parseFloat(node.attrs.y ?? ""), entry: SummaryText = { text: textLinesOf(node).join("\n"), fontSize };
      if (node.attrs.id) entry.id = node.attrs.id;
      const familyName = cleanFamily(familyRaw ?? inherited.fontFamily);
      if (familyName) entry.fontFamily = familyName;
      if (fontWeight) entry.fontWeight = fontWeight;
      if (fill) entry.fill = fill;
      if (Number.isFinite(x)) entry.x = x;
      if (Number.isFinite(y)) entry.y = y;
      texts.push(entry);
    }
    const next = { fontFamily: family, fontSize, fontWeight, fill, inDefs };
    first = false;
    for (const child of node.children) visit(child, next);
  };
  visit(root, { fontSize: 16, inDefs: false });
  return {
    width: metrics.width, height: metrics.height, viewBox: metrics.viewBox, layers, elementCount, counts, elementCounts: counts,
    palette, paletteColors: palette, fonts, fontFamilies: fonts, texts, textEntries: texts,
  };
}
