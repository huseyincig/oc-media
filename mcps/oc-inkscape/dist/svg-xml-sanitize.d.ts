/** XML/SVG sanitization, URL allowlisting, and XML 1.0 character validation helpers. */
export declare const FORBIDDEN_ELEMENTS: Set<string>;
export declare function localName(name: string): string;
export declare function isStyleTag(name: string): boolean;
/** Validate one CSS style declaration value (including every `url(...)`). */
export declare function assertSafeStyleValue(prop: string, value?: string): void;
/** Validate the combined text of a `<style>` element: no escapes, `@import` or any `url(` except local `#id` references. */
export declare function assertSafeStyleSheet(css: string): void;
export declare function assertSafeComment(text: string): void;
/** Reject event handlers, dangerous schemes, unsafe URLs and xmlns escapes. */
export declare function assertSafeAttribute(name: string, value: string): void;
/** Validate and remove benign `<!DOCTYPE svg ...>` declarations without internal subsets, ENTITY or SYSTEM. */
export declare function stripSafeDoctype(xml: string): string;
/** Reject XXE declarations, active/external elements and javascript URLs in raw markup. */
export declare function assertSafeSvgMarkup(xml: string): void;
export declare function assertValidXmlChars(text: string): void;
export declare function decodeEntities(raw: string): string;
export declare function escapeText(value: string): string;
export declare function escapeAttr(value: string): string;
//# sourceMappingURL=svg-xml-sanitize.d.ts.map