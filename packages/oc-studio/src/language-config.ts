/**
 * `global.productionLanguages`: the languages the studio produces content in.
 * Absent means the user was never asked; `["undecided"]` means asked but not decided.
 */

const MAX_LANGUAGES = 12;
const UNDECIDED = "undecided";
const OTHER = "other";
const ALIASES: ReadonlyMap<string, string> = new Map([
  ["tur", "tr"],
  ["eng", "en"],
  ["deu", "de"],
  ["ger", "de"],
]);
/** The pinned tessdata packs, in download order. */
const OCR_PACKS: ReadonlyArray<readonly [language: string, pack: string]> = [
  ["tr", "tur"],
  ["de", "deu"],
  ["en", "eng"],
];

function normalizeCode(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const code = value.trim().toLowerCase().split(/[-_]/)[0]!;
  if (code === UNDECIDED || code === OTHER) return code;
  return /^[a-z]{2,3}$/.test(code) ? (ALIASES.get(code) ?? code) : undefined;
}

/** Returns the canonical list, or `undefined` (with a warning) when no entry is valid. */
export function normalizeProductionLanguages(
  raw: unknown,
  warnings: string[],
  source: string,
): string[] | undefined {
  const entries: unknown[] = Array.isArray(raw) ? raw : [];
  const codes = entries.map(normalizeCode);
  const valid = [...new Set(codes.filter((code): code is string => code !== undefined))];
  if (valid.length === 0) {
    warnings.push(`Ignoring invalid productionLanguages in ${source}; expected ISO 639 codes, "other" or "undecided".`);
    return undefined;
  }
  if (codes.includes(undefined)) {
    warnings.push(`Ignoring unrecognized productionLanguages entries in ${source}.`);
  }
  const decided = valid.filter((code) => code !== UNDECIDED);
  return (decided.length > 0 ? decided : valid).slice(0, MAX_LANGUAGES);
}

/** Applies one config layer; an invalid layer keeps the previous layer's value. */
export function applyProductionLanguages(
  globalConfig: { productionLanguages?: string[] },
  raw: unknown,
  warnings: string[],
  source: string,
): void {
  const languages = normalizeProductionLanguages(raw, warnings, source);
  if (languages !== undefined) globalConfig.productionLanguages = languages;
}

/** The pinned OCR packs to use; users who were never asked keep all of them. */
export function tesseractLangsFor(languages?: string[]): string[] {
  const packs = OCR_PACKS.filter(([language]) => languages === undefined || languages.includes(language))
    .map(([, pack]) => pack);
  return packs.length > 0 ? packs : ["eng"];
}
