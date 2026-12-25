/** Keyless, version-pinned Lucide catalog search, single-SVG download, and strict SVG sanitizer. */
import { downloadBufferWithPolicy, VideoDownloadError } from "../doctor/doctor-video-download.js";

export const LUCIDE_STATIC_VERSION = "1.96.0";
export const ICON_CDN_HOST = "cdn.jsdelivr.net";
const ICON_PACKAGE_PATH = `/npm/lucide-static@${LUCIDE_STATIC_VERSION}/`;
export const LUCIDE_TAGS_URL = `https://${ICON_CDN_HOST}${ICON_PACKAGE_PATH}tags.json`;
export const LUCIDE_LICENSE_COMMENT = `<!-- @license lucide-static v${LUCIDE_STATIC_VERSION} - ISC -->`;
export const MAX_ICON_CATALOG_BYTES = 2 * 1024 * 1024;
export const MAX_ICON_SVG_BYTES = 64 * 1024;
export const ICON_CATALOG_CACHE_TTL_MS = 10 * 60_000;
export const MAX_ICON_REDIRECTS = 5;
export const ICON_DOWNLOAD_TIMEOUT_MS = 20_000;
export const MAX_ICON_SEARCH_RESULTS = 25;
const DEFAULT_ICON_SEARCH_RESULTS = 12;
const MAX_ICON_NAME_LENGTH = 80;
const ICON_NAME_PATTERN = /^[a-z0-9-]+$/;

export interface IconFetchOptions {
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
}

export interface IconCatalogEntry {
  name: string;
  tags: string[];
}

let cachedCatalog: { entries: IconCatalogEntry[]; fetchedAt: number } | null = null;

/** Clears the in-memory catalog cache (used by tests). */
export function clearIconCatalogCache(): void {
  cachedCatalog = null;
}

export function isValidIconName(name: unknown): name is string {
  return typeof name === "string" && name.length <= MAX_ICON_NAME_LENGTH && ICON_NAME_PATTERN.test(name);
}

export function assertIconName(name: unknown): string {
  if (!isValidIconName(name)) {
    throw new Error(`Invalid Lucide icon name ${JSON.stringify(name)}: expected ^[a-z0-9-]+$.`);
  }
  return name;
}

/** Validates that an icon URL is HTTPS on the allowlisted host and inside the pinned package. */
export function assertAllowedIconUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(`Invalid icon URL: ${rawUrl}`);
  }
  if (parsed.protocol !== "https:" || parsed.hostname.toLowerCase() !== ICON_CDN_HOST) {
    throw new Error(`Refusing icon URL outside allowlisted host: ${parsed.hostname}`);
  }
  if (parsed.username || parsed.password) throw new Error("Refusing icon URL containing credentials.");
  if (parsed.port && parsed.port !== "443") throw new Error(`Refusing icon URL on non-default port: ${parsed.port}`);
  if (!parsed.pathname.startsWith(ICON_PACKAGE_PATH) || /%2f|%5c/i.test(parsed.pathname)) {
    throw new Error(`Refusing icon URL outside the pinned lucide-static@${LUCIDE_STATIC_VERSION} package.`);
  }
  return parsed;
}

export function lucideIconUrl(name: string): string {
  return `https://${ICON_CDN_HOST}${ICON_PACKAGE_PATH}icons/${assertIconName(name)}.svg`;
}

async function downloadPinned(url: string, maxBytes: number, options: IconFetchOptions): Promise<Buffer> {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  // The shared downloader only checks hosts, so the package path is re-checked on every hop.
  const pinnedFetch: typeof fetch = async (input, init) => fetchImpl(assertAllowedIconUrl(String(input)), init);
  return await downloadBufferWithPolicy(pinnedFetch, assertAllowedIconUrl(url).toString(), {
    allowedHost: (host) => host === ICON_CDN_HOST,
    maxBytes,
    maxRedirects: MAX_ICON_REDIRECTS,
    timeoutMs: ICON_DOWNLOAD_TIMEOUT_MS,
    ...(options.signal ? { signal: options.signal } : {}),
  });
}

/** Loads the pinned `tags.json` catalog (cached for 10 minutes; downloads zero icons). */
export async function loadIconCatalog(options: IconFetchOptions = {}): Promise<IconCatalogEntry[]> {
  const now = Date.now();
  if (cachedCatalog && now - cachedCatalog.fetchedAt < ICON_CATALOG_CACHE_TTL_MS) return cachedCatalog.entries;
  const body = await downloadPinned(LUCIDE_TAGS_URL, MAX_ICON_CATALOG_BYTES, options);
  let raw: unknown;
  try {
    raw = JSON.parse(body.toString("utf8")) as unknown;
  } catch {
    throw new Error("Lucide catalog returned invalid JSON.");
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new Error("Lucide catalog returned unexpected payload.");
  }
  const entries = Object.entries(raw)
    .filter(([name]) => isValidIconName(name))
    .map(([name, tags]) => ({
      name,
      tags: Array.isArray(tags) ? tags.filter((tag): tag is string => typeof tag === "string") : [],
    }));
  cachedCatalog = { entries, fetchedAt: now };
  return entries;
}

function matchRank(entry: IconCatalogEntry, query: string): number | undefined {
  const tags = entry.tags.map((tag) => tag.toLowerCase());
  const slug = query.replace(/\s+/g, "-");
  if (entry.name === slug) return 0;
  if (entry.name.startsWith(slug)) return 1;
  if (entry.name.includes(slug)) return 2;
  if (tags.includes(query)) return 3;
  const words = query.split(/\s+/);
  return words.every((word) => entry.name.includes(word) || tags.some((tag) => tag.includes(word))) ? 4 : undefined;
}

