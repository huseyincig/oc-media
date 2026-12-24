/** CSS/SVG color parsing and WCAG 2.1 contrast helpers for automated audits. */
export interface Rgba { r: number; g: number; b: number; a: number; }
const NAMED_COLORS: Record<string, string> = {
  black: "#000000", white: "#ffffff", red: "#ff0000", green: "#008000", blue: "#0000ff", yellow: "#ffff00",
  cyan: "#00ffff", magenta: "#ff00ff", gray: "#808080", grey: "#808080", orange: "#ffa500", purple: "#800080",
};
function clampByte(value: number): number { return Math.max(0, Math.min(255, Math.round(value))); }
export function parseColor(value: string | undefined): Rgba | null {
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
