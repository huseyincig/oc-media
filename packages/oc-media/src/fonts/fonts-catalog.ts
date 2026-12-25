/** Keyless Fontsource catalog search and Google Fonts full-charset TTF resolver. */
import { detectRequiredSubsets } from "./fonts-cmap.js";

export const FONTSOURCE_CATALOG_URL = "https://api.fontsource.org/v1/fonts";
export const GOOGLE_FONTS_CSS2_URL = "https://fonts.googleapis.com/css2";
export const MAX_WEIGHTS_PER_INSTALL = 4;
export const DEFAULT_INSTALL_WEIGHTS = [400, 700] as const;
export const MAX_FONT_DOWNLOAD_BYTES = 15 * 1024 * 1024;
export const MAX_CATALOG_BYTES = 10 * 1024 * 1024;
export const MAX_CSS_BYTES = 1024 * 1024;
export const CATALOG_CACHE_TTL_MS = 10 * 60_000;
const DOWNLOAD_TIMEOUT_MS = 20_000;
const MAX_FONT_REDIRECTS = 5;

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
  weightRange?: { min: number; max: number };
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
  if (parsed.username || parsed.password) {
    throw new Error("Refusing font URL containing credentials.");
  }
  if (parsed.port && parsed.port !== "443") {
    throw new Error(`Refusing font URL on non-default port: ${parsed.port}`);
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

async function fetchWithAbort<T>(
  url: string,
  init: RequestInit,
  fetchImpl: typeof fetch,
  signal: AbortSignal | undefined,
  consume: (response: Response, requestSignal: AbortSignal) => Promise<T>,
): Promise<T> {
  assertAllowedFontUrl(url);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error("Font request timed out.")), DOWNLOAD_TIMEOUT_MS);
  const onAbort = (): void => controller.abort(signal?.reason);
  if (signal?.aborted) controller.abort(signal.reason);
  else signal?.addEventListener("abort", onAbort, { once: true });
  try {
    let currentUrl = assertAllowedFontUrl(url).toString();
    for (let redirects = 0; ; redirects += 1) {
      const response = await fetchImpl(currentUrl, {
        ...init,
        redirect: "manual",
        signal: controller.signal,
      });
      if (response.status >= 300 && response.status < 400) {
        if (redirects >= MAX_FONT_REDIRECTS) {
          throw new Error(`Too many font redirects (max ${MAX_FONT_REDIRECTS}).`);
        }
        const location = response.headers.get("location");
        if (!location) throw new Error(`Font host returned redirect without location (${response.status}).`);
        currentUrl = assertAllowedFontUrl(new URL(location, currentUrl).toString()).toString();
        continue;
      }
      return await consume(response, controller.signal);
    }
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
  }
}

