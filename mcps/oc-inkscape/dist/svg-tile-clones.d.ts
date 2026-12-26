/** Pure grid/radial tile layout and linked `<use href="#source">` node generation. */
import type { CreateTileClonesOp } from "./types.js";
import { type SvgNode } from "./svg-xml.js";
/** Append one `<g>` of linked clones. All validation runs before the document is touched. */
export declare function createTileClones(root: SvgNode, op: CreateTileClonesOp, id: string, fallbackParent: SvgNode): void;
//# sourceMappingURL=svg-tile-clones.d.ts.map