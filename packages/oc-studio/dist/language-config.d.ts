/**
 * `global.productionLanguages`: the languages the studio produces content in.
 * Absent means the user was never asked; `["undecided"]` means asked but not decided.
 */
/** Returns the canonical list, or `undefined` (with a warning) when no entry is valid. */
export declare function normalizeProductionLanguages(raw: unknown, warnings: string[], source: string): string[] | undefined;
/** Applies one config layer; an invalid layer keeps the previous layer's value. */
export declare function applyProductionLanguages(globalConfig: {
    productionLanguages?: string[];
}, raw: unknown, warnings: string[], source: string): void;
/** The pinned OCR packs to use; users who were never asked keep all of them. */
export declare function tesseractLangsFor(languages?: string[]): string[];
//# sourceMappingURL=language-config.d.ts.map