async function readResponseBodyCapped(
  response: Response,
  requestSignal: AbortSignal,
  maxBytes: number,
  label: string,
): Promise<Buffer> {
  const lenHeader = response.headers.get("content-length");
  if (lenHeader) {
    const expected = Number(lenHeader);
    if (Number.isFinite(expected) && expected > maxBytes) {
      throw new Error(`${label} exceeds ${maxBytes} byte limit.`);
    }
  }
  const body = response.body;
  if (!body) throw new Error(`${label} response has no readable body.`);
  let abortReject: ((error: Error) => void) | undefined;
  const abortPromise = new Promise<never>((_, reject) => {
    abortReject = reject;
  });
  const abortError = (): Error => {
    const reason = requestSignal.reason;
    return reason instanceof Error ? reason : new Error("Font request timed out.");
  };
  const onAbort = (): void => {
    abortReject?.(abortError());
  };
  if (requestSignal.aborted) onAbort();
  else requestSignal.addEventListener("abort", onAbort, { once: true });
  try {
    const chunks: Buffer[] = [];
    let total = 0;
    const appendChunk = (value: unknown): void => {
      const chunk = Buffer.isBuffer(value)
        ? value
        : value instanceof Uint8Array
          ? Buffer.from(value)
          : typeof value === "string"
            ? Buffer.from(value)
            : undefined;
      if (!chunk) throw new Error(`${label} stream returned an unsupported chunk type.`);
      total += chunk.length;
      if (total > maxBytes) {
        throw new Error(`${label} exceeds ${maxBytes} byte limit.`);
      }
      chunks.push(chunk);
    };
    if (typeof body.getReader === "function") {
      const reader = body.getReader();
      try {
        for (;;) {
          const result = (await Promise.race([reader.read(), abortPromise])) as
            | ReadableStreamReadDoneResult<Uint8Array>
            | ReadableStreamReadValueResult<Uint8Array>;
          if (result.done) break;
          appendChunk(result.value);
        }
      } catch (error) {
        try { await reader.cancel(); } catch { /* best effort cancel */ }
        throw error;
      } finally {
        try { reader.releaseLock(); } catch { /* best effort release */ }
      }
    } else if (typeof (body as AsyncIterable<unknown>)[Symbol.asyncIterator] === "function") {
      for await (const value of body as AsyncIterable<unknown>) appendChunk(value);
    } else {
      throw new Error(`${label} response body is not streamable.`);
    }
    return Buffer.concat(chunks, total);
  } finally {
    requestSignal.removeEventListener("abort", onAbort);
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
  const entries = await fetchWithAbort(
    FONTSOURCE_CATALOG_URL,
    { headers: { Accept: "application/json" } },
    fetchImpl,
    options.signal,
    async (response, requestSignal) => {
      if (!response.ok) {
        if (cachedCatalog && !options.fetchImpl) return undefined;
        throw new Error(`Font catalog request failed with HTTP ${response.status}.`);
      }
      const body = await readResponseBodyCapped(
        response,
        requestSignal,
        MAX_CATALOG_BYTES,
        "Font catalog",
      );
      let raw: unknown;
      try {
        raw = JSON.parse(body.toString("utf8")) as unknown;
      } catch {
        throw new Error("Font catalog returned invalid JSON.");
      }
      if (!Array.isArray(raw)) throw new Error("Font catalog returned unexpected payload.");
      return raw.map(normalizeCatalogEntry).filter((item): item is FontCatalogEntry => item !== undefined);
    },
  );
  if (entries === undefined) return cachedCatalog?.entries ?? [];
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
  const snapped = input
    .filter((w) => Number.isFinite(w) && w >= 100 && w <= 900)
    .map((w) => Math.min(900, Math.max(100, Math.round(Math.round(w) / 100) * 100)));
  const valid = [...new Set(snapped)].sort((a, b) => a - b);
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
  const css = await fetchWithAbort(
    url,
    { headers: { "User-Agent": "Mozilla/4.0", Accept: "text/css" } },
    fetchImpl,
    options.signal,
    async (response, requestSignal) => {
      if (!response.ok) {
        throw new Error(`Google Fonts did not find "${cleanFamily}" with weights [${sorted.join(", ")}] (HTTP ${response.status}).`);
      }
      const body = await readResponseBodyCapped(
        response,
        requestSignal,
        MAX_CSS_BYTES,
        "Google Fonts CSS",
      );
      return body.toString("utf8");
    },
  );
  const blocks = css.match(/@font-face\s*\{[^}]*\}/g) ?? [];
  const requestedStyles: Array<"normal" | "italic"> = options.italic ? ["normal", "italic"] : ["normal"];
  const requestedStyleSet = new Set(requestedStyles);
  const maxFaces = sorted.length * requestedStyles.length;
  const downloads: ResolvedFontDownload[] = [];
  const selectedUrls = new Set<string>();
  const coveredTuples = new Set<string>();
  for (const block of blocks) {
    if (downloads.length >= maxFaces || coveredTuples.size >= maxFaces) break;
    const urlMatch = block.match(/url\((https:\/\/[^)'"]+\.(?:ttf|otf))\)/i);
    if (!urlMatch?.[1]) continue;
    assertAllowedFontUrl(urlMatch[1]);
    const styleMatch = block.match(/font-style:\s*(italic|normal)/i);
    const style = styleMatch?.[1]?.toLowerCase() === "italic" ? "italic" : "normal";
    if (!requestedStyleSet.has(style)) continue;
    const weightMatch = block.match(/font-weight:\s*([^;{}]+)/i);
    const weightSpec = weightMatch?.[1] ?? "";
    const numbers = (weightSpec.match(/\d+(?:\.\d+)?/g) ?? [])
      .map((value) => Math.round(Number(value)))
      .filter((value) => Number.isFinite(value));
    let minWeight = 400;
    let maxWeight = 400;
    if (numbers.length >= 2) {
      minWeight = Math.min(numbers[0]!, numbers[1]!);
      maxWeight = Math.max(numbers[0]!, numbers[1]!);
    } else if (numbers.length === 1) {
      minWeight = numbers[0]!;
      maxWeight = numbers[0]!;
    } else if (/\bbold\b/i.test(weightSpec)) {
      minWeight = 700;
      maxWeight = 700;
    }
    const matched = sorted.filter((weight) => weight >= minWeight && weight <= maxWeight);
    if (matched.length === 0) continue;
    const urlKey = `${urlMatch[1]}\0${style}`;
    if (selectedUrls.has(urlKey)) continue;
    const uncovered = matched.filter((weight) => !coveredTuples.has(`${style}:${weight}`));
    if (uncovered.length === 0) continue;
    selectedUrls.add(urlKey);
    for (const weight of matched) coveredTuples.add(`${style}:${weight}`);
    downloads.push({
      weight: uncovered[0]!,
      style,
      url: urlMatch[1],
      ...(minWeight < maxWeight ? { weightRange: { min: minWeight, max: maxWeight } } : {}),
    });
  }
  if (downloads.length === 0) {
    throw new Error(`No downloadable TTF/OTF files returned for "${cleanFamily}".`);
  }
  return downloads;
}

/** Downloads one allowlisted font binary with a strict streaming byte cap and full-body timeout. */
export async function downloadFontBinary(
  url: string,
  options: { fetchImpl?: typeof fetch; signal?: AbortSignal } = {},
): Promise<Buffer> {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  return await fetchWithAbort(url, {}, fetchImpl, options.signal, async (response, requestSignal) => {
    if (!response.ok) throw new Error(`Font download failed with HTTP ${response.status}: ${url}`);
    return await readResponseBodyCapped(
      response,
      requestSignal,
      MAX_FONT_DOWNLOAD_BYTES,
      "Font binary",
    );
  });
}
