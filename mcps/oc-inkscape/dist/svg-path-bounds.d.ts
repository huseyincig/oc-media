/** Analytical bounding boxes for SVG path data (`d`) and point lists. */
import type { BoxRect } from "./types.js";
interface Point {
    x: number;
    y: number;
}
/** Compute an analytical bounding box for SVG path data (`d`) across all commands. */
export declare function computePathBounds(d: string): BoxRect | null;
/** Compute the bounding box of a polyline/polygon `points` value or point array. */
export declare function computePointsBounds(points: string | Point[] | undefined): BoxRect | null;
export {};
//# sourceMappingURL=svg-path-bounds.d.ts.map