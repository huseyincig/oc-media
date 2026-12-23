import type { KraDocumentInspectInfo } from "./types.js";
/** Inspect an in-memory `.kra` archive for document metadata, layers, animation and fonts. */
export declare function inspectKraBuffer(buffer: Buffer): KraDocumentInspectInfo;
/** Extract `mergedimage.png` or fallback `preview.png` from a `.kra` archive. */
export declare function extractKraMergedPreview(buffer: Buffer): Buffer | null;
/** Inspect a `.kra` file on disk. */
export declare function inspectKraFile(filePath: string): KraDocumentInspectInfo;
/** Sanitize SVG markup for Krita `addShapesFromSvg` by stripping active content and unsafe URIs. */
export declare function sanitizeKritaSvg(svg: string): string;
//# sourceMappingURL=kra-inspect.d.ts.map