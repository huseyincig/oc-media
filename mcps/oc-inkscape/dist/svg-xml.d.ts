export { assertSafeAttribute, assertSafeStyleValue, assertSafeSvgMarkup } from "./svg-xml-sanitize.js";
export type SvgNodeType = "element" | "text" | "comment";
export interface SvgNode {
    type: SvgNodeType;
    name: string;
    attrs: Record<string, string>;
    children: SvgNode[];
    text: string;
    parent: SvgNode | null;
}
export interface CanvasMetrics {
    width: number;
    height: number;
    viewBox: string;
    viewBoxX: number;
    viewBoxY: number;
    viewBoxWidth: number;
    viewBoxHeight: number;
}
/** Create an element node with sanitized attribute values. */
export declare function createElement(name: string, attrs?: Record<string, string | number | boolean | null | undefined>, children?: SvgNode[]): SvgNode;
export declare function createTextNode(text: string): SvgNode;
export declare function createCommentNode(text: string): SvgNode;
/** Deep-clone a node subtree (cloned parents reset to null). */
export declare function cloneSvgNode(node: SvgNode): SvgNode;
/** Parse sanitized SVG XML into a mutable AST. Throws on malformed or unsafe markup. */
export declare function parseSvg(xml: string): SvgNode;
/** Serialize an AST back to compact, well-formed SVG XML. */
export declare function serializeSvg(root: SvgNode): string;
/** Parse a CSS style attribute into a lowercase property map. */
export declare function parseStyle(styleStr: string): Record<string, string>;
/** Serialize a style map into a clean CSS style attribute string. */
export declare function formatStyle(map: Record<string, string | number>): string;
/** Resolve a property from `style="..."` first, then presentation attributes. */
export declare function getEffectiveStyle(node: SvgNode, prop: string): string | undefined;
/** Set or remove one property inside the element `style` attribute. */
export declare function setStyleProp(node: SvgNode, prop: string, value: string | number | null | undefined): void;
/** Apply an attribute map to a node (`null` removes). Returns whether anything changed. */
export declare function setNodeAttrs(node: SvgNode, attrs: Record<string, string | number | boolean | null | undefined>, remove?: string[]): boolean;
/** Visit every node in document order. */
export declare function walkNodes(root: SvgNode, visitor: (node: SvgNode, parent: SvgNode | null, depth: number) => void, depth?: number): void;
export declare function findById(root: SvgNode, id: string): SvgNode | null;
export declare function isLayerNode(node: SvgNode): boolean;
/** Match comma-separated simple selectors (`#id`, `.class`, `tag`, `layer`, `*`). */
export declare function matchesSelector(node: SvgNode, selector: string): boolean;
/** Query all matching element nodes in document order. */
export declare function queryNodes(root: SvgNode, selector: string): SvgNode[];
/** Collect unique element IDs in document order. */
export declare function collectAllIds(root: SvgNode): string[];
export declare function generateUniqueId(root: SvgNode, prefix?: string): string;
/** Ensure the root has a `<defs>` element and return it. */
export declare function ensureDefs(root: SvgNode): SvgNode;
export declare function removeNode(node: SvgNode): void;
/** Insert a child into a parent, optionally before a sibling ID. */
export declare function insertChild(parent: SvgNode, node: SvgNode, beforeId?: string): SvgNode;
/** Iteratively remove unreferenced ID-bearing entries from `<defs>` (including CSS `<style>` `url(#id)` references). */
export declare function pruneUnusedDefs(root: SvgNode): number;
/** Read user-unit canvas metrics (`width`, `height`, `viewBox`). */
export declare function getCanvasMetrics(root: SvgNode): CanvasMetrics;
//# sourceMappingURL=svg-xml.d.ts.map