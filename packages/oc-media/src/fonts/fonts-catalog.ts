/** Keyless Fontsource catalog search and Google Fonts full-charset TTF resolver. */
import { detectRequiredSubsets } from "./fonts-cmap.js";

export const FONTSOURCE_CATALOG_URL = "https://api.fontsource.org/v1/fonts";
export const GOOGLE_FONTS_CSS2_URL = "https://fonts.googleapis.com/css2";
export const MAX_WEIGHTS_PER_INSTALL = 4;
export const DEFAULT_INSTALL_WEIGHTS = [400, 700] as const;
export const MAX_FONT_DOWNLOAD_BYTES = 15 * 1024 * 1024;
export const CATALOG_CACHE_TTL_MS = 10 * 60_000;
const DOWNLOAD_TIMEOUT_MS = 20_000;

export const ALLOWED_FONT_HOSTS = new Set([
  "api.fontsource.org",
  "fonts.googleapis.com",
  "fonts.gstatic.com",
  "cdn.jsdelivr.net",
]);

export interface FontCatalogEntry {
  id: string;
  family: string;
  subsets: string[];
  weights: number[];
  styles: string[];
  category: string;
  variable: boolean;
}

export interface FontSearchOptions {
  query?: string;
  category?: string;
  subsets?: string[];
  checkText?: string;
  weight?: number;
  limit?: number;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
}

export interface ResolvedFontDownload {
  weight: number;
  style: "normal" | "italic";
  url: string;
}

let cachedCatalog: { entries: FontCatalogEntry[]; fetchedAt: number } | null = null;

/** Clears the in-memory catalog cache (used by tests). */
export function clearFontCatalogCache(): void {
  cachedCatalog = null;
}

/** Validates that a font URL uses HTTPS on an allowlisted open-source font host. */
export function assertAllowedFontUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(`Invalid font URL: ${rawUrl}`);
  }
  if (parsed.protocol !== "https:" || !ALLOWED_FONT_HOSTS.has(parsed.hostname.toLowerCase())) {
    throw new Error(`Refusing font URL outside allowlisted hosts: ${parsed.hostname}`);
  }
  return parsed;
}

function normalizeCatalogEntry(raw: unknown): FontCatalogEntry | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const r = raw as Record<string, unknown>;
  const id = typeof r.id === "string" ? r.id.trim() : "";
  const family = typeof r.family === "string" ? r.family.trim() : "";
  if (!id || !family) return undefined;
  const subsets = Array.isArray(r.subsets) ? r.subsets.filter((v): v is string => typeof v === "string") : [];
  const weights = Array.isArray(r.weights)
    ? r.weights.filter((v): v is number => typeof v === "number" && Number.isFinite(v)).sort((a, b) => a - b)
    : [400];
  const styles = Array.isArray(r.styles) ? r.styles.filter((v): v is string => typeof v === "string") : ["normal"];
  const category = typeof r.category === "string" ? r.category.trim().toLowerCase() : "sans-serif";
  return { id, family, subsets, weights, styles, category, variable: r.variable === true };
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  fetchImpl: typeof fetch,
  signal?: AbortSignal,
): Promise<Response> {
  assertAllowedFontUrl(url);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error("Font request timed out.")), DOWNLOAD_TIMEOUT_MS);
  const onAbort = (): void => controller.abort(signal?.reason);
  signal?.addEventListener("abort", onAbort, { once: true });
  try {
    const response = await fetchImpl(url, { ...init, redirect: "manual", signal: controller.signal });
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      if (!location) throw new Error(`Font host returned redirect without location (${response.status}).`);
      const nextUrl = new URL(location, url).toString();
      assertAllowedFontUrl(nextUrl);
      return await fetchImpl(nextUrl, { ...init, redirect: "error", signal: controller.signal });
    }
    return response;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
  }
}

/** Fetches the keyless Fontsource catalog (cached for 10 minutes; zero font files downloaded). */
export async function loadFontCatalog(
  options: { fetchImpl?: typeof fetch; signal?: AbortSignal; forceRefresh?: boolean } = {},
): Promise<FontCatalogEntry[]> {
  const now = Date.now();
  if (!options.forceRefresh && !options.fetchImpl && cachedCatalog && now - cachedCatalog.fetchedAt < CATALOG_CACHE_TTL_MS) {
    return cachedCatalog.entries;
  }
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const response = await fetchWithTimeout(
    FONTSOURCE_CATALOG_URL,
    { headers: { Accept: "application/json" } },
    fetchImpl,
    options.signal,
  );
  if (!response.ok) {
    if (cachedCatalog && !options.fetchImpl) return cachedCatalog.entries;
    throw new Error(`Font catalog request failed with HTTP ${response.status}.`);
  }
  const raw = (await response.json()) as unknown;
  if (!Array.isArray(raw)) throw new Error("Font catalog returned unexpected payload.");
  const entries = raw.map(normalizeCatalogEntry).filter((item): item is FontCatalogEntry => item !== undefined);
  if (!options.fetchImpl) cachedCatalog = { entries, fetchedAt: now };
  return entries;
}