/** Searches the catalog by icon name or tag (at most 25 matches). */
export async function searchIconCatalog(
  options: IconFetchOptions & { query: string; limit?: number },
): Promise<{ icons: IconCatalogEntry[]; totalMatches: number }> {
  const query = options.query.trim().toLowerCase();
  if (!query) throw new Error("A search query is required.");
  const limit = Math.min(MAX_ICON_SEARCH_RESULTS, Math.max(1, Math.round(options.limit ?? DEFAULT_ICON_SEARCH_RESULTS)));
  const matched: Array<{ entry: IconCatalogEntry; rank: number }> = [];
  for (const entry of await loadIconCatalog(options)) {
    const rank = matchRank(entry, query);
    if (rank !== undefined) matched.push({ entry, rank });
  }
  matched.sort((a, b) => a.rank - b.rank || a.entry.name.localeCompare(b.entry.name));
  return { icons: matched.slice(0, limit).map((item) => item.entry), totalMatches: matched.length };
}

const ALLOWED_SVG_ELEMENTS = new Set([
  "svg", "g", "path", "circle", "ellipse", "rect", "line", "polyline", "polygon",
]);
const ALLOWED_SVG_ATTRIBUTES = new Set([
  "class", "xmlns", "width", "height", "viewBox", "fill", "fill-rule", "fill-opacity", "clip-rule", "opacity",
  "stroke", "stroke-width", "stroke-linecap", "stroke-linejoin", "stroke-dasharray", "stroke-miterlimit",
  "stroke-opacity", "transform", "d", "points", "x", "y", "x1", "y1", "x2", "y2", "cx", "cy", "r", "rx", "ry",
]);
const SVG_NAMESPACE = "http://www.w3.org/2000/svg";
const FORBIDDEN_VALUE = /[&:\\]|url\s*\(/i;

function refuse(reason: string): never {
  throw new Error(`Refusing unsafe SVG: ${reason}.`);
}

/**
 * Validates one Lucide SVG against an element/attribute allowlist and returns it
 * with the pinned license comment. Anything outside the allowlist is rejected.
 */
export function sanitizeLucideSvg(input: string | Buffer): string {
  const bytes = typeof input === "string" ? Buffer.byteLength(input) : input.length;
  if (bytes > MAX_ICON_SVG_BYTES) refuse(`exceeds ${MAX_ICON_SVG_BYTES} byte limit`);
  const svg = input.toString()
    .replace(/^\uFEFF/, "")
    .trim()
    .replace(/^(?:<!--\s*@license lucide-static v[0-9.]+ - ISC\s*-->\s*)+/, "");
  if (svg.includes("<!") || svg.includes("<?")) refuse("XML declarations, DOCTYPE, CDATA, and comments are not allowed");
  if (!/^<svg[\s>]/.test(svg) || !svg.endsWith("</svg>")) refuse("root element must be <svg>...</svg>");

  const tag = /<(\/?)([A-Za-z][A-Za-z0-9-]*)((?:\s+[A-Za-z_][A-Za-z0-9_:.-]*\s*=\s*(?:"[^"<>]*"|'[^'<>]*'))*)\s*(\/?)>/y;
  const space = /\s*/y;
  const attribute = /([A-Za-z_][A-Za-z0-9_:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  const stack: string[] = [];
  let position = 0;
  while (position < svg.length) {
    tag.lastIndex = position;
    const match = tag.exec(svg);
    if (!match) refuse("unexpected text or malformed markup");
    const [, closing, name = "", attributes = "", selfClosing] = match;
    if (!ALLOWED_SVG_ELEMENTS.has(name)) refuse(`disallowed element <${name}>`);
    if (closing) {
      if (attributes || selfClosing || stack.pop() !== name) refuse("mismatched closing tag");
    } else {
      if (name === "svg" ? position !== 0 : stack.length === 0) refuse("exactly one root <svg> is allowed");
      const seen = new Set<string>();
      for (const [, key = "", double, single] of attributes.matchAll(attribute)) {
        const value = double ?? single ?? "";
        if (!ALLOWED_SVG_ATTRIBUTES.has(key) || seen.has(key)) refuse(`disallowed attribute "${key}"`);
        seen.add(key);
        if (key === "xmlns" ? value !== SVG_NAMESPACE : FORBIDDEN_VALUE.test(value)) {
          refuse(`disallowed value for attribute "${key}"`);
        }
      }
      if (!selfClosing) stack.push(name);
    }
    space.lastIndex = tag.lastIndex;
    space.exec(svg);
    position = space.lastIndex;
    if (stack.length === 0 && position < svg.length) refuse("content after the root element");
  }
  if (stack.length !== 0) refuse("unclosed element");
  return `${LUCIDE_LICENSE_COMMENT}\n${svg}\n`;
}

/** Downloads one pinned icon and returns its sanitized SVG text. */
export async function downloadLucideSvg(name: string, options: IconFetchOptions = {}): Promise<string> {
  let body: Buffer;
  try {
    body = await downloadPinned(lucideIconUrl(name), MAX_ICON_SVG_BYTES, options);
  } catch (error) {
    if (error instanceof VideoDownloadError && error.code === "http-error") {
      throw new Error(`Unable to download Lucide icon "${name}" (${error.message}) Use action "search" to find a valid name.`);
    }
    throw error;
  }
  return sanitizeLucideSvg(body);
}
