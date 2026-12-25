/** String-aware JSONC parsing and comment-preserving object/array span editing. */
export interface JsonPropertySpan {
    key: string;
    keyStart: number;
    keyEnd: number;
    valueStart: number;
    valueEnd: number;
    commaIndex?: number;
}
export interface JsonObjectScan {
    openIndex: number;
    closeIndex: number;
    props: JsonPropertySpan[];
}
/** Removes string-aware comments and trailing commas from JSONC text. */
export declare function stripJsonc(text: string): string;
/** Parses JSON or JSONC (comments and trailing commas) into a value. */
export declare function parseJsonc(text: string): unknown;
export declare function skipJsonTrivia(text: string, start: number): number;
/** Scans one JSON object starting at `openIndex` and records property spans. */
export declare function scanJsonObject(text: string, openIndex: number): JsonObjectScan;
export declare function findJsonProperty(scan: JsonObjectScan, key: string): JsonPropertySpan | undefined;
export declare function lineIndentAt(text: string, index: number): string;
export declare function detectEol(text: string): "\r\n" | "\n";
export declare function formatJsonLiteral(value: unknown, indent: string, eol?: "\r\n" | "\n"): string;
/** Inserts a property before the object's closing brace without disturbing other spans. */
export declare function insertJsonProperty(text: string, scan: JsonObjectScan, key: string, value: unknown): string;
/** Replaces an existing property's value span, or inserts the key when missing. */
export declare function setJsonPropertyValue(text: string, scan: JsonObjectScan, key: string, value: unknown): string;
/** Deletes a property span, fixing the neighboring comma so the result stays valid. */
export declare function deleteJsonProperty(text: string, scan: JsonObjectScan, prop: JsonPropertySpan): string;
/**
 * Rewrites string items of an array in place: `undefined` keeps an item, a string
 * replaces it, and `null` removes it. Other items and comments are preserved.
 */
export declare function mapJsonArrayStrings(text: string, prop: JsonPropertySpan, map: (value: string) => string | null | undefined): string;
/** Appends items before an existing array's closing bracket, preserving prior entries/comments. */
export declare function appendJsonArrayItems(text: string, prop: JsonPropertySpan, items: unknown[], warnings: string[]): string;
//# sourceMappingURL=doctor-jsonc.d.ts.map