/** Searches the open-source font catalog without downloading any font binary. */
export async function searchFontCatalog(options: FontSearchOptions = {}): Promise<{
  entries: FontCatalogEntry[];
  totalMatches: number;
  inferredSubsets: string[];
}> {
  const catalog = await loadFontCatalog({
    ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
    ...(options.signal ? { signal: options.signal } : {}),
  });
  const query = options.query?.trim().toLowerCase() ?? "";
  const category = options.category?.trim().toLowerCase() ?? "";
  const inferredSubsets = options.checkText ? detectRequiredSubsets(options.checkText) : [];
  const requiredSubsets = [...new Set([...(options.subsets ?? []).map((s) => s.trim().toLowerCase()).filter(Boolean), ...inferredSubsets])];
  const weight = options.weight;
  const limit = Math.min(25, Math.max(1, Math.round(options.limit ?? 12)));

  const matched = catalog.filter((entry) => {
    if (category && entry.category !== category) return false;
    if (weight !== undefined && !entry.weights.includes(weight)) return false;
    if (requiredSubsets.length > 0 && !requiredSubsets.every((s) => entry.subsets.includes(s))) return false;
    if (!query) return true;
    const fam = entry.family.toLowerCase();
    return fam.includes(query) || entry.id.includes(query.replace(/\s+/g, "-"));
  });

  matched.sort((a, b) => {
    if (query) {
      const aExact = a.family.toLowerCase() === query ? 0 : a.family.toLowerCase().startsWith(query) ? 1 : 2;
      const bExact = b.family.toLowerCase() === query ? 0 : b.family.toLowerCase().startsWith(query) ? 1 : 2;
      if (aExact !== bExact) return aExact - bExact;
    }
    if (a.variable !== b.variable) return a.variable ? -1 : 1;
    return a.family.localeCompare(b.family);
  });

  return {
    entries: matched.slice(0, limit),
    totalMatches: matched.length,
    inferredSubsets,
  };
}

/** Normalizes and bounds requested weights (defaults to [400, 700], max 4 weights). */
export function normalizeInstallWeights(rawWeights?: readonly number[]): number[] {
  const input = rawWeights && rawWeights.length > 0 ? rawWeights : DEFAULT_INSTALL_WEIGHTS;
  const valid = [...new Set(input.map((w) => Math.round(w)).filter((w) => w >= 100 && w <= 900))].sort((a, b) => a - b);
  if (valid.length === 0) return [...DEFAULT_INSTALL_WEIGHTS];
  if (valid.length > MAX_WEIGHTS_PER_INSTALL) {
    throw new Error(`At most ${MAX_WEIGHTS_PER_INSTALL} weights can be installed per call (requested ${valid.length}).`);
  }
  return valid;
}

/** Resolves direct full-charset TTF download URLs for one Google Font family and selected weights. */
export async function resolveGoogleFontTtfUrls(
  family: string,
  weights: readonly number[],
  options: { italic?: boolean; fetchImpl?: typeof fetch; signal?: AbortSignal } = {},
): Promise<ResolvedFontDownload[]> {
  const cleanFamily = family.trim();
  if (!cleanFamily) throw new Error("Font family name is required.");
  const sorted = normalizeInstallWeights(weights);
  const familySpec = options.italic
    ? `${cleanFamily}:ital,wght@${sorted.map((w) => `0,${w}`).concat(sorted.map((w) => `1,${w}`)).join(";")}`
    : `${cleanFamily}:wght@${sorted.join(";")}`;
  const url = `${GOOGLE_FONTS_CSS2_URL}?family=${encodeURIComponent(familySpec)}&display=swap`;
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  // Classic User-Agent instructs Google Fonts CSS2 to return full-charset .ttf files (not split web .woff2).
  const response = await fetchWithTimeout(
    url,
    { headers: { "User-Agent": "Mozilla/4.0", Accept: "text/css" } },
    fetchImpl,
    options.signal,
  );
  if (!response.ok) {
    throw new Error(`Google Fonts did not find "${cleanFamily}" with weights [${sorted.join(", ")}] (HTTP ${response.status}).`);
  }
  const css = await response.text();
  const blocks = css.match(/@font-face\s*\{[^}]*\}/g) ?? [];
  const downloads: ResolvedFontDownload[] = [];
  for (const block of blocks) {
    const urlMatch = block.match(/url\((https:\/\/[^)'"]+\.(?:ttf|otf))\)/i);
    if (!urlMatch?.[1]) continue;
    assertAllowedFontUrl(urlMatch[1]);
    const weightMatch = block.match(/font-weight:\s*(\d+)/i);
    const styleMatch = block.match(/font-style:\s*(italic|normal)/i);
    const weight = weightMatch?.[1] ? Number(weightMatch[1]) : 400;
    const style = styleMatch?.[1]?.toLowerCase() === "italic" ? "italic" : "normal";
    downloads.push({ weight, style, url: urlMatch[1] });
  }
  if (downloads.length === 0) {
    throw new Error(`No downloadable TTF/OTF files returned for "${cleanFamily}".`);
  }
  return downloads;
}

/** Downloads one allowlisted font binary with a strict byte cap. */
export async function downloadFontBinary(
  url: string,
  options: { fetchImpl?: typeof fetch; signal?: AbortSignal } = {},
): Promise<Buffer> {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const response = await fetchWithTimeout(url, {}, fetchImpl, options.signal);
  if (!response.ok) throw new Error(`Font download failed with HTTP ${response.status}: ${url}`);
  const lenHeader = response.headers.get("content-length");
  if (lenHeader && Number(lenHeader) > MAX_FONT_DOWNLOAD_BYTES) {
    throw new Error(`Font binary exceeds ${MAX_FONT_DOWNLOAD_BYTES} byte limit.`);
  }
  const buffer = Buffer.from(await response.arrayBuffer());
  if (buffer.length > MAX_FONT_DOWNLOAD_BYTES) {
    throw new Error(`Font binary exceeds ${MAX_FONT_DOWNLOAD_BYTES} byte limit.`);
  }
  return buffer;
